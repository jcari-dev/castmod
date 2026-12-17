/**
 * docs/config.schema.json stays in sync with src/types.ts and src/validate.ts:
 *  1. Field sets: every field of CastConfig / RateConfig / RepeatConfig / AnomalyConfig and of each
 *     rule interface in types.ts is in the schema, and the schema has no field types.ts lacks.
 *  2. Behaviour: on a corpus of valid configs and single-field mutations, the schema and the
 *     engine's validator agree (both accept or both reject). Cross-field checks the schema can't
 *     express are listed explicitly as validator-only.
 * The JSON Schema subset used by the file is checked by the tiny validator below (no dependency).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Cast, defaultRules, presets } from "../src/index.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type S = any;
const schema: S = JSON.parse(read("docs/config.schema.json"));

/** Validates `v` against a JSON Schema subset (draft 2020-12 keywords used by our schema). */
export function valid(s: S, v: unknown): boolean {
  if (s === true) return true;
  if (s === false) return false;
  if (s.$ref) return valid(s.$ref.split("/").slice(1).reduce((o: S, k: string) => o[k], schema), v);
  const isObj = typeof v === "object" && v !== null && !Array.isArray(v);
  if (s.type) {
    const ok = { object: isObj, array: Array.isArray(v), string: typeof v === "string", boolean: typeof v === "boolean",
      number: typeof v === "number" && Number.isFinite(v), integer: Number.isSafeInteger(v) }[s.type as string];
    if (!ok) return false;
  }
  if ("const" in s && v !== s.const) return false;
  if (s.enum && !s.enum.includes(v)) return false;
  if (typeof v === "number") {
    if (s.minimum !== undefined && v < s.minimum) return false;
    if (s.maximum !== undefined && v > s.maximum) return false;
    if (s.exclusiveMinimum !== undefined && v <= s.exclusiveMinimum) return false;
    if (s.exclusiveMaximum !== undefined && v >= s.exclusiveMaximum) return false;
  }
  if (typeof v === "string") {
    if (s.minLength !== undefined && v.length < s.minLength) return false;
    if (s.maxLength !== undefined && v.length > s.maxLength) return false;
    if (s.pattern !== undefined && !new RegExp(s.pattern, "u").test(v)) return false;
  }
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) return false;
    if (s.maxItems !== undefined && v.length > s.maxItems) return false;
    if (s.items && !v.every((x) => valid(s.items, x))) return false;
    if (s.contains && !v.some((x) => valid(s.contains, x))) return false;
  }
  if (isObj) {
    const o = v as Record<string, unknown>;
    if (s.required && !s.required.every((k: string) => k in o)) return false;
    for (const [k, x] of Object.entries(o)) {
      if (s.properties && k in s.properties) {
        if (!valid(s.properties[k], x)) return false;
      } else if (s.additionalProperties === false) return false;
    }
  }
  if (s.allOf && !s.allOf.every((x: S) => valid(x, v))) return false;
  if (s.anyOf && !s.anyOf.some((x: S) => valid(x, v))) return false;
  if (s.oneOf && s.oneOf.filter((x: S) => valid(x, v)).length !== 1) return false;
  if (s.not && valid(s.not, v)) return false;
  if (s.if) {
    if (valid(s.if, v)) { if (s.then && !valid(s.then, v)) return false; }
    else if (s.else && !valid(s.else, v)) return false;
  }
  return true;
}

const engineAccepts = (cfg: unknown) => {
  try { new Cast(cfg as never); return true; } catch { return false; }
};

/** Fields declared in an interface body of src/types.ts (inherits RuleBase for rules). */
function fieldsOf(name: string): string[] {
  const src = read("src/types.ts");
  const m = new RegExp(`interface ${name}(?: extends (\\w+))? \\{([\\s\\S]*?)\\n\\}`).exec(src);
  assert.ok(m, `interface ${name} not found in types.ts`);
  const own = [...m[2].matchAll(/^ {2}(\w+)\??:/gm)].map((x) => x[1]);
  return m[1] ? [...fieldsOf(m[1]), ...own] : own;
}

test("config.schema.json declares exactly the fields of types.ts", () => {
  const props = (s: S) => Object.keys(s.properties ?? {}).filter((k) => k !== "$schema");
  const objOf = (s: S) => s.anyOf?.find((x: S) => x.type === "object") ?? s;
  const ruleThen = (kind: string) => schema.$defs.rule.allOf.find((x: S) => x.if?.properties?.kind?.const === kind).then;
  const pairs: [string, string[]][] = [
    ["CastConfig", props(schema).concat("clock")], // clock is code, not JSON
    ["RateConfig", props(objOf(schema.properties.rate))],
    ["RepeatConfig", props(objOf(schema.properties.repeat))],
    ["AnomalyConfig", props(schema.properties.anomaly)],
    ["PhraseRule", props(ruleThen("phrase"))],
    ["RegexRule", props(ruleThen("regex"))],
    ["DomainRule", props(ruleThen("domain"))],
    ["ShapeRule", props(ruleThen("shape"))],
  ];
  for (const [iface, inSchema] of pairs) assert.deepEqual([...inSchema].sort(), [...fieldsOf(iface)].sort(), `${iface} vs schema`);
});

const base = JSON.parse(read("examples/config.json"));
const ok = [
  {}, { rules: defaultRules }, base, { ...presets.tiny }, { ...presets.heavy, rules: defaultRules }, { rate: false, repeat: false },
  { rules: [{ id: "a", kind: "phrase", severity: "block", patterns: ["x y z"], forms: ["compact"], compactSeverity: "escalate", wholeWord: false }] },
  { rules: [{ id: "r", kind: "regex", severity: "escalate", pattern: "\\bfoo+bar\\b", gate: "warm" }] },
  { rules: [{ id: "s", kind: "shape", severity: "log", score: -5, maxLength: 10 }] },
  { anomaly: { mixedScript: "off", styled: "log", unusualShare: 0.1, minForeignLetters: 2 }, userScope: "channel", overlong: "scan-prefix" },
];

// One field broken per case; schema and engine must both reject.
const bad: [string, unknown][] = [
  ["rules not array", { rules: 5 }],
  ["unknown kind", { rules: [{ id: "a", kind: "word", severity: "block", patterns: ["x"] }] }],
  ["unknown severity", { rules: [{ id: "a", kind: "phrase", severity: "ban", patterns: ["x"] }] }],
  ["empty id", { rules: [{ id: "", kind: "phrase", severity: "block", patterns: ["x"] }] }],
  ["empty patterns", { rules: [{ id: "a", kind: "phrase", severity: "block", patterns: [] }] }],
  ["blank pattern", { rules: [{ id: "a", kind: "phrase", severity: "block", patterns: ["  "] }] }],
  ["bad form", { rules: [{ id: "a", kind: "phrase", severity: "block", patterns: ["x"], forms: ["raw"] }] }],
  ["compactSeverity without compact", { rules: [{ id: "a", kind: "phrase", severity: "block", patterns: ["x"], compactSeverity: "escalate" }] }],
  ["allow phrase without overrides", { rules: [{ id: "a", kind: "phrase", severity: "allow", patterns: ["x"] }] }],
  ["overrides on block rule", { rules: [{ id: "a", kind: "phrase", severity: "block", patterns: ["x"], overrides: ["*"] }] }],
  ["non-integer score", { rules: [{ id: "a", kind: "phrase", severity: "block", patterns: ["x"], score: 1.5 }] }],
  ["regex without pattern", { rules: [{ id: "a", kind: "regex", severity: "block" }] }],
  ["bad gate", { rules: [{ id: "a", kind: "regex", severity: "block", pattern: "foo", gate: "sometimes" }] }],
  ["non-ASCII domain", { rules: [{ id: "a", kind: "domain", severity: "block", domains: ["ｅxample.com"] }] }],
  ["shape with no limit", { rules: [{ id: "a", kind: "shape", severity: "log" }] }],
  ["caps ratio 1", { rules: [{ id: "a", kind: "shape", severity: "log", maxCapsRatio: 1 }] }],
  ["thresholds missing block", { thresholds: { escalate: 30 } }],
  ["rate burst 0", { rate: { burst: 0, perSecond: 1, score: 1 } }],
  ["rate as true", { rate: true }],
  ["repeat bad action", { repeat: { userMax: 3, channelMax: 20, windowMs: 1000, score: 1, action: "ban" } }],
  ["cacheSize negative", { cacheSize: -1 }],
  ["anomaly bad action", { anomaly: { zalgo: "block" } }],
  ["userScope bad", { userScope: "server" }],
  ["overlong bad", { overlong: "truncate" }],
];

// Cross-field rules the schema can't express: the engine rejects, the schema accepts.
const validatorOnly: [string, unknown][] = [
  ["duplicate ids", { rules: [{ id: "a", kind: "phrase", severity: "block", patterns: ["x"] }, { id: "a", kind: "phrase", severity: "block", patterns: ["y"] }] }],
  ["overrides names no rule", { rules: [{ id: "a", kind: "phrase", severity: "allow", patterns: ["x"], overrides: ["nope"] }] }],
  ["escalate >= block", { thresholds: { escalate: 90, block: 80 } }],
  ["regex lookaround", { rules: [{ id: "a", kind: "regex", severity: "block", pattern: "foo(?=bar)" }] }],
  ["regex with no literal under gate auto", { rules: [{ id: "a", kind: "regex", severity: "block", pattern: "\\w+" }] }],
  ["domain in two rules", { rules: [{ id: "a", kind: "domain", severity: "block", domains: ["x.example"] }, { id: "b", kind: "domain", severity: "escalate", domains: ["x.example"] }] }],
];

test("schema and engine agree on valid configs and single-field errors", () => {
  for (const cfg of ok) {
    assert.ok(engineAccepts(cfg), `engine rejected ${JSON.stringify(cfg).slice(0, 80)}`);
    assert.ok(valid(schema, cfg), `schema rejected ${JSON.stringify(cfg).slice(0, 80)}`);
  }
  for (const [name, cfg] of bad) {
    assert.equal(engineAccepts(cfg), false, `engine accepted: ${name}`);
    assert.equal(valid(schema, cfg), false, `schema accepted: ${name}`);
  }
  for (const [name, cfg] of validatorOnly) {
    assert.equal(engineAccepts(cfg), false, `engine accepted: ${name}`);
    assert.equal(valid(schema, cfg), true, `schema now rejects "${name}": move it to the shared list`);
  }
});

test("every ConfigError names what to fix (the field or rule), not just that something is wrong", () => {
  const vague: string[] = [];
  for (const [name, cfg] of [...bad, ...validatorOnly]) {
    try { new Cast(cfg as never); } catch (e) {
      const msg = (e as Error).message;
      if (!/^castmod config: /.test(msg) || !/(rule "|rule id|rules|thresholds|rate\.|rate |repeat\.|repeat |cacheSize|anomaly\.|userScope|overlong|domain ")/.test(msg)) vague.push(`${name}: ${msg}`);
    }
  }
  assert.deepEqual(vague, []);
});

test("schema flags typos the engine silently ignores (editor help, documented in the schema)", () => {
  const typo = { rules: defaultRules, threshold: { escalate: 30, block: 80 } };
  assert.equal(valid(schema, typo), false);
  assert.equal(engineAccepts(typo), true);
});
