import { AhoCorasick } from "./aho.js";
import { Behavior, ClockMap, SIG_RAID, SIG_RATE, SIG_REPEAT, SIG_UNUSUAL_SCRIPT } from "./behavior.js";
import { scanDomains, VIA_EXACT, VIA_FOLDED } from "./domains.js";
import { TABLES_SHA256, UNICODE_VERSION } from "./unicode-tables.js";
import { CompiledRegex } from "./regex.js";
import {
  describeFeatures, FEAT_CAPS, FEAT_NON_ASCII, FEAT_CHAR_RUN, FEAT_EMPTY, FEAT_LONG, FEAT_OBFUSCATED, FEAT_PHRASE_HIT,
  FEAT_MIXED_SCRIPT, FEAT_RATE, FEAT_REGEX_RAN, FEAT_STYLED, FEAT_TRUNCATED, FEAT_TRUSTED, FEAT_UNKNOWN_LINK, FEAT_ZALGO,
} from "./features.js";
import { A_ART, A_MIXED_SCRIPT, A_STYLED, A_WIDE, A_ZALGO, C_END, C_START, compactRunsAgree, ENCODE_MIN, F_LINK, Normalizer, SPACE } from "./normalize.js";
import type { AnomalyAction, CastConfig, ChatMessage, Form, RateConfig, RepeatConfig, CheckResult, ExplainMatch, ExplainResult, LadderStep, Rule, Severity, ShapeRule, Verdict } from "./types.js";
import { asciiLower, ConfigError, validateConfig, validateRules } from "./validate.js";
import { defaultRules } from "./defaults.js";
import { maskText, type MaskOptions } from "./mask.js";

// Allow rules suppress the rules they name instead of subtracting points (explicit overrides).
const DEFAULT_SCORE: Record<Severity, number> = { log: 0, allow: 0, escalate: 40, block: 100 };
const FLOOR_NONE = 0;
const FLOOR_ESCALATE = 1;
const FLOOR_BLOCK = 2;
/** Shortest pattern (in surface units) an `embedded` option applies to: shorter terms hide inside ordinary words. */
const EMBED_MIN = 6;
/** Compact patterns up to this many units must keep their letter runs (see onCompact). */
const RUNS_MAX = 5;
/** Longer texts are almost never repeated verbatim; caching them would only cost memory. */
const CACHE_MAX_KEY = 256;
const DOOR_MASK = (1 << 16) - 1;
const EMPTY: string[] = [];
const DEFAULT_RATE: RateConfig = { burst: 8, perSecond: 1, score: 40, cooldownMs: 10_000 };
const DEFAULT_REPEAT: RepeatConfig = { userMax: 3, channelMax: 20, raidShare: 0.05, newUserMessages: 3, windowMs: 30_000, score: 45, raidScore: 40 };

interface CRule {
  id: string;
  severity: Severity;
  score: number;
  /** Allow rules: indices of the rules this one may suppress. Empty for everything else (and for allow-listed domains, which only cancel the unknown-link penalty). */
  targets: number[];
  /** For a compactSeverity shadow rule: index of the rule it shadows (it yields if that one fired). -1 otherwise. */
  shadowOf: number;
  /** Block rules (and their shadows) this rule demotes to escalate when both fire. */
  demotes: number[];
}

interface PatternMeta {
  rule: number;
  wholeWord: boolean;
  /** Index into Compiled.regexes when this pattern is a regex trigger rather than a rule hit. */
  gate: number;
  /** Shadow rule ("<id>@embedded") to fire when a whole-word check fails, i.e. the term sits inside a longer token. -1 = none. */
  embed: number;
  /** Compact patterns: source letters per unit (Normalizer.compactRuns of the pattern). null elsewhere. */
  runs?: Uint8Array;
}

/** Content verdict for a text. Pure function of the text, so it is cacheable. */
interface Content {
  score: number;
  floor: number;
  unknownLink: boolean;
  /** Any link at all, trusted domains included (for blockLinks). */
  anyLink: boolean;
  reasons: string[];
  hash: number;
  normLen: number;
  /** Content-level feature bits (FEAT_* up to FEAT_REGEX_RAN). */
  features: number;
  /** Script info for the channel profile (pure function of the text, so cacheable). */
  scripts: number;
  foreignScript: number;
  foreignLetters: number;
  /** Styled only by fullwidth ASCII (A_WIDE) with styled = escalate: escalates unless the
   *  channel is mostly CJK. Decided per message, so the cached content stays text-only. */
  wideStyled: boolean;
}

/** Explain-mode recorder. null on the normal paths, so tracing costs one null check per match. */
interface Trace {
  matches: ExplainMatch[];
  regex: { rule: string; ran: boolean; why: string }[];
  rawHits: number;
}

/** Everything built from the rule set. Immutable; swapped atomically on reload. */
class Compiled {
  readonly rules: CRule[] = [];
  readonly normAc: AhoCorasick | null;
  readonly normMeta: PatternMeta[] = [];
  readonly compactAc: AhoCorasick | null;
  readonly compactMeta: PatternMeta[] = [];
  readonly regexes: { rule: number; re: CompiledRegex; gate: "auto" | "always" | "warm" | "digits"; literals: string[]; minDigits: number }[] = [];
  /** Largest / smallest minDigits of any "digits"-gated regex (0 = none): the digit count stops at max. */
  maxDigits = 0;
  minDigits = 0;
  /**
   * Early exit for the normalized scan: the shortest phrase pattern, or for a regex gate literal the
   * regex's shortest match (a 3-char literal "bc1" of a 28-char pattern must not make every 3-char
   * message scan the DFA). A shorter surface can fire nothing, so skipping the scan is sound.
   */
  normMin = Infinity;
  /** Shortest surface on which any digits-gated regex could match (max of its minDigits and match length). */
  digitLen = 0;
  /** Smallest maxPhraseRepeats of any shape rule: phraseRepeats() only needs to find more than this. */
  minPhraseRepeats = Infinity;
  /** Smallest maxRepeatedRun / maxCapsRatio / maxLength of any shape rule (Infinity: none). */
  minShapeRun = Infinity;
  minShapeCaps = Infinity;
  minShapeLength = Infinity;
  /** Regexes gated "always" or "warm": the regex tier can't be skipped on gate evidence alone. */
  ungated = 0;
  readonly domains = new Map<string, number>();
  readonly shapes: { rule: number; r: ShapeRule }[] = [];
  private readonly extra: CRule[] = [];

  constructor(rules: Rule[], normalizer: Normalizer, maxAutomatonBytes: number) {
    const ids = new Set<string>();
    const normPats: Uint16Array[] = [];
    const compactPats: Uint16Array[] = [];

    for (const r of rules) {
      if (ids.has(r.id)) throw new Error(`castmod: duplicate rule id "${r.id}"`);
      ids.add(r.id);
      const idx = this.rules.length;
      this.rules.push({ id: r.id, severity: r.severity, score: r.severity === "allow" ? 0 : r.score ?? DEFAULT_SCORE[r.severity], targets: [], shadowOf: -1, demotes: [] });

      switch (r.kind) {
        case "phrase": {
          const forms = r.forms ?? ["normalized"];
          // compactSeverity: compact-only hits go to a shadow rule "<id>@compact" with its own
          // severity; if the normalized form also matched, the real rule wins and the shadow yields.
          const shadow = (suffix: string, severity: "escalate" | "block"): number => {
            if (severity !== "escalate" && severity !== "block")
              throw new ConfigError(`rule "${r.id}": ${suffix} must be "escalate" or "block" (got ${JSON.stringify(severity)}). Use "escalate" unless you have checked the false positives: see docs/EVASION.md`);
            this.extra.push({ id: `${r.id}@${suffix}`, severity, score: r.score ?? DEFAULT_SCORE[severity], targets: [], shadowOf: idx, demotes: [] });
            return this.extra.length - 1 + rules.length;
          };
          let compactRule = idx;
          if (r.compactSeverity !== undefined && r.compactSeverity !== r.severity) compactRule = shadow("compact", r.compactSeverity);
          // embedded / reversed (docs/EVASION.md): opt-in shadow rules, usually "escalate". Both ride
          // the same automaton pass: embedded hits are the ones the whole-word check already
          // rejects, reversed spellings are extra patterns.
          const wholeWord = r.wholeWord ?? true;
          if (r.embedded !== undefined && !wholeWord)
            throw new ConfigError(`rule "${r.id}": embedded has no effect with wholeWord: false, because every match is already allowed inside longer words. Remove one of the two.`);
          const embed = r.embedded !== undefined ? shadow("embedded", r.embedded) : -1;
          let embedUsed = false;
          const rev = r.reversed !== undefined ? shadow("reversed", r.reversed) : -1;
          const forward = new Set<string>();
          const reversed: [Uint16Array, Form][] = [];
          const reversedRuns: (Uint8Array | undefined)[] = [];
          for (const p of r.patterns) {
            // A bidi or deletion control in a pattern would compile both display orders into it.
            if (/[\u0008\u007f\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/.test(p))
              throw new ConfigError(`rule "${r.id}": pattern ${JSON.stringify(p)} contains a bidi or deletion control character. Write the term as it should read; castmod already matches the displayed order of messages.`);
            normalizer.run(p);
            if (forms.includes("normalized")) {
              if (normalizer.normLen === 0) throw new Error(`castmod: rule "${r.id}" pattern "${p}" is empty after normalization`);
              const pat = normalizer.norm.slice(0, normalizer.normLen);
              normPats.push(pat);
              this.normMeta.push({ rule: idx, wholeWord, gate: -1, embed: pat.length >= EMBED_MIN ? embed : -1 });
              if (pat.length >= EMBED_MIN) embedUsed = true;
              forward.add(`n${pat.join()}`);
              if (rev !== -1) reversed.push([pat.slice().reverse(), "normalized"]);
              if (pat.length < this.normMin) this.normMin = pat.length;
            }
            // Under 3 compact units a pattern would match inside ordinary words once separators are
            // gone, so it is matched on the normalized surface only (public lists have a few such
            // entries; refusing the whole list for them made lists hard to load). Only a rule that
            // has no normalized form left to fall back on is an error.
            if (forms.includes("compact") && normalizer.compactLen < 3 && !forms.includes("normalized"))
              throw new ConfigError(`rule "${r.id}": pattern ${JSON.stringify(p)} is too short for the compact form (under 3 letters after folding). Add "normalized" to forms, so it is matched as a whole word.`);
            if (forms.includes("compact") && normalizer.compactLen >= 3) {
              const pat = normalizer.compact.slice(0, normalizer.compactLen);
              compactPats.push(pat);
              // Short patterns only: there a doubled letter makes a different everyday word ("coot" vs
              // "cot"); in a long term it is a typo or a disguise and should still match.
              const runs = pat.length <= RUNS_MAX ? normalizer.compactRuns.slice(0, normalizer.compactLen) : undefined;
              this.compactMeta.push({ rule: compactRule, wholeWord, gate: -1, embed: pat.length >= EMBED_MIN ? embed : -1, runs });
              if (rev !== -1) reversedRuns.push(runs?.slice().reverse());
              if (pat.length >= EMBED_MIN) embedUsed = true;
              forward.add(`c${pat.join()}`);
              if (rev !== -1) reversed.push([pat.slice().reverse(), "compact"]);
            }
          }
          if (embed !== -1 && !embedUsed)
            throw new ConfigError(`rule "${r.id}": embedded only applies to patterns of ${EMBED_MIN}+ characters (after normalization), and none of this rule's patterns is that long. Short terms hide inside ordinary words (the "Scunthorpe" problem), so castmod won't look for them there. Remove embedded from this rule.`);
          // A reversed spelling that is itself one of the rule's patterns (a palindrome) adds nothing.
          let ri = 0;
          for (const [pat, form] of reversed) {
            const runs = form === "compact" ? reversedRuns[ri++] : undefined;
            if (forward.has(`${form === "normalized" ? "n" : "c"}${pat.join()}`)) continue;
            (form === "normalized" ? normPats : compactPats).push(pat);
            (form === "normalized" ? this.normMeta : this.compactMeta).push({ rule: rev, wholeWord, gate: -1, embed: -1, runs });
          }
          break;
        }
        case "regex": {
          const g = this.regexes.length;
          const re = new CompiledRegex(r.pattern);
          const gate = r.gate ?? "auto";
          // Gate literals go into the normalized automaton as substring patterns. A literal that
          // is not stable under normalization can never occur on the normalized surface, so its
          // branch can never match: dropping it keeps the gate sound.
          const literals: string[] = [];
          if (gate === "auto") {
            for (const lit of re.literals!) {
              // Wrapped in sentinels so edge spaces ("dm me for ") count as stable.
              normalizer.run(`x${lit}x`);
              if (normalizer.normString() !== `x${lit}x`) continue;
              literals.push(lit);
              normPats.push(Uint16Array.from(lit, (ch) => ch.charCodeAt(0)));
              this.normMeta.push({ rule: idx, wholeWord: false, gate: g, embed: -1 });
              const need = Math.max(lit.length, re.minLength);
              if (need < this.normMin) this.normMin = need;
            }
            if (literals.length === 0) throw new Error(`castmod config: rule "${r.id}": /${r.pattern}/ can never match the normalized surface (lowercase words separated by single spaces)`);
          }
          const minDigits = gate === "digits" ? r.minDigits! : 0;
          if (minDigits > this.maxDigits) this.maxDigits = minDigits;
          if (minDigits > 0 && (this.minDigits === 0 || minDigits < this.minDigits)) this.minDigits = minDigits;
          const len = Math.max(minDigits, re.minLength);
          if (minDigits > 0 && (this.digitLen === 0 || len < this.digitLen)) this.digitLen = len;
          if (gate === "always" || gate === "warm") this.ungated++;
          this.regexes.push({ rule: idx, re, gate, literals, minDigits });
          break;
        }
        case "domain":
          for (const d of r.domains) this.domains.set(asciiLower(d).replace(/^\.+/, ""), idx);
          break;
        case "shape":
          this.shapes.push({ rule: idx, r });
          if (r.maxPhraseRepeats !== undefined && r.maxPhraseRepeats < this.minPhraseRepeats) this.minPhraseRepeats = r.maxPhraseRepeats;
          if (r.maxRepeatedRun !== undefined && r.maxRepeatedRun < this.minShapeRun) this.minShapeRun = r.maxRepeatedRun;
          if (r.maxCapsRatio !== undefined && r.maxCapsRatio < this.minShapeCaps) this.minShapeCaps = r.maxCapsRatio;
          if (r.maxLength !== undefined && r.maxLength < this.minShapeLength) this.minShapeLength = r.maxLength;
          break;
      }
    }
    // Shadow rules live after the declared ones, so rule indices of declared rules stay stable.
    for (const x of this.extra) this.rules.push(x);
    // Resolve allow-rule overrides to rule indices. Naming a rule also covers its compact shadow
    // ("<id>@compact"). Wildcards never cover block rules (shadow or not).
    rules.forEach((r, i) => {
      if (r.severity !== "allow" || !r.overrides) return;
      const t = new Set<number>();
      for (const o of r.overrides) {
        this.rules.forEach((x, j) => {
          if (x.severity === "allow") return;
          const base = x.shadowOf === -1 ? x.id : this.rules[x.shadowOf].id;
          const exact = base === o;
          const wild = o === "*" || (o.endsWith(".*") && base.startsWith(o.slice(0, -1)));
          if (exact || (wild && x.severity !== "block")) t.add(j);
        });
      }
      this.rules[i].targets = [...t].sort((a, b) => a - b);
    });
    // Demotions: exact ids only; naming a rule also covers its block-severity compact shadow.
    rules.forEach((r, i) => {
      if (!r.demotes) return;
      const t: number[] = [];
      this.rules.forEach((x, j) => {
        const base = x.shadowOf === -1 ? x.id : this.rules[x.shadowOf].id;
        if (x.severity === "block" && r.demotes!.includes(base)) t.push(j);
      });
      this.rules[i].demotes = t;
    });
    this.normAc = normPats.length ? new AhoCorasick(normPats, maxAutomatonBytes) : null;
    this.compactAc = compactPats.length ? new AhoCorasick(compactPats, maxAutomatonBytes) : null;
  }
}

/**
 * Phrase walls ("SKOOMASKOOMASKOOMA...", "HI YOUTUBE HI YOUTUBE ..."): the normalized surface is
 * whole repetitions of one unit. Units shorter than 3 are laughter or char floods ("草草草",
 * "hahaha"), which shape.char_flood already covers, so they count as 0. Surfaces under 40 units
 * are not checked. Thresholds measured on the Sensai replay (docs/POLICY.md).
 */
const PHRASE_MIN_SURFACE = 40;
const PHRASE_MIN_UNIT = 3;
let failBuf = new Int32Array(0);

/**
 * Whole repetitions of buf[0..n)'s smallest period (KMP failure function, O(n)); 0 if the unit is
 * < 3 or there are fewer than minReps. Early exit (sound): if the whole surface has a period
 * p <= maxP, every prefix longer than p has it too, so f[i] >= i + 1 - maxP from i = maxP on; the
 * first prefix that falls short proves there is no such period. Ordinary text stops near n / minReps.
 */
function phraseRepeats(buf: Uint16Array, n: number, minReps: number): number {
  if (failBuf.length < n) failBuf = new Int32Array(Math.max(n, 1024));
  const f = failBuf;
  const maxP = Math.floor((n + 1) / minReps);
  if (maxP < PHRASE_MIN_UNIT) return 0;
  f[0] = 0;
  let k = 0;
  for (let i = 1; i < n; i++) {
    while (k > 0 && buf[i] !== buf[k]) k = f[k - 1];
    if (buf[i] === buf[k]) k++;
    f[i] = k;
    if (i >= maxP && k < i + 1 - maxP) return 0;
  }
  const p = n - f[n - 1];
  // +1: the last copy usually lacks its trailing separator ("hi youtube hi youtube").
  return p < PHRASE_MIN_UNIT ? 0 : Math.floor((n + 1) / p);
}

/** ASCII digits in buf[0..n), counting stops at cap (the largest minDigits any rule needs). */
function countDigits(buf: Uint16Array, n: number, cap: number): number {
  if (n < cap) cap = n;
  let k = 0;
  for (let i = 0; i < n && k < cap; i++) if (buf[i] - 48 >>> 0 < 10) k++;
  return k;
}

function decodeSpan(buf: Uint16Array, start: number, end: number): string {
  return String.fromCharCode.apply(null, buf.subarray(start, end) as unknown as number[]);
}

/**
 * The moderation engine. One instance per process (or per worker thread).
 * Not re-entrant: check() is synchronous and uses shared scratch buffers.
 *
 * Determinism: for a fixed config, the output of check() is a pure function of the sequence of
 * messages it has seen, provided each message has a timestamp or a clock is injected. Caching,
 * cache eviction and doorkeeper admission never change a result, only how fast it is computed.
 */
export class Cast {
  private c!: Compiled;
  private readonly normalizer: Normalizer;
  private readonly maxInput: number;
  private readonly cache: ClockMap<string, Content> | null;
  private readonly door = new Int32Array(DOOR_MASK + 1).fill(-1);
  /** null when both rate and repeat are disabled. */
  readonly behavior: Behavior | null;
  private readonly escalate: number;
  private readonly block: number;
  private readonly unknownLinkScore: number;
  private readonly blockLinks: boolean;
  private readonly rateScore: number;
  private readonly repeatScore: number;
  private readonly raidScore: number;
  /** Behaviour facts castmod enforces itself (no AI can add context): bit set = force block. */
  private readonly throttleMask: number;
  private readonly clock: () => number;
  private readonly overlongEscalate: boolean;
  private readonly maxAutomatonBytes: number;
  private readonly channelScope: boolean;
  private readonly anomaly: { mixedScript: AnomalyAction; styled: AnomalyAction; zalgo: AnomalyAction; unusualScript: AnomalyAction };
  private readonly semantic: object;

  // Per-check scratch. Rules fire at most once per message: stamp[rule] === epoch means fired.
  private stamp = new Uint32Array(0);
  private normStamp = new Uint32Array(0);
  private compactStamp = new Uint32Array(0);
  private gateStamp = new Uint32Array(0);
  private suppressStamp = new Uint32Array(0);
  private demoteStamp = new Uint32Array(0);
  private epoch = 0;
  /** Auto-gate literals found in the current message (0 = no auto-gated regex can run). */
  private gateHits = 0;
  private fired: number[] = [];
  private trace: Trace | null = null;

  // Match callbacks, created once (no per-message closure allocation).
  private readonly onNorm = (id: number, end: number): void => {
    const m = this.c.normMeta[id];
    // Already matched on this surface: nothing new to learn (bounds callbacks for nested
    // patterns like x, xx, xxx on "xxxx..." to one accepted hit per rule per surface).
    if (m.gate === -1 && this.normStamp[m.rule] === this.epoch && this.trace === null) return;
    const start = end - this.c.normAc!.patternLen[id];
    let ok = true;
    if (m.wholeWord) {
      const buf = this.normalizer.norm;
      ok = (start === 0 || buf[start - 1] === SPACE) && (end === this.normalizer.normLen || buf[end] === SPACE);
    }
    if (this.trace !== null) this.traceHit("normalized", m, start, end, ok);
    if (!ok) {
      if (m.embed !== -1) this.fire(m.embed);
      return;
    }
    if (m.gate !== -1) {
      this.gateStamp[m.gate] = this.epoch;
      this.gateHits++;
      return;
    }
    this.normStamp[m.rule] = this.epoch;
    this.fire(m.rule);
  };
  private readonly onCompact = (id: number, end: number): void => {
    const m = this.c.compactMeta[id];
    if (this.compactStamp[m.rule] === this.epoch && this.trace === null) return;
    const start = end - this.c.compactAc!.patternLen[id];
    const cf = this.normalizer.compactFlags;
    const ok = !m.wholeWord || ((cf[start] & C_START) !== 0 && (cf[end - 1] & C_END) !== 0);
    // Letter runs must agree, unless the text stretches a letter (3+): "coot" is not "cot".
    const runsOk = !ok || compactRunsAgree(m.runs, this.normalizer, start);
    if (this.trace !== null) this.traceHit("compact", m, start, end, ok && runsOk, ok && !runsOk ? "rejected: a doubled or single letter differs from the pattern (\"coot\" is not \"cot\"); stretch a letter 3+ times to count" : undefined);
    if (!ok) {
      if (m.embed !== -1) this.fire(m.embed);
      return;
    }
    if (!runsOk) return;
    this.compactStamp[m.rule] = this.epoch;
    this.fire(m.rule);
  };

  /**
   * Identifies everything that can change a verdict: package version, Unicode table digest and
   * the semantic config (rules, thresholds, behaviour settings; not cache or tracking sizes).
   * Same fingerprint + same message sequence = same outputs. Put it in logs and replay headers.
   */
  fingerprint = "";

  /** Counters for metrics. Not part of any result, so they can't affect determinism. */
  readonly stats = { checks: 0, cacheHits: 0, contentScans: 0 };

  /** Last evaluation, for allocation-free fast mode. */
  lastScore = 0;
  lastFeatures = 0;

  /** Every field is optional: `new Cast()` uses defaultRules (placeholder abuse terms) and the standard preset. */
  constructor(config: Partial<CastConfig> = {}) {
    if (config !== null && typeof config === "object" && config.rules === undefined) config = { ...config, rules: defaultRules };
    validateConfig(config);
    this.maxInput = config.maxInputLength ?? 4096;
    this.overlongEscalate = (config.overlong ?? "escalate") === "escalate";
    this.maxAutomatonBytes = config.maxAutomatonBytes ?? 64 * 1048576;
    this.channelScope = config.userScope === "channel";
    this.normalizer = new Normalizer(this.maxInput);
    const cacheSize = config.cacheSize ?? 16_384;
    this.cache = cacheSize > 0 ? new ClockMap(cacheSize) : null;
    const rate = config.rate === undefined ? DEFAULT_RATE : config.rate || null;
    const repeat = config.repeat === undefined ? DEFAULT_REPEAT : config.repeat || null;
    const a = config.anomaly ?? {};
    this.anomaly = { mixedScript: a.mixedScript ?? "escalate", styled: a.styled ?? "escalate", zalgo: a.zalgo ?? "escalate", unusualScript: a.unusualScript ?? "escalate" };
    const unusual = this.anomaly.unusualScript === "off" ? null : { share: a.unusualShare ?? 0.02, minLetters: a.minForeignLetters ?? 3 };
    this.behavior = rate || repeat || unusual ? new Behavior(rate, repeat, config.maxTrackedKeys ?? 100_000, unusual) : null;
    this.rateScore = rate ? rate.score : 0;
    this.repeatScore = repeat ? repeat.score : 0;
    this.raidScore = repeat ? repeat.raidScore ?? 40 : 0;
    this.throttleMask = (rate && (rate.action ?? "block") === "block" ? SIG_RATE : 0) | (repeat && (repeat.action ?? "block") === "block" ? SIG_REPEAT : 0);
    this.escalate = config.thresholds?.escalate ?? 30;
    this.block = config.thresholds?.block ?? 80;
    this.unknownLinkScore = config.unknownLinkScore ?? this.escalate;
    this.blockLinks = config.blockLinks === true;
    this.clock = config.clock ?? Date.now;
    // Everything that can change a verdict. maxTrackedKeys is included because eviction changes
    // behaviour verdicts under memory pressure (measured: 532 ppm at 100k keys);
    // cacheSize is not, because the cache never changes a result.
    this.semantic = {
      thresholds: config.thresholds, unknownLinkScore: config.unknownLinkScore, blockLinks: config.blockLinks === true, rate: config.rate, repeat: config.repeat,
      maxInputLength: config.maxInputLength, overlong: config.overlong, anomaly: config.anomaly, maxTrackedKeys: config.maxTrackedKeys ?? 100_000, userScope: config.userScope ?? "global",
    };
    this.reload(config.rules);
  }

  /** Compile a new rule set and swap it in. Throws (keeping the old rules) if the new set is invalid. */
  reload(rules: Rule[]): void {
    validateRules(rules);
    const next = new Compiled(rules, this.normalizer, this.maxAutomatonBytes);
    this.c = next;
    const n = next.rules.length;
    this.stamp = new Uint32Array(n);
    this.normStamp = new Uint32Array(n);
    this.compactStamp = new Uint32Array(n);
    this.suppressStamp = new Uint32Array(n);
    this.demoteStamp = new Uint32Array(n);
    this.gateStamp = new Uint32Array(next.regexes.length);
    // Cached results belong to the old rules: clear them on reload.
    this.cache?.clear();
    this.fingerprint = fingerprint({ ...this.semantic, rules });
  }

  /** Normal mode: verdict, score, reason ids and feature bits. */
  check(msg: ChatMessage): CheckResult {
    const reasons: string[] = [];
    const verdict = this.evaluate(msg, reasons);
    const out: CheckResult = { verdict, score: this.lastScore, reasons, features: this.lastFeatures };
    if (msg.messageId !== undefined) out.messageId = msg.messageId;
    return out;
  }

  /** Fast mode: verdict only, no allocation. Score and features are in lastScore / lastFeatures. */
  verdictOf(msg: ChatMessage): Verdict {
    return this.evaluate(msg, null);
  }

  /**
   * A platform-announced raid (Twitch USERNOTICE msg-id=raid, a host/"raided" event...): suppress
   * raid signals in this channel for graceMs, so a friendly streamer's viewers saying hello
   * together are not punished. Deterministic as long as replays include the event.
   */
  noteRaid(channelId: string, timestamp?: number, graceMs = 60_000): void {
    const t = typeof timestamp === "number" && Number.isFinite(timestamp) ? timestamp : this.clock();
    this.behavior?.noteRaid(boundId(channelId)!, t, Number.isFinite(graceMs) ? graceMs : 60_000);
  }

  /** check() over an array, in order (exactly a loop: order matters for behaviour state). */
  checkBatch(msgs: ChatMessage[]): CheckResult[] {
    const out = new Array<CheckResult>(msgs.length);
    for (let i = 0; i < msgs.length; i++) out[i] = this.check(msgs[i]);
    return out;
  }

  /** castmod's normalized surface for a text (lowercase, folded, single spaces). Dedupe key for the AI tier. */
  surface(text: string): string {
    this.normalizer.run(text);
    return this.normalizer.normString();
  }

  /**
   * The text with every phrase or regex match replaced by opts.char, mapped back through the
   * normalizer so disguised spellings are masked where they sit. Shape, link and behaviour signals
   * never mask. Pure: no cache, no behaviour state. Throws ConfigError for bad options.
   */
  mask(text: string, opts?: MaskOptions): string {
    return maskText(this.c, this.normalizer, text, opts);
  }

  /** Content-only check of a text (no behaviour state touched). Useful for usernames, titles, bios. */
  checkText(text: string): CheckResult {
    return this.check({ text, trusted: true });
  }

  /** Behaviour key for the sender: the user id, or (channel, user) under userScope "channel". */
  private userKey(msg: ChatMessage): string | undefined {
    const u = boundId(msg.userId);
    return u === undefined || !this.channelScope ? u : `${boundId(msg.channelId) ?? ""}\u0000${u}`;
  }

  /**
   * Time for behaviour state: the message timestamp if it is a finite number, else the clock (a
   * non-finite timestamp, as JSON 1e400 parses, would otherwise poison a user's state forever).
   * Writes the message time into behavior.clock (see Behavior.clock: a timestamp passed as an
   * argument is boxed in a new HeapNumber per message). Two separate stores, not `c[0] = now(msg)`:
   * merging the raw double with the clock() call result in one expression boxes it too.
   */
  private stampClock(b: Behavior, msg: ChatMessage): void {
    const t = msg.timestamp;
    if (typeof t === "number" && Number.isFinite(t)) b.clock[0] = t;
    else b.clock[0] = this.clock();
  }

  private evaluate(msg: ChatMessage, reasons: string[] | null): Verdict {
    const text = msg.text;
    let content: Content | undefined;
    const cacheable = this.cache !== null && text.length <= CACHE_MAX_KEY;
    if (cacheable) content = this.cache!.get(text);
    if (content === undefined) {
      content = this.content(text);
      if (cacheable) {
        // Doorkeeper admission (TinyLFU): cache a text only the second time its normalized form
        // is seen, so the long tail of one-off messages never evicts the hot set. While the cache
        // has room nothing is evicted, so admit freely (TinyLFU filters only at eviction): two hot
        // texts whose hashes share a doorkeeper slot otherwise overwrite each other there forever
        // and are rescanned on every sighting (measured: 50 of 22,561 per pass of the stream sim).
        const slot = content.hash & DOOR_MASK;
        if (this.door[slot] === content.hash || this.cache!.size < this.cache!.capacity) this.cache!.set(flat(text), content);
        else this.door[slot] = content.hash;
      }
    } else this.stats.cacheHits++;
    this.stats.checks++;
    let features = content.features;

    let score = content.score;
    let forceEscalate = false;
    let forceBlock = false;
    const trusted = msg.trusted === true;
    if (reasons !== null && content.reasons.length) for (const r of content.reasons) reasons.push(r);

    if (trusted) {
      features |= FEAT_TRUSTED;
      if (this.behavior !== null) {
        this.stampClock(this.behavior, msg);
        this.behavior.observeVolume(boundId(msg.channelId), content.scripts);
      }
    } else {
      if (content.unknownLink) {
        score += this.unknownLinkScore;
        if (reasons !== null) reasons.push("link.unknown");
      }
      if (this.blockLinks && content.anyLink) {
        forceBlock = true;
        if (reasons !== null) reasons.push("link.any");
      }
      // No user and no channel: behaviour has nothing to record or check (sound early exit).
      if (this.behavior !== null && (msg.userId !== undefined || msg.channelId !== undefined)) {
        this.stampClock(this.behavior, msg);
        const sig = this.behavior.observe(this.userKey(msg), boundId(msg.channelId), content.hash, content.normLen, msg.newUser, text.charCodeAt(0) === 33 /* ! */, content.scripts, content.foreignScript, content.foreignLetters);
        if (sig !== 0) {
          score += this.applySignals(sig, reasons);
          if (sig & SIG_UNUSUAL_SCRIPT && this.anomaly.unusualScript === "escalate") forceEscalate = true;
          if (sig & this.throttleMask) forceBlock = true;
        }
        features |= sig * FEAT_RATE; // SIG_RATE/REPEAT/RAID are bits 0-2; FEAT_RATE/REPEAT/RAID are consecutive
      }
    }
    // Fullwidth-only styling: ordinary typing in a mostly-CJK channel, a disguise anywhere else.
    if (content.wideStyled && !this.behavior?.cjkChannel(boundId(msg.channelId))) {
      forceEscalate = true;
      if (reasons !== null) reasons.push("shape.styled");
    }

    score = this.capBehaviorOnly(content, score);
    this.lastScore = score;
    this.lastFeatures = features;
    if (forceBlock) return "block";
    const v = this.resolve(content, score);
    return forceEscalate && v === "allow" ? "escalate" : v;
  }

  /**
   * Behaviour signals alone (rate, repeat, raid, unknown link) can reach escalate but never block:
   * every automated block must trace to a content rule (human review for the
   * uncertain cases). Without this, raid + repeat = 85 would block a first-time chatter.
   */
  private capBehaviorOnly(content: Content, score: number): number {
    // "A content rule contributed": positive content score or a block floor. Reasons alone are not
    // enough: allow-listed domains and input.truncated add reasons but justify nothing.
    return content.score <= 0 && content.floor !== FLOOR_BLOCK && score >= this.block ? this.block - 1 : score;
  }

  private applySignals(sig: number, reasons: string[] | null): number {
    let add = 0;
    if (sig & SIG_RATE) {
      add += this.rateScore;
      if (reasons !== null) reasons.push("behavior.rate");
    }
    if (sig & SIG_REPEAT) {
      add += this.repeatScore;
      if (reasons !== null) reasons.push("behavior.repeat");
    }
    if (sig & SIG_RAID) {
      add += this.raidScore;
      if (reasons !== null) reasons.push("behavior.raid");
    }
    if (sig & SIG_UNUSUAL_SCRIPT && reasons !== null && this.anomaly.unusualScript !== "off") reasons.push("behavior.unusual_script");
    return add;
  }

  /**
   * A high-confidence block beats weak allow signals; an explicit allow rule may lift a
   * escalate floor (known false positive) but never a block floor.
   */
  private resolve(content: Content, score: number): Verdict {
    if (content.floor === FLOOR_BLOCK || score >= this.block) return "block";
    if (content.floor === FLOOR_ESCALATE || score >= this.escalate) return "escalate";
    return "allow";
  }

  private fire(rule: number): void {
    if (this.stamp[rule] !== this.epoch) {
      this.stamp[rule] = this.epoch;
      this.fired.push(rule);
    }
  }

  private traceHit(stage: "normalized" | "compact", m: PatternMeta, start: number, end: number, ok: boolean, whyOverride?: string): void {
    const t = this.trace!;
    t.rawHits++;
    const buf = stage === "normalized" ? this.normalizer.norm : this.normalizer.compact;
    const rule = this.c.rules[m.rule].id;
    const isGate = m.gate !== -1;
    t.matches.push({
      rule,
      stage: isGate ? "regex-trigger" : stage,
      text: decodeSpan(buf, start, end),
      span: [start, end],
      accepted: ok,
      why: whyOverride !== undefined
        ? whyOverride
        : ok
        ? isGate
          ? "trigger literal found on the normalized surface; the regex is now allowed to run"
          : m.wholeWord
            ? `whole-word match on the ${stage} surface`
            : `substring match on the ${stage} surface (rule has wholeWord: false)`
        : m.embed !== -1
          ? `inside a longer token on the ${stage} surface: fires ${this.c.rules[m.embed].id}`
          : stage === "normalized"
            ? "rejected: match is inside a longer word (no space boundary on both sides)"
            : "rejected: compact match does not start and end on original token boundaries",
    });
  }

  /** Runs every content scanner, cheapest first (cost ladder). */
  private content(text: string): Content {
    const c = this.c;
    const nz = this.normalizer;
    nz.run(text);
    this.stats.contentScans++;
    this.epoch = (this.epoch + 1) >>> 0 || 1;
    if (this.fired.length !== 0) this.fired.length = 0; // the length store is a runtime call in V8, even when already 0 (measured)
    this.gateHits = 0;
    let features = nz.flags; // FEAT bits 0-3 == normalizer flags

    // Both phrase surfaces in one interleaved pass (normalized with word boundaries; compact
    // for spaced-out / leetspeak obfuscation, with original-token boundaries). Two independent
    // DFA load chains overlap in the CPU pipeline, so this costs little more than one scan.
    // Early exit (sound): a surface shorter than the automaton's shortest pattern cannot match,
    // so "W", "gg", "o7", "LUL" never enter the DFA loops at all.
    // Also sound: with ASCII-only patterns, a text whose surfaces hold no ASCII letter, digit or
    // leetspeak symbol (most chat in other scripts) cannot match either automaton.
    const scanNorm = c.normAc !== null && nz.normLen >= c.normMin && (nz.asciiUnits !== 0 || !c.normAc.asciiOnly);
    const scanCompact = c.compactAc !== null && nz.compactLen >= c.compactAc.minLen && (nz.asciiUnits !== 0 || !c.compactAc.asciiOnly);
    if (scanNorm && scanCompact) {
      AhoCorasick.scanPair(c.normAc!, nz.norm, nz.normLen, this.onNorm, c.compactAc!, nz.compact, nz.compactLen, this.onCompact);
    } else if (scanNorm) c.normAc!.scan(nz.norm, nz.normLen, this.onNorm);
    else if (scanCompact) c.compactAc!.scan(nz.compact, nz.compactLen, this.onCompact);
    if (this.fired.length > 0) {
      features |= FEAT_PHRASE_HIT;
      for (const r of this.fired) {
        // A compactSeverity shadow ("<id>@compact") never matches the normalized surface itself:
        // its plain counterpart is the base rule.
        const base = c.rules[r].shadowOf === -1 ? r : c.rules[r].shadowOf;
        if (this.compactStamp[r] === this.epoch && this.normStamp[r] !== this.epoch && this.normStamp[base] !== this.epoch) features |= FEAT_OBFUSCATED;
      }
    }

    // Shape: counters already collected by the normalizer pass, so this is a few comparisons.
    if (nz.letters >= 12 && nz.upper / nz.letters > 0.7) features |= FEAT_CAPS;
    if (nz.maxRun >= 8) features |= FEAT_CHAR_RUN;
    if (text.length > 500) features |= FEAT_LONG;
    const truncated = text.length > this.maxInput || nz.capped;
    if (truncated) features |= FEAT_TRUNCATED;
    if (nz.normLen === 0) features |= FEAT_EMPTY;
    let reps = -1; // whole repetitions of the surface's period, computed on first use (shorter surfaces: 0)
    // Sound skip: every shape test is "value > threshold", so if no test passes at the smallest
    // threshold of its kind, no shape rule can fire (on short chat the loop cost more than this).
    // Phrase repeats are 0 below PHRASE_MIN_SURFACE, which can fire only a negative threshold.
    const shapesMayFire =
      nz.maxRun > c.minShapeRun ||
      (nz.letters >= 12 && nz.upper / nz.letters > c.minShapeCaps) ||
      text.length > c.minShapeLength ||
      (c.minPhraseRepeats !== Infinity && (nz.normLen >= PHRASE_MIN_SURFACE || c.minPhraseRepeats < 0));
    for (let i = 0; shapesMayFire && i < c.shapes.length; i++) {
      const { rule, r } = c.shapes[i];
      if (r.maxPhraseRepeats !== undefined && reps === -1) reps = nz.normLen >= PHRASE_MIN_SURFACE ? phraseRepeats(nz.norm, nz.normLen, c.minPhraseRepeats + 1) : 0;
      if (
        (r.maxRepeatedRun !== undefined && nz.maxRun > r.maxRepeatedRun) ||
        (r.maxCapsRatio !== undefined && nz.letters >= 12 && nz.upper / nz.letters > r.maxCapsRatio) ||
        (r.maxLength !== undefined && text.length > r.maxLength) ||
        (r.maxPhraseRepeats !== undefined && reps > r.maxPhraseRepeats)
      ) {
        this.fire(rule);
        if (this.trace !== null) this.trace.matches.push({ rule: c.rules[rule].id, stage: "shape", accepted: true, why: shapeWhy(r, nz, text.length, reps) });
      }
    }

    // Links: only when the normalizer saw something link-shaped (no '.'+word or "://" -> skip).
    let unknownLink = false;
    let anyLink = false;
    let homograph = false;
    if (nz.flags & F_LINK) {
      scanDomains(text.length > this.maxInput ? text.slice(0, this.maxInput) : text, c.domains, (rule, host, via) => {
        // A lookalike of a listed domain is a different domain: it may be blocked (fail toward
        // block), never trusted, and an ASCII lookalike is escalated rather than blocked.
        anyLink = true;
        const spoof = rule !== -1 && via !== VIA_EXACT && (via !== VIA_FOLDED || c.rules[rule].severity === "allow");
        if (rule === -1 || spoof) unknownLink = true;
        if (spoof) homograph = true;
        else if (rule !== -1) this.fire(rule);
        if (this.trace !== null)
          this.trace.matches.push({
            rule: rule === -1 ? "link.unknown" : spoof ? "link.homograph" : c.rules[rule].id,
            stage: "domain",
            text: host,
            accepted: true,
            why: rule === -1 ? "link to a domain no rule covers (adds unknownLinkScore for untrusted senders)" : spoof ? `looks like the domain of ${c.rules[rule].id} but is a different one (escalates)` : via === VIA_FOLDED ? "host matches a domain rule after folding lookalike characters" : "host matches a domain rule (suffix match)",
          });
      });
    }
    if (unknownLink) features |= FEAT_UNKNOWN_LINK;

    // Regex: the expensive tier, linear-time engine on the normalized buffer (no string built).
    // "auto": only when one of its required literals was found (sound); "always"; "warm": only
    // if something already looked suspicious.
    // Sound skip: with no always/warm regex, no auto gate opened and too few digits for any digits
    // gate, no regex can run, so the per-regex loop is skipped (measured: it cost more than the
    // regexes themselves on real chat, where 0.04% of messages have 9+ digits).
    const digits = c.minDigits > 0 && nz.normLen >= c.digitLen ? countDigits(nz.norm, nz.normLen, c.maxDigits) : 0;
    if (c.regexes.length && (c.ungated > 0 || this.gateHits > 0 || (c.minDigits > 0 && digits >= c.minDigits) || this.trace !== null)) {
      const warm = this.fired.length > 0 || nz.flags !== 0;
      for (let g = 0; g < c.regexes.length; g++) {
        const { rule, re, gate, literals, minDigits } = c.regexes[g];
        // A surface shorter than the shortest possible match can't match (sound length skip).
        const short = nz.normLen < re.minLength;
        const run = !short && (gate === "always" || (gate === "auto" ? this.gateStamp[g] === this.epoch : gate === "digits" ? digits >= minDigits : warm));
        if (this.trace !== null)
          this.trace.regex.push({
            rule: c.rules[rule].id,
            ran: run,
            why: short ? `surface is ${nz.normLen} units, shorter than the shortest possible match (${re.minLength}), so it cannot match`
              : gate === "always" ? 'gate "always": runs on every message'
              : gate === "auto" ? (run ? "a required literal was found (auto gate)" : `none of its required literals occur (${literals.map((l) => JSON.stringify(l)).join(", ")}), so it cannot match`)
              : gate === "digits" ? (run ? `gate "digits": ${minDigits}+ digits present` : `gate "digits": fewer than ${minDigits} digits, so it cannot match`)
              : run ? 'gate "warm": another signal already fired' : 'gate "warm": nothing suspicious, skipped',
          });
        if (!run) continue;
        features |= FEAT_REGEX_RAN;
        const at = nz.displayAt;
        if (at < 0 ? re.test(nz.norm, nz.normLen) : re.test(nz.norm, at - 3) || re.test(nz.norm.subarray(at), nz.normLen - at)) {
          this.fire(rule);
          if (this.trace !== null) this.trace.matches.push({ rule: c.rules[rule].id, stage: "regex", text: nz.normString(), accepted: true, why: `regex /${re.source}/ matched the normalized surface` });
        }
      }
    }

    let score = 0;
    let floor = FLOOR_NONE;
    let reasons = EMPTY;
    if (this.fired.length) {
      reasons = [];
      // Sorted by rule index so reasons never depend on match order (stable, deterministic output).
      if (this.fired.length > 1) this.fired.sort((a, b) => a - b);
      // Explicit suppression: a fired allow rule cancels only the fired rules it names.
      for (const i of this.fired) {
        const r = c.rules[i];
        if (r.targets.length === 0) continue;
        for (const t of r.targets) {
          if (this.stamp[t] === this.epoch && this.suppressStamp[t] !== this.epoch) {
            this.suppressStamp[t] = this.epoch;
            reasons.push(`${r.id}>${c.rules[t].id}`);
          }
        }
      }
      // Demotion (counter-speech): a fired, unsuppressed marker turns the block rules it names into
      // escalate. Never into allow: the AI tier sees every demoted message.
      for (const i of this.fired) {
        const r = c.rules[i];
        if (r.demotes.length === 0 || this.suppressStamp[i] === this.epoch) continue;
        for (const t of r.demotes) {
          if (this.stamp[t] === this.epoch && this.suppressStamp[t] !== this.epoch && this.demoteStamp[t] !== this.epoch) {
            this.demoteStamp[t] = this.epoch;
            reasons.push(`${r.id}~${c.rules[t].id}`);
          }
        }
      }
      for (const i of this.fired) {
        const r = c.rules[i];
        if (this.suppressStamp[i] === this.epoch) continue;
        if (r.shadowOf !== -1 && this.stamp[r.shadowOf] === this.epoch) continue;
        if (r.severity === "allow") {
          if (r.targets.length === 0) reasons.push(r.id); // allow-listed domain: say why the link was not "unknown"
          continue;
        }
        reasons.push(r.id);
        if (this.demoteStamp[i] === this.epoch) {
          score += Math.min(r.score, DEFAULT_SCORE.escalate);
          if (floor === FLOOR_NONE) floor = FLOOR_ESCALATE;
          continue;
        }
        score += r.score;
        if (r.severity === "block") floor = FLOOR_BLOCK;
        else if (r.severity === "escalate" && floor === FLOOR_NONE) floor = FLOOR_ESCALATE;
      }
    }
    // An overlong message escalates without a full scan, so padding can't push a term past the
    // scanned prefix.
    if (truncated && this.overlongEscalate) {
      if (reasons === EMPTY) reasons = [];
      reasons.push("input.truncated");
      if (floor === FLOOR_NONE) floor = FLOOR_ESCALATE;
    }
    // A link dressed up as a listed domain: escalate-only, not suppressible by allow rules.
    if (homograph) {
      if (reasons === EMPTY) reasons = [];
      reasons.push("link.homograph");
      if (floor === FLOOR_NONE) floor = FLOOR_ESCALATE;
    }
    // Weird-shape signals: escalate-only (never block), not suppressible by allow rules.
    const an = nz.anomaly;
    let wideStyled = false;
    if (an !== 0) {
      const sig = (bit: number, feat: number, action: AnomalyAction, id: string) => {
        if ((an & bit) === 0 || action === "off") return;
        features |= feat;
        if (reasons === EMPTY) reasons = [];
        reasons.push(id);
        if (action === "escalate" && floor === FLOOR_NONE) floor = FLOOR_ESCALATE;
      };
      sig(A_MIXED_SCRIPT, FEAT_MIXED_SCRIPT, this.anomaly.mixedScript, "shape.mixed_script");
      sig(A_STYLED, FEAT_STYLED, this.anomaly.styled, "shape.styled");
      sig(A_ZALGO, FEAT_ZALGO, this.anomaly.zalgo, "shape.zalgo");
      sig(A_ART, FEAT_STYLED, this.anomaly.styled, "shape.ascii_art"); // drawn letters: the styled setting governs it
      if (an & A_WIDE && this.anomaly.styled !== "off") {
        features |= FEAT_STYLED;
        if (this.anomaly.styled === "escalate") wideStyled = true;
        else sig(A_WIDE, FEAT_STYLED, "log", "shape.styled");
      }
    }
    return { score, floor, unknownLink, anyLink, reasons, hash: nz.hash(), normLen: nz.normLen, features, scripts: nz.scripts, foreignScript: nz.foreignScript, foreignLetters: nz.foreignLetters, wideStyled };
  }

  /**
   * Explain / debug mode. Recomputes everything (never reads or fills the cache) and
   * reports every step of the cost ladder, every match including rejected ones, and how the
   * verdict was resolved. Deterministic.
   *
   * By default it is side-effect free: behaviour state is NOT updated and behaviour signals are
   * not evaluated. Pass { observe: true } to also record the message and report its signals.
   */
  explain(msg: ChatMessage, opts: { observe?: boolean } = {}): ExplainResult {
    const c = this.c;
    const nz = this.normalizer;
    const text = msg.text;
    const trace: Trace = { matches: [], regex: [], rawHits: 0 };
    this.trace = trace;
    let content: Content;
    try {
      content = this.content(text);
    } finally {
      this.trace = null;
    }
    const surfaces = { normalized: nz.normString(), compact: nz.compactString() };
    const ascii = nz.route === 0;
    const reasons = [...content.reasons];
    let score = content.score;
    let features = content.features;
    const trusted = msg.trusted === true;
    const ladder: LadderStep[] = [];
    let forceEscalateExplain = false;
    let forceBlockExplain = false;
    const step = (level: number, name: string, ran: boolean, why: string) => ladder.push({ level, name, ran, why });

    const cached = this.cache !== null && text.length <= CACHE_MAX_KEY && this.cache.get(text) !== undefined;
    step(0, "exact result cache", false,
      this.cache === null ? "cache disabled (cacheSize: 0)"
        : text.length > CACHE_MAX_KEY ? `not cacheable: longer than ${CACHE_MAX_KEY} units`
        : `explain always recomputes; check() would ${cached ? "hit the cache" : "miss the cache"}`);
    step(1, "metadata", true, `length ${text.length}${text.length > this.maxInput ? ` (truncated to ${this.maxInput})` : ""}, user ${msg.userId ?? "none"}, channel ${msg.channelId ?? "none"}, trusted ${trusted}`);
    step(2, "byte scan + routing", true,
      ascii ? `pure ASCII and >= ${ENCODE_MIN} units: one native encodeInto copy, then a single byte loop (no Unicode work)`
        : features & FEAT_NON_ASCII ? "non-ASCII present: per-code-point fold table (NFKD + confusables + lowercase, precomputed per code point)"
        : `shorter than ${ENCODE_MIN} units: a plain loop beats the encodeInto call overhead`);
    step(3, "normalized surface", true, `"${surfaces.normalized}"`);
    step(4, "compact surface", true, `"${surfaces.compact}" (leet folded, separators removed, runs collapsed)`);
    const noAscii = "early exit: every pattern is ASCII and the text has no ASCII letter, digit or leet symbol";
    step(5, "Aho-Corasick: normalized", c.normAc !== null && nz.normLen >= c.normMin && (nz.asciiUnits !== 0 || !c.normAc.asciiOnly), c.normAc === null ? "no normalized-form patterns or triggers in the rule set" : nz.normLen < c.normMin ? `early exit: ${nz.normLen} units is shorter than the shortest pattern or gated regex match (${c.normMin}), nothing can match` : nz.asciiUnits === 0 && c.normAc.asciiOnly ? noAscii : `one DFA pass over ${nz.normLen} units`);
    step(6, "Aho-Corasick: compact", c.compactAc !== null && nz.compactLen >= c.compactAc.minLen && (nz.asciiUnits !== 0 || !c.compactAc.asciiOnly), c.compactAc === null ? "no compact-form patterns in the rule set" : nz.compactLen < c.compactAc.minLen ? `early exit: ${nz.compactLen} units is shorter than the shortest pattern (${c.compactAc.minLen})` : nz.asciiUnits === 0 && c.compactAc.asciiOnly ? noAscii : `interleaved with level 5, ${nz.compactLen} units`);
    const rejected = trace.matches.filter((m) => !m.accepted).length;
    step(7, "word-boundary verification", trace.rawHits > 0, trace.rawHits === 0 ? "no automaton hits to verify" : `${trace.rawHits} raw hits, ${rejected} rejected by boundaries`);
    step(8, "Unicode fold / confusables", !ascii && (features & FEAT_NON_ASCII) !== 0, ascii || (features & FEAT_NON_ASCII) === 0 ? "ASCII-only text: nothing to fold" : "non-ASCII folded via the precomputed per-code-point table (part of level 2/3)");
    step(9, "shape checks", true, `letters ${nz.letters}, uppercase ${nz.upper}, longest run ${nz.maxRun}; ${c.shapes.length} shape rules`);
    step(10, "URL / domain checks", (nz.flags & F_LINK) !== 0, nz.flags & F_LINK ? "link-shaped text found ('.' between word chars or '://')" : "no link-shaped text: domain scanner skipped");
    if (trace.regex.length === 0) step(11, "regex fallback", false, "no regex rules");
    for (const r of trace.regex) step(11, `regex: ${r.rule}`, r.ran, r.why);
    step(12, "fuzzy matching", false, "not built: out of scope (docs/SCOPE.md)");
    step(13, "ML fallback", false, "not built: out of scope (docs/SCOPE.md)");

    if (trusted) {
      features |= FEAT_TRUSTED;
      step(14, "behaviour (rate / repeat / raid)", false, "trusted sender: behaviour checks and link penalties skipped");
    } else {
      if (content.unknownLink) {
        score += this.unknownLinkScore;
        reasons.push("link.unknown");
      }
      if (this.blockLinks && content.anyLink) {
        forceBlockExplain = true;
        reasons.push("link.any");
      }
      if (this.behavior === null) step(14, "behaviour (rate / repeat / raid)", false, "rate and repeat both disabled in config");
      else if (!opts.observe) step(14, "behaviour (rate / repeat / raid)", false, "explain is side-effect free by default; pass { observe: true } to record and evaluate behaviour");
      else {
        this.stampClock(this.behavior, msg);
        const sig = this.behavior.observe(this.userKey(msg), boundId(msg.channelId), content.hash, content.normLen, msg.newUser, text.charCodeAt(0) === 33, content.scripts, content.foreignScript, content.foreignLetters);
        score += this.applySignals(sig, reasons);
        if (sig & SIG_UNUSUAL_SCRIPT && this.anomaly.unusualScript === "escalate") forceEscalateExplain = true;
        if (sig & this.throttleMask) forceBlockExplain = true;
        features |= sig * FEAT_RATE;
        step(14, "behaviour (rate / repeat / raid)", true, sig === 0 ? "no behaviour signal" : `signals: ${describeFeatures(sig * FEAT_RATE).join(", ")}`);
      }
    }
    const wideForced = content.wideStyled && !this.behavior?.cjkChannel(boundId(msg.channelId));
    if (wideForced) {
      forceEscalateExplain = true;
      reasons.push("shape.styled");
    }

    const capped = this.capBehaviorOnly(content, score);
    const capNote = capped !== score ? ` (behaviour-only total ${score} capped to ${capped}: blocks must trace to a content rule)` : "";
    score = capped;
    const resolved = this.resolve(content, score);
    const verdict = forceBlockExplain ? "block" : forceEscalateExplain && resolved === "allow" ? "escalate" : resolved;
    const decision = forceBlockExplain && reasons.includes("link.any") ? "block: blockLinks is on and the message contains a link"
      : forceBlockExplain ? "block: throttled (rate limit / duplicate): a behaviour fact castmod enforces itself, no AI context needed"
      : verdict !== resolved && wideForced ? "escalate: fullwidth letters (ＬＭＡＯ) outside a mostly-CJK channel look like a disguise (styled); the AI tier decides"
      : verdict !== resolved ? "escalate: the message's main script is rare in this channel (unusual_script); the AI tier decides" :
      content.floor === FLOOR_BLOCK ? `block: a block-severity rule fired (${reasons.filter((r) => c.rules.find((x) => x.id === r)?.severity === "block").join(", ")})`
        : score >= this.block ? `block: score ${score} >= block threshold ${this.block}`
        : content.floor === FLOOR_ESCALATE ? `escalate: ${reasons.includes("input.truncated") ? "input longer than maxInputLength (overlong: escalate)" : reasons.some((r) => r.includes("~")) ? `a block rule was demoted to escalate by a counter-speech marker (${reasons.filter((r) => r.includes("~")).join(", ")})` : "an escalate-severity rule fired and no allow rule suppressed it"}${capNote}`
        : score >= this.escalate ? `escalate: score ${score} >= escalate threshold ${this.escalate}${capNote}`
        : `allow: score ${score} < escalate threshold ${this.escalate} and no floor${reasons.some((r) => r.includes(">")) ? " (suppressed by an allow rule: " + reasons.filter((r) => r.includes(">")).join(", ") + ")" : ""}`;
    step(15, "verdict resolver", true, decision);

    const out: ExplainResult = {
      verdict,
      score,
      reasons,
      features,
      featureNames: describeFeatures(features),
      route: nz.normLen === 0 && nz.compactLen === 0 ? "empty" : ascii ? "ascii-bytes" : "unicode-fold",
      surfaces,
      matches: trace.matches,
      ladder,
      decision,
      fingerprint: this.fingerprint,
    };
    if (msg.messageId !== undefined) out.messageId = msg.messageId;
    return out;
  }
}

export const VERSION = "0.1.1";

/**
 * Copy a string before keeping it in a long-lived table. A slice of a big request body (wire.ts
 * slices ids and texts out of one decoded body) is a V8 SlicedString that pins the WHOLE body in
 * memory for as long as the key lives: measured 194 MB retained for 200 kept keys, 1 MB after
 * flattening. Costs ~40 ns, and only on insertion (rare), never on lookup.
 */
export function flat(s: string): string {
  // V8 only makes SlicedStrings (which pin their parent) for slices of 13+ units; shorter slices
  // are already copies, so most ids (Twitch / Discord ids, short texts) skip the copy entirely.
  return s.length < 13 ? s : (" " + s).slice(1);
}

/**
 * Behaviour state is bounded by key COUNT (maxTrackedKeys); this bounds each key's size too, so
 * memory is bounded in bytes: ids longer than 128 UTF-16 units keep their first 128 (real
 * platform ids are far shorter; 100 KB ids added 2 GB per 10k keys before this).
 */
const MAX_ID = 128;
function boundId(id: string | undefined): string | undefined {
  return id === undefined || id.length <= MAX_ID ? id : id.slice(0, MAX_ID);
}

/** Canonical JSON (sorted keys, undefined dropped) so key order in a config file can't change it. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

function fingerprint(semantic: object): string {
  // Two independent 32-bit FNV-1a lanes -> 64-bit id (collisions are irrelevant at config scale).
  const s = canonical(semantic);
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x0100019d) ^ (b >>> 13);
  }
  const hex = (x: number) => (x >>> 0).toString(16).padStart(8, "0");
  return `castmod-${VERSION}/unicode-${UNICODE_VERSION}-${TABLES_SHA256.slice(0, 8)}/${hex(a)}${hex(b)}`;
}

function shapeWhy(r: ShapeRule, nz: Normalizer, len: number, reps: number): string {
  const parts: string[] = [];
  if (r.maxPhraseRepeats !== undefined && reps > r.maxPhraseRepeats) parts.push(`the surface is ${reps} repetitions of one phrase > ${r.maxPhraseRepeats}`);
  if (r.maxRepeatedRun !== undefined && nz.maxRun > r.maxRepeatedRun) parts.push(`longest run ${nz.maxRun} > ${r.maxRepeatedRun}`);
  if (r.maxCapsRatio !== undefined && nz.letters >= 12 && nz.upper / nz.letters > r.maxCapsRatio) parts.push(`caps ratio ${(nz.upper / nz.letters).toFixed(2)} > ${r.maxCapsRatio}`);
  if (r.maxLength !== undefined && len > r.maxLength) parts.push(`length ${len} > ${r.maxLength}`);
  return parts.join("; ");
}

/** `new Cast(config)` as a factory; `createCast()` alone gives a working engine. Throws ConfigError on an invalid config. */
export function createCast(config: Partial<CastConfig> = {}): Cast {
  return new Cast(config);
}
