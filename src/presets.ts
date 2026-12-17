/**
 * Data-only configuration presets. Spread one into a
 * config and add rules:  new Cast({ ...presets.tiny, rules })
 *
 * Every preset gives identical verdicts for the same rules except where a bound is reached
 * (input length, tracked users); they trade memory for headroom, not accuracy.
 */
import type { Category } from "./labels.js";
import type { CastConfig } from "./types.js";

type Preset = Omit<CastConfig, "rules">;

export const presets: { tiny: Preset; standard: Preset; heavy: Preset } = {
  /** Weak hardware (Raspberry Pi, 128 MB containers): small cache and state, ~6 MB total. */
  tiny: { cacheSize: 1024, maxTrackedKeys: 10_000, maxInputLength: 1000, maxAutomatonBytes: 8 * 1048576 },
  /** The defaults: a laptop or a small VPS running many busy channels. */
  standard: {},
  /** Strong server, very large rule sets, many channels: bigger cache and state. */
  heavy: { cacheSize: 65_536, maxTrackedKeys: 1_000_000, maxAutomatonBytes: 256 * 1048576 },
};

export type Strictness = "relaxed" | "standard" | "strict";

/** A block threshold no score reaches: blocks then come only from block-severity rules and throttles. */
export const UNREACHABLE_SCORE = 1_000_000;

/**
 * Policy strictness presets (docs/POLICY.md). Unlike the sizing presets above these DO change
 * verdicts. They only set scoring knobs; which rules exist is the packs' job.
 *
 * All three make a block threshold unreachable: two escalate-only rules can no longer add up to
 * a block. Measured on an earlier build with a reachable threshold: "never send btc to anyone,
 * free followers sites are scams" scored 50 + 45 = 95 >= 80 and was blocked; it is a warning, the
 * case docs/SCOPE.md reserves for the AI. Blocks come only from block-severity rules and throttles.
 */
export const strictnessPresets: Record<Strictness, Pick<CastConfig, "thresholds" | "unknownLinkScore">> = {
  /** Fewer escalations: two weak signals (unknown link + caps) are not enough on their own. */
  relaxed: { thresholds: { escalate: 40, block: UNREACHABLE_SCORE }, unknownLinkScore: 10 },
  /** The policy default: engine thresholds, but only certain content blocks. Unknown links from untrusted senders escalate. */
  standard: { thresholds: { escalate: 30, block: UNREACHABLE_SCORE }, unknownLinkScore: 30 },
  /** More escalations (threshold 20); unknown links from untrusted senders escalate, as in standard. */
  strict: { thresholds: { escalate: 20, block: UNREACHABLE_SCORE }, unknownLinkScore: 30 },
};

/** Audience presets with neutral names (never rating marks). See docs/POLICY.md §5 for the mapping. */
export type AgeTier = "kids-u9" | "kids-u13" | "teen" | "general" | "floor";

/** What a category override does to every rule in that category (allow rules are never touched). */
export type CategoryAction = "block" | "escalate" | "log" | "off";

export interface AgeTierPreset {
  audience: string;
  strictness: Strictness;
  /** Category actions; a category left out keeps each rule's own severity. Blocks stay within pack ceilings. */
  categories: Partial<Record<Category, CategoryAction>>;
  /** Extra packs this tier turns on. */
  packs: string[];
  /** "escalate": every unknown link from an untrusted sender escalates. */
  unknownLinks: "default" | "escalate";
  /** COPPA delete-before-posting mode: cast.coppa on, pii blocks, no text kept (cache off, explain redacted). */
  coppa: boolean;
  /** Public guidance and precedents the tier is modelled on (docs/safety-standards.html). */
  modelledOn: string;
  /** castmod is one layer: what this tier is meant to be combined with. */
  combineWith: string[];
}

const KIDS: Partial<Record<Category, CategoryAction>> = {
  profanity_mild: "block", profanity_strong: "block", hate: "block", counter_speech: "off", insult: "block", threat: "escalate",
  sexual: "block", self_harm: "block", dangerous_stunt: "block", harmful_substance: "block", grooming: "block", grooming_signal: "block", illegal: "block", pii: "block", pii_disclosure: "escalate",
  malicious_link: "block", link_shortener: "block",
};

/**
 * Age tiers help an operator configure castmod for an audience; castmod is one layer used together with
 * an AI moderator, human moderators and platform features. A category set to "block" blocks only
 * through rules the operator vouched for: a list-backed rule blocks only if its list is marked
 * unambiguous, otherwise it escalates (castmod can't read context or intent). Self-harm, grooming,
 * threats and illegal content are flagged for human review in audit records, whatever the verdict.
 * Scam phrases escalate in every tier: warnings quote them.
 */
export const ageTiers: Record<AgeTier, AgeTierPreset> = {
  "kids-u9": {
    audience: "under 9",
    strictness: "strict",
    categories: { ...KIDS, counter_speech: "log" },
    packs: ["cast.coppa", "cast.promo"],
    unknownLinks: "escalate",
    coppa: true,
    modelledOn: "Helps with under-9 audiences. Modelled on ESRB E / PEGI 3 language, the Xbox Friendly filter and Roblox under-13 filtering. For this age, chat off or preset phrases are better than any free-text filter; this is castmod's strictest free-text setting.",
    combineWith: ["an AI moderator for escalations", "human moderators who review flagged and appealed messages", "age assurance", "block, mute and report features", "parental controls"],
  },
  "kids-u13": {
    audience: "9 to 12",
    strictness: "strict",
    categories: { ...KIDS, profanity_mild: "log", counter_speech: "log" },
    packs: ["cast.coppa", "cast.promo"],
    unknownLinks: "escalate",
    coppa: true,
    modelledOn: "Helps with 9-12 audiences. Modelled on ESRB E10+ / PEGI 7-12 language; supports COPPA 16 CFR 312.2 delete-before-posting; OSA s.61 and s.62 kinds blocked where the operator's lists are marked unambiguous, escalated otherwise.",
    combineWith: ["an AI moderator for escalations", "human moderators who review flagged and appealed messages", "age assurance", "block, mute and report features", "parental controls"],
  },
  teen: {
    audience: "13 to 17",
    strictness: "standard",
    categories: { profanity_mild: "log", profanity_strong: "escalate", hate: "block", insult: "escalate", threat: "escalate", sexual: "block", self_harm: "block", dangerous_stunt: "escalate", harmful_substance: "escalate", grooming: "block", grooming_signal: "escalate", illegal: "block", pii: "escalate", malicious_link: "block" },
    packs: [],
    unknownLinks: "default",
    coppa: false,
    modelledOn: "Helps with 13-17 audiences. Modelled on MPA PG-13 language guidance and ESRB T, adapted from whole works to single messages, and on Discord's teen defaults.",
    combineWith: ["an AI moderator for escalations", "human moderators who review flagged and appealed messages", "age assurance", "block, mute and report features", "per-user friends-only or DM settings"],
  },
  general: {
    audience: "18 and over",
    strictness: "standard",
    categories: { profanity_mild: "log", profanity_strong: "log", hate: "block", insult: "escalate", threat: "escalate", sexual: "escalate", self_harm: "escalate", grooming: "block", grooming_signal: "escalate", illegal: "block", malicious_link: "block" },
    packs: [],
    unknownLinks: "default",
    coppa: false,
    modelledOn: "Helps with adult audiences. Modelled on the Xbox Mature filter and PEGI 16: adult language allowed, the floor stays.",
    combineWith: ["an AI moderator for escalations", "human moderators and an appeal path", "block, mute and report features"],
  },
  floor: {
    audience: "opt-in adult spaces",
    strictness: "relaxed",
    categories: { profanity_mild: "off", profanity_strong: "off", hate: "off", counter_speech: "off", insult: "off", sexual: "off", pii: "off", spam: "off", link_shortener: "off", threat: "escalate", self_harm: "escalate", grooming: "block", grooming_signal: "escalate", illegal: "block", malicious_link: "block" },
    packs: [],
    unknownLinks: "default",
    coppa: false,
    modelledOn: "Supports opt-in adult spaces with only a minimum: the floor idea from brand-safety practice and the DSA 'Protection of minors' and 'Scams and/or fraud' categories. Only grooming, illegal content and known-bad links (where the operator's lists are marked unambiguous) block; threats and self-harm still escalate for human review.",
    combineWith: ["an AI moderator for escalations", "human moderators and an appeal path", "block, mute and report features"],
  },
};
