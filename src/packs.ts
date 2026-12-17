/**
 * Rule packs: versioned, composable bundles of rules (docs/RULES.md).
 *
 * A pack owns one or more rule-id namespaces ("spam" owns "spam.*"), declares a severity ceiling
 * (the most any of its rules, or any override of them, may do), and may point rules at private
 * term lists that live outside the repo. Composition is a pure function of (packs, overrides,
 * resolved lists): same inputs, same rules, same fingerprints, so verdicts stay reproducible.
 *
 * This module is browser-safe (no fs). Loading private lists from disk is in packfs.ts.
 */
import type { Rule, Severity } from "./types.js";
import { ConfigError, validatePack } from "./validate.js";

export const PACK_FORMAT = "cast-pack/1";

import { CATEGORIES, type Category } from "./labels.js";
export { CATEGORIES, type Category };

/** Category names in external schemes (src/labels.ts lists the allowed values and their sources). */
export interface RuleLabels {
  /** UK Online Safety Act 2023 s.61 / s.62 content kind. */
  osa?: string;
  /** EU DSA Transparency Database statement category (STATEMENT_CATEGORY_*). */
  dsa?: string;
  /** Llama Guard 3 hazard category (S1-S14). */
  llamaGuard?: string;
  /** OpenAI moderation category. */
  openai?: string;
}

/** A rule inside a pack. `list` names a private term list that replaces the placeholder terms. */
export type PackRule = Rule & {
  /** Private list name ("harassment/hard" -> <dir>/harassment/hard.txt). Phrase and domain rules only. */
  list?: string;
  /** Free text for operators. Not part of the compiled rule, so it never changes a verdict. */
  note?: string;
  /** castmod harm category: what age tiers and per-category overrides act on. */
  category?: Category;
  /** The same rule in external category schemes, for audits, DSA statements and AI hand-off. */
  labels?: RuleLabels;
  /**
   * "standalone" (block rules only): under PolicyEngine the rule blocks only when the message is the
   * term alone or a direct address (you are a X, @name X); with other words it escalates.
   */
  blockOnly?: "standalone";
};

export interface RulePack {
  format: typeof PACK_FORMAT;
  /** Pack id, dotted lowercase: "cast.spam". */
  pack: string;
  /** Semantic version x.y.z. Bump minor for new terms, major for severity changes. */
  version: string;
  description?: string;
  /** Rule-id prefixes this pack owns. Every rule id must be "<namespace>.<name>". */
  namespaces: string[];
  /**
   * Most any rule in this pack, or any override of it, may do. "escalate" packs can never block,
   * whatever an operator or channel sets (docs/POLICY.md: only certain content may block).
   */
  maxSeverity: "log" | "escalate" | "block";
  rules: PackRule[];
}

/** Operator / channel changes to one rule. Applied at composition, validated against the pack ceiling. */
export interface RuleOverride {
  enabled?: boolean;
  severity?: Severity;
  score?: number;
  /** null removes it (obfuscated hits then take the rule's own severity). */
  compactSeverity?: "escalate" | "block" | null;
  addPatterns?: string[];
  removePatterns?: string[];
  addDomains?: string[];
  removeDomains?: string[];
}

export interface PackOverride {
  /** false drops the whole pack. */
  enabled?: boolean;
  /** Per rule id. */
  rules?: Record<string, RuleOverride>;
}

/** Where a list-backed rule's terms came from. Never contains the terms themselves. */
export interface ListStatus {
  rule: string;
  list: string;
  source: "private" | "placeholder";
  terms: number;
  /** The operator marked this list unambiguous: its rules may block under PolicyEngine. */
  unambiguous: boolean;
  /** FNV-1a 64 of the sorted terms: identifies which list version produced a verdict without revealing it. */
  digest: string;
}

export interface PackManifestEntry {
  pack: string;
  version: string;
  /** "<pack>@<version>#<16 hex>": hash of the pack's effective rules after lists and overrides. */
  fingerprint: string;
  rules: string[];
  lists: ListStatus[];
  /** Overridden rule ids (with the fields changed), for audits. */
  overridden: string[];
}

export interface RuleMeta {
  pack: string;
  blockOnly?: "standalone";
  category?: Category;
  labels?: RuleLabels;
}

export interface Composition {
  rules: Rule[];
  manifest: PackManifestEntry[];
  /** rule id -> pack fingerprint, for explain() and audit records. */
  provenance: Record<string, string>;
  /** rule id -> pack id, category and external labels (not part of the compiled rules). */
  meta: Record<string, RuleMeta>;
}

const RANK: Record<string, number> = { log: 0, allow: 0, escalate: 1, block: 2 };

/** Severity order used for ceilings and "tighten only" checks: log/allow < escalate < block. */
export function severityRank(s: Severity | "log" | "escalate" | "block"): number {
  return RANK[s];
}

/**
 * Private lists by name. `unambiguous` holds the names the operator marked as unambiguous for their
 * community (a "#! unambiguous" first line in the list file, or GlobalPolicy.unambiguous).
 */
export type ResolvedLists = Map<string, string[]> & { unambiguous?: Set<string> };

export interface ComposeOptions {
  /** Per pack id. */
  overrides?: Record<string, PackOverride>;
  /** Private term lists (see packfs.ts loadPrivateLists). */
  lists?: ResolvedLists;
  /**
   * "escalate" (PolicyEngine): a list-backed rule may block only if its list is marked unambiguous;
   * otherwise its block becomes escalate. "keep" (default, used for defaultRules): severities as written.
   */
  ambiguousBlocks?: "escalate" | "keep";
  /** List names marked unambiguous, in addition to lists.unambiguous. */
  unambiguous?: Iterable<string>;
}

/**
 * Compose packs into one rule set. Pure and deterministic: rule order is pack order then rule
 * order (reasons are reported in that order). Throws ConfigError on namespace clashes, ceiling
 * violations or overrides that name nothing.
 */
export function composePacks(packs: RulePack[], opts: ComposeOptions = {}): Composition {
  const overrides = opts.overrides ?? {};
  const nsPack = new Map<string, string>();
  const known = new Set<string>();
  for (const p of packs) {
    validatePack(p);
    if (known.has(p.pack)) throw new ConfigError(`pack "${p.pack}" listed twice`);
    known.add(p.pack);
    for (const ns of p.namespaces) {
      const prev = nsPack.get(ns);
      if (prev !== undefined) throw new ConfigError(`namespace "${ns}" is owned by both "${prev}" and "${p.pack}"`);
      nsPack.set(ns, p.pack);
    }
  }
  for (const id of Object.keys(overrides)) if (!known.has(id)) throw new ConfigError(`overrides name unknown pack "${id}"`);

  const rules: Rule[] = [];
  const manifest: PackManifestEntry[] = [];
  const unambiguous = new Set([...(opts.lists?.unambiguous ?? []), ...(opts.unambiguous ?? [])]);
  const provenance: Record<string, string> = {};
  const meta: Record<string, RuleMeta> = {};
  for (const p of packs) {
    const o = overrides[p.pack] ?? {};
    if (o.enabled === false) continue;
    const ro = o.rules ?? {};
    const ids = new Set(p.rules.map((r) => r.id));
    for (const id of Object.keys(ro)) if (!ids.has(id)) throw new ConfigError(`pack "${p.pack}": override names unknown rule "${id}"`);
    const out: Rule[] = [];
    const lists: ListStatus[] = [];
    const overridden: string[] = [];
    for (const pr of p.rules) {
      let r = stripPackFields(pr);
      if (pr.list !== undefined) {
        const real = opts.lists?.get(pr.list);
        const terms = real ?? (r.kind === "phrase" ? r.patterns : r.kind === "domain" ? r.domains : []);
        if (real) r = r.kind === "phrase" ? { ...r, patterns: [...real] } : r.kind === "domain" ? { ...r, domains: [...real] } : r;
        lists.push({ rule: r.id, list: pr.list, source: real ? "private" : "placeholder", terms: terms.length, digest: digest([...terms].sort().join("\n")), unambiguous: unambiguous.has(pr.list) });
      }
      const ov = ro[r.id];
      if (ov !== undefined) {
        if (ov.enabled === false) {
          overridden.push(`${r.id}: disabled`);
          continue;
        }
        r = applyRuleOverride(p, r, ov);
        overridden.push(`${r.id}: ${Object.keys(ov).filter((k) => k !== "enabled").sort().join(", ")}`);
      }
      // When in doubt, escalate: a word list blocks only where the operator vouched for it.
      if (opts.ambiguousBlocks === "escalate" && pr.list !== undefined && !unambiguous.has(pr.list)) {
        const cs = (r as { compactSeverity?: string }).compactSeverity;
        if (r.severity === "block" || cs === "block") {
          const x = { ...r, severity: r.severity === "block" ? "escalate" : r.severity } as Rule & { compactSeverity?: string };
          if (x.compactSeverity === "block" || x.compactSeverity === x.severity) delete x.compactSeverity;
          r = x as Rule;
          overridden.push(`${r.id}: block -> escalate (list "${pr.list}" not marked unambiguous)`);
        }
      }
      out.push(r);
    }
    // Allow rules may only suppress rules that survived composition (a disabled target is fine:
    // drop it from overrides; an allow rule left with nothing to suppress is dropped too).
    const packMeta: Record<string, RuleMeta> = {};
    for (const pr of p.rules) if (out.some((r) => r.id === pr.id)) packMeta[pr.id] = { pack: p.pack, category: pr.category, labels: pr.labels, ...(pr.blockOnly ? { blockOnly: pr.blockOnly } : {}) };
    // Categories and labels are in the fingerprint: they change audit and DSA output, not verdicts.
    const fp = `${p.pack}@${p.version}#${digest(canonical({ maxSeverity: p.maxSeverity, namespaces: p.namespaces, rules: out, meta: packMeta }))}`;
    for (const r of out) provenance[r.id] = fp;
    Object.assign(meta, packMeta);
    rules.push(...out);
    manifest.push({ pack: p.pack, version: p.version, fingerprint: fp, rules: out.map((r) => r.id), lists, overridden });
  }
  return { rules: pruneOverrides(rules), manifest, provenance, meta };
}

function stripPackFields(pr: PackRule): Rule {
  const { list: _l, note: _n, category: _c, labels: _b, blockOnly: _o, ...rule } = pr as PackRule & Record<string, unknown>;
  return rule as Rule;
}

function applyRuleOverride(p: RulePack, base: Rule, ov: RuleOverride): Rule {
  const r = { ...base } as Rule & Record<string, unknown>;
  const where = `pack "${p.pack}" rule "${base.id}"`;
  if (ov.severity !== undefined) {
    if ((ov.severity === "allow") !== (base.severity === "allow")) throw new ConfigError(`${where}: an override can't turn an allow rule into a flagging rule or back`);
    r.severity = ov.severity;
  }
  if (ov.score !== undefined) r.score = ov.score;
  if (ov.compactSeverity !== undefined) {
    if (base.kind !== "phrase") throw new ConfigError(`${where}: compactSeverity applies to phrase rules only`);
    if (ov.compactSeverity === null) delete r.compactSeverity;
    else r.compactSeverity = ov.compactSeverity;
  }
  if (ov.addPatterns || ov.removePatterns) {
    if (base.kind !== "phrase") throw new ConfigError(`${where}: addPatterns/removePatterns apply to phrase rules only`);
    r.patterns = edit(base.patterns, ov.addPatterns, ov.removePatterns, where, "patterns");
  }
  if (ov.addDomains || ov.removeDomains) {
    if (base.kind !== "domain") throw new ConfigError(`${where}: addDomains/removeDomains apply to domain rules only`);
    r.domains = edit(base.domains, ov.addDomains, ov.removeDomains, where, "domains");
  }
  const sev = r.severity as Severity;
  const top = Math.max(severityRank(sev), r.compactSeverity ? severityRank(r.compactSeverity as Severity) : 0);
  if (top > severityRank(p.maxSeverity)) throw new ConfigError(`${where}: severity above the pack ceiling "${p.maxSeverity}" (write your own pack to block on these terms)`);
  return r as Rule;
}

function edit(base: string[], add: string[] | undefined, remove: string[] | undefined, where: string, field: string): string[] {
  const out = [...base];
  for (const a of add ?? []) if (!out.includes(a)) out.push(a);
  for (const x of remove ?? []) {
    const i = out.indexOf(x);
    if (i === -1) throw new ConfigError(`${where}: ${field === "patterns" ? "removePatterns" : "removeDomains"} entry "${x}" is not in the rule`);
    out.splice(i, 1);
  }
  if (out.length === 0) throw new ConfigError(`${where}: no ${field} left (disable the rule instead)`);
  return out;
}

/** Drop override targets that composition removed; drop allow rules left with no target. */
function pruneOverrides(rules: Rule[]): Rule[] {
  const ids = new Set(rules.map((r) => r.id));
  const out: Rule[] = [];
  for (const r of rules) {
    if (r.overrides === undefined) {
      out.push(r);
      continue;
    }
    const keep = r.overrides.filter((o) => o === "*" || (o.endsWith(".*") ? [...ids].some((x) => x.startsWith(o.slice(0, -1))) : ids.has(o)));
    if (keep.length === 0) continue;
    out.push(keep.length === r.overrides.length ? r : { ...r, overrides: keep });
  }
  return out;
}

/** Canonical JSON (sorted keys, undefined dropped): key order in a pack file can't change a fingerprint. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/** 64-bit FNV-1a (two 32-bit lanes with different primes) as 16 hex chars. Identification, not security. */
export function digest(s: string): string {
  let a = 0x811c9dc5;
  let b = 0xcbf29ce4;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x0100019d) ^ (b >>> 15);
  }
  const hex = (x: number) => (x >>> 0).toString(16).padStart(8, "0");
  return hex(a) + hex(b);
}
