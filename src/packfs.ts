/**
 * Node-only loaders for rule packs and private term lists (docs/RULES.md). Kept out of packs.ts so
 * the composition code stays browser-safe.
 *
 * Private lists live OUTSIDE the repo (CASTMOD_PRIVATE_LISTS or an explicit directory). A list
 * "harassment/hard" is the file <dir>/harassment/hard.txt: UTF-8, one term per line, lines
 * starting with # are comments, blank lines are ignored. Terms are never logged or returned in
 * manifests; only their count and digest are.
 */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { builtinPacks } from "./defaults.js";
import type { RulePack, ResolvedLists } from "./packs.js";
import type { GlobalPolicy } from "./policy.js";
import { ConfigError, LIMITS, LIST_NAME, validatePack, validatePolicy } from "./validate.js";

/** Read and validate one pack file (JSON, format cast-pack/1). */
export function loadPackFile(path: string): RulePack {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new ConfigError(`pack file ${path}: ${(e as Error).message}`);
  }
  validatePack(raw);
  return raw as RulePack;
}

export interface LoadListsOptions {
  /** Private list directory. Default: process.env.CASTMOD_PRIVATE_LISTS. */
  dir?: string;
  /**
   * What a list a pack names but the directory lacks does:
   *  - "error" (default when a directory is set): refuse to start. A missing slur list must not
   *    silently fall back to placeholders and let everything through (fail loudly, docs/POLICY.md).
   *  - "placeholder": keep the pack's placeholder terms (development, CI).
   */
  missing?: "error" | "placeholder";
}

/**
 * Load every private list the packs reference. No directory configured: returns an empty map
 * (placeholders everywhere) unless missing is "error", which then throws.
 */
export function loadPrivateLists(packs: RulePack[], opts: LoadListsOptions = {}): ResolvedLists {
  const dir = opts.dir ?? process.env.CASTMOD_PRIVATE_LISTS ?? process.env.CAST_PRIVATE_LISTS;
  const missing = opts.missing ?? (dir ? "error" : "placeholder");
  const names = new Set<string>();
  for (const p of packs) for (const r of p.rules) if (r.list !== undefined) names.add(r.list);
  const out: ResolvedLists = new Map();
  if (!dir) {
    if (missing === "error" && names.size) throw new ConfigError(`private lists required (${[...names].sort().join(", ")}) but no directory is set (CASTMOD_PRIVATE_LISTS)`);
    return out;
  }
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new ConfigError(`private list directory ${dir} does not exist`);
  const root = realpathSync(dir);
  for (const name of [...names].sort()) {
    if (!LIST_NAME.test(name)) throw new ConfigError(`bad list name "${name}"`);
    const file = resolve(root, ...name.split("/")) + ".txt";
    // LIST_NAME already forbids "..", this is defence in depth against symlinked escapes.
    if (existsSync(file) && relative(root, realpathSync(file)).split(sep)[0] === "..") throw new ConfigError(`list "${name}" resolves outside ${root}`);
    if (!existsSync(file)) {
      if (missing === "error") throw new ConfigError(`private list "${name}" not found (${join(dir, name)}.txt)`);
      continue;
    }
    const text = readFileSync(file, "utf8");
    out.set(name, parseList(text, name));
    if (isUnambiguous(text)) (out.unambiguous ??= new Set()).add(name);
  }
  return out;
}

/**
 * True when the list's first non-blank line is "#! unambiguous": the operator vouches that every
 * term on it is unacceptable in their community whatever the context, so its rules may block.
 */
export function isUnambiguous(text: string): boolean {
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const t = line.trim();
    if (t === "") continue;
    return /^#!\s*unambiguous\b/i.test(t);
  }
  return false;
}

/** Parse a term list: one term per line, # comments, blank lines skipped, duplicates dropped, order kept. */
export function parseList(text: string, name = "list"): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const t = line.trim();
    if (t === "" || t.startsWith("#")) continue;
    if (t.length > LIMITS.maxPatternLength) throw new ConfigError(`list "${name}": a term is longer than ${LIMITS.maxPatternLength} chars`);
    if (seen.has(t)) continue;
    seen.add(t);
    terms.push(t);
  }
  if (terms.length === 0) throw new ConfigError(`list "${name}" is empty (an empty list would silently disable its rule)`);
  return terms;
}

/**
 * A policy file (docs/POLICY.md): GlobalPolicy as JSON, with packs given as "builtin:<id>" or
 * paths to pack files (relative to the policy file), and privateLists naming the list directory.
 */
export interface PolicyFile extends Omit<GlobalPolicy, "packs" | "lists"> {
  packs?: string[];
  privateLists?: LoadListsOptions;
}

export function loadPolicyFile(path: string): GlobalPolicy {
  let raw: PolicyFile;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as PolicyFile;
  } catch (e) {
    throw new ConfigError(`policy file ${path}: ${(e as Error).message}`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ConfigError(`policy file ${path}: must be a JSON object`);
  const { packs: refs, privateLists, ...rest } = raw;
  const base = dirname(resolve(path));
  const packs = (refs ?? builtinPacks.map((p) => `builtin:${p.pack}`)).map((ref) => {
    if (typeof ref !== "string") throw new ConfigError(`policy file ${path}: packs entries must be strings`);
    if (ref.startsWith("builtin:")) {
      const p = builtinPacks.find((x) => x.pack === ref.slice(8));
      if (!p) throw new ConfigError(`policy file ${path}: unknown built-in pack "${ref}"`);
      return p;
    }
    return loadPackFile(resolve(base, ref));
  });
  const lists = loadPrivateLists(packs, { ...privateLists, dir: privateLists?.dir === undefined ? undefined : resolve(base, privateLists.dir) });
  const policy: GlobalPolicy = { ...rest, packs, lists };
  validatePolicy({ ...policy, packs: undefined, lists: undefined });
  return policy;
}
