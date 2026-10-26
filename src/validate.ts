/**
 * Config validation: bad config fails loudly, and every limit is checked.
 *
 * Runs once per construct / reload, never per message. Every error names the rule id and the
 * field, so a bad rule file is rejected before it can silently mis-moderate. Measured failures
 * this prevents: severity "blokc" -> NaN score -> allow; kind "phrsae" -> rule never fires;
 * score "100" -> string concatenation; patterns "foo" -> one rule per character.
 */
import { CompiledRegex, RegexSyntaxError } from "./regex.js";
import type { CastConfig, Rule } from "./types.js";

const KINDS = new Set(["phrase", "regex", "domain", "shape"]);
const SEVERITIES = new Set(["log", "allow", "escalate", "block"]);
const FORMS = new Set(["normalized", "compact"]);
export const LIMITS = { maxRules: 10_000, maxPatterns: 200_000, maxPatternLength: 256, maxRegexRules: 256, maxScore: 10_000 };

export class ConfigError extends Error {
  constructor(message: string) {
    super(`cast config: ${message}`);
    this.name = "ConfigError";
  }
}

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
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || (integer && !Number.isInteger(v))) throw new ConfigError(`${name} must be a positive ${integer ? "integer" : "number"}`);
}

export function validateRules(rules: unknown): asserts rules is Rule[] {
  if (!Array.isArray(rules)) throw new ConfigError("rules must be an array");
  if (rules.length > LIMITS.maxRules) throw new ConfigError(`more than ${LIMITS.maxRules} rules`);
  const ids = new Set<string>();
  const domainOwner = new Map<string, string>();
  let patterns = 0;
  let regexes = 0;
  for (const r of rules) {
    if (!isObj(r)) throw new ConfigError("every rule must be an object");
    const id = r.id;
    if (typeof id !== "string" || id === "") throw new ConfigError("every rule needs a non-empty string id");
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
        if (r.gate !== undefined && r.gate !== "auto" && r.gate !== "always" && r.gate !== "warm") throw new ConfigError(`rule "${id}": gate must be "auto", "always" or "warm"`);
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
        for (const f of ["maxRepeatedRun", "maxLength"] as const) if (r[f] !== undefined) positive(`rule "${id}": ${f}`, r[f], true);
        if (r.maxCapsRatio !== undefined && (typeof r.maxCapsRatio !== "number" || !(r.maxCapsRatio > 0 && r.maxCapsRatio < 1))) throw new ConfigError(`rule "${id}": maxCapsRatio must be between 0 and 1`);
        if (r.maxRepeatedRun === undefined && r.maxCapsRatio === undefined && r.maxLength === undefined) throw new ConfigError(`rule "${id}": shape rule sets no limit`);
        break;
    }
  }
  if (patterns > LIMITS.maxPatterns) throw new ConfigError(`more than ${LIMITS.maxPatterns} phrase patterns`);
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
      throw new ConfigError("thresholds must be integers with 0 < escalate < block");
  }
  if (cfg.unknownLinkScore !== undefined && !Number.isSafeInteger(cfg.unknownLinkScore)) throw new ConfigError("unknownLinkScore must be an integer");
  if (isObj(cfg.rate)) {
    positive("rate.burst", cfg.rate.burst, true);
    positive("rate.perSecond", cfg.rate.perSecond);
    if (!Number.isSafeInteger(cfg.rate.score)) throw new ConfigError("rate.score must be an integer");
    if (cfg.rate.action !== undefined && cfg.rate.action !== "block" && cfg.rate.action !== "escalate") throw new ConfigError('rate.action must be "block" or "escalate"');
    if (cfg.rate.cooldownMs !== undefined && !(Number.isInteger(cfg.rate.cooldownMs) && (cfg.rate.cooldownMs as number) >= 0)) throw new ConfigError("rate.cooldownMs must be a non-negative integer");
  } else if (cfg.rate !== undefined && cfg.rate !== false) throw new ConfigError("rate must be an object or false");
  if (isObj(cfg.repeat)) {
    const r = cfg.repeat;
    positive("repeat.userMax", r.userMax, true);
    positive("repeat.channelMax", r.channelMax);
    positive("repeat.windowMs", r.windowMs, true);
    if (!Number.isSafeInteger(r.score)) throw new ConfigError("repeat.score must be an integer");
    if (r.raidScore !== undefined && !Number.isSafeInteger(r.raidScore)) throw new ConfigError("repeat.raidScore must be an integer");
    if (r.raidShare !== undefined && !(typeof r.raidShare === "number" && r.raidShare > 0 && r.raidShare < 1)) throw new ConfigError("repeat.raidShare must be between 0 and 1");
    if (r.newUserMessages !== undefined) positive("repeat.newUserMessages", r.newUserMessages, true);
    if (r.action !== undefined && r.action !== "block" && r.action !== "escalate") throw new ConfigError('repeat.action must be "block" or "escalate"');
    if (r.minLen !== undefined && !(Number.isInteger(r.minLen) && (r.minLen as number) >= 0)) throw new ConfigError("repeat.minLen must be a non-negative integer");
  } else if (cfg.repeat !== undefined && cfg.repeat !== false) throw new ConfigError("repeat must be an object or false");
  for (const f of ["cacheSize", "maxInputLength", "maxTrackedKeys", "maxAutomatonBytes"] as const) {
    const v = cfg[f];
    if (v !== undefined && !(Number.isSafeInteger(v) && (v as number) >= (f === "cacheSize" ? 0 : 1))) throw new ConfigError(`${f} must be a ${f === "cacheSize" ? "non-negative" : "positive"} integer`);
  }
  if (cfg.anomaly !== undefined) {
    if (!isObj(cfg.anomaly)) throw new ConfigError("anomaly must be an object");
    for (const k of ["mixedScript", "styled", "zalgo", "unusualScript"] as const) {
      const v = cfg.anomaly[k];
      if (v !== undefined && v !== "escalate" && v !== "log" && v !== "off") throw new ConfigError(`anomaly.${k} must be "escalate", "log" or "off"`);
    }
    const s = cfg.anomaly.unusualShare;
    if (s !== undefined && !(typeof s === "number" && s > 0 && s < 1)) throw new ConfigError("anomaly.unusualShare must be between 0 and 1");
    const m = cfg.anomaly.minForeignLetters;
    if (m !== undefined && !(Number.isInteger(m) && (m as number) >= 1)) throw new ConfigError("anomaly.minForeignLetters must be a positive integer");
  }
  if (cfg.userScope !== undefined && cfg.userScope !== "global" && cfg.userScope !== "channel") throw new ConfigError('userScope must be "global" or "channel"');
  if (cfg.overlong !== undefined && cfg.overlong !== "escalate" && cfg.overlong !== "scan-prefix") throw new ConfigError('overlong must be "escalate" or "scan-prefix"');
  if (cfg.clock !== undefined && typeof cfg.clock !== "function") throw new ConfigError("clock must be a function");
}

/** ASCII-only lowercase (no ICU: String#toLowerCase depends on the runtime's Unicode data). */
export function asciiLower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) | 0x20));
}
