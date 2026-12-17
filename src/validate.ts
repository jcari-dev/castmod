/**
 * Config validation: bad config fails loudly, and every limit is checked.
 *
 * Runs once per construct / reload, never per message. Every error names the rule id and the
 * field, so a bad rule file is rejected before it can silently mis-moderate. Measured failures
 * this prevents: severity "blokc" -> NaN score -> allow; kind "phrsae" -> rule never fires;
 * score "100" -> string concatenation; patterns "foo" -> one rule per character.
 */
import { CATEGORIES, LABEL_VALUES } from "./labels.js";
import { CompiledRegex, RegexSyntaxError } from "./regex.js";
import type { CastConfig, Rule } from "./types.js";

const KINDS = new Set(["phrase", "regex", "domain", "shape"]);
const SEVERITIES = new Set(["log", "allow", "escalate", "block"]);
const FORMS = new Set(["normalized", "compact"]);
export const LIMITS = { maxRules: 10_000, maxPatterns: 200_000, maxPatternLength: 256, maxRegexRules: 256, maxScore: 10_000 };

export class ConfigError extends Error {
  constructor(message: string) {
    super(`castmod config: ${message}`);
    this.name = "ConfigError";
  }
}

/** The received value for an error message, short. */
const got = (v: unknown): string => {
  const s = typeof v === "function" ? "a function" : v === undefined ? "undefined" : JSON.stringify(v) ?? String(v);
  return s.length > 80 ? s.slice(0, 77) + "..." : s;
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function strings(id: string, field: string, v: unknown, required: boolean): void {
  if (v === undefined && !required) return;
  if (!Array.isArray(v)) throw new ConfigError(`rule "${id}": ${field} must be an array of strings`);
  if (required && v.length === 0) throw new ConfigError(`rule "${id}": ${field} must not be empty`);
  for (const s of v) {
    if (typeof s !== "string" || s.trim() === "") throw new ConfigError(`rule "${id}": ${field} must contain non-empty strings`);
    if (s.length > LIMITS.maxPatternLength) throw new ConfigError(`rule "${id}": ${field} entry longer than ${LIMITS.maxPatternLength} chars`);
  }
}

function positive(name: string, v: unknown, integer = false): void {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || (integer && !Number.isInteger(v))) throw new ConfigError(`${name} must be a positive ${integer ? "integer" : "number"} (got ${got(v)})`);
}

export function validateRules(rules: unknown): asserts rules is Rule[] {
  if (!Array.isArray(rules)) throw new ConfigError("rules must be an array");
  if (rules.length > LIMITS.maxRules) throw new ConfigError(`more than ${LIMITS.maxRules} rules`);
  const ids = new Set<string>();
  const domainOwner = new Map<string, string>();
  let patterns = 0;
  let regexes = 0;
  for (const [index, r] of rules.entries()) {
    if (!isObj(r)) throw new ConfigError(`rules[${index}]: every rule must be an object (got ${got(r)})`);
    const id = r.id;
    if (typeof id !== "string" || id === "") throw new ConfigError(`rules[${index}]: every rule needs a non-empty string id (got ${got(id)})`);
    if (ids.has(id)) throw new ConfigError(`duplicate rule id "${id}"`);
    ids.add(id);
    if (!KINDS.has(r.kind as string)) throw new ConfigError(`rule "${id}": unknown kind ${JSON.stringify(r.kind)} (expected phrase, regex, domain or shape)`);
    if (!SEVERITIES.has(r.severity as string)) throw new ConfigError(`rule "${id}": unknown severity ${JSON.stringify(r.severity)} (expected log, allow, escalate or block)`);
    if (r.score !== undefined && (!Number.isSafeInteger(r.score) || Math.abs(r.score as number) > LIMITS.maxScore))
      throw new ConfigError(`rule "${id}": score must be an integer within ±${LIMITS.maxScore}`);
    if (r.overrides !== undefined) {
      if (r.severity !== "allow") throw new ConfigError(`rule "${id}": overrides is only valid on allow rules`);
      strings(id, "overrides", r.overrides, true);
    }
    if (r.demotes !== undefined) {
      if (r.severity !== "log" && r.severity !== "escalate") throw new ConfigError(`rule "${id}": demotes is only valid on log or escalate rules (a marker that demotes must not block or allow by itself)`);
      strings(id, "demotes", r.demotes, true);
    }
    switch (r.kind) {
      case "phrase":
        strings(id, "patterns", r.patterns, true);
        patterns += (r.patterns as string[]).length;
        if (r.forms !== undefined) {
          if (!Array.isArray(r.forms) || r.forms.length === 0 || !r.forms.every((f) => FORMS.has(f))) throw new ConfigError(`rule "${id}": forms must be a non-empty array of "normalized" / "compact"`);
        }
        if (r.wholeWord !== undefined && typeof r.wholeWord !== "boolean") throw new ConfigError(`rule "${id}": wholeWord must be boolean`);
        if (r.compactSeverity !== undefined) {
          if (r.severity === "allow") throw new ConfigError(`rule "${id}": compactSeverity is not valid on allow rules`);
          if (r.compactSeverity !== "escalate" && r.compactSeverity !== "block") throw new ConfigError(`rule "${id}": compactSeverity must be "escalate" or "block"`);
          if (!Array.isArray(r.forms) || !r.forms.includes("compact")) throw new ConfigError(`rule "${id}": compactSeverity needs "compact" in forms`);
        }
        if (r.severity === "allow" && r.overrides === undefined) throw new ConfigError(`rule "${id}": allow phrase rules need overrides (the rule ids they may suppress; "*" for any non-block rule)`);
        break;
      case "regex":
        if (typeof r.pattern !== "string" || r.pattern === "") throw new ConfigError(`rule "${id}": pattern must be a non-empty string`);
        if (r.pattern.length > 1024) throw new ConfigError(`rule "${id}": regex pattern longer than 1024 chars`);
        if (r.triggers !== undefined || r.always !== undefined) throw new ConfigError(`rule "${id}": triggers/always were replaced by gate ("auto" extracts triggers automatically)`);
        if (r.gate !== undefined && r.gate !== "auto" && r.gate !== "always" && r.gate !== "warm" && r.gate !== "digits") throw new ConfigError(`rule "${id}": gate must be "auto", "always", "warm" or "digits"`);
        if (r.gate === "digits") {
          if (!Number.isInteger(r.minDigits) || (r.minDigits as number) < 1 || (r.minDigits as number) > 64) throw new ConfigError(`rule "${id}": gate "digits" needs minDigits, an integer 1-64 (the fewest ASCII digits any match contains)`);
        } else if (r.minDigits !== undefined) throw new ConfigError(`rule "${id}": minDigits is only valid with gate "digits"`);
        try {
          const re = new CompiledRegex(r.pattern);
          if ((r.gate ?? "auto") === "auto" && re.literals === null)
            throw new ConfigError(`rule "${id}": no literal of 3+ chars is required by every match of /${r.pattern}/, so it can't be gated; set gate: "always" (runs on every message) or "warm"`);
        } catch (e) {
          if (e instanceof RegexSyntaxError) throw new ConfigError(`rule "${id}": ${e.message}`);
          throw e;
        }
        if (++regexes > LIMITS.maxRegexRules) throw new ConfigError(`more than ${LIMITS.maxRegexRules} regex rules`);
        if (r.severity === "allow" && r.overrides === undefined) throw new ConfigError(`rule "${id}": allow regex rules need overrides`);
        break;
      case "domain":
        strings(id, "domains", r.domains, true);
        for (const d of r.domains as string[]) {
          const host = asciiLower(d).replace(/^\.+/, "");
          if (!/^[a-z0-9.-]+$/.test(host)) throw new ConfigError(`rule "${id}": domain "${d}" must be ASCII (use punycode for IDNs)`);
          const prev = domainOwner.get(host);
          if (prev !== undefined) throw new ConfigError(`domain "${host}" appears in both "${prev}" and "${id}"`);
          domainOwner.set(host, id);
        }
        break;
      case "shape":
        for (const f of ["maxRepeatedRun", "maxLength", "maxPhraseRepeats"] as const) if (r[f] !== undefined) positive(`rule "${id}": ${f}`, r[f], true);
        if (r.maxCapsRatio !== undefined && (typeof r.maxCapsRatio !== "number" || !(r.maxCapsRatio > 0 && r.maxCapsRatio < 1))) throw new ConfigError(`rule "${id}": maxCapsRatio must be between 0 and 1`);
        if (r.maxRepeatedRun === undefined && r.maxCapsRatio === undefined && r.maxLength === undefined && r.maxPhraseRepeats === undefined) throw new ConfigError(`rule "${id}": shape rule sets no limit`);
        break;
    }
  }
  if (patterns > LIMITS.maxPatterns) throw new ConfigError(`more than ${LIMITS.maxPatterns} phrase patterns`);
  // Demotions name block rules exactly (no wildcards: every demotion is an explicit decision). A
  // target that is absent or no longer blocks (its pack disabled, or a policy escalated it) makes
  // the entry a no-op, never an error, so rule subsets and stricter-than-block policies stay valid.
  for (const r of rules as Rule[]) {
    for (const d of r.demotes ?? []) {
      if (d.includes("*")) throw new ConfigError(`rule "${r.id}": demotes entry "${d}": wildcards are not allowed`);
      const t = (rules as Rule[]).find((x) => x.id === d);
      if (!t) continue;
    }
  }
  // Overrides must name rules that exist.
  for (const r of rules as Rule[]) {
    for (const o of r.overrides ?? []) {
      if (o === "*") continue;
      const hit = o.endsWith(".*") ? (rules as Rule[]).some((x) => x.id.startsWith(o.slice(0, -1))) : ids.has(o);
      if (!hit) throw new ConfigError(`rule "${r.id}": overrides entry "${o}" matches no rule`);
    }
  }
}

export function validateConfig(cfg: unknown): asserts cfg is CastConfig {
  if (!isObj(cfg)) throw new ConfigError("config must be an object");
  validateRules(cfg.rules);
  const t = cfg.thresholds;
  if (t !== undefined) {
    if (!isObj(t) || !Number.isSafeInteger(t.escalate) || !Number.isSafeInteger(t.block) || !((t.escalate as number) > 0 && (t.escalate as number) < (t.block as number)))
      throw new ConfigError(`thresholds must be integers with 0 < escalate < block (got ${got(t)})`);
  }
  if (cfg.unknownLinkScore !== undefined && !Number.isSafeInteger(cfg.unknownLinkScore)) throw new ConfigError(`unknownLinkScore must be an integer (got ${got(cfg.unknownLinkScore)})`);
  if (isObj(cfg.rate)) {
    positive("rate.burst", cfg.rate.burst, true);
    positive("rate.perSecond", cfg.rate.perSecond);
    if (!Number.isSafeInteger(cfg.rate.score)) throw new ConfigError(`rate.score must be an integer (got ${got(cfg.rate.score)})`);
    if (cfg.rate.action !== undefined && cfg.rate.action !== "block" && cfg.rate.action !== "escalate") throw new ConfigError('rate.action must be "block" or "escalate"');
    if (cfg.rate.cooldownMs !== undefined && !(Number.isInteger(cfg.rate.cooldownMs) && (cfg.rate.cooldownMs as number) >= 0)) throw new ConfigError(`rate.cooldownMs must be a non-negative integer (got ${got(cfg.rate.cooldownMs)})`);
  } else if (cfg.rate !== undefined && cfg.rate !== false) throw new ConfigError(`rate must be an object or false (got ${got(cfg.rate)})`);
  if (isObj(cfg.repeat)) {
    const r = cfg.repeat;
    positive("repeat.userMax", r.userMax, true);
    positive("repeat.channelMax", r.channelMax);
    positive("repeat.windowMs", r.windowMs, true);
    if (!Number.isSafeInteger(r.score)) throw new ConfigError(`repeat.score must be an integer (got ${got(r.score)})`);
    if (r.raidScore !== undefined && !Number.isSafeInteger(r.raidScore)) throw new ConfigError(`repeat.raidScore must be an integer (got ${got(r.raidScore)})`);
    if (r.raidShare !== undefined && !(typeof r.raidShare === "number" && r.raidShare > 0 && r.raidShare < 1)) throw new ConfigError(`repeat.raidShare must be between 0 and 1 (got ${got(r.raidShare)})`);
    if (r.newUserMessages !== undefined) positive("repeat.newUserMessages", r.newUserMessages, true);
    if (r.action !== undefined && r.action !== "block" && r.action !== "escalate") throw new ConfigError('repeat.action must be "block" or "escalate"');
    if (r.minLen !== undefined && !(Number.isInteger(r.minLen) && (r.minLen as number) >= 0)) throw new ConfigError(`repeat.minLen must be a non-negative integer (got ${got(r.minLen)})`);
  } else if (cfg.repeat !== undefined && cfg.repeat !== false) throw new ConfigError(`repeat must be an object or false (got ${got(cfg.repeat)})`);
  for (const f of ["cacheSize", "maxInputLength", "maxTrackedKeys", "maxAutomatonBytes"] as const) {
    const v = cfg[f];
    if (v !== undefined && !(Number.isSafeInteger(v) && (v as number) >= (f === "cacheSize" ? 0 : 1))) throw new ConfigError(`${f} must be a ${f === "cacheSize" ? "non-negative" : "positive"} integer (got ${got(v)})`);
  }
  if (cfg.anomaly !== undefined) {
    if (!isObj(cfg.anomaly)) throw new ConfigError("anomaly must be an object");
    for (const k of ["mixedScript", "styled", "zalgo", "unusualScript"] as const) {
      const v = cfg.anomaly[k];
      if (v !== undefined && v !== "escalate" && v !== "log" && v !== "off") throw new ConfigError(`anomaly.${k} must be "escalate", "log" or "off"`);
    }
    const s = cfg.anomaly.unusualShare;
    if (s !== undefined && !(typeof s === "number" && s > 0 && s < 1)) throw new ConfigError(`anomaly.unusualShare must be between 0 and 1 (got ${got(s)})`);
    const m = cfg.anomaly.minForeignLetters;
    if (m !== undefined && !(Number.isInteger(m) && (m as number) >= 1)) throw new ConfigError("anomaly.minForeignLetters must be a positive integer");
  }
  if (cfg.userScope !== undefined && cfg.userScope !== "global" && cfg.userScope !== "channel") throw new ConfigError('userScope must be "global" or "channel"');
  if (cfg.overlong !== undefined && cfg.overlong !== "escalate" && cfg.overlong !== "scan-prefix") throw new ConfigError('overlong must be "escalate" or "scan-prefix"');
  if (cfg.blockLinks !== undefined && typeof cfg.blockLinks !== "boolean") throw new ConfigError(`blockLinks must be true or false (got ${got(cfg.blockLinks)})`);
  if (cfg.clock !== undefined && typeof cfg.clock !== "function") throw new ConfigError("clock must be a function");
}

const PACK_ID = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const NAMESPACE = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
const SEMVER = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
/** List names are relative paths under the private directory: no "..", no absolute paths, no dots. */
export const LIST_NAME = /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/;
const PACK_RANK: Record<string, number> = { log: 0, allow: 0, escalate: 1, block: 2 };

/**
 * Validates a rule pack (docs/RULES.md) before composition: shape, version, namespaces, ceiling,
 * list names, and the rules themselves (validateRules, placeholders included, so every pack is
 * usable on its own without private lists).
 */
export function validatePack(p: unknown): void {
  if (!isObj(p)) throw new ConfigError("a pack must be an object");
  const name = typeof p.pack === "string" ? p.pack : "?";
  const where = `pack "${name}"`;
  if (p.format !== "cast-pack/1") throw new ConfigError(`${where}: format must be "cast-pack/1"`);
  if (typeof p.pack !== "string" || !PACK_ID.test(p.pack)) throw new ConfigError(`${where}: pack id must be dotted lowercase (e.g. "acme.spam")`);
  if (typeof p.version !== "string" || !SEMVER.test(p.version)) throw new ConfigError(`${where}: version must be semver x.y.z`);
  if (p.description !== undefined && typeof p.description !== "string") throw new ConfigError(`${where}: description must be a string`);
  if (!Array.isArray(p.namespaces) || p.namespaces.length === 0 || !p.namespaces.every((n) => typeof n === "string" && NAMESPACE.test(n)))
    throw new ConfigError(`${where}: namespaces must be a non-empty array of lowercase names`);
  if (p.maxSeverity !== "log" && p.maxSeverity !== "escalate" && p.maxSeverity !== "block") throw new ConfigError(`${where}: maxSeverity must be "log", "escalate" or "block"`);
  if (!Array.isArray(p.rules) || p.rules.length === 0) throw new ConfigError(`${where}: rules must be a non-empty array`);
  const ceiling = PACK_RANK[p.maxSeverity];
  const ns = p.namespaces as string[];
  for (const r of p.rules) {
    if (!isObj(r) || typeof r.id !== "string") continue; // validateRules names the problem below
    const prefix = r.id.slice(0, r.id.indexOf("."));
    if (r.id.indexOf(".") <= 0 || !ns.includes(prefix)) throw new ConfigError(`${where}: rule "${r.id}" is outside the pack's namespaces (${ns.map((n) => n + ".*").join(", ")})`);
    if (/[@>~]/.test(r.id)) throw new ConfigError(`${where}: rule "${r.id}": ids may not contain "@", ">" or "~" (reserved for shadow, suppression and demotion reasons)`);
    const top = Math.max(PACK_RANK[r.severity as string] ?? 0, PACK_RANK[r.compactSeverity as string] ?? 0);
    if (top > ceiling) throw new ConfigError(`${where}: rule "${r.id}" can ${r.severity === "block" || r.compactSeverity === "block" ? "block" : "escalate"} but the pack ceiling is "${p.maxSeverity}"`);
    if (r.list !== undefined) {
      if (typeof r.list !== "string" || !LIST_NAME.test(r.list)) throw new ConfigError(`${where}: rule "${r.id}": list must be a relative name like "harassment/hard" (a-z 0-9 _ - /)`);
      if (r.kind !== "phrase" && r.kind !== "domain") throw new ConfigError(`${where}: rule "${r.id}": list is only valid on phrase and domain rules`);
    }
    if (r.note !== undefined && typeof r.note !== "string") throw new ConfigError(`${where}: rule "${r.id}": note must be a string`);
    if (r.blockOnly !== undefined && (r.blockOnly !== "standalone" || r.kind !== "phrase")) throw new ConfigError(`${where}: rule "${r.id}": blockOnly must be "standalone" and is only valid on phrase rules`);
    if (r.category !== undefined && !(CATEGORIES as readonly unknown[]).includes(r.category)) throw new ConfigError(`${where}: rule "${r.id}": unknown category ${JSON.stringify(r.category)} (expected one of ${CATEGORIES.join(", ")})`);
    if (r.labels !== undefined) {
      if (!isObj(r.labels)) throw new ConfigError(`${where}: rule "${r.id}": labels must be an object`);
      for (const [k, v] of Object.entries(r.labels)) {
        const allowed = LABEL_VALUES[k as keyof typeof LABEL_VALUES];
        if (!allowed) throw new ConfigError(`${where}: rule "${r.id}": unknown label scheme "${k}" (expected osa, dsa, llamaGuard, openai)`);
        if (typeof v !== "string" || !allowed.has(v)) throw new ConfigError(`${where}: rule "${r.id}": labels.${k} ${JSON.stringify(v)} is not a ${k} category (see src/labels.ts)`);
      }
    }
  }
  try {
    validateRules(p.rules);
  } catch (e) {
    if (e instanceof ConfigError) throw new ConfigError(`${where}: ${e.message.replace(/^castmod config: /, "")}`);
    throw e;
  }
}

const STRICTNESS = new Set(["relaxed", "standard", "strict"]);
const AGE_TIERS = ["kids-u9", "kids-u13", "teen", "general", "floor"];
const ACTIONS = new Set(["block", "escalate", "log", "off"]);

function ageTier(where: string, v: unknown): void {
  if (v !== undefined && !AGE_TIERS.includes(v as string)) throw new ConfigError(`${where}.ageTier must be one of ${AGE_TIERS.join(", ")}`);
}

function categoryActions(where: string, v: unknown): void {
  if (v === undefined) return;
  if (!isObj(v)) throw new ConfigError(`${where}.categories must be an object keyed by category`);
  for (const [k, a] of Object.entries(v)) {
    if (!(CATEGORIES as readonly string[]).includes(k)) throw new ConfigError(`${where}.categories: unknown category "${k}" (expected one of ${CATEGORIES.join(", ")})`);
    if (!ACTIONS.has(a as string)) throw new ConfigError(`${where}.categories.${k} must be "block", "escalate", "log" or "off"`);
  }
}

/** strings() for policy fields: same checks, message names the policy location instead of a rule. */
function strList(where: string, field: string, v: unknown): void {
  try {
    strings("", field, v, false);
  } catch (e) {
    if (e instanceof ConfigError) throw new ConfigError(`${where}: ${e.message.replace(/^castmod config: rule "": /, "")}`);
    throw e;
  }
}
const OVERRIDE_KEYS = new Set(["enabled", "severity", "score", "compactSeverity", "addPatterns", "removePatterns", "addDomains", "removeDomains"]);

function packOverrides(where: string, v: unknown): void {
  if (v === undefined) return;
  if (!isObj(v)) throw new ConfigError(`${where}: must be an object keyed by pack id`);
  for (const [id, o] of Object.entries(v)) {
    if (!isObj(o)) throw new ConfigError(`${where}["${id}"]: must be an object`);
    for (const k of Object.keys(o)) if (k !== "enabled" && k !== "rules") throw new ConfigError(`${where}["${id}"]: unknown field "${k}" (expected enabled, rules)`);
    if (o.enabled !== undefined && typeof o.enabled !== "boolean") throw new ConfigError(`${where}["${id}"].enabled must be boolean`);
    if (o.rules === undefined) continue;
    if (!isObj(o.rules)) throw new ConfigError(`${where}["${id}"].rules must be an object keyed by rule id`);
    for (const [rid, ro] of Object.entries(o.rules)) {
      const w = `${where}["${id}"].rules["${rid}"]`;
      if (!isObj(ro)) throw new ConfigError(`${w}: must be an object`);
      for (const k of Object.keys(ro)) if (!OVERRIDE_KEYS.has(k)) throw new ConfigError(`${w}: unknown field "${k}"`);
      if (ro.enabled !== undefined && typeof ro.enabled !== "boolean") throw new ConfigError(`${w}.enabled must be boolean`);
      if (ro.severity !== undefined && !SEVERITIES.has(ro.severity as string)) throw new ConfigError(`${w}.severity must be log, allow, escalate or block`);
      if (ro.score !== undefined && (!Number.isSafeInteger(ro.score) || Math.abs(ro.score as number) > LIMITS.maxScore)) throw new ConfigError(`${w}.score must be an integer within ±${LIMITS.maxScore}`);
      if (ro.compactSeverity !== undefined && ro.compactSeverity !== null && ro.compactSeverity !== "escalate" && ro.compactSeverity !== "block") throw new ConfigError(`${w}.compactSeverity must be "escalate", "block" or null`);
      for (const k of ["addPatterns", "removePatterns", "addDomains", "removeDomains"]) strList(w, k, ro[k]);
    }
  }
}

/** Validates a GlobalPolicy / ChannelPolicy object (docs/POLICY.md) field by field, failing loudly on typos. */
export function validatePolicy(p: unknown, where = "policy"): void {
  if (!isObj(p)) throw new ConfigError(`${where} must be an object`);
  const known = new Set(["packs", "enabled", "locked", "overrides", "lists", "unambiguous", "ageTier", "strictness", "categories", "config", "channels", "maxPolicies"]);
  strList(where, "unambiguous", p.unambiguous);
  for (const n of (p.unambiguous as string[] | undefined) ?? []) if (!LIST_NAME.test(n)) throw new ConfigError(`${where}.unambiguous: "${n}" is not a list name like "harassment/hard"`);
  for (const k of Object.keys(p)) if (!known.has(k)) throw new ConfigError(`${where}: unknown field "${k}"`);
  ageTier(where, p.ageTier);
  categoryActions(where, p.categories);
  if (p.strictness !== undefined && !STRICTNESS.has(p.strictness as string)) throw new ConfigError(`${where}.strictness must be relaxed, standard or strict`);
  for (const k of ["enabled", "locked"]) strList(where, k, p[k]);
  packOverrides(`${where}.overrides`, p.overrides);
  if (p.config !== undefined) {
    if (!isObj(p.config) || "rules" in p.config) throw new ConfigError(`${where}.config must be an object without rules (rules come from packs)`);
    validateConfig({ ...p.config, rules: [] });
  }
  if (p.maxPolicies !== undefined) positive(`${where}.maxPolicies`, p.maxPolicies, true);
  if (p.channels !== undefined) {
    if (!isObj(p.channels)) throw new ConfigError(`${where}.channels must be an object keyed by channel id`);
    for (const [id, c] of Object.entries(p.channels)) validateChannelPolicy(c, `channel "${id}"`);
  }
}

export function validateChannelPolicy(c: unknown, where = "channel policy"): void {
  if (!isObj(c)) throw new ConfigError(`${where} must be an object`);
  const known = new Set(["ageTier", "strictness", "thresholds", "categories", "links", "languages", "emoteHeavy", "packs", "protectedNames", "strangers"]);
  for (const k of Object.keys(c)) if (!known.has(k)) throw new ConfigError(`${where}: unknown field "${k}"`);
  ageTier(where, c.ageTier);
  categoryActions(where, c.categories);
  if (c.strangers !== undefined) {
    if (!isObj(c.strangers)) throw new ConfigError(`${where}.strangers must be an object`);
    const s = c.strangers;
    for (const k of Object.keys(s)) if (!["ageTier", "strictness", "thresholds", "categories", "links"].includes(k)) throw new ConfigError(`${where}.strangers: unknown field "${k}" (expected ageTier, strictness, thresholds, categories, links)`);
    validateChannelPolicy({ ageTier: s.ageTier, strictness: s.strictness, thresholds: s.thresholds, categories: s.categories, links: s.links }, `${where}.strangers`);
  }
  if (c.strictness !== undefined && !STRICTNESS.has(c.strictness as string)) throw new ConfigError(`${where}.strictness must be relaxed, standard or strict`);
  const t = c.thresholds;
  if (t !== undefined && (!isObj(t) || !Number.isSafeInteger(t.escalate) || !Number.isSafeInteger(t.block) || !((t.escalate as number) > 0 && (t.escalate as number) < (t.block as number))))
    throw new ConfigError(`${where}.thresholds must be integers with 0 < escalate < block (got ${got(t)})`);
  if (c.links !== undefined) {
    const l = c.links;
    if (!isObj(l)) throw new ConfigError(`${where}.links must be an object`);
    for (const k of Object.keys(l)) if (k !== "allow" && k !== "block" && k !== "unknown") throw new ConfigError(`${where}.links: unknown field "${k}"`);
    for (const k of ["allow", "block"] as const) {
      strList(where, `links.${k}`, l[k]);
      for (const d of (l[k] as string[] | undefined) ?? []) if (!/^\.?[a-z0-9.-]+\.[a-z]{2,24}$/.test(asciiLower(d))) throw new ConfigError(`${where}.links.${k}: "${d}" is not an ASCII domain (use punycode for IDNs)`);
    }
    if (l.unknown !== undefined && l.unknown !== "default" && l.unknown !== "escalate" && l.unknown !== "ignore") throw new ConfigError(`${where}.links.unknown must be default, escalate or ignore`);
  }
  if (c.languages !== undefined && c.languages !== "learn" && c.languages !== "multilingual") throw new ConfigError(`${where}.languages must be learn or multilingual`);
  if (c.emoteHeavy !== undefined && typeof c.emoteHeavy !== "boolean") throw new ConfigError(`${where}.emoteHeavy must be boolean`);
  packOverrides(`${where}.packs`, c.packs);
  strList(where, "protectedNames", c.protectedNames);
}

/** ASCII-only lowercase (no ICU: String#toLowerCase depends on the runtime's Unicode data). */
export function asciiLower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) | 0x20));
}
