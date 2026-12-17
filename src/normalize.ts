/**
 * Text normalizer: one pass (ASCII) or two tight passes (Unicode), reusable buffers, no
 * per-message allocation.
 *
 * Surfaces (RawText / NormalizedText / CompactText):
 *   normalized: lowercase, confusables folded, accents stripped, every run of
 *               non-word characters collapsed to one space. "Héllo,  WORLD!!" -> "hello world"
 *   compact:    normalized + leetspeak folded + separators removed + repeated
 *               characters collapsed.               "fr33  f.o.l.l.o.w" -> "frefolow"
 *               compactFlags marks which compact chars start / end an original token, so
 *               compact matches can still require word boundaries ("free subscription"
 *               must not match "free subs" just because separators were dropped).
 *
 * Patterns are compiled through the same normalizer, so both sides always agree.
 */

import { BMP_RLE, EXP_B64, PLANE1_RLE, SCRIPT_BMP_RLE, SCRIPT_PLANE1_RLE } from "./unicode-tables.js";

export const SPACE = 32;
export const C_START = 1;
export const C_END = 2;

export const F_NON_ASCII = 1;
export const F_LINK = 2; // something that looks like a URL or domain
export const F_SYMBOL = 4; // leet symbols inside words (@, $)
export const F_INVISIBLE = 8; // zero-width / format characters were present

// ASCII class table: 0 = separator, otherwise the lowercased code.
export const ASCII_NORM = new Uint8Array(128);
// Leetspeak folding for the compact surface (applied after lowercasing).
export const ASCII_LEET = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  if ((c >= 48 && c <= 57) || (c >= 97 && c <= 122)) ASCII_NORM[c] = c;
  else if (c >= 65 && c <= 90) ASCII_NORM[c] = c | 0x20;
  ASCII_LEET[c] = ASCII_NORM[c];
}
const leet: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s" };
for (const k in leet) ASCII_LEET[k.charCodeAt(0)] = leet[k].charCodeAt(0);

/*
 * Fold tables, frozen at build time (tools/gen-unicode.ts from tools/unicode-def.ts) so the
 * runtime never calls ICU: folding is byte-identical on every Node version and runtime, and no
 * code point pays a first-sight cost (no lazy fill, no latency spike that depends on history).
 * This is the approach ICU itself uses for normalization data: precomputed per-code-point
 * mappings looked up in O(1), instead of normalizing whole strings.
 *
 * FOLD[c] (BMP) and PLANE1[cp - 0x10000]:
 *   1       separator (emit one space)
 *   2       drop, invisible (format chars, default-ignorables)  -> F_INVISIBLE
 *   3       drop, combining mark (accents after decomposition)
 *   v >= 4  exactly one output unit (v - 4)
 *   v < 0   several units: EXP[-v - 1] = count, then the units (ligatures, NFKD bombs)
 * Output units are ASCII with case preserved (so caps counting works) or lowercased non-ASCII
 * word characters; separators are emitted as 32. Planes 2+ need no table: tags and variation
 * selectors (U+E0000-E0FFF) are invisible, everything else (CJK extensions, emoji) separates.
 */
function b64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
/** Zigzag LEB128 varints, as written by the generator. */
function varints(bytes: Uint8Array): number[] {
  const out: number[] = [];
  let z = 0;
  let mul = 1;
  for (const byte of bytes) {
    z += (byte & 0x7f) * mul;
    if (byte & 0x80) mul *= 0x80;
    else {
      out.push(z % 2 === 0 ? z / 2 : -(z + 1) / 2);
      z = 0;
      mul = 1;
    }
  }
  return out;
}
function decodeTable(rle: string, base: number): Int32Array {
  const t = new Int32Array(65536);
  const pairs = varints(b64(rle));
  let i = 0;
  for (let p = 0; p < pairs.length; p += 2) {
    const count = pairs[p];
    const key = pairs[p + 1];
    for (let j = 0; j < count; j++, i++) t[i] = key % 2 === 0 ? key / 2 + base + i + 4 : (key - 1) / 2;
  }
  if (i !== 65536) throw new Error("castmod: corrupt unicode table");
  return t;
}
const FOLD = decodeTable(BMP_RLE, 0);
const PLANE1 = decodeTable(PLANE1_RLE, 0x10000);
const EXP = varints(b64(EXP_B64));
/** The frozen fold entry for a code point (BMP or plane 1), in the encoding above. For tests and tools. */
export function foldEntry(cp: number): number {
  return cp < 0x10000 ? FOLD[cp] : cp < 0x20000 ? PLANE1[cp - 0x10000] : 1;
}

/**
 * Script class per code point (frozen, tools/unicode-def.ts scriptClass): low 5 bits = bucket
 * (1 latin, 2 cyrillic, 3 greek, ... 9 han, 10 kana, 11 hangul, 14 other; 0 = not a letter),
 * bit 5 = STYLED (fullwidth / math / circled / negative letters). Used only for the "weird
 * shape" signals, which can escalate but never block.
 */
function decodeRaw(rle: string): Uint8Array {
  const t = new Uint8Array(65536);
  const pairs = varints(b64(rle));
  let i = 0;
  for (let p = 0; p < pairs.length; p += 2) {
    t.fill(pairs[p + 1], i, i + pairs[p]);
    i += pairs[p];
  }
  if (i !== 65536) throw new Error("castmod: corrupt script table");
  return t;
}
const SCRIPT = decodeRaw(SCRIPT_BMP_RLE);
const SCRIPT1 = decodeRaw(SCRIPT_PLANE1_RLE);
export const A_MIXED_SCRIPT = 1; // a word mixes alphabets ("frее" with Cyrillic е, "frօm" with Armenian օ)
export const A_STYLED = 2; // 3+ styled letters (𝐟𝐫𝐞𝐞, ｆｒｅｅ, 🅵🆁🅴🅴)
export const A_ZALGO = 4; // 3+ combining marks stacked on one character
/** Styled only because of fullwidth ASCII (ＬＭＡＯ), no CJK in the message: the engine escalates it
 *  unless the channel mostly chats in han / kana / hangul, where fullwidth is ordinary typing. */
export const A_WIDE = 8;
/**
 * ASCII / braille / box-drawing art (ToxASCII, Berezin et al. 2024): letters drawn out of
 * symbols, which no fold can read back. Noticed by shape and escalated, never blocked.
 */
export const A_ART = 16;
/** Art needs room: below this many code units a message is never checked for it. */
const ART_MIN = 24;
/** Letters this close after an open bracket are kaomoji parts ((ФωФ), (ｉДｉ)), not a word. */
const KAOMOJI_SPAN = 12;

/**
 * Is this text drawn rather than written? Only called for texts of ART_MIN+ units whose letters
 * are under a quarter of the length, so ordinary chat never pays for it. Art is either
 *  - 16+ braille / box-drawing / block / geometric-shape characters (one-line braille art), or
 *  - 24+ symbol characters of 3+ different kinds spread over 3+ lines (FIGlet-style banners).
 * A wall of one symbol ("!!!!!!", hype) is neither. One linear pass.
 */
export function isArt(text: string): boolean {
  let drawn = 0;
  let symbols = 0;
  let lines = 1;
  let kinds = 0;
  let seen = 0; // bitset over the 32 ASCII punctuation characters
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) lines++;
    else if ((c >= 0x2500 && c <= 0x25ff) || (c >= 0x2800 && c <= 0x28ff)) drawn++;
    else if (c > 32 && c < 127 && ASCII_NORM[c] === 0) {
      symbols++;
      const bit = 1 << (c < 48 ? c - 33 : c < 65 ? c - 43 : c < 97 ? c - 69 : c - 95);
      if ((seen & bit) === 0) (seen |= bit), kinds++;
    }
  }
  return drawn >= 16 || (symbols >= 24 && kinds >= 3 && lines >= 3);
}
/**
 * Script buckets that count for "mixed script in one word": the alphabets that contain Latin
 * lookalikes (latin, cyrillic, greek, armenian, georgian, and "other": Cherokee, Lisu, Coptic,
 * Canadian syllabics...). Left out: han / kana / hangul and Thai-like scripts, written without
 * spaces so Latin words sit inside their tokens ("草w", "เพลงMinecraft"), and Arabic / Hebrew /
 * Indic / Ethiopic, whose letters double as kaomoji parts glued to words ("lmaoಥ‿ಥ", "٩(^∀^)وfight").
 * Real-chat replay: including them added 8 false escalations in 402k messages, all of that kind.
 */
const WORD_SCRIPTS = (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4) | (1 << 12) | (1 << 14);

/** LRM, RLM, ALM, embeddings and overrides (U+202A-202E), isolates (U+2066-2069). */
export function isBidiControl(c: number): boolean {
  return c === 0x200e || c === 0x200f || c === 0x61c || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069);
}

function isParagraphEnd(c: number): boolean {
  return c === 10 || c === 13 || c === 0x85 || c === 0x2029 || (c >= 0x1c && c <= 0x1e);
}

const BIDI_MAX_DEPTH = 16; // deeper nesting is ignored (UAX #9 allows 125): bounds the cost
const T_L = 0;
const T_R = 1;
const T_N = 2;

// displayOrder scratch, grown on demand and reused (it is not re-entrant, like the Normalizer).
let bidiCps = new Int32Array(0);
let bidiType = new Uint8Array(0);
let bidiLevel = new Uint8Array(0);
let bidiVisible = new Uint8Array(0);
let bidiIdx = new Int32Array(0);
let bidiRunStart = new Int32Array(1);
let bidiRunLevel = new Uint8Array(0);
let bidiOrder = new Int32Array(0);
let bidiFlip = new Uint8Array(0);
let bidiOut = new Uint16Array(0);

/**
 * The order in which a viewer SEES the text: a small, bounded subset of the Unicode
 * Bidirectional Algorithm (UAX #9) covering everything that can reorder Latin letters or words:
 * paragraph level (P2/P3), explicit embeddings, overrides and isolates (X1-X10, depth <= 16),
 * neutrals between strong types (N1/N2), implicit levels (I1/I2) and reversal (L2). Hebrew and
 * Arabic letters and RLM / ALM are strong R, other letters and digits strong L, everything else
 * neutral. The weak-type rules (W1-W7) and mirroring are left out: they move digits and
 * brackets, never the letters of a word. Explicit controls are removed. Deterministic, no ICU,
 * O(n * depth); only called for texts that contain a bidi control. Returns null when no
 * character moves (an LRM, or RTL text without Latin), so callers can skip the extra surface.
 */
export function displayOrder(text: string): string | null {
  // Code points into a reused buffer (a text has at most text.length of them). Lone surrogates
  // stay as they are, exactly as for...of yields them.
  if (bidiCps.length < text.length) {
    const L = Math.max(text.length, bidiCps.length * 2);
    bidiCps = new Int32Array(L);
    bidiType = new Uint8Array(L);
    bidiLevel = new Uint8Array(L);
    bidiVisible = new Uint8Array(L);
    bidiIdx = new Int32Array(L);
    bidiRunStart = new Int32Array(L + 1);
    bidiRunLevel = new Uint8Array(L);
    bidiOrder = new Int32Array(L);
    bidiFlip = new Uint8Array(L);
    bidiOut = new Uint16Array(2 * L); // UTF-16: at most two units per code point
  }
  const cps = bidiCps;
  let n = 0;
  let moved = false;
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = ((c - 0xd800) << 10) + (d - 0xdc00) + 0x10000;
        i++;
      }
    }
    // Deletion controls (Boucher et al. 2022): a renderer that honours backspace / DEL erases the
    // character before it, so "placehX<BS>older" can show as "placeholder".
    if (c === 8 || c === 127) {
      if (n > 0 && !isParagraphEnd(cps[n - 1])) n--;
      moved = true;
      continue;
    }
    cps[n++] = c;
  }
  const type = bidiType;
  const level = bidiLevel;
  const visible = bidiVisible;
  level.fill(0, 0, n);
  visible.fill(0, 0, n);
  for (let i = 0; i < n; i++) {
    const c = cps[i];
    if (c === 0x200f || c === 0x61c) type[i] = T_R;
    else if (c < 128) type[i] = ASCII_NORM[c] !== 0 ? T_L : T_N;
    else {
      const b = (c < 0x10000 ? SCRIPT[c] : c < 0x20000 ? SCRIPT1[c - 0x10000] : 0) & 31;
      type[i] = b === 5 || b === 6 ? T_R : b !== 0 || c === 0x200e ? T_L : T_N;
    }
  }
  const sLevel = new Uint8Array(BIDI_MAX_DEPTH + 1);
  const sOver = new Uint8Array(BIDI_MAX_DEPTH + 1); // 0 none, 1 force L, 2 force R
  const sIso = new Uint8Array(BIDI_MAX_DEPTH + 1);
  const out = bidiOut;
  let w = 0;
  const put = (c: number) => {
    if (c < 0x10000) out[w++] = c;
    else {
      out[w++] = 0xd800 + ((c - 0x10000) >> 10);
      out[w++] = 0xdc00 + ((c - 0x10000) & 0x3ff);
    }
  };
  const idx = bidiIdx;
  const runStart = bidiRunStart;
  const runLevel = bidiRunLevel;
  const order = bidiOrder;
  const flip = bidiFlip;
  for (let p = 0; p <= n; ) {
    let q = p;
    while (q < n && !isParagraphEnd(cps[q])) q++;
    // P2/P3: the first strong character outside isolates sets the paragraph level.
    let base = 0;
    for (let i = p, iso = 0; i < q; i++) {
      const c = cps[i];
      if (c >= 0x2066 && c <= 0x2068) iso++;
      else if (c === 0x2069) iso -= iso > 0 ? 1 : 0;
      else if (iso === 0 && type[i] !== T_N) {
        base = type[i];
        break;
      }
    }
    // X1-X10: explicit levels and overrides.
    let depth = 0;
    let overflow = 0;
    sLevel[0] = base;
    sOver[0] = 0;
    sIso[0] = 0;
    for (let i = p; i < q; i++) {
      const c = cps[i];
      const cur = sLevel[depth];
      if ((c >= 0x202a && c <= 0x202e && c !== 0x202c) || (c >= 0x2066 && c <= 0x2068)) {
        const next = c === 0x202b || c === 0x202e || c === 0x2067 ? (cur + 1) | 1 : (cur + 2) & ~1;
        if (depth < BIDI_MAX_DEPTH && overflow === 0) {
          depth++;
          sLevel[depth] = next;
          sOver[depth] = c === 0x202d ? 1 : c === 0x202e ? 2 : 0;
          sIso[depth] = c >= 0x2066 ? 1 : 0;
        } else overflow++;
      } else if (c === 0x202c) {
        if (overflow > 0) overflow--;
        else if (depth > 0 && sIso[depth] === 0) depth--;
      } else if (c === 0x2069) {
        overflow = 0;
        while (depth > 0 && sIso[depth] === 0) depth--;
        if (depth > 0) depth--;
      } else {
        level[i] = cur;
        if (sOver[depth] !== 0) type[i] = sOver[depth] === 1 ? T_L : T_R;
        // Invisible strong marks (LRM / RLM / ALM) steer neutrals but are not shown.
        visible[i] = c === 0x200e || c === 0x200f || c === 0x61c ? 0 : 1;
      }
    }
    // N1/N2: a run of neutrals between equal strong types takes that type, else its embedding's.
    let prev = base;
    for (let i = p; i < q; i++) {
      if (type[i] !== T_N) {
        prev = type[i];
        continue;
      }
      let j = i;
      while (j < q && type[j] === T_N) j++;
      const next = j < q ? type[j] : base;
      for (let k = i; k < j; k++) type[k] = prev === next ? prev : level[k] & 1;
      i = j - 1;
    }
    // I1/I2 implicit levels, then L2: from the highest level down, reverse every run at or above
    // it. Done on runs of equal level rather than on characters: reversing a block of runs is
    // reversing their order and flipping each one, so a pass costs O(runs), not O(characters)
    // (measured: per-character passes were most of the cost of a 2,000-character bidi text).
    let len = 0;
    let runs = 0;
    let max = 0;
    for (let i = p; i < q; i++) {
      if (!visible[i]) continue;
      const e = level[i];
      const l = (e & 1) === 0 ? (type[i] === T_R ? e + 1 : e) : type[i] === T_L ? e + 1 : e;
      if (l > max) max = l;
      if (runs === 0 || runLevel[runs - 1] !== l) {
        runStart[runs] = len;
        runLevel[runs] = l;
        order[runs] = runs;
        flip[runs] = 0;
        runs++;
      }
      idx[len++] = i;
    }
    runStart[runs] = len;
    for (let k = max; k >= 1; k--) {
      for (let a = 0; a < runs; ) {
        if (runLevel[order[a]] < k) {
          a++;
          continue;
        }
        let b = a;
        while (b < runs && runLevel[order[b]] >= k) b++;
        for (let x = a, y = b - 1; x < y; x++, y--) {
          const t = order[x];
          order[x] = order[y];
          order[y] = t;
        }
        for (let x = a; x < b; x++) flip[order[x]] ^= 1;
        a = b;
      }
    }
    let last = -1;
    for (let r = 0; r < runs; r++) {
      const id = order[r];
      const s = runStart[id];
      const e = runStart[id + 1];
      if (flip[id] === 0) {
        for (let x = s; x < e; x++) {
          const i = idx[x];
          if (i < last) moved = true;
          last = i;
          put(cps[i]);
        }
      } else {
        for (let x = e - 1; x >= s; x--) {
          const i = idx[x];
          if (i < last) moved = true;
          last = i;
          put(cps[i]);
        }
      }
    }
    if (q < n) put(cps[q]);
    p = q + 1;
  }
  if (!moved) return null;
  return decode(out, w);
}

/**
 * One code point of a host name, folded: lowercase a-z / 0-9 / '.' / '-', 0 if the character
 * cannot be part of a host, -1 if it is invisible or -2 if it is a combining mark (skip it, keep
 * the host). Non-ASCII goes through the same frozen FOLD table (lookalikes, fullwidth) and the
 * ideographic / fullwidth / halfwidth full stops count as dots (UTS #46).
 */
export function hostUnit(c: number): number {
  if (c < 128) return ASCII_NORM[c] || (c === 46 || c === 45 ? c : 0);
  if (c === 0x3002 || c === 0xff0e || c === 0xff61) return 46;
  if (c >= 0xd800 && c <= 0xdfff) return 0; // a lone surrogate; callers pass pairs as one code point
  const v = foldEntry(c);
  // Invisible and combining characters are dropped by the normalizer, so they must not split a
  // host either: "ev\u200Bil.com", "e\u00ADvil.com", "evi\u0301l.com" are all "evil.com".
  if (v === 2 || v === 3) return v === 2 ? -1 : -2;
  if (v < 4) return 0;
  const u = v - 4;
  return u < 128 ? ASCII_NORM[u] || (u === 46 || u === 45 ? u : 0) : 0;
}

/**
 * Do the letter runs of a compact match agree with the pattern's? Each unit must stand for as many
 * source letters as in the pattern, unless the text stretches it to 3 or more ("coooot" still
 * reads as "cot", "coot" does not). `pattern` is undefined for patterns that skip the check (long
 * ones, where a doubled letter is a typo or a disguise). Used by check() and mask() alike, so
 * masking covers exactly what matched.
 */
export function compactRunsAgree(pattern: Uint8Array | undefined, nz: Normalizer, start: number): boolean {
  if (pattern === undefined) return true;
  const runs = nz.compactRuns, edges = nz.compactEdges, cf = nz.compactFlags, last = pattern.length - 1;
  for (let k = 0; k <= last; k++) {
    let t = runs[start + k];
    // A unit collapsed across a word edge: the match owns only the letters inside it.
    if (t !== 255) {
      if (k === 0 && (cf[start] & C_START) !== 0) t -= edges[start] & 0x0f;
      if (k === last && (cf[start + k] & C_END) !== 0) t -= edges[start + k] >> 4;
    }
    if (t !== pattern[k] && t < 3) return false;
  }
  return true;
}

/** One more letter in a collapsed unit: bump the high nibble, and the low one while no word has started in it. */
function countEdges(e: number, beforeStart: boolean): number {
  if (beforeStart && (e & 0x0f) !== 0x0f) e++;
  return (e & 0xf0) === 0xf0 ? e : e + 0x10;
}

const ENC = new TextEncoder();
/**
 * Up to this length a plain probe loop beats the native encodeInto call (and the result object it
 * allocates), measured on real chat. The probe also stops at the first non-ASCII unit, so text in
 * other scripts never pays for an encodeInto copy it would throw away.
 */
export const ENCODE_MIN = 32;

export class Normalizer {
  readonly norm: Uint16Array;
  readonly compact: Uint16Array;
  readonly compactFlags: Uint8Array;
  /**
   * How many source letters each compact unit stands for (runs are collapsed, saturating at 255).
   * The engine compares it with the pattern's runs, so "coot" does not match "cot" and "beet" does
   * not match "bet", while a stretched letter ("fuuuuun", 3 or more) still matches.
   */
  readonly compactRuns: Uint8Array;
  /**
   * Where a collapsed unit meets word edges: low nibble = letters before its first word start,
   * high nibble = letters after its last word end (saturating at 15). In "bus s.c.a.m" the s unit
   * counts 2 letters, but a match starting there ("scam") owns only the one after the word start.
   */
  readonly compactEdges: Uint8Array;
  normLen = 0;
  /**
   * Where the display-order copy starts on the normalized surface, after the barrier " \n "
   * (stored order is norm[0, displayAt - 3)); -1 when there is no second copy. A regex must test
   * each copy on its own: its anchors and classes like \s would otherwise see the barrier.
   */
  displayAt = -1;
  compactLen = 0;
  flags = 0;
  /**
   * Upper bound on the ASCII units other than separators in the two surfaces (letters, digits,
   * leetspeak symbols); 0 means neither surface holds one, so no ASCII-only pattern can match.
   */
  asciiUnits = 0;
  /** Longest run of the same (case-folded) source character. */
  maxRun = 0;
  letters = 0;
  upper = 0;
  /** Which path the last run() took: 0 = ASCII byte fast path, 1 = Unicode fold path. */
  route = 0;
  /** Bitmask of script buckets seen (1 << bucket). */
  scripts = 0;
  /** A_* "weird shape" bits. */
  anomaly = 0;
  /** Most frequent non-Latin script bucket in the message (0 = none) and its letter count. */
  foreignScript = 0;
  foreignLetters = 0;
  private readonly scriptCounts = new Int32Array(16);
  /** The last text contained a bidi or deletion control (backspace / DEL): see appendDisplay. */
  private bidi = false;
  /** Allocated on the first bidi message: room to set the stored-order surfaces aside. */
  private scratch: Uint16Array | null = null;
  /**
   * The folded text hit the buffer cap before the input ended (expansion characters like U+FDFA
   * fold to 18 units each). The engine treats this exactly like an overlong input, so expansion
   * can't be used to push a term past the scanned part.
   */
  capped = false;
  private h = 0;
  private readonly bytes: Uint8Array;
  /**
   * runTracked() only (mask): the source range [from, to) of UTF-16 units each output unit came
   * from. null until the first tracked run; the normal run() path never touches them.
   */
  normFrom: Int32Array | null = null;
  normTo: Int32Array | null = null;
  compactFrom: Int32Array | null = null;
  compactTo: Int32Array | null = null;
  private tracking = false;

  constructor(private readonly maxLen: number) {
    // Folding can expand text (ligatures, NFKD bombs); give it headroom and clamp writes.
    this.norm = new Uint16Array(maxLen * 4 + 32);
    this.compact = new Uint16Array(maxLen * 4 + 32);
    this.compactFlags = new Uint8Array(maxLen * 4 + 32);
    this.compactRuns = new Uint8Array(maxLen * 4 + 32);
    this.compactEdges = new Uint8Array(maxLen * 4 + 32);
    this.bytes = new Uint8Array(maxLen * 3 + 8);
  }

  /**
   * Routing by composition: each message takes the cheapest path that is safe for its characters.
   *   pure ASCII  -> scanAscii over bytes (most chat): copied by encodeInto (>= ENCODE_MIN units) or by
   *                  a tiny probe loop (shorter, where the native call overhead loses)
   *   otherwise   -> scanString(): fused per-code-point fold + emit
   * encodeInto both copies the string out and answers "is it ASCII?" in one native call
   * (UTF-8 bytes written == UTF-16 units read). Byte loops beat charCodeAt on sliced/cons
   * strings by ~2x (measured). 
   */
  run(text: string): void {
    this.displayAt = -1;
    const src = text.length > this.maxLen ? text.slice(0, this.maxLen) : text;
    let len = src.length;
    // Probe + copy the first ENCODE_MIN units: short ASCII ("W", "gg", "LUL") stays off the
    // Unicode path (which carries script / weird-shape bookkeeping), and most non-ASCII text is
    // recognised at its first unit. Longer ASCII is copied by one native encodeInto call.
    const b = this.bytes;
    let ascii = true;
    const probe = len < ENCODE_MIN ? len : ENCODE_MIN;
    for (let i = 0; i < probe; i++) {
      const c = src.charCodeAt(i);
      if (c > 127) {
        ascii = false;
        break;
      }
      b[i] = c;
    }
    if (ascii && len > probe) {
      const r = ENC.encodeInto(src, b);
      ascii = r.written === len && r.read === len;
    }
    if (ascii) {
      this.route = 0;
      this.capped = false;
      this.bidi = false;
      this.scanAscii(this.bytes, len);
      if (!this.bidi) {
        // Pure ASCII: only Latin is possible, and the only weird shape is ASCII art.
        this.scripts = this.letters > 0 ? 2 : 0;
        this.anomaly = len >= ART_MIN && this.letters * 4 < len && isArt(src) ? A_ART : 0;
        this.foreignScript = 0;
        this.foreignLetters = 0;
        return;
      }
      // A backspace / DEL in ASCII text: rare, so it takes the general path below.
    }
    this.route = 1;
    this.scanString(src);
    if (len >= ART_MIN && this.letters * 4 < len && isArt(src)) this.anomaly |= A_ART;
    if (this.bidi) this.appendDisplay(src);
  }

  /**
   * Like run(), but records where every output unit came from (normFrom/normTo, compactFrom/
   * compactTo), for mapping matches back to the original text. Always takes the Unicode path
   * (same output as the ASCII path, which the equivalence test checks) and skips the bidi display
   * pass: display-order matches can't be mapped to stored positions, so callers check
   * displayDiffers() and treat them separately. Cold path: mask() only.
   */
  runTracked(text: string): void {
    if (this.normFrom === null) {
      const L = this.norm.length;
      this.normFrom = new Int32Array(L);
      this.normTo = new Int32Array(L);
      this.compactFrom = new Int32Array(L);
      this.compactTo = new Int32Array(L);
    }
    const src = text.length > this.maxLen ? text.slice(0, this.maxLen) : text;
    this.displayAt = -1;
    this.route = 1;
    this.tracking = true;
    try {
      this.scanString(src);
    } finally {
      this.tracking = false;
    }
  }

  /** The last text had a bidi or deletion control, so what viewers see differs from the stored order. */
  displayDiffers(): boolean {
    return this.bidi;
  }

  /**
   * Hot path: pure-ASCII bytes, one pass. Same output as scanString() on ASCII input,
   * specialised for Uint8Array with no Unicode branches. The equivalence test compares them.
   */
  private scanAscii(src: Uint8Array, len: number): void {
    const norm = this.norm;
    const compact = this.compact;
    const cflags = this.compactFlags;
    const runs = this.compactRuns;
    const edges = this.compactEdges;
    let inTok = false;
    let n = 0;
    let h = 0x811c9dc5; // FNV-1a of the normalized surface, fused into the scan
    let hSpace = h; // hash before the last separator, in case it gets trimmed
    let m = 0;
    let flags = 0;
    let maxRun = len > 0 ? 1 : 0;
    let run = 0;
    let prevRaw = -1;
    let letters = 0;
    let upper = 0;
    let prevWord = false;

    // Module-level bindings are hoisted to locals and constants written as literals: in this loop
    // every module-scope access costs a context load + TDZ hole check (measured ~40% slower).
    const NORM = ASCII_NORM;
    const LEET = ASCII_LEET;
    for (let i = 0; i < len; i++) {
      const c = src[i];
      const lo = NORM[c];
      const cp = LEET[c];
      if (lo !== 0) {
        if (c >= 97) letters++;
        else if (c >= 65) {
          upper++;
          letters++;
        }
      } else if (cp !== 0) flags |= 4 /* F_SYMBOL */;
      else if (c === 46) {
        if (prevWord && i + 1 < len && NORM[src[i + 1]] !== 0) flags |= 2 /* F_LINK */;
      } else if (c === 58 && i + 2 < len && src[i + 1] === 47 && src[i + 2] === 47) flags |= 2 /* F_LINK */;
      else if (c === 8 || c === 127) this.bidi = true; // deletion control: see appendDisplay

      const key = lo !== 0 ? lo : c;
      if (key === prevRaw) {
        if (++run > maxRun) maxRun = run;
      } else {
        prevRaw = key;
        run = 1;
      }

      if (lo !== 0) {
        norm[n++] = lo;
        h = Math.imul(h ^ lo, 0x01000193);
        prevWord = true;
      } else {
        if (n > 0 && norm[n - 1] !== 32) {
          norm[n++] = 32;
          hSpace = h;
          h = Math.imul(h ^ 32, 0x01000193);
        }
        prevWord = false;
      }

      if (cp !== 0) {
        if (m === 0 || compact[m - 1] !== cp) {
          compact[m] = cp;
          runs[m] = 1;
          edges[m] = inTok ? 0x11 : 0x10;
          cflags[m++] = inTok ? 0 : 1 /* C_START */;
        } else {
          if (runs[m - 1] !== 255) runs[m - 1]++;
          edges[m - 1] = countEdges(edges[m - 1], inTok && (cflags[m - 1] & 1) === 0);
          if (!inTok) cflags[m - 1] |= 1;
        }
        inTok = true;
      } else if (inTok) {
        cflags[m - 1] |= 2 /* C_END */;
        edges[m - 1] &= 0x0f;
        inTok = false;
      }
    }
    if (inTok) (cflags[m - 1] |= 2 /* C_END */), (edges[m - 1] &= 0x0f);
    if (n > 0 && norm[n - 1] === 32) {
      n--;
      h = hSpace;
    }
    this.h = h & 0x3fffffff;
    this.normLen = n;
    this.compactLen = m;
    this.asciiUnits = n + m;
    this.flags = flags;
    this.maxRun = maxRun;
    this.letters = letters;
    this.upper = upper;
  }

  /**
   * Unicode path, one fused pass: each source code unit is folded through FOLD (0..n output
   * units) and every output unit goes straight through the same emission logic as scanAscii.
   * Fused rather than fold-then-scan: a separate units buffer cost an extra pass and lost to
   * V8's native NFKD quick-check on already-normalized scripts (measured), so there is exactly
   * one loop over the text. Flags, letters, caps and runs are tracked on the way.
   */
  private scanString(src: string): void {
    const norm = this.norm;
    const compact = this.compact;
    const cflags = this.compactFlags;
    const runs = this.compactRuns;
    const edges = this.compactEdges;
    const NORM = ASCII_NORM;
    const LEET = ASCII_LEET;
    const F = FOLD;
    const cap = norm.length - 24; // headroom for the longest expansion (18 units)
    let inTok = false;
    let n = 0;
    let h = 0x811c9dc5;
    let hSpace = h;
    let m = 0;
    let flags = 0;
    let letters = 0;
    let upper = 0;
    let prevWord = false;
    let maxRun = 0;
    let run = 0;
    let prevKey = -1;
    let asciiUnits = 0;
    let pendingDot = false; // '.' seen right after a word char; becomes a link hint if a word char follows
    let pendingColon = 0; // progress through "://"
    // Weird-shape tracking (UTS #39 s5 mixed-script per word, styled letters, zalgo stacks).
    const SC = SCRIPT;
    const counts = this.scriptCounts; // all zero here: the end of every scan clears what it used
    let scripts = 0;
    let tokMask = 0; // latin / cyrillic / greek bits seen in the current word
    let mixed = false;
    let styled = 0;
    let wide = 0; // styled letters that are fullwidth ASCII (U+FF01-FF5E)
    let markRun = 0;
    let zalgo = false;
    let parenAt = -1 - KAOMOJI_SPAN; // index of the open bracket still open, if any
    let bidi = false;
    // Origin tracking (runTracked only): one predictable branch per output unit on this path.
    const T = this.tracking;
    const nF = this.normFrom!, nT = this.normTo!, cF = this.compactFrom!, cT = this.compactTo!;
    let cX = -1; // compact unit whose run crossed a word boundary (tracking only)

    let i = 0;
    for (; i < src.length && n < cap && m < cap; i++) {
      const cs = i; // first source unit of this code point (i moves past a low surrogate below)
      const c = src.charCodeAt(i);
      if (c === 0x28 || c === 0xff08) parenAt = i;
      else if (c === 0x29 || c === 0xff09) parenAt = -1 - KAOMOJI_SPAN;
      // Resolve this source unit to output units: `u` is the first, `rem` how many, `at` the
      // EXP cursor for expansions.
      let u: number;
      let rem = 1;
      let at = -1;
      let key: number;
      let sc = 0;
      if (c < 128) {
        u = c;
        key = NORM[c] || c;
        if ((c | 32) >= 97 && (c | 32) <= 122) sc = 1;
        else if (c === 8 || c === 127) bidi = true; // deletion control: see appendDisplay
      } else {
        flags |= 1 /* F_NON_ASCII */;
        if (c >= 0xd800 && c <= 0xdfff) {
          const d = src.charCodeAt(i + 1);
          if (c <= 0xdbff && d >= 0xdc00 && d <= 0xdfff) {
            const cp = ((c - 0xd800) << 10) + (d - 0xdc00) + 0x10000;
            i++;
            if (cp < 0x20000) {
              const v = PLANE1[cp - 0x10000];
              sc = SCRIPT1[cp - 0x10000];
              if (v >= 4) {
                u = v - 4;
                key = u < 128 ? NORM[u] || u : u;
              } else if (v === 1) {
                u = 32;
                key = cp;
              } else if (v === 2) {
                flags |= 8 /* F_INVISIBLE */;
                if (T) {
                  if (n > 0 && nT[n - 1] === cs) nT[n - 1] = i + 1;
                  if (m > 0 && cT[m - 1] === cs) cT[m - 1] = i + 1;
                }
                continue;
              } else if (v === 3) {
                if (++markRun >= 3) zalgo = true;
                if (T) {
                  if (n > 0 && nT[n - 1] === cs) nT[n - 1] = i + 1;
                  if (m > 0 && cT[m - 1] === cs) cT[m - 1] = i + 1;
                }
                continue;
              } else {
                at = -v - 1;
                rem = EXP[at];
                u = EXP[at + 1];
                key = cp;
              }
            } else if (cp >= 0xe0000 && cp <= 0xe0fff) {
              flags |= 8 /* F_INVISIBLE: tags, variation selectors supplement */;
              if (T) {
                if (n > 0 && nT[n - 1] === cs) nT[n - 1] = i + 1;
                if (m > 0 && cT[m - 1] === cs) cT[m - 1] = i + 1;
              }
              continue;
            } else {
              u = 32; // planes 2+: CJK extensions and the like have no 16-bit unit; separator
              key = cp;
              if (cp < 0x40000) sc = 9; // planes 2-3 are Han
            }
          } else {
            u = 32; // lone surrogate: invalid UTF-16, treat as a separator
            key = c;
          }
        } else {
          const v = F[c];
          sc = SC[c];
          if (v >= 4) {
            u = v - 4;
            key = u < 128 ? NORM[u] || u : u;
          } else if (v === 1) {
            u = 32;
            key = c;
          } else if (v === 2) {
            flags |= 8 /* F_INVISIBLE */;
            if (isBidiControl(c)) bidi = true;
            if (T) {
              if (n > 0 && nT[n - 1] === cs) nT[n - 1] = i + 1;
              if (m > 0 && cT[m - 1] === cs) cT[m - 1] = i + 1;
            }
            continue; // invisible: not even a separator, so "fr\u200Bee" -> "free"
          } else if (v === 3) {
            if (++markRun >= 3) zalgo = true; // zalgo: marks stacked on one character
            if (T) {
              if (n > 0 && nT[n - 1] === cs) nT[n - 1] = i + 1;
              if (m > 0 && cT[m - 1] === cs) cT[m - 1] = i + 1;
            }
            continue; // combining mark
          } else {
            at = -v - 1;
            rem = EXP[at];
            u = EXP[at + 1];
            key = c;
          }
        }
      }

      markRun = 0;
      if (sc !== 0) {
        const b = sc & 31;
        scripts |= 1 << b;
        counts[b]++;
        // A run of one styled character (ｗｗｗｗ = "lol", ８８８ = clapping) spells nothing; count
        // it once.
        if (sc & 32 && key !== prevKey) {
          styled++;
          if (c >= 0xff01 && c <= 0xff5e) wide++;
        }
        if ((WORD_SCRIPTS >> b) & 1 && i - parenAt > KAOMOJI_SPAN) tokMask |= 1 << b;
      }

      if (key === prevKey) {
        if (++run > maxRun) maxRun = run;
      } else {
        prevKey = key;
        run = 1;
        if (maxRun === 0) maxRun = 1;
      }

      for (let j = 0; ; ) {
        // ---- emit one output unit `u` (same logic as scanAscii) ----
        let lo: number;
        let cp: number;
        if (u < 128) {
          lo = NORM[u];
          cp = LEET[u];
          if (lo !== 0) {
            if (u >= 97) letters++;
            else if (u >= 65) {
              upper++;
              letters++;
            }
            if (pendingDot) flags |= 2 /* F_LINK */;
          } else if (cp !== 0) flags |= 4 /* F_SYMBOL */;
          if ((lo | cp) !== 0) asciiUnits++;
          if (u === 58) pendingColon = 1;
          else if (u === 47 && pendingColon > 0) {
            if (++pendingColon === 3) flags |= 2 /* F_LINK */;
          } else pendingColon = 0;
          pendingDot = u === 46 && prevWord;
        } else {
          lo = u;
          cp = u;
          letters++;
          pendingDot = false;
          pendingColon = 0;
        }

        if (lo !== 0) {
          if (T) (nF[n] = cs), (nT[n] = i + 1);
          norm[n++] = lo;
          h = Math.imul(h ^ lo, 0x01000193);
          prevWord = true;
        } else {
          if (n > 0 && norm[n - 1] !== 32) {
            if (T) (nF[n] = cs), (nT[n] = cs);
            norm[n++] = 32;
            hSpace = h;
            h = Math.imul(h ^ 32, 0x01000193);
          }
          prevWord = false;
          // End of a word: two alphabets inside one word = mixed script.
          if ((tokMask & (tokMask - 1)) !== 0) mixed = true;
          tokMask = 0;
        }

        if (cp !== 0) {
          if (m === 0 || compact[m - 1] !== cp) {
            if (T) (cF[m] = cs), (cT[m] = i + 1);
            compact[m] = cp;
            runs[m] = 1;
            edges[m] = inTok ? 0x11 : 0x10;
            cflags[m++] = inTok ? 0 : 1 /* C_START */;
          } else {
            if (runs[m - 1] !== 255) runs[m - 1]++;
            edges[m - 1] = countEdges(edges[m - 1], inTok && (cflags[m - 1] & 1) === 0);
            if (!inTok) cflags[m - 1] |= 1;
            // A collapsed run. Within one word the unit grows to cover this character. A run that
            // crosses words ("a.b badword") keeps two ends instead: compactTo stays at the end of
            // the first word's part, compactFrom moves to the start of the last word's part, so a
            // match starting or ending on this unit never spills into the neighbouring word.
            if (T) {
              if (!inTok) (cF[m - 1] = cs), (cX = m - 1);
              else if (cX !== m - 1) cT[m - 1] = i + 1;
            }
          }
          inTok = true;
        } else if (inTok) {
          cflags[m - 1] |= 2 /* C_END */;
          edges[m - 1] &= 0x0f;
          inTok = false;
        }
        // ---- next unit of an expansion ----
        if (++j === rem) break;
        u = EXP[at + 1 + j];
      }
    }
    if (inTok) (cflags[m - 1] |= 2 /* C_END */), (edges[m - 1] &= 0x0f);
    if (n > 0 && norm[n - 1] === 32) {
      n--;
      h = hSpace;
    }
    this.h = h & 0x3fffffff;
    this.normLen = n;
    this.compactLen = m;
    this.asciiUnits = asciiUnits;
    this.flags = flags;
    this.capped = i < src.length;
    this.maxRun = maxRun;
    this.letters = letters;
    this.upper = upper;
    if ((tokMask & (tokMask - 1)) !== 0) mixed = true;
    this.scripts = scripts;
    // CJK keyboards type fullwidth letters and digits as ordinary text (ｗｗｗ, ８８８, ＣＭ), so next
    // to han / kana / hangul they are not a disguise and do not count as styled.
    let wideOnly = false;
    if ((scripts & ((1 << 9) | (1 << 10) | (1 << 11))) !== 0) styled -= wide;
    else if (styled >= 3 && styled - wide < 3) wideOnly = true;
    this.anomaly = (mixed ? A_MIXED_SCRIPT : 0) | (styled >= 3 && !wideOnly ? A_STYLED : 0) | (zalgo ? A_ZALGO : 0) | (wideOnly ? A_WIDE : 0);
    let fb = 0;
    let fc = 0;
    // Buckets 2-14 that this text used, lowest first (ties go to the lower bucket), each cleared
    // after reading so the next scan starts from zero without a fill (measured: the fill call was
    // the most expensive line of this function on short chat).
    for (let rest = scripts & 0x7ffc; rest !== 0; rest &= rest - 1) {
      const b = 31 - Math.clz32(rest & -rest);
      if (counts[b] > fc) (fb = b), (fc = counts[b]);
      counts[b] = 0;
    }
    counts[0] = 0;
    counts[1] = 0;
    counts[15] = 0;
    this.foreignScript = fb;
    this.foreignLetters = fc;
    this.bidi = bidi;
  }

  /**
   * Bidi controls can make what viewers see differ from the stored text: "\u202edrowdab"
   * DISPLAYS as "badword". Folding for matching means matching what is displayed, so when the
   * display order differs it is appended to both surfaces after a barrier unit (10) that no
   * pattern contains, so nothing can match across the seam. Shape stats (letters, caps, scripts,
   * anomalies) stay those of the stored text. Only messages with a bidi control pay for this.
   */
  private appendDisplay(src: string): void {
    const shown = displayOrder(src);
    if (shown === null) return;
    const norm = this.norm;
    const compact = this.compact;
    const cf = this.compactFlags;
    const n1 = this.normLen;
    const m1 = this.compactLen;
    const L = norm.length;
    if (this.scratch === null) this.scratch = new Uint16Array(L * 5);
    const sc = this.scratch;
    sc.set(norm.subarray(0, n1), 0);
    sc.set(compact.subarray(0, m1), L);
    sc.set(cf.subarray(0, m1), 2 * L);
    sc.set(this.compactRuns.subarray(0, m1), 3 * L);
    sc.set(this.compactEdges.subarray(0, m1), 4 * L);
    const { flags, maxRun, letters, upper, scripts, anomaly, foreignScript, foreignLetters, capped, asciiUnits } = this;
    this.scanString(shown);
    this.asciiUnits += asciiUnits; // both orders are on the surfaces now
    Object.assign(this, { flags, maxRun, letters, upper, scripts, anomaly, foreignScript, foreignLetters });
    const nOff = n1 > 0 && this.normLen > 0 ? n1 + 3 : n1;
    const mOff = m1 > 0 && this.compactLen > 0 ? m1 + 1 : m1;
    const n2 = Math.min(this.normLen, L - nOff);
    const m2 = Math.min(this.compactLen, compact.length - mOff);
    this.capped = capped || this.capped || n2 < this.normLen || m2 < this.compactLen;
    // Shift the display surfaces right, then put the stored-order surfaces and the barrier first.
    norm.copyWithin(nOff, 0, n2);
    compact.copyWithin(mOff, 0, m2);
    cf.copyWithin(mOff, 0, m2);
    this.compactRuns.copyWithin(mOff, 0, m2);
    this.compactEdges.copyWithin(mOff, 0, m2);
    norm.set(sc.subarray(0, n1), 0);
    compact.set(sc.subarray(L, L + m1), 0);
    cf.set(sc.subarray(2 * L, 2 * L + m1), 0);
    this.compactRuns.set(sc.subarray(3 * L, 3 * L + m1), 0);
    this.compactEdges.set(sc.subarray(4 * L, 4 * L + m1), 0);
    if (nOff > n1) (norm[n1] = 32), (norm[n1 + 1] = 10), (norm[n1 + 2] = 32), (this.displayAt = nOff);
    if (mOff > m1) (compact[m1] = 10), (cf[m1] = 3 /* C_START | C_END */), (this.compactRuns[m1] = 1), (this.compactEdges[m1] = 0);
    this.normLen = nOff + n2;
    this.compactLen = mOff + m2;
    let h = 0x811c9dc5;
    for (let i = 0; i < this.normLen; i++) h = Math.imul(h ^ norm[i], 0x01000193);
    this.h = h & 0x3fffffff;
  }

  normString(): string {
    return decode(this.norm, this.normLen);
  }

  compactString(): string {
    return decode(this.compact, this.compactLen);
  }

  /** FNV-1a over the normalized surface (computed during the scan), folded to 30 bits so it stays a V8 small integer (fast Map key). */
  hash(): number {
    return this.h;
  }
}

function decode(buf: Uint16Array, len: number): string {
  let s = "";
  for (let i = 0; i < len; i += 4096) {
    s += String.fromCharCode.apply(null, buf.subarray(i, Math.min(len, i + 4096)) as unknown as number[]);
  }
  return s;
}
