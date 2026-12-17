/**
 * Per-channel policy over global defaults (docs/POLICY.md, docs/RULES.md).
 *
 * A channel policy compiles to an ordinary CastConfig, so every verdict is still a pure function
 * of (fingerprint, message sequence). Channels with the same effective policy share one engine;
 * PolicyEngine routes each message to its channel's engine (and, when the channel has a
 * `strangers` overlay, to a second engine for messages from strangers).
 *
 * Scoring settings, least to most specific (each comes from the most specific layer that sets it):
 *   1. engine defaults (src/engine.ts)
 *   2. global ageTier's strictness         GlobalPolicy.ageTier
 *   3. global strictness preset            GlobalPolicy.strictness (default "standard")
 *   4. global config                       GlobalPolicy.config
 *   5. channel ageTier's strictness        ChannelPolicy.ageTier
 *   6. channel strictness preset           ChannelPolicy.strictness
 *   7. channel explicit settings           ChannelPolicy.thresholds
 *   8. channel feature switches            languages, links.unknown (derived from the final thresholds)
 * Rules, least to most specific: pack defaults; global ageTier categories (dropped when the
 * channel has its own ageTier); global categories; global rule overrides; channel ageTier
 * categories; channel categories; emoteHeavy; channel rule overrides; channel link lists.
 * Invariants no layer can change: pack ceilings, locked packs (a channel may only tighten them),
 * demotion never allows, behaviour-only totals never block, weird-shape signals never block.
 */
import { builtinPacks, defaultPackIds, namePack } from "./defaults.js";
import { Cast } from "./engine.js";
import type { Category } from "./labels.js";
import type { MaskOptions } from "./mask.js";
import { Normalizer } from "./normalize.js";
import { FEAT_RATE, FEAT_REPEAT } from "./features.js";
import { composePacks, severityRank, type PackManifestEntry, type PackOverride, type ResolvedLists, type RuleLabels, type RuleMeta, type RuleOverride, type RulePack } from "./packs.js";
import { ageTiers, strictnessPresets, UNREACHABLE_SCORE, type AgeTier, type CategoryAction, type Strictness } from "./presets.js";
import type { CastConfig, ChatMessage, CheckResult, ExplainResult, Rule, Verdict } from "./types.js";
import { asciiLower, ConfigError, validateChannelPolicy, validateConfig, validatePolicy } from "./validate.js";

export interface LinkPolicy {
  /** Domains this channel allows (its own site, merch store). Removes them from non-locked flagging rules. */
  allow?: string[];
  /** Domains this channel blocks. Removes them from allow / escalate rules. */
  block?: string[];
  /** Links to domains no rule names: "default" (preset score), "escalate" (always), "ignore" (score 0). */
  unknown?: "default" | "escalate" | "ignore";
}

/** Stricter settings for messages from strangers (Xbox / Discord pattern). Fields replace the channel's; categories merge. */
export interface AudienceOverlay {
  ageTier?: AgeTier;
  strictness?: Strictness;
  thresholds?: { escalate: number; block: number };
  categories?: Partial<Record<Category, CategoryAction>>;
  links?: LinkPolicy;
}

export interface ChannelPolicy {
  /** Audience preset: "kids-u9", "kids-u13", "teen", "general" or "floor" (presets.ts ageTiers). */
  ageTier?: AgeTier;
  strictness?: Strictness;
  thresholds?: { escalate: number; block: number };
  /** Per-category actions ("block" / "escalate" / "log" / "off"), like Twitch AutoMod's category levels. */
  categories?: Partial<Record<Category, CategoryAction>>;
  links?: LinkPolicy;
  /** "learn" (default): a script rare in this channel escalates. "multilingual": logged only. */
  languages?: "learn" | "multilingual";
  /** Emote / hype-heavy chat: caps don't score and character floods score less (non-locked shape pack only). */
  emoteHeavy?: boolean;
  /** Per pack id: enable / disable packs, override rules. Locked packs may only be tightened. */
  packs?: Record<string, PackOverride>;
  /** Display names to protect from impersonation (checkName). The channel owner's own account must be exempted by the caller. */
  protectedNames?: string[];
  /** Applied on top for messages from strangers (check(msg, { relation: "stranger" }), or msg.newUser). */
  strangers?: AudienceOverlay;
}

export interface GlobalPolicy {
  /** Available packs, in composition order. Default: the built-in packs. */
  packs?: RulePack[];
  /** Packs on unless a channel turns them off. Default: built-in defaults (promo and coppa are opt-in). */
  enabled?: string[];
  /** Packs channels may only tighten: no disabling, no lower severity / score, no removed terms. */
  locked?: string[];
  /** Global rule overrides per pack id. */
  overrides?: Record<string, PackOverride>;
  /** Private term lists (packfs.ts loadPrivateLists). */
  lists?: ResolvedLists;
  /**
   * List names whose rules may block (in addition to lists marked "#! unambiguous" in their file).
   * Every other list-backed block escalates instead: castmod can't read context or intent.
   */
  unambiguous?: string[];
  /** Audience preset for every channel without its own. */
  ageTier?: AgeTier;
  strictness?: Strictness;
  /** Per-category actions for every channel. */
  categories?: Partial<Record<Category, CategoryAction>>;
  /** Engine settings for every channel (rate, repeat, anomaly, sizes...). No rules: those come from packs. */
  config?: Omit<CastConfig, "rules">;
  channels?: Record<string, ChannelPolicy>;
  /** Distinct compiled policies (engines) before setChannel refuses. Default 64. */
  maxPolicies?: number;
}

export interface CompiledPolicy {
  config: CastConfig;
  /** Engine fingerprint of this policy (same as Cast.fingerprint). */
  fingerprint: string;
  ageTier: AgeTier | null;
  strictness: Strictness;
  /** "coppa": no message text is kept (cache off) or shown (explain redacted). */
  privacy: "standard" | "coppa";
  /** Effective category actions (channel over global). */
  categories: Partial<Record<Category, CategoryAction>>;
  /** Which layer set each scoring setting. */
  layers: Record<string, string>;
  packs: PackManifestEntry[];
  /** rule id -> "<pack>@<version>#<hash>" (channel link rules: "channel@<channel>"). */
  provenance: Record<string, string>;
  /** rule id -> pack, category and external labels. */
  meta: Record<string, RuleMeta>;
}

export interface PolicyExplain extends ExplainResult {
  policy: {
    channel: string | null;
    relation: Relation;
    ageTier: AgeTier | null;
    strictness: Strictness;
    privacy: "standard" | "coppa";
    layers: Record<string, string>;
    packs: string[];
    provenance: Record<string, string>;
  };
}

/** Who sent the message relative to the audience: "stranger" picks the channel's strangers overlay. */
export type Relation = "known" | "stranger";
export interface CheckContext {
  /** Default: "stranger" when msg.newUser is true, else "known". */
  relation?: Relation;
}

/**
 * One line per moderation decision, for audit logs and appeals (docs/POLICY.md §6). Never contains
 * the message text. Follows the Santa Clara Principles 2.0 notice items: the rule (ruleIds), how
 * it was detected (detection), and whether a person must look at it (humanReview).
 */
export interface AuditRecord {
  /** The message timestamp, or null when the message had none. */
  ts: number | null;
  channelId: string | null;
  userId: string | null;
  messageId: string | null;
  relation: Relation;
  verdict: Verdict;
  score: number;
  reasons: string[];
  /** Rule ids behind the reasons (suppression, demotion and shadow suffixes removed). */
  ruleIds: string[];
  /** castmod categories of those rules. */
  categories: string[];
  /** External labels of those rules, deduplicated per scheme. */
  labels: { osa: string[]; dsa: string[]; llamaGuard: string[]; openai: string[] };
  /** Always "automated": castmod is the automated detector. The AI tier or a person records its own decision. */
  detection: "automated";
  /** true when a rule in a safety-of-life or child-safety category fired (self-harm, threats, grooming, illegal). */
  humanReview: boolean;
  /** "content": reproducible from (fingerprint, text) alone. "behaviour": needs the message sequence (replay). */
  basis: "content" | "behaviour";
  fingerprint: string;
  /** Packs that produced a reason, as pack fingerprints. */
  packs: string[];
  /** For moderators: what decided the verdict, in words. */
  explanation: string;
  /** For the sender (block / escalate), in plain words, with the way to reach a person. null on allow. */
  notice: string | null;
}

/** Plain-language names of the categories, for explanations and notices. */
export const CATEGORY_TEXT: Record<Category, string> = {
  profanity_mild: "mild language", profanity_strong: "strong language", hate: "hateful slurs", counter_speech: "quoting or denouncing a slur",
  insult: "insults", threat: "threats", sexual: "sexual content", self_harm: "self-harm", dangerous_stunt: "dangerous challenges", harmful_substance: "harmful substances", grooming: "the safety of minors",
  grooming_signal: "the safety of minors", illegal: "illegal content", pii: "personal information", pii_disclosure: "sharing personal details", scam: "scams",
  malicious_link: "known harmful links", link_shortener: "shortened links", spam: "spam", promo: "self-promotion",
  shape: "message shape (floods, walls, caps)", impersonation: "impersonation",
};

/** Categories whose hits always need a person, whatever the verdict (POLICY.md §3). */
export const HUMAN_REVIEW_CATEGORIES: readonly Category[] = ["self_harm", "threat", "grooming", "grooming_signal", "illegal"];

const DSA_COUNTRIES = ["AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE", "IS", "IT", "LI", "LT", "LU", "LV", "MT", "NL", "NO", "PL", "PT", "RO", "SE", "SI", "SK"] as const;

export interface StatementOptions {
  /** The final decision when castmod escalated: who made it. Omit for a castmod block. */
  final?: { verdict: "block"; by: "ai" | "human" };
  /** Platform-unique id of the content (puid): letters, digits, _ and -. Default: messageId. */
  puid?: string;
  /** EU/EEA country codes the restriction applies in. Default: all 30. */
  territorialScope?: string[];
  /** YYYY-MM-DD. Default: the message timestamp's UTC date. */
  applicationDate?: string;
  /** Set when the rule enforces a law rather than your terms: switches decision_ground to illegal content. */
  illegalContentLegalGround?: string;
  /** Where the user can appeal (internal complaint handling, Art. 17(3)(f)). */
  appeal?: string;
}

/**
 * Fields of an EU DSA Art. 17 statement of reasons, named as in the DSA Transparency Database API
 * (transparency.dsa.ec.europa.eu/page/api-documentation), plus `cast` details for your own records.
 * Producing it does not make anyone compliant: you decide when a statement is due and submit it.
 */
export interface DsaStatementOfReasons {
  decision_visibility: ["DECISION_VISIBILITY_CONTENT_REMOVED"];
  decision_ground: "DECISION_GROUND_INCOMPATIBLE_CONTENT" | "DECISION_GROUND_ILLEGAL_CONTENT";
  incompatible_content_ground?: string;
  incompatible_content_explanation?: string;
  illegal_content_legal_ground?: string;
  category: string;
  content_type: ["CONTENT_TYPE_TEXT"];
  automated_detection: "Yes";
  automated_decision: "AUTOMATED_DECISION_FULLY" | "AUTOMATED_DECISION_PARTIALLY";
  source_type: "SOURCE_VOLUNTARY";
  decision_facts: string;
  territorial_scope: string[];
  application_date: string;
  puid: string;
  cast: { ruleIds: string[]; packs: string[]; fingerprint: string; appeal: string };
}

const PRESET_KEYS = ["thresholds", "unknownLinkScore"] as const;

/** Compile the effective policy for one channel (undefined = the global default). Throws ConfigError. */
export function compilePolicy(global: GlobalPolicy, channel?: ChannelPolicy, channelId?: string): CompiledPolicy {
  return build(global, channel, channelId).policy;
}

/** The channel policy as seen by a stranger: the overlay's fields replace the channel's, categories merge. */
function withStrangers(ch: ChannelPolicy): ChannelPolicy {
  const s = ch.strangers ?? {};
  return {
    ...ch,
    strangers: undefined,
    ageTier: s.ageTier ?? ch.ageTier,
    strictness: s.strictness ?? ch.strictness,
    thresholds: s.thresholds ?? ch.thresholds,
    links: s.links ? { ...ch.links, ...s.links } : ch.links,
    categories: { ...ch.categories, ...s.categories },
  };
}

function build(global: GlobalPolicy, channel: ChannelPolicy | undefined, channelId: string | undefined): { policy: CompiledPolicy; cast: Cast } {
  validatePolicy({ ...global, channels: undefined });
  if (channel !== undefined) validateChannelPolicy(channel, channelId === undefined ? "channel policy" : `channel "${channelId}"`);
  const packs = global.packs ?? [...builtinPacks];
  const byId = new Map(packs.map((p) => [p.pack, p]));
  const locked = new Set(global.locked ?? []);
  for (const id of locked) if (!byId.has(id)) throw new ConfigError(`locked names unknown pack "${id}"`);
  const enabled = new Set(global.enabled ?? defaultPackIds.filter((id) => byId.has(id)));
  for (const id of enabled) if (!byId.has(id)) throw new ConfigError(`enabled names unknown pack "${id}"`);
  const ch = channel ?? {};
  const where = channelId === undefined ? "default policy" : `channel "${channelId}"`;
  const gTier = global.ageTier;
  const cTier = ch.ageTier;
  const tier = cTier ?? gTier ?? null;

  // ---- scoring settings, layered ----
  const layers: Record<string, string> = {};
  const settings: Omit<CastConfig, "rules"> = {};
  const put = (layer: string, src: Partial<CastConfig>) => {
    for (const [k, v] of Object.entries(src)) {
      if (v === undefined || k === "rules") continue;
      (settings as Record<string, unknown>)[k] = v;
      layers[k] = layer;
    }
  };
  let strictness: Strictness = "standard";
  if (gTier) put(`global.ageTier(${gTier})`, strictnessPresets[(strictness = ageTiers[gTier].strictness)]);
  if (global.strictness || !gTier) put(`global.strictness(${(strictness = global.strictness ?? "standard")})`, strictnessPresets[strictness]);
  put("global.config", global.config ?? {});
  if (cTier) put(`channel.ageTier(${cTier})`, strictnessPresets[(strictness = ageTiers[cTier].strictness)]);
  if (ch.strictness) put(`channel.strictness(${(strictness = ch.strictness)})`, strictnessPresets[ch.strictness]);
  if (ch.thresholds) put("channel.thresholds", { thresholds: ch.thresholds });
  const unknown = ch.links?.unknown ?? (tier && ageTiers[tier].unknownLinks === "escalate" ? "escalate" : "default");
  const unknownLayer = ch.links?.unknown ? `channel.links.unknown(${unknown})` : `ageTier(${tier}).unknownLinks`;
  if (unknown === "escalate") put(unknownLayer, { unknownLinkScore: Math.max(settings.unknownLinkScore ?? 15, settings.thresholds?.escalate ?? 30) });
  else if (unknown === "ignore") put(unknownLayer, { unknownLinkScore: 0 });
  if (ch.languages === "multilingual") put("channel.languages(multilingual)", { anomaly: { ...settings.anomaly, unusualScript: "log" } });
  const coppa = tier !== null && ageTiers[tier].coppa;
  // COPPA: the content cache would keep raw texts in memory; it never changes a verdict, so it can go.
  if (coppa) put(`ageTier(${tier}).coppa`, { cacheSize: 0 });
  for (const k of PRESET_KEYS) layers[k] ??= "engine default";

  // ---- categories and packs ----
  for (const id of Object.keys(ch.packs ?? {})) if (!byId.has(id)) throw new ConfigError(`${where}: packs names unknown pack "${id}"`);
  const tierPacks = new Set([...(gTier && !cTier ? ageTiers[gTier].packs : []), ...(cTier ? ageTiers[cTier].packs : [])]);
  for (const id of tierPacks) if (!byId.has(id)) throw new ConfigError(`${where}: age tier "${tier}" needs pack "${id}", which is not among the available packs`);
  const gCats = { ...(gTier && !cTier ? ageTiers[gTier].categories : {}), ...global.categories };
  const cCats = { ...(cTier ? ageTiers[cTier].categories : {}), ...ch.categories };
  const overrides: Record<string, PackOverride> = {};
  const selected: RulePack[] = [];
  for (const p of packs) {
    const g = mergeOverrides(categoryOverride(p, gCats), global.overrides?.[p.pack]);
    const implied = ch.emoteHeavy && p.pack === "cast.shape" && !locked.has(p.pack) ? emoteOverride(p) : undefined;
    const c = mergeOverrides(mergeOverrides(categoryOverride(p, cCats), implied), ch.packs?.[p.pack]);
    if (c && locked.has(p.pack)) checkTighten(p, g, c, where);
    const on = ch.packs?.[p.pack]?.enabled ?? global.overrides?.[p.pack]?.enabled ?? (enabled.has(p.pack) || tierPacks.has(p.pack));
    if (!on) continue;
    selected.push(p);
    const merged = mergeOverrides(g, c);
    if (merged) overrides[p.pack] = { ...merged, enabled: true };
  }
  const comp = composePacks(selected, { overrides, lists: global.lists, ambiguousBlocks: "escalate", unambiguous: global.unambiguous });
  let rules = comp.rules;
  const provenance = { ...comp.provenance };

  // ---- channel link lists (most specific; "most specific domain wins" at lookup time) ----
  if (ch.links?.allow?.length || ch.links?.block?.length) {
    const lockedRules = new Set(comp.manifest.filter((m) => locked.has(m.pack)).flatMap((m) => m.rules));
    const norm = (d: string) => asciiLower(d).replace(/^\.+/, "");
    const allow = [...new Set((ch.links.allow ?? []).map(norm))];
    const block = [...new Set((ch.links.block ?? []).map(norm))];
    for (const d of allow) if (block.includes(d)) throw new ConfigError(`${where}: domain "${d}" is in both links.allow and links.block`);
    const take = (d: string, keep: (r: Rule) => boolean, verb: string): boolean => {
      let already = false;
      rules = rules.flatMap((r) => {
        if (r.kind !== "domain" || !r.domains.some((x) => norm(x) === d)) return [r];
        if (keep(r)) {
          already = true;
          return [r];
        }
        if (lockedRules.has(r.id)) throw new ConfigError(`${where}: can't ${verb} "${d}": it is in locked rule "${r.id}"`);
        const domains = r.domains.filter((x) => norm(x) !== d);
        return domains.length ? [{ ...r, domains }] : [];
      });
      return already;
    };
    const extra: Rule[] = [];
    const allowNew = allow.filter((d) => !take(d, (r) => r.severity === "allow", "allow"));
    const blockNew = block.filter((d) => !take(d, (r) => r.severity === "block", "block"));
    if (allowNew.length) extra.push({ id: "channel.links_allow", kind: "domain", severity: "allow", domains: allowNew });
    if (blockNew.length) extra.push({ id: "channel.links_block", kind: "domain", severity: "block", domains: blockNew });
    for (const r of extra) provenance[r.id] = `channel@${channelId ?? "default"}`;
    rules = [...rules, ...extra];
  }

  const config: CastConfig = { ...settings, rules };
  validateConfig(config);
  checkUnreachable(config, where);
  const cast = new Cast(config);
  const categories = { ...gCats, ...cCats };
  return {
    policy: { config, fingerprint: cast.fingerprint, ageTier: tier, strictness, privacy: coppa ? "coppa" : "standard", categories, layers, packs: comp.manifest, provenance, meta: comp.meta },
    cast,
  };
}

/**
 * When the block threshold is UNREACHABLE_SCORE (every strictness preset), prove it: the largest total
 * score any message can reach (every positive rule score, the unknown-link score and every
 * behaviour score, all at once) must stay below it. Otherwise "only block rules and throttles
 * block" would not hold, so the policy is rejected (docs/POLICY.md, guarantee G1).
 */
function checkUnreachable(config: CastConfig, where: string): void {
  if (config.thresholds?.block !== UNREACHABLE_SCORE) return;
  const DEFAULT: Record<string, number> = { log: 0, allow: 0, escalate: 40, block: 100 };
  let bound = 0;
  for (const r of config.rules) bound += Math.max(0, r.severity === "allow" ? 0 : r.score ?? DEFAULT[r.severity]);
  bound += Math.max(0, config.unknownLinkScore ?? config.thresholds.escalate);
  if (config.rate !== false) bound += Math.max(0, config.rate?.score ?? 40);
  if (config.repeat !== false) bound += Math.max(0, config.repeat?.score ?? 45) + Math.max(0, config.repeat?.raidScore ?? 40);
  if (bound >= UNREACHABLE_SCORE) throw new ConfigError(`${where}: the scores of this policy can add up to ${bound}, reaching the "unreachable" block threshold ${UNREACHABLE_SCORE}; lower the scores, or set explicit thresholds if you really want score-based blocks`);
}

/** Category actions as rule overrides. Allow rules are never touched; demoting markers only switch on / off. */
function categoryOverride(p: RulePack, cats: Partial<Record<Category, CategoryAction>>): PackOverride | undefined {
  const rules: Record<string, RuleOverride> = {};
  for (const r of p.rules) {
    const a = r.category !== undefined && r.severity !== "allow" ? cats[r.category] : undefined;
    if (a === undefined) continue;
    if (a === "off") rules[r.id] = { enabled: false };
    else if (r.demotes === undefined) rules[r.id] = { severity: a };
  }
  return Object.keys(rules).length ? { rules } : undefined;
}

function emoteOverride(p: RulePack): PackOverride {
  const rules: Record<string, RuleOverride> = {};
  for (const r of p.rules) {
    if (r.id === "shape.caps") rules[r.id] = { enabled: false };
    if (r.id === "shape.char_flood") rules[r.id] = { score: 5 };
    if (r.id === "shape.repeated_phrase") rules[r.id] = { severity: "log", score: 15 };
  }
  return { rules };
}

/** Field-wise merge: b wins per field; pattern / domain edit lists are concatenated. */
function mergeOverrides(a: PackOverride | undefined, b: PackOverride | undefined): PackOverride | undefined {
  if (!a) return b;
  if (!b) return a;
  const rules: Record<string, RuleOverride> = { ...a.rules };
  for (const [id, o] of Object.entries(b.rules ?? {})) {
    const x = rules[id] ?? {};
    const cat = (k: "addPatterns" | "removePatterns" | "addDomains" | "removeDomains") => (x[k] || o[k] ? [...(x[k] ?? []), ...(o[k] ?? [])] : undefined);
    rules[id] = { ...x, ...o, addPatterns: cat("addPatterns"), removePatterns: cat("removePatterns"), addDomains: cat("addDomains"), removeDomains: cat("removeDomains") };
    for (const k of Object.keys(rules[id]) as (keyof RuleOverride)[]) if (rules[id][k] === undefined) delete rules[id][k];
  }
  return { enabled: b.enabled ?? a.enabled, rules };
}

/** A channel override of a locked pack may only make it stricter. */
function checkTighten(p: RulePack, g: PackOverride | undefined, c: PackOverride, where: string): void {
  const fail = (what: string) => {
    throw new ConfigError(`${where}: pack "${p.pack}" is locked; a channel may only tighten it (${what})`);
  };
  if (c.enabled === false) fail("can't disable it");
  for (const [id, o] of Object.entries(c.rules ?? {})) {
    const base = p.rules.find((r) => r.id === id);
    if (!base) continue; // composePacks reports unknown rules
    const eff = { ...base, ...g?.rules?.[id] } as Rule & RuleOverride;
    if (o.enabled === false) fail(`can't disable ${id}`);
    if (o.removePatterns?.length || o.removeDomains?.length) fail(`can't remove terms from ${id}`);
    if (o.severity !== undefined && severityRank(o.severity) < severityRank(eff.severity)) fail(`can't lower ${id} below ${eff.severity}`);
    if (o.score !== undefined && o.score < (eff.score ?? 0)) fail(`can't lower the score of ${id}`);
    if (o.compactSeverity === null || (o.compactSeverity && severityRank(o.compactSeverity) < severityRank((eff as { compactSeverity?: "escalate" | "block" }).compactSeverity ?? eff.severity)))
      fail(`can't lower compactSeverity of ${id}`);
  }
}

/**
 * Words that make a tier-1 term a direct address rather than a mention: "you are a X", "ur X",
 * "shut up X". Compared on the compact surface, so spacing and leetspeak don't matter.
 */
const ADDRESS_PREFIXES = ["", "you", "u", "ur", "your", "youre", "you re", "you are", "u r", "you are a", "you are an", "ur a", "u r a", "you re a", "your a", "youre a", "ya", "yo", "shut up", "shut up you"];

type Engine = {
  cast: Cast;
  policy: CompiledPolicy;
  users: Set<string>;
  /** "standalone" block rules -> compact forms of their terms. */
  standalone: Map<string, Set<string>>;
  severity: Map<string, string>;
};

const contextNz = new Normalizer(4096);
const compactOf = (t: string): string => (contextNz.run(t), contextNz.compactString());
let prefixes: string[] | null = null;

/** The message is the term alone, or a direct address (you are a X, @name X). */
function isStandalone(text: string, terms: Set<string>): boolean {
  prefixes ??= [...new Set(ADDRESS_PREFIXES.map(compactOf))].sort((a, b) => b.length - a.length);
  const body = text.trimStart().startsWith("@") ? text.trimStart().replace(/^@\S+\s*/, "") : text;
  const c = compactOf(body);
  for (const p of prefixes) {
    if (!c.startsWith(p)) continue;
    const rest = c.slice(p.length);
    if (terms.has(rest) || (rest.endsWith("s") && terms.has(rest.slice(0, -1)))) return true;
  }
  return false;
}

/**
 * Routes messages to per-channel engines. Channels whose effective policy is identical share one
 * engine (and its behaviour state). Changing a channel's policy moves it to another engine, which
 * resets that channel's rate / repeat / raid / script state (like a shard restart).
 */
export class PolicyEngine {
  private readonly global: GlobalPolicy;
  private readonly maxPolicies: number;
  private readonly engines = new Map<string, Engine>();
  private readonly route = new Map<string, { known: string; stranger: string }>();
  private readonly channelPolicies = new Map<string, ChannelPolicy>();
  private readonly names = new Map<string, Cast>();
  private readonly defaultKey: string;

  constructor(global: GlobalPolicy = {}) {
    this.global = global;
    this.maxPolicies = global.maxPolicies ?? 64;
    this.defaultKey = this.attach(build(global, undefined, undefined), null);
    for (const [id, p] of Object.entries(global.channels ?? {})) this.setChannel(id, p);
  }

  /** Set (or clear, with undefined) one channel's policy. Throws ConfigError and keeps the old one if invalid. */
  setChannel(channelId: string, policy: ChannelPolicy | undefined): void {
    let known = this.defaultKey;
    let stranger = this.defaultKey;
    if (policy !== undefined) {
      const k = build(this.global, policy, channelId);
      const s = policy.strangers ? build(this.global, withStrangers(policy), `${channelId} (strangers)`) : k;
      const fresh = new Set([k.policy.fingerprint, s.policy.fingerprint].filter((f) => !this.engines.has(f)));
      if (this.engines.size + fresh.size > this.maxPolicies) throw new ConfigError(`channel "${channelId}": more than ${this.maxPolicies} distinct policies (maxPolicies); share presets instead of per-channel tweaks`);
      known = this.attach(k, `${channelId}\u0000known`);
      stranger = this.attach(s, `${channelId}\u0000stranger`);
    }
    const prev = this.route.get(channelId);
    if (prev !== undefined) {
      if (prev.known !== known) this.detach(prev.known, `${channelId}\u0000known`);
      if (prev.stranger !== stranger) this.detach(prev.stranger, `${channelId}\u0000stranger`);
    }
    if (known === this.defaultKey && stranger === this.defaultKey) this.route.delete(channelId);
    else this.route.set(channelId, { known, stranger });
    this.names.delete(channelId);
    if (policy) this.channelPolicies.set(channelId, policy);
    else this.channelPolicies.delete(channelId);
  }

  /** The compiled policy a channel runs under (for strangers too, with relation "stranger"). */
  policyFor(channelId?: string, relation: Relation = "known"): CompiledPolicy {
    return this.engineFor(channelId, relation).policy;
  }

  check(msg: ChatMessage, ctx?: CheckContext): CheckResult {
    const e = this.engineFor(msg.channelId, relationOf(msg, ctx));
    return withContext(e, msg.text, e.cast.check(msg));
  }

  verdictOf(msg: ChatMessage, ctx?: CheckContext): Verdict {
    const e = this.engineFor(msg.channelId, relationOf(msg, ctx));
    const v = e.cast.verdictOf(msg);
    if (v !== "block" || e.standalone.size === 0) return v;
    // Rare path: recheck the content only (no behaviour state touched) to see why it blocked.
    const content = e.cast.checkText(msg.text);
    return withContext(e, msg.text, { ...content, verdict: "block", features: e.cast.lastFeatures }).verdict;
  }

  /**
   * The message text with matches hidden, using the rules of the message's channel (and its
   * strangers overlay). Same options as Cast.mask; content only, no behaviour state touched.
   */
  mask(msg: ChatMessage, opts?: MaskOptions, ctx?: CheckContext): string {
    return this.engineFor(msg.channelId, relationOf(msg, ctx)).cast.mask(msg.text, opts);
  }

  noteRaid(channelId: string, timestamp?: number, graceMs?: number): void {
    this.engineFor(channelId, "known").cast.noteRaid(channelId, timestamp, graceMs);
    this.engineFor(channelId, "stranger").cast.noteRaid(channelId, timestamp, graceMs);
  }

  /**
   * explain() plus the policy that produced the verdict: tier, layers, pack fingerprints, reason
   * provenance. Under a COPPA tier the surfaces and matched text are redacted: the result never
   * contains the message's text.
   */
  explain(msg: ChatMessage, opts: { observe?: boolean } & CheckContext = {}): PolicyExplain {
    const relation = relationOf(msg, opts);
    const e = this.engineFor(msg.channelId, relation);
    const out = e.cast.explain(msg, opts) as PolicyExplain;
    const prov: Record<string, string> = {};
    for (const r of out.reasons) {
      const id = ruleOf(r);
      if (e.policy.provenance[id]) prov[r] = e.policy.provenance[id];
    }
    const contextual = withContext(e, msg.text, out);
    if (contextual !== out) {
      out.verdict = "escalate";
      out.reasons = contextual.reasons;
      out.decision = "escalate: a tier-1 term used with other words (not alone and not a direct address); castmod can't read context, so a person or the AI decides";
      out.ladder.push({ level: 16, name: "policy: standalone check", ran: true, why: out.decision });
    }
    if (e.policy.privacy === "coppa") redact(out);
    out.policy = {
      channel: msg.channelId ?? null, relation, ageTier: e.policy.ageTier, strictness: e.policy.strictness, privacy: e.policy.privacy,
      layers: e.policy.layers, packs: e.policy.packs.map((p) => p.fingerprint), provenance: prov,
    };
    return out;
  }

  /** Audit line for a decision made by check() on this engine. Deterministic: same inputs, same record. Never contains text. */
  audit(msg: ChatMessage, result: CheckResult, ctx?: CheckContext): AuditRecord {
    const relation = relationOf(msg, ctx);
    const e = this.engineFor(msg.channelId, relation);
    const ruleIds = [...new Set(result.reasons.map(ruleOf).filter((id) => e.policy.meta[id] !== undefined || e.policy.provenance[id] !== undefined))];
    const metas = ruleIds.map((id) => e.policy.meta[id]).filter((m): m is RuleMeta => m !== undefined);
    const categories = [...new Set(metas.map((m) => m.category).filter((c): c is Category => c !== undefined))];
    const lab = (k: keyof RuleLabels) => [...new Set(metas.map((m) => m.labels?.[k]).filter((x): x is string => x !== undefined))].sort();
    return {
      ts: typeof msg.timestamp === "number" ? msg.timestamp : null,
      channelId: msg.channelId ?? null,
      userId: msg.userId ?? null,
      messageId: msg.messageId ?? null,
      relation,
      verdict: result.verdict,
      score: result.score,
      reasons: result.reasons,
      ruleIds,
      categories,
      labels: { osa: lab("osa"), dsa: lab("dsa"), llamaGuard: lab("llamaGuard"), openai: lab("openai") },
      detection: "automated",
      humanReview: categories.some((c) => HUMAN_REVIEW_CATEGORIES.includes(c)),
      basis: result.reasons.some((r) => r.startsWith("behavior.")) ? "behaviour" : "content",
      fingerprint: e.cast.fingerprint,
      packs: [...new Set(ruleIds.map((id) => e.policy.provenance[id]).filter((x): x is string => x !== undefined))].sort(),
      explanation: explain(result, ruleIds, categories, e.policy),
      notice: notice(result.verdict, categories, ruleIds),
    };
  }

  /**
   * DSA Art. 17 statement-of-reasons fields for a removal: a castmod block (automated_decision FULLY), or
   * an escalation that the AI tier (FULLY) or a person (PARTIALLY) then removed. Returns null when
   * nothing was removed. The ground is your terms (incompatible content) unless you pass
   * illegalContentLegalGround. You decide when a statement is due and submit it; castmod only fills
   * the fields it knows.
   */
  statementOfReasons(msg: ChatMessage, result: CheckResult, opts: StatementOptions = {}, ctx?: CheckContext): DsaStatementOfReasons | null {
    const removed = result.verdict === "block" || (result.verdict === "escalate" && opts.final?.verdict === "block");
    if (!removed) return null;
    const a = this.audit(msg, result, ctx);
    const e = this.engineFor(msg.channelId, a.relation);
    const decisive = a.ruleIds.find((id) => e.policy.config.rules.find((r) => r.id === id)?.severity === "block") ?? a.ruleIds[0];
    const meta = decisive !== undefined ? e.policy.meta[decisive] : undefined;
    const category = meta?.labels?.dsa ?? "STATEMENT_CATEGORY_OTHER_VIOLATION_TC";
    const ground = a.ruleIds.length ? a.ruleIds.join(", ") : a.reasons.join(", ");
    const by = result.verdict === "block" ? "castmod (deterministic rule)" : opts.final!.by === "ai" ? "an automated AI review after castmod escalated it" : "a human moderator after castmod escalated it";
    const puid = (opts.puid ?? msg.messageId ?? "").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 500);
    if (puid === "") throw new ConfigError("statementOfReasons needs a puid (opts.puid or msg.messageId)");
    const ts = typeof msg.timestamp === "number" ? msg.timestamp : null;
    const appeal = opts.appeal ?? "Appeal through the platform's internal complaint process (DSA Art. 20).";
    const out: DsaStatementOfReasons = {
      decision_visibility: ["DECISION_VISIBILITY_CONTENT_REMOVED"],
      decision_ground: opts.illegalContentLegalGround ? "DECISION_GROUND_ILLEGAL_CONTENT" : "DECISION_GROUND_INCOMPATIBLE_CONTENT",
      category,
      content_type: ["CONTENT_TYPE_TEXT"],
      automated_detection: "Yes",
      automated_decision: result.verdict === "block" || opts.final?.by === "ai" ? "AUTOMATED_DECISION_FULLY" : "AUTOMATED_DECISION_PARTIALLY",
      source_type: "SOURCE_VOLUNTARY",
      decision_facts: `Chat message removed. Detected automatically by castmod rule(s) ${ground}${a.categories.length ? ` (category: ${a.categories.join(", ")})` : ""}; removed by ${by}.`.slice(0, 5000),
      territorial_scope: opts.territorialScope ?? [...DSA_COUNTRIES],
      application_date: opts.applicationDate ?? (ts !== null ? new Date(ts).toISOString().slice(0, 10) : new Date(0).toISOString().slice(0, 10)),
      puid,
      cast: { ruleIds: a.ruleIds, packs: a.packs, fingerprint: a.fingerprint, appeal },
    };
    if (opts.illegalContentLegalGround) out.illegal_content_legal_ground = opts.illegalContentLegalGround.slice(0, 500);
    else {
      out.incompatible_content_ground = `Community rules: ${ground}`.slice(0, 500);
      out.incompatible_content_explanation = `The message matched ${a.ruleIds.length ? `rule ${ground}` : "a moderation rule"}, which this community's policy enforces automatically. ${appeal}`.slice(0, 2000);
    }
    for (const c of out.territorial_scope) if (!(DSA_COUNTRIES as readonly string[]).includes(c)) throw new ConfigError(`statementOfReasons: territorialScope "${c}" is not an EU/EEA country code`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(out.application_date)) throw new ConfigError("statementOfReasons: applicationDate must be YYYY-MM-DD");
    return out;
  }

  /**
   * Display-name impersonation check (content only, no behaviour state): the channel's protected
   * names and platform-staff claims, obfuscated or not ("StreamerNаme" with a Cyrillic а,
   * "Streamer_Name_", "TwitchSupport"). Escalate-only. Exempt the channel owner and mods before calling.
   */
  checkName(channelId: string | undefined, displayName: string): CheckResult {
    const key = channelId ?? "";
    let c = this.names.get(key);
    if (c === undefined) {
      const names = (channelId !== undefined ? this.channelPolicies.get(channelId)?.protectedNames : undefined) ?? [];
      const rules: Rule[] = [...namePack.rules.map(({ list: _l, note: _n, category: _c, labels: _b, ...r }) => r as Rule)];
      if (names.length) {
        const nz = new Normalizer(256);
        for (const n of names) if ((nz.run(n), nz.compactLen) < 4) throw new ConfigError(`protectedNames entry "${n}" is shorter than 4 letters (it would match inside ordinary names)`);
        rules.push({ id: "name.protected", kind: "phrase", severity: "escalate", patterns: names, forms: ["normalized", "compact"], wholeWord: false });
      }
      c = new Cast({ rules, rate: false, repeat: false, anomaly: { unusualScript: "off" }, cacheSize: 0 });
      this.names.set(key, c);
    }
    return c.check({ text: displayName, trusted: true });
  }

  /** Number of distinct compiled policies (engines) in use. */
  get policies(): number {
    return this.engines.size;
  }

  private engineFor(channelId: string | undefined, relation: Relation): Engine {
    const r = channelId !== undefined ? this.route.get(channelId) : undefined;
    return this.engines.get(r ? r[relation] : this.defaultKey)!;
  }

  private attach(p: { policy: CompiledPolicy; cast: Cast }, user: string | null): string {
    const key = p.policy.fingerprint;
    let e = this.engines.get(key);
    if (e === undefined) {
      const severity = new Map(p.policy.config.rules.map((r) => [r.id, r.severity as string]));
      const standalone = new Map<string, Set<string>>();
      for (const r of p.policy.config.rules)
        if (r.kind === "phrase" && r.severity === "block" && p.policy.meta[r.id]?.blockOnly === "standalone") standalone.set(r.id, new Set(r.patterns.map(compactOf)));
      e = { cast: p.cast, policy: p.policy, users: new Set(), standalone, severity };
      this.engines.set(key, e);
    }
    if (user !== null) e.users.add(user);
    return key;
  }

  private detach(key: string, user: string): void {
    const e = this.engines.get(key);
    if (!e) return;
    e.users.delete(user);
    if (e.users.size === 0 && key !== this.defaultKey) this.engines.delete(key);
  }
}

function explain(result: CheckResult, ruleIds: string[], categories: Category[], p: CompiledPolicy): string {
  if (result.verdict === "allow") return result.reasons.length ? `allow: signals below the escalate threshold (${result.reasons.join(", ")})` : "allow: no rule matched";
  const blockers = ruleIds.filter((id) => p.config.rules.find((r) => r.id === id)?.severity === "block");
  const what = categories.length ? ` (${categories.map((c) => CATEGORY_TEXT[c]).join(", ")})` : "";
  if (result.verdict === "block")
    return blockers.length
      ? `block: rule ${blockers.join(", ")}${what}, a rule the operator set to block`
      : result.reasons.some((r) => r === "behavior.rate" || r === "behavior.repeat") ? "block: flood control (rate limit or repeated message), a throttle, not a judgement of the content" : `block: score ${result.score} reached the operator's explicit block threshold (${result.reasons.join(", ")})`;
  return `escalate: ${result.reasons.join(", ")}${what}; needs context, so a person or the AI tier decides`;
}

function notice(verdict: Verdict, categories: Category[], ruleIds: string[]): string | null {
  if (verdict === "allow") return null;
  const about = categories.length ? `our rules on ${[...new Set(categories.map((c) => CATEGORY_TEXT[c]))].join(" and ")}` : "our chat rules";
  const rules = ruleIds.length ? ` (${ruleIds.join(", ")})` : "";
  return verdict === "block"
    ? `Your message was hidden automatically because it matched ${about}${rules}. Automated checks can't read context or intent: if you think this is a mistake, ask a moderator to review it.`
    : `Your message is waiting for review because it may break ${about}${rules}. A moderator or an automated reviewer will decide.`;
}

/**
 * Policy-level context rule (held-out set 2): a block that comes only from "standalone" rules stays
 * a block only when the message is the term alone or a direct address; otherwise it escalates with
 * reason "<rule>~context". Throttles and other block rules are untouched. Only ever lowers a verdict.
 */
function withContext<T extends CheckResult>(e: Engine, text: string, r: T): T {
  if (r.verdict !== "block" || e.standalone.size === 0) return r;
  if (r.features & (FEAT_RATE | FEAT_REPEAT)) return r;
  const blockers = [...new Set(r.reasons.filter((x) => !x.includes("~") && !x.includes(">")).map(ruleOf))].filter((id) => e.severity.get(id) === "block");
  if (blockers.length === 0 || blockers.some((id) => !e.standalone.has(id))) return r;
  if (blockers.some((id) => isStandalone(text, e.standalone.get(id)!))) return r;
  return { ...r, verdict: "escalate", reasons: [...r.reasons, ...blockers.map((id) => `${id}~context`)] };
}

function relationOf(msg: ChatMessage, ctx: CheckContext | undefined): Relation {
  return ctx?.relation ?? (msg.newUser === true ? "stranger" : "known");
}

/** COPPA: drop every copy of the message text from an explain result. */
function redact(e: ExplainResult): void {
  e.surfaces = { normalized: "[redacted: COPPA tier]", compact: "[redacted: COPPA tier]" };
  for (const m of e.matches) delete m.text;
  for (const s of e.ladder) if (s.level === 3 || s.level === 4) s.why = "[redacted: COPPA tier]";
}

/** Reason id -> rule id ("a>b" suppression and "a~b" demotion -> a; "x@compact" shadow -> x). */
function ruleOf(reason: string): string {
  let gt = reason.indexOf(">");
  if (gt === -1) gt = reason.indexOf("~");
  const base = gt === -1 ? reason : reason.slice(0, gt);
  const at = base.indexOf("@");
  return at === -1 ? base : base.slice(0, at);
}
