/**
 * Final decision. castmod is a tier-0 filter in front of AI moderation (see docs/SCOPE.md):
 *   allow    confidently clean: no AI call
 *   block    a deterministic rule fired: no AI call
 *   escalate risky but ambiguous (context or intent needed): hand it to the AI tier
 */
export type Verdict = "allow" | "escalate" | "block";

/** What a rule recommends when it fires. `log` records a signal only; `allow` is an override. */
export type Severity = "log" | "allow" | "escalate" | "block";

/** Text surface a phrase rule is matched against. */
export type Form = "normalized" | "compact";

export interface ChatMessage {
  text: string;
  userId?: string;
  channelId?: string;
  messageId?: string;
  /** Epoch ms. Defaults to Date.now(). Pass it in for deterministic replays. */
  timestamp?: number;
  /** Trusted users (mods, VIPs, subs...) skip behaviour checks and link penalties. */
  trusted?: boolean;
  /** Platform hint that this is a first-time chatter / fresh account (e.g. Twitch "first-msg"). */
  newUser?: boolean;
}

export interface CheckResult {
  verdict: Verdict;
  score: number;
  /** Rule / signal ids that contributed. Empty for clean messages. */
  reasons: string[];
  /** Feature bitmask (see features.ts / describeFeatures()). */
  features: number;
  messageId?: string;
}

/** One rule hit (or near-hit) seen while explaining a message. */
export interface ExplainMatch {
  rule: string;
  /** Where it matched. */
  stage: "normalized" | "compact" | "regex-trigger" | "regex" | "domain" | "shape";
  /** Matched text on that surface, when there is one. */
  text?: string;
  /** Position on the surface [start, end). */
  span?: [number, number];
  /** false = the automaton matched but a boundary check rejected it. */
  accepted: boolean;
  why: string;
}

/** One step of the cost ladder: did it run, and why / why not. */
export interface LadderStep {
  level: number;
  name: string;
  ran: boolean;
  why: string;
}

/** Explain mode: everything the engine did for one message, deterministic. */
export interface ExplainResult extends CheckResult {
  featureNames: string[];
  route: "ascii-bytes" | "unicode-fold" | "empty";
  surfaces: { normalized: string; compact: string };
  matches: ExplainMatch[];
  ladder: LadderStep[];
  /** How the verdict was resolved from floors and score thresholds. */
  decision: string;
  /** Engine fingerprint (version + Unicode tables + semantic config). */
  fingerprint: string;
}

interface RuleBase {
  id: string;
  severity: Severity;
  /** Contribution to the total score (integer). Ignored for allow rules, which suppress instead. */
  score?: number;
  /**
   * Allow rules only (required for phrase/regex allow rules): which rules this allow rule may
   * suppress when both fire. Exact ids, "prefix.*", or "*". A wildcard never suppresses a
   * block-severity rule; block rules must be named exactly (explicit overrides only).
   */
  overrides?: string[];
  /**
   * log / escalate rules only: block rules (exact ids) this rule turns into escalate when both fire.
   * For counter-speech and quotation markers ("is a slur", "stop saying"): a quoted or denounced
   * term goes to the AI instead of being blocked. Demotion never allows, so appending a marker to
   * real abuse only buys an AI review (docs/POLICY.md).
   */
  demotes?: string[];
}

/** Literal phrases, matched with Aho-Corasick. */
export interface PhraseRule extends RuleBase {
  kind: "phrase";
  patterns: string[];
  /** Defaults to ["normalized"]. Add "compact" to catch "f r 3 3  f.o.l.l.o.w.e.r.s" style obfuscation. */
  forms?: Form[];
  /**
   * Require the match to start and end on original token boundaries (default true).
   * Prevents "Scunthorpe" false positives on both surfaces. false = substring match.
   */
  wholeWord?: boolean;
  /**
   * Severity when the phrase matched ONLY on the compact surface (obfuscated). Default: same as
   * severity. Use "escalate" to send aggressive-normalization hits to the AI tier instead of blocking
   * Compact text is powerful but risky, so it is used mostly for review scoring.
   */
  compactSeverity?: "escalate" | "block";
  /**
   * Severity when a pattern of 6+ units occurs INSIDE a longer token ("xxtermxx"), which the
   * whole-word check otherwise rejects. Fires "<id>@embedded". Usually "escalate": long terms
   * rarely hide inside innocent words, but the AI should judge. Costs no extra scan.
   */
  embedded?: "escalate" | "block";
  /**
   * Severity when the phrase is spelled backwards ("mret" for "term"), on the same forms. Fires
   * "<id>@reversed". Usually "escalate": some reversed words are real words. Adds one automaton
   * pattern per pattern, no extra pass.
   */
  reversed?: "escalate" | "block";
}

/**
 * Regex over the normalized surface (lowercase words separated by single spaces), run by castmod's
 * own linear-time engine (src/regex.ts): no backtracking, so no ReDoS, same result everywhere.
 * Regex is the expensive tier, so it is gated:
 *  - "auto" (default): castmod extracts literals of which one must occur in every match and only
 *    runs the regex when Aho-Corasick finds one. Sound by construction: gating never changes a
 *    result. Patterns with no usable literal (e.g. "\\w+") are rejected under "auto".
 *  - "always": run on every message.
 *  - "warm": run only when something else already looked suspicious (another rule fired, or
 *    links / non-ASCII / leet symbols / invisible characters). Can change results; opt-in.
 *  - "digits": run only when the normalized surface has at least minDigits ASCII digits. For
 *    number-shaped patterns (phone numbers, ids) that have no literal to gate on. Sound when every
 *    match of the pattern contains minDigits digits; that is the rule author's claim (test it).
 */
export interface RegexRule extends RuleBase {
  kind: "regex";
  pattern: string;
  gate?: "auto" | "always" | "warm" | "digits";
  /** gate "digits" only: the fewest ASCII digits any match contains. */
  minDigits?: number;
}

/** Block or flag links by domain (suffix match: "example.com" covers "a.example.com"). */
export interface DomainRule extends RuleBase {
  kind: "domain";
  domains: string[];
}

export interface ShapeRule extends RuleBase {
  kind: "shape";
  /** Fires when one character repeats more than this many times in a row. */
  maxRepeatedRun?: number;
  /** Fires when uppercase/letters ratio exceeds this (only counted at >= 12 letters). */
  maxCapsRatio?: number;
  /** Fires when the message is longer than this (UTF-16 units). */
  maxLength?: number;
  /**
   * Fires when the normalized surface (40+ units) is more than this many whole repetitions of one
   * phrase of 3+ units: copy-paste walls. Character floods are maxRepeatedRun's job.
   */
  maxPhraseRepeats?: number;
}

export type Rule = PhraseRule | RegexRule | DomainRule | ShapeRule;

export interface RateConfig {
  /** Burst size per user. */
  burst: number;
  /** Tokens refilled per second per user. */
  perSecond: number;
  /** Score added when a user is over the limit. */
  score: number;
  /** After running dry, keep flagging every message until this long after the last over-limit one. Default 10_000. */
  cooldownMs?: number;
  /**
   * Verdict for over-limit messages. "block" (default) throttles them: flooding is a fact about
   * behaviour, not a judgement of content, and an AI can't add context to "30 messages in 10 s",
   * so escalating would only cost money. "escalate" sends them to the AI tier instead.
   */
  action?: "block" | "escalate";
}

export interface RepeatConfig {
  /** Same normalized message from the same user more than this many times, each copy within windowMs of the last. */
  userMax: number;
  /** Raid / copypasta: decayed count of one message across the channel must exceed this... */
  channelMax: number;
  /** ...and be more than this share of recent channel traffic. Default 0.05. */
  raidShare?: number;
  /**
   * Raid scoring only applies to accounts with at most this many messages seen (default 3), so a
   * hype wave from regulars ("TEAM BLUE LETS GO" x60) is not punished. ChatMessage.newUser overrides.
   */
  newUserMessages?: number;
  windowMs: number;
  /** Score for a repeated message from one user. */
  score: number;
  /** Score for a raid / copypasta signal. Default 40. */
  raidScore?: number;
  /** Lines shorter than this (normalized) are not tracked for per-user repeats. Default 6. */
  minLen?: number;
  /** Verdict for a user's repeated copies beyond userMax: "block" (default, a duplicate filter) or "escalate". Raids always escalate. */
  action?: "block" | "escalate";
}

/** What a "weird shape" signal does: escalate (default) to the AI tier, log a reason only, or off. */
export type AnomalyAction = "escalate" | "log" | "off";

/**
 * "Weird shape" signals: castmod doesn't understand the text, it only notices it is shaped unusually
 * and refuses to wave it through cheaply. They can escalate, never block (docs/SCOPE.md).
 */
export interface AnomalyConfig {
  /** A word mixing Latin / Cyrillic / Greek letters ("frее" with Cyrillic е). UTS #39 s5. */
  mixedScript?: AnomalyAction;
  /** 3+ styled letters: fullwidth, math alphanumerics, circled / negative letters. */
  styled?: AnomalyAction;
  /** Combining marks stacked 3+ deep on one character. */
  zalgo?: AnomalyAction;
  /** The message's main script is rare in this channel (needs channelId). */
  unusualScript?: AnomalyAction;
  /** "Rare" = below this share of recent channel messages. Default 0.02. */
  unusualShare?: number;
  /** Minimum letters of the foreign script before it counts. Default 3. */
  minForeignLetters?: number;
}

export interface CastConfig {
  rules: Rule[];
  thresholds?: { escalate: number; block: number };
  /** Score for a link to a domain no rule mentions. Default: the escalate threshold, so such a link from an untrusted sender escalates. */
  unknownLinkScore?: number;
  /** Block every message from an untrusted sender that contains a link, trusted domains included. Default false. */
  blockLinks?: boolean;
  rate?: RateConfig | false;
  anomaly?: AnomalyConfig;
  repeat?: RepeatConfig | false;
  /** Content-verdict cache size (keyed by raw text; a text is admitted the 2nd time it is seen). 0 disables. Default 16384. */
  cacheSize?: number;
  /** Hard cap on input length; longer text only has its prefix scanned. Default 4096 (Discord Nitro limit is 4000). */
  maxInputLength?: number;
  /**
   * What to do with text longer than maxInputLength. "escalate" (default) sets an escalate floor with
   * reason input.truncated, so padding can't push a term past the scanned prefix. "scan-prefix"
   * just scans the prefix.
   */
  overlong?: "escalate" | "scan-prefix";
  /** Memory budget per phrase automaton; a rule set that needs more is rejected at load. Default 64 MB. */
  maxAutomatonBytes?: number;
  /**
   * "global" (default): one rate / repeat state per user across all channels. "channel": per
   * (channel, user) pair, so `serve --shards N` gives exactly the same verdicts as one engine
   * (each shard owns whole channels). Use "channel" when sharding; it is in the fingerprint.
   */
  userScope?: "global" | "channel";
  /** Max tracked users / channels before oldest are evicted. Default 100_000. */
  maxTrackedKeys?: number;
  /**
   * Time source for messages without a timestamp. Default Date.now. For fully deterministic runs
   * (replays, tests, audits) either pass timestamps on every message or inject a clock here:
   * outputs are then a pure function of (config, message sequence).
   */
  clock?: () => number;
}
