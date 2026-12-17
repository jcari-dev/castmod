/**
 * mask(): the text with matched words replaced, for showing a message with the bad words hidden.
 *
 * Matches come from the same phrase and regex rules check() uses, found on the normalized and
 * compact surfaces and mapped back to the original string through the normalizer's origin
 * arrays (Normalizer.runTracked). So "f.r.e.e", "ｆｒｅｅ" and "fr\u200Bee" are masked where they
 * sit in the original text, and every character outside a match is copied unchanged.
 *
 * Only content matches are masked. Shape rules (caps, floods, length), domains and behaviour
 * signals describe the whole message, not a span of it, so they never mask anything.
 *
 * Cold path: one tracked normalizer pass, one automaton pass per surface and a few regex tests.
 * No caches, no state between calls: the output is a pure function of the config and the text.
 */
import type { AhoCorasick } from "./aho.js";
import { C_END, C_START, compactRunsAgree, foldEntry, SPACE, type Normalizer } from "./normalize.js";
import type { CompiledRegex } from "./regex.js";
import type { Severity } from "./types.js";
import { ConfigError } from "./validate.js";

export type MaskKeep = "none" | "first" | "first-last";

export interface MaskOptions {
  /** The replacement: exactly one character (one code point). Default "*". */
  char?: string;
  /** Letters left visible in each masked word. Default "none". */
  keep?: MaskKeep;
  /** Mask only matches of these rules: exact ids, or prefixes ending in ".*" ("cast.language.*"). Default: every escalate or block rule. */
  rules?: string[];
}

/** The parts of the compiled config mask() reads (engine.ts Compiled satisfies it structurally). */
export interface MaskSource {
  readonly rules: readonly { id: string; severity: Severity; targets: number[]; shadowOf: number }[];
  readonly normAc: AhoCorasick | null;
  readonly normMeta: readonly { rule: number; wholeWord: boolean; gate: number; embed: number }[];
  readonly compactAc: AhoCorasick | null;
  readonly compactMeta: readonly { rule: number; wholeWord: boolean; gate: number; embed: number; runs?: Uint8Array }[];
  readonly regexes: readonly { rule: number; re: CompiledRegex }[];
}

interface Resolved {
  char: string;
  keep: MaskKeep;
  rules: string[] | null;
}

const KEEPS: readonly string[] = ["none", "first", "first-last"];
const OPTION_KEYS: readonly string[] = ["char", "keep", "rules"];

/** Checks mask() options; throws ConfigError naming the bad field and the value received. */
export function resolveMaskOptions(opts: MaskOptions | undefined): Resolved {
  if (opts === undefined) return { char: "*", keep: "none", rules: null };
  if (opts === null || typeof opts !== "object" || Array.isArray(opts)) throw new ConfigError(`mask: options must be an object (got ${JSON.stringify(opts)})`);
  for (const k of Object.keys(opts))
    if (!OPTION_KEYS.includes(k)) throw new ConfigError(`mask: unknown option "${k}". Known options: char, keep, rules`);
  const char = opts.char ?? "*";
  if (typeof char !== "string" || char.length === 0 || char.length > 2 || [...char].length !== 1)
    throw new ConfigError(`mask: char must be exactly one character (got ${JSON.stringify(opts.char)})`);
  if (isWhitespace(char.codePointAt(0)!) || isHidden(char.codePointAt(0)!))
    throw new ConfigError(`mask: char must be a visible character, not a space or an invisible one (got ${JSON.stringify(opts.char)})`);
  const keep = opts.keep ?? "none";
  if (!KEEPS.includes(keep)) throw new ConfigError(`mask: keep must be "none", "first" or "first-last" (got ${JSON.stringify(opts.keep)})`);
  let rules: string[] | null = null;
  if (opts.rules !== undefined) {
    if (!Array.isArray(opts.rules)) throw new ConfigError(`mask: rules must be an array of rule ids (got ${JSON.stringify(opts.rules)})`);
    opts.rules.forEach((r, i) => {
      if (typeof r !== "string" || r.length === 0) throw new ConfigError(`mask: rules[${i}] must be a non-empty rule id (got ${JSON.stringify(r)})`);
    });
    rules = opts.rules.slice();
  }
  return { char, keep, rules };
}

function selected(id: string, rules: string[] | null): boolean {
  if (rules === null) return true;
  for (const r of rules) if (r === id || r === "*" || (r.endsWith(".*") && id.startsWith(r.slice(0, -1)))) return true;
  return false;
}

/**
 * Finds every content match on the normalizer's current surfaces. hit[rule] = 1 for each rule
 * that matched (gate literals excluded). With track, also pushes source spans (from, to, rule)
 * using the origin arrays of the last runTracked().
 */
function collect(src: MaskSource, nz: Normalizer, hit: Uint8Array, spans: number[] | null): void {
  const norm = nz.norm, nLen = nz.normLen;
  const nF = nz.normFrom!, nT = nz.normTo!, cF = nz.compactFrom!, cT = nz.compactTo!;
  if (src.normAc !== null && nLen > 0) {
    const ac = src.normAc;
    ac.scan(norm, nLen, (id, end) => {
      const m = src.normMeta[id];
      if (m.gate !== -1) return;
      const start = end - ac.patternLen[id];
      const ok = !m.wholeWord || ((start === 0 || norm[start - 1] === SPACE) && (end === nLen || norm[end] === SPACE));
      const rule = ok ? m.rule : m.embed;
      if (rule === -1) return;
      hit[rule] = 1;
      if (spans !== null) spans.push(nF[start], nT[end - 1], rule);
    });
  }
  if (src.compactAc !== null && nz.compactLen > 0) {
    const ac = src.compactAc, cf = nz.compactFlags;
    ac.scan(nz.compact, nz.compactLen, (id, end) => {
      const m = src.compactMeta[id];
      const start = end - ac.patternLen[id];
      const ok = !m.wholeWord || ((cf[start] & C_START) !== 0 && (cf[end - 1] & C_END) !== 0);
      // Same letter-run rule as check(): what doesn't count as a match isn't masked either.
      if (ok && !compactRunsAgree(m.runs, nz, start)) return;
      const rule = ok ? m.rule : m.embed;
      if (rule === -1) return;
      hit[rule] = 1;
      if (spans !== null) spans.push(cF[start], cT[end - 1], rule);
    });
  }
  // Regexes: gates only skip work that can't match, so mask() runs every regex directly. The one
  // difference from check(): a "warm" regex masks whenever it matches, even on a calm message.
  for (const { rule, re } of src.regexes) {
    if (nLen < re.minLength || !re.test(norm, nLen)) continue;
    hit[rule] = 1;
    if (spans !== null) regexSpans(re, norm, nLen, (s, e) => spans.push(nF[s], nT[e - 1], rule));
  }
}

/**
 * Spans of a regex on the normalized surface, snapped to whole words. CompiledRegex only answers
 * "is there a match", so each span is found by binary search: the shortest prefix (ending at a
 * word end) that matches, then the latest word start from which that prefix still matches.
 */
function regexSpans(re: CompiledRegex, buf: Uint16Array, n: number, emit: (s: number, e: number) => void): void {
  const ends: number[] = [];
  const starts: number[] = [];
  let base = 0;
  while (base < n && re.test(buf.subarray(base), n - base)) {
    ends.length = 0;
    starts.length = 0;
    for (let p = base; p < n; p++) {
      if (buf[p] === SPACE) continue;
      if (p === base || buf[p - 1] === SPACE) starts.push(p);
      if (p + 1 === n || buf[p + 1] === SPACE) ends.push(p + 1);
    }
    if (ends.length === 0) return;
    // With $, a cut prefix fakes an end of text: the match can only end at the real end.
    let lo = re.endAnchored ? ends.length - 1 : 0, hi = ends.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (re.test(buf.subarray(base), ends[mid] - base)) hi = mid;
      else lo = mid + 1;
    }
    const e = ends[lo];
    let a = 0, b = starts.length - 1;
    while (b >= 0 && starts[b] >= e) b--;
    while (a < b) {
      const mid = (a + b + 1) >> 1;
      if (re.test(buf.subarray(starts[mid]), e - starts[mid])) a = mid;
      else b = mid - 1;
    }
    const s = starts[a];
    // A regex anchored by $ or \b can fail on a cut prefix: fall back to the rest of the surface.
    if (re.test(buf.subarray(s), e - s)) emit(s, e);
    else {
      emit(base, n);
      return;
    }
    // A ^-anchored regex matches once; a cut surface would fake a new start of text.
    if (re.source.startsWith("^")) return;
    base = e + 1;
  }
}

function isWhitespace(cp: number): boolean {
  return (cp >= 9 && cp <= 13) || cp === 32 || cp === 0x85 || cp === 0xa0 || cp === 0x1680 || (cp >= 0x2000 && cp <= 0x200a) || cp === 0x2028 || cp === 0x2029 || cp === 0x202f || cp === 0x205f || cp === 0x3000;
}

/** Characters the normalizer skips (invisibles, combining marks, tags): dropped inside a masked span. */
function isHidden(cp: number): boolean {
  const v = foldEntry(cp);
  return v === 2 || v === 3 || (cp >= 0xe0000 && cp <= 0xe0fff);
}

/** Masks text[a, b): spaces stay, hidden characters go, everything else becomes char (minus keep). */
function maskRange(text: string, a: number, b: number, char: string, keep: MaskKeep, out: string[]): void {
  let i = a;
  while (i < b) {
    const cp = text.codePointAt(i)!;
    const w = cp > 0xffff ? 2 : 1;
    if (isWhitespace(cp)) {
      out.push(text.slice(i, i + w));
      i += w;
      continue;
    }
    // One word: up to the next whitespace (or the end of the span).
    let j = i, visible = 0;
    while (j < b) {
      const c = text.codePointAt(j)!;
      if (isWhitespace(c)) break;
      if (!isHidden(c)) visible++;
      j += c > 0xffff ? 2 : 1;
    }
    // A short word would show in full, so keep applies from 2 letters (first) and 3 (first-last).
    const keepFirst = keep !== "none" && visible >= 2;
    const keepLast = keep === "first-last" && visible >= 3;
    let k = 0;
    for (let p = i; p < j; ) {
      const c = text.codePointAt(p)!;
      const cw = c > 0xffff ? 2 : 1;
      if (!isHidden(c)) {
        out.push((k === 0 && keepFirst) || (k === visible - 1 && keepLast) ? text.slice(p, p + cw) : char);
        k++;
      }
      p += cw;
    }
    i = j;
  }
}

/** The masked text. nz is the engine's normalizer; text past its input cap is not scanned, so it is never masked. */
export function maskText(src: MaskSource, nz: Normalizer, text: string, opts: MaskOptions | undefined): string {
  const o = resolveMaskOptions(opts);
  if (typeof text !== "string") throw new TypeError(`castmod: mask() needs a string (got ${typeof text})`);
  if (text.length === 0) return "";
  const R = src.rules.length;
  const hit = new Uint8Array(R);
  const spans: number[] = [];
  nz.runTracked(text);
  collect(src, nz, hit, spans);

  // Suppression, as in check(): an allow rule that matched cancels the rules it names.
  const suppressed = new Uint8Array(R);
  const maskable = (rule: number): boolean => {
    const r = src.rules[rule];
    if (r.severity === "allow" || suppressed[rule] === 1) return false;
    return selected(r.shadowOf === -1 ? r.id : src.rules[r.shadowOf].id, o.rules);
  };
  const suppress = (h: Uint8Array): void => {
    for (let i = 0; i < R; i++) if (h[i] === 1 && src.rules[i].severity === "allow") for (const t of src.rules[i].targets) suppressed[t] = 1;
  };
  suppress(hit);

  // Bidi controls: check() also matches the order viewers see, which has no stored positions. If
  // that order shows a match the stored order doesn't, mask the whole text rather than leave it.
  if (nz.displayDiffers()) {
    const shown = new Uint8Array(R);
    nz.run(text);
    collect(src, nz, shown, null);
    suppress(shown);
    for (let i = 0; i < R; i++) if (shown[i] === 1 && hit[i] === 0 && maskable(i)) return applySpans(text, [0, text.length], o);
  }

  const keep: number[] = [];
  for (let s = 0; s < spans.length; s += 3) if (spans[s + 1] > spans[s] && maskable(spans[s + 2])) keep.push(spans[s], spans[s + 1]);
  if (keep.length === 0) return text;
  // Sort by start, then merge overlapping or touching spans.
  const idx = Array.from({ length: keep.length / 2 }, (_, k) => k).sort((x, y) => keep[2 * x] - keep[2 * y] || keep[2 * x + 1] - keep[2 * y + 1]);
  const merged: number[] = [];
  for (const k of idx) {
    const a = keep[2 * k], b = keep[2 * k + 1];
    if (merged.length > 0 && a <= merged[merged.length - 1]) merged[merged.length - 1] = Math.max(merged[merged.length - 1], b);
    else merged.push(a, b);
  }
  return applySpans(text, merged, o);
}

function applySpans(text: string, spans: number[], o: Resolved): string {
  const out: string[] = [];
  let pos = 0;
  for (let s = 0; s < spans.length; s += 2) {
    out.push(text.slice(pos, spans[s]));
    maskRange(text, spans[s], spans[s + 1], o.char, o.keep, out);
    pos = spans[s + 1];
  }
  out.push(text.slice(pos));
  return out.join("");
}
