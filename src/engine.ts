import { AhoCorasick } from "./aho.js";
import { Behavior, FifoMap, SIG_RAID, SIG_RATE, SIG_REPEAT } from "./behavior.js";
import { scanDomains } from "./domains.js";
import { C_END, C_START, F_LINK, Normalizer, SPACE } from "./normalize.js";
import type { CastConfig, ChatMessage, CheckResult, Rule, Severity, ShapeRule, Verdict } from "./types.js";

const DEFAULT_SCORE: Record<Severity, number> = { log: 0, allow: -50, review: 40, block: 100 };
const FLOOR_NONE = 0;
const FLOOR_REVIEW = 1;
const FLOOR_BLOCK = 2;
const CACHE_MAX_KEY = 256;
const DOOR_MASK = (1 << 16) - 1;
const EMPTY: string[] = [];
const DEFAULT_RATE = { burst: 8, perSecond: 1, score: 40, cooldownMs: 10_000 };
const DEFAULT_REPEAT = { userMax: 3, channelMax: 20, raidShare: 0.05, newUserMessages: 3, windowMs: 30_000, score: 45 };

interface CRule {
  id: string;
  severity: Severity;
  score: number;
  /** An allow rule that lifts the review floor (phrase/regex). Allow-listed domains only suppress the unknown-link penalty. */
  override: boolean;
}

interface PatternMeta {
  rule: number;
  wholeWord: boolean;
  /** Index into Compiled.regexes when this pattern is a regex trigger rather than a rule hit. */
  gate: number;
}

/** Content verdict for a text. Pure function of the text, so it is cacheable. */
interface Content {
  score: number;
  floor: number;
  allowFired: boolean;
  unknownLink: boolean;
  reasons: string[];
  hash: number;
  normLen: number;
}

/** Everything built from the rule set. Immutable; swapped atomically on reload. */
class Compiled {
  readonly rules: CRule[] = [];
  readonly normAc: AhoCorasick | null;
  readonly normMeta: PatternMeta[] = [];
  readonly compactAc: AhoCorasick | null;
  readonly compactMeta: PatternMeta[] = [];
  readonly regexes: { rule: number; re: RegExp; always: boolean; gated: boolean }[] = [];
  readonly domains = new Map<string, number>();
  readonly shapes: { rule: number; r: ShapeRule }[] = [];

  constructor(rules: Rule[], normalizer: Normalizer) {
    const ids = new Set<string>();
    const normPats: Uint16Array[] = [];
    const compactPats: Uint16Array[] = [];

    for (const r of rules) {
      if (ids.has(r.id)) throw new Error(`cast: duplicate rule id "${r.id}"`);
      ids.add(r.id);
      const idx = this.rules.length;
      const allowDomain = r.kind === "domain" && r.severity === "allow";
      this.rules.push({
        id: r.id,
        severity: r.severity,
        score: r.score ?? (allowDomain ? 0 : DEFAULT_SCORE[r.severity]),
        override: r.severity === "allow" && !allowDomain,
      });

      switch (r.kind) {
        case "phrase": {
          const forms = r.forms ?? ["normalized"];
          for (const p of r.patterns) {
            normalizer.run(p);
            if (forms.includes("normalized")) {
              if (normalizer.normLen === 0) throw new Error(`cast: rule "${r.id}" pattern "${p}" is empty after normalization`);
              normPats.push(normalizer.norm.slice(0, normalizer.normLen));
              this.normMeta.push({ rule: idx, wholeWord: r.wholeWord ?? true, gate: -1 });
            }
            if (forms.includes("compact")) {
              if (normalizer.compactLen < 3) throw new Error(`cast: rule "${r.id}" pattern "${p}" is too short for the compact form`);
              compactPats.push(normalizer.compact.slice(0, normalizer.compactLen));
              this.compactMeta.push({ rule: idx, wholeWord: r.wholeWord ?? true, gate: -1 });
            }
          }
          break;
        }
        case "regex": {
          const gate = this.regexes.length;
          const triggers = r.triggers ?? [];
          this.regexes.push({ rule: idx, re: new RegExp(r.pattern), always: r.always ?? false, gated: triggers.length > 0 });
          for (const t of triggers) {
            normalizer.run(t);
            if (normalizer.normLen === 0) throw new Error(`cast: rule "${r.id}" trigger "${t}" is empty after normalization`);
            normPats.push(normalizer.norm.slice(0, normalizer.normLen));
            this.normMeta.push({ rule: idx, wholeWord: true, gate });
          }
          break;
        }
        case "domain":
          for (const d of r.domains) this.domains.set(d.toLowerCase().replace(/^\.+/, ""), idx);
          break;
        case "shape":
          this.shapes.push({ rule: idx, r });
          break;
      }
    }
    this.normAc = normPats.length ? new AhoCorasick(normPats) : null;
    this.compactAc = compactPats.length ? new AhoCorasick(compactPats) : null;
  }
}

/**
 * The moderation engine. One instance per process (or per worker thread).
 * Not re-entrant: check() is synchronous and uses shared scratch buffers.
 */
export class Cast {
  private c!: Compiled;
  private readonly normalizer: Normalizer;
  private readonly maxInput: number;
  private readonly cache: FifoMap<string, Content> | null;
  private readonly door = new Int32Array(DOOR_MASK + 1).fill(-1);
  /** null when both rate and repeat are disabled. */
  readonly behavior: Behavior | null;
  private readonly review: number;
  private readonly block: number;
  private readonly unknownLinkScore: number;
  private readonly rateScore: number;
  private readonly repeatScore: number;

  // Per-check scratch.
  private stamp = new Uint32Array(0);
  private gateStamp = new Uint32Array(0);
  private epoch = 0;
  private fired: number[] = [];

  // Match callbacks, created once (no per-message closure allocation).
  private readonly onNorm = (id: number, end: number): void => {
    const m = this.c.normMeta[id];
    if (m.wholeWord) {
      const buf = this.normalizer.norm;
      const start = end - this.c.normAc!.patternLen[id];
      if ((start !== 0 && buf[start - 1] !== SPACE) || (end !== this.normalizer.normLen && buf[end] !== SPACE)) return;
    }
    if (m.gate === -1) this.fire(m.rule);
    else this.gateStamp[m.gate] = this.epoch;
  };
  private readonly onCompact = (id: number, end: number): void => {
    const m = this.c.compactMeta[id];
    const cf = this.normalizer.compactFlags;
    if (m.wholeWord && ((cf[end - this.c.compactAc!.patternLen[id]] & C_START) === 0 || (cf[end - 1] & C_END) === 0)) return;
    this.fire(m.rule);
  };

  /** Last evaluation, for allocation-free fast mode. */
  lastScore = 0;

  constructor(config: CastConfig) {
    this.maxInput = config.maxInputLength ?? 2000;
    this.normalizer = new Normalizer(this.maxInput);
    const cacheSize = config.cacheSize ?? 16_384;
    this.cache = cacheSize > 0 ? new FifoMap(cacheSize) : null;
    const rate = config.rate === undefined ? DEFAULT_RATE : config.rate || null;
    const repeat = config.repeat === undefined ? DEFAULT_REPEAT : config.repeat || null;
    this.behavior = rate || repeat ? new Behavior(rate, repeat, config.maxTrackedKeys ?? 100_000) : null;
    this.rateScore = rate ? rate.score : 0;
    this.repeatScore = repeat ? repeat.score : 0;
    this.review = config.thresholds?.review ?? 30;
    this.block = config.thresholds?.block ?? 80;
    this.unknownLinkScore = config.unknownLinkScore ?? 15;
    this.reload(config.rules);
  }

  /** Compile a new rule set and swap it in. Throws (keeping the old rules) if the new set is invalid. */
  reload(rules: Rule[]): void {
    const next = new Compiled(rules, this.normalizer);
    this.c = next;
    this.stamp = new Uint32Array(next.rules.length);
    this.gateStamp = new Uint32Array(next.regexes.length);
    this.cache?.clear();
  }

  /** Full result with reasons. */
  check(msg: ChatMessage): CheckResult {
    const reasons: string[] = [];
    const verdict = this.evaluate(msg, reasons);
    const out: CheckResult = { verdict, score: this.lastScore, reasons };
    if (msg.messageId !== undefined) out.messageId = msg.messageId;
    return out;
  }

  /** Fast mode: verdict only, no result object. Score is in `lastScore`. */
  verdictOf(msg: ChatMessage): Verdict {
    return this.evaluate(msg, null);
  }

  checkBatch(msgs: ChatMessage[]): CheckResult[] {
    const out = new Array<CheckResult>(msgs.length);
    for (let i = 0; i < msgs.length; i++) out[i] = this.check(msgs[i]);
    return out;
  }

  /** Content-only check of a text (no behaviour state touched). Useful for usernames, titles, bios. */
  checkText(text: string): CheckResult {
    return this.check({ text, trusted: true });
  }

  private evaluate(msg: ChatMessage, reasons: string[] | null): Verdict {
    const text = msg.text;
    let content: Content | undefined;
    const cacheable = this.cache !== null && text.length <= CACHE_MAX_KEY;
    if (cacheable) content = this.cache!.get(text);
    if (content === undefined) {
      content = this.content(text);
      if (cacheable) {
        // Doorkeeper admission (TinyLFU-style): cache a text only the second time its normalized
        // form is seen, so the long tail of one-off messages never evicts the hot set.
        const slot = content.hash & DOOR_MASK;
        if (this.door[slot] === content.hash) this.cache!.set(text, content);
        else this.door[slot] = content.hash;
      }
    }

    let score = content.score;
    const trusted = msg.trusted === true;
    if (reasons !== null && content.reasons.length) for (const r of content.reasons) reasons.push(r);

    if (content.unknownLink && !trusted) {
      score += this.unknownLinkScore;
      if (reasons !== null) reasons.push("link.unknown");
    }

    if (!trusted && this.behavior !== null) {
      const sig = this.behavior.observe(msg.userId, msg.channelId, content.hash, content.normLen, msg.timestamp ?? Date.now(), msg.newUser);
      if (sig !== 0) {
        if (sig & SIG_RATE) {
          score += this.rateScore;
          if (reasons !== null) reasons.push("behavior.rate");
        }
        if (sig & SIG_REPEAT) {
          score += this.repeatScore;
          if (reasons !== null) reasons.push("behavior.repeat");
        }
        if (sig & SIG_RAID) {
          score += this.repeatScore;
          if (reasons !== null) reasons.push("behavior.raid");
        }
      }
    }

    this.lastScore = score;
    if (content.floor === FLOOR_BLOCK || score >= this.block) return "block";
    if ((content.floor === FLOOR_REVIEW && !content.allowFired) || score >= this.review) return "review";
    return "allow";
  }

  private fire(rule: number): void {
    if (this.stamp[rule] !== this.epoch) {
      this.stamp[rule] = this.epoch;
      this.fired.push(rule);
    }
  }

  /** Runs every content scanner, cheapest first. */
  private content(text: string): Content {
    const c = this.c;
    const nz = this.normalizer;
    nz.run(text);
    this.epoch = (this.epoch + 1) >>> 0 || 1;
    this.fired.length = 0;

    // Both phrase surfaces in one interleaved pass (normalized with word boundaries; compact
    // for spaced-out / leetspeak obfuscation, with original-token boundaries).
    if (c.normAc !== null && c.compactAc !== null) {
      AhoCorasick.scanPair(c.normAc, nz.norm, nz.normLen, this.onNorm, c.compactAc, nz.compact, nz.compactLen, this.onCompact);
    } else if (c.normAc !== null) c.normAc.scan(nz.norm, nz.normLen, this.onNorm);
    else if (c.compactAc !== null) c.compactAc.scan(nz.compact, nz.compactLen, this.onCompact);

    // Shape.
    for (let i = 0; i < c.shapes.length; i++) {
      const { rule, r } = c.shapes[i];
      if (
        (r.maxRepeatedRun !== undefined && nz.maxRun > r.maxRepeatedRun) ||
        (r.maxCapsRatio !== undefined && nz.letters >= 12 && nz.upper / nz.letters > r.maxCapsRatio) ||
        (r.maxLength !== undefined && text.length > r.maxLength)
      )
        this.fire(rule);
    }

    // Links (only when the normalizer saw something link-shaped).
    let unknownLink = false;
    if (nz.flags & F_LINK) {
      scanDomains(text.length > this.maxInput ? text.slice(0, this.maxInput) : text, c.domains, (rule) => {
        if (rule === -1) unknownLink = true;
        else this.fire(rule);
      });
    }

    // Regex: only when a trigger matched, the rule says always, or (untriggered rules) the warm path.
    if (c.regexes.length) {
      const warm = this.fired.length > 0 || nz.flags !== 0;
      let s: string | null = null;
      for (let g = 0; g < c.regexes.length; g++) {
        const { rule, re, always, gated } = c.regexes[g];
        if (!always && (gated ? this.gateStamp[g] !== this.epoch : !warm)) continue;
        if (s === null) s = nz.normString();
        if (re.test(s)) this.fire(rule);
      }
    }

    let score = 0;
    let floor = FLOOR_NONE;
    let allowFired = false;
    let reasons = EMPTY;
    if (this.fired.length) {
      reasons = [];
      for (const i of this.fired) {
        const r = c.rules[i];
        score += r.score;
        reasons.push(r.id);
        if (r.severity === "block") floor = FLOOR_BLOCK;
        else if (r.severity === "review" && floor === FLOOR_NONE) floor = FLOOR_REVIEW;
        else if (r.override) allowFired = true;
      }
    }
    return { score, floor, allowFired, unknownLink, reasons, hash: nz.hash(), normLen: nz.normLen };
  }
}

export function createCast(config: CastConfig): Cast {
  return new Cast(config);
}
