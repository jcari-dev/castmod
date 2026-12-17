import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import {
  builtinPacks, Cast, composePacks, ConfigError, defaultComposition, defaultPacks, defaultRules, loadPolicyFile, loadPrivateLists, namePack,
  PACK_FORMAT, parseList, PolicyEngine, validatePack, type RulePack,
} from "../src/index.js";
import { packFile, packJson } from "../tools/gen-packs.js";

const pack = (extra: Partial<RulePack> = {}): RulePack => ({
  format: PACK_FORMAT, pack: "acme.test", version: "1.0.0", namespaces: ["acme"], maxSeverity: "escalate",
  rules: [{ id: "acme.word", kind: "phrase", severity: "escalate", patterns: ["acmeword"] }], ...extra,
});

test("rules/*.json are the built-in packs (regenerate: node dist/tools/gen-packs.js)", () => {
  const files = readdirSync("rules").filter((f) => f.startsWith("cast.") && f.endsWith(".json"));
  const all = [...builtinPacks, namePack];
  assert.deepEqual(files.sort(), all.map((p) => packFile(p).slice(6)).sort());
  for (const p of all) assert.equal(readFileSync(packFile(p), "utf8").replace(/\r\n/g, "\n"), packJson(p), `${packFile(p)} is stale`);
});

test("defaultRules are the default packs composed; every rule has a pack and a fingerprint", () => {
  assert.deepEqual(defaultRules, composePacks(defaultPacks).rules);
  for (const r of defaultRules) assert.match(defaultComposition.provenance[r.id], /^cast\.[a-z_]+@\d+\.\d+\.\d+#[0-9a-f]{16}$/, r.id);
  for (const p of [...builtinPacks, namePack]) validatePack(p);
  new Cast({ rules: composePacks([...builtinPacks]).rules }); // every built-in pack together is a valid rule set
});

test("validatePack: namespace, ceiling, version, list names fail loudly", () => {
  assert.throws(() => validatePack(pack({ rules: [{ id: "other.word", kind: "phrase", severity: "escalate", patterns: ["x1x"] }] })), /outside the pack's namespaces/);
  assert.throws(() => validatePack(pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "block", patterns: ["acmeword"] }] })), /pack ceiling is "escalate"/);
  assert.throws(() => validatePack(pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "escalate", compactSeverity: "block", forms: ["compact"], patterns: ["acmeword"] }] })), /ceiling/);
  assert.throws(() => validatePack(pack({ version: "1.0" })), /semver/);
  assert.throws(() => validatePack(pack({ format: "cast-pack/2" as typeof PACK_FORMAT })), /format/);
  assert.throws(() => validatePack(pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "escalate", patterns: ["acmeword"], list: "../etc/passwd" }] })), /relative name/);
  assert.throws(() => validatePack(pack({ rules: [{ id: "acme.re", kind: "regex", severity: "escalate", pattern: "acme\\d+", list: "x" }] as RulePack["rules"] })), /only valid on phrase and domain/);
  assert.throws(() => validatePack(pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "blokc" as "block", patterns: ["acmeword"] }] })), /unknown severity/);
});

test("composePacks: namespace clashes, unknown targets and ceilings are rejected", () => {
  assert.throws(() => composePacks([pack(), pack({ pack: "acme.other" })]), /namespace "acme" is owned by both/);
  assert.throws(() => composePacks([pack()], { overrides: { "acme.nope": {} } }), /unknown pack/);
  assert.throws(() => composePacks([pack()], { overrides: { "acme.test": { rules: { "acme.nope": { score: 1 } } } } }), /unknown rule/);
  // An operator can't override an escalate-ceiling pack into blocking: write your own pack instead.
  assert.throws(() => composePacks(defaultPacks, { overrides: { "cast.scams": { rules: { "scam.crypto_phrase": { severity: "block" } } } } }), ConfigError);
  assert.throws(() => composePacks([pack()], { overrides: { "acme.test": { rules: { "acme.word": { removePatterns: ["nothere"] } } } } }), /not in the rule/);
  assert.throws(() => composePacks([pack()], { overrides: { "acme.test": { rules: { "acme.word": { removePatterns: ["acmeword"] } } } } }), /disable the rule instead/);
});

test("composePacks: overrides disable, retune and extend rules; allow rules lose disabled targets", () => {
  const p = pack({ rules: [
    { id: "acme.word", kind: "phrase", severity: "escalate", patterns: ["acmeword"] },
    { id: "acme.other", kind: "phrase", severity: "escalate", patterns: ["otherword"] },
    { id: "acme.ok", kind: "phrase", severity: "allow", patterns: ["acmeword island"], overrides: ["acme.word"] },
  ] });
  const c = composePacks([p], { overrides: { "acme.test": { rules: { "acme.word": { enabled: false }, "acme.other": { severity: "log", score: 20, addPatterns: ["third word"] } } } } });
  assert.deepEqual(c.rules.map((r) => r.id), ["acme.other"]);
  assert.deepEqual(c.rules[0], { id: "acme.other", kind: "phrase", severity: "log", score: 20, patterns: ["otherword", "third word"] });
  assert.deepEqual(c.manifest[0].overridden, ["acme.word: disabled", "acme.other: addPatterns, score, severity"]);
  assert.deepEqual(composePacks([p], { overrides: { "acme.test": { enabled: false } } }).rules, []);
});

test("pack fingerprints: deterministic, key-order independent, change with content, never reveal terms", () => {
  const a = composePacks([pack()]).manifest[0].fingerprint;
  const reordered = JSON.parse(JSON.stringify({ rules: pack().rules, maxSeverity: "escalate", namespaces: ["acme"], version: "1.0.0", pack: "acme.test", format: PACK_FORMAT }));
  assert.equal(composePacks([reordered]).manifest[0].fingerprint, a);
  assert.notEqual(composePacks([pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "escalate", patterns: ["acmeword2"] }] })]).manifest[0].fingerprint, a);
  assert.match(a, /^acme\.test@1\.0\.0#[0-9a-f]{16}$/);
  const secret = "s3cretterm";
  const withList = composePacks([pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "escalate", patterns: ["acmeword"], list: "acme/words" }] })], { lists: new Map([["acme/words", [secret]]]) });
  assert.equal(withList.manifest[0].lists[0].source, "private");
  assert.equal(withList.manifest[0].lists[0].terms, 1);
  assert.ok(!JSON.stringify(withList.manifest).includes(secret), "manifest must not contain list terms");
  assert.notEqual(withList.manifest[0].fingerprint, a);
});

test("private lists replace placeholders; missing lists fail loudly unless placeholders are allowed", () => {
  const lists = loadPrivateLists(defaultPacks, { dir: "rules/private-example" });
  assert.deepEqual([...lists.keys()].sort(), ["dangerous/stunts", "dangerous/substances", "grooming/explicit", "grooming/signals", "harassment/hard", "harassment/mild", "harassment/soft", "harassment/violent", "illegal/csea", "language/mild", "language/strong", "links/blocked", "self_harm/eating", "self_harm/terms", "sexual/explicit"]);
  const real = new Cast({ rules: composePacks(defaultPacks, { lists }).rules, rate: false, repeat: false });
  const placeholder = new Cast({ rules: defaultRules, rate: false, repeat: false });
  assert.equal(real.check({ text: "e x a m p l e h a r d t e r m" }).verdict, "block");
  assert.equal(placeholder.check({ text: "examplehardterm" }).verdict, "allow");
  assert.equal(real.check({ text: "go to phish-login.example now" }).verdict, "block");
  // Fail loudly: a configured directory without the list, or required lists and no directory.
  assert.throws(() => loadPrivateLists(defaultPacks, { dir: "rules" }), /not found/);
  assert.throws(() => loadPrivateLists(defaultPacks, { dir: "does-not-exist" }), /does not exist/);
  assert.throws(() => loadPrivateLists(defaultPacks, { missing: "error", dir: undefined }), process.env.CASTMOD_PRIVATE_LISTS || process.env.CAST_PRIVATE_LISTS ? /./ : /no directory/);
  // Both environment names give the directory; the new one wins.
  const { CASTMOD_PRIVATE_LISTS: now, CAST_PRIVATE_LISTS: old } = process.env;
  const set = (name: string, value: string | undefined) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };
  try {
    set("CASTMOD_PRIVATE_LISTS", undefined); set("CAST_PRIVATE_LISTS", "old-name-folder");
    assert.throws(() => loadPrivateLists(defaultPacks), /old-name-folder/);
    set("CASTMOD_PRIVATE_LISTS", "new-name-folder");
    assert.throws(() => loadPrivateLists(defaultPacks), /new-name-folder/);
  } finally { set("CASTMOD_PRIVATE_LISTS", now); set("CAST_PRIVATE_LISTS", old); }
  assert.equal(loadPrivateLists(defaultPacks, { dir: "rules", missing: "placeholder" }).size, 0);
});

test("parseList: comments, blanks, BOM, CRLF and duplicates; an empty list is an error", () => {
  assert.deepEqual(parseList("\uFEFF# c\r\nalpha\r\n\r\n  beta  \nalpha\n#x\n"), ["alpha", "beta"]);
  assert.throws(() => parseList("# only comments\n\n"), /empty/);
  assert.throws(() => parseList("x".repeat(300)), /longer than/);
});

test("rules/policy.example.json loads and runs", () => {
  const g = loadPolicyFile("rules/policy.example.json");
  const pe = new PolicyEngine(g);
  assert.equal(pe.check({ text: "e x a m p l e h a r d t e r m", channelId: "speedrun_es" }).verdict, "block");
  assert.equal(pe.check({ text: "check out my channel pls", channelId: "kids_art", userId: "u1", timestamp: 1 }).verdict, "escalate");
  assert.equal(pe.check({ text: "check out my channel pls", channelId: "speedrun_es", userId: "u1", timestamp: 1 }).verdict, "allow");
  assert.ok(pe.policyFor("speedrun_es").packs.every((p) => !p.lists.some((l) => l.source === "placeholder")));
});

test("demotes: counter-speech markers turn a block into escalate, never allow; validated", () => {
  const c = new Cast({ rules: defaultRules, rate: false, repeat: false });
  assert.equal(c.check({ text: "placeholderbadword" }).verdict, "block");
  for (const text of ["saying placeholderbadword is a slur", "stop saying placeholderbadword", "he called me a p.l.a.c.e.h.o.l.d.e.r.b.a.d.w.o.r.d"]) {
    const r = c.check({ text });
    assert.equal(r.verdict, "escalate", `${text}: ${r.reasons}`);
    assert.ok(r.reasons.includes("abuse.counter_speech~abuse.placeholder_hard"), `${text}: ${r.reasons}`);
  }
  assert.match(c.explain({ text: "stop saying placeholderbadword" }).decision, /demoted to escalate by a counter-speech marker/);
  // A marker alone does nothing; demotion only names block rules; a marker can't itself block or allow.
  assert.equal(c.check({ text: "stop saying that" }).verdict, "allow");
  const base = [{ id: "x.hard", kind: "phrase", severity: "block", patterns: ["zzbadzz"] }] as const;
  assert.throws(() => new Cast({ rules: [...base, { id: "x.m", kind: "phrase", severity: "block", patterns: ["the word"], demotes: ["x.hard"] }] as never }), /only valid on log or escalate/);
  // A target that doesn't block is a no-op (only blocks are ever demoted).
  assert.equal(new Cast({ rules: [{ id: "x.soft", kind: "phrase", severity: "escalate", patterns: ["zzsoftzz"] }, { id: "x.m", kind: "phrase", severity: "log", patterns: ["the word"], demotes: ["x.soft"] }] as never }).check({ text: "the word zzsoftzz" }).verdict, "escalate");
  assert.throws(() => new Cast({ rules: [...base, { id: "x.m", kind: "phrase", severity: "log", patterns: ["the word"], demotes: ["x.*"] }] as never }), /wildcards/);
  // Absent target (its pack disabled): a no-op, so rule subsets stay valid.
  assert.equal(new Cast({ rules: [{ id: "x.m", kind: "phrase", severity: "log", patterns: ["the word"], demotes: ["x.gone"] }] as never }).check({ text: "the word" }).verdict, "allow");
});

test("labels and categories: only real scheme values; carried in composition meta and the pack fingerprint", () => {
  assert.throws(() => validatePack(pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "escalate", patterns: ["acmeword"], labels: { dsa: "STATEMENT_CATEGORY_PORNOGRAPHY" } }] })), /not a dsa category/);
  assert.throws(() => validatePack(pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "escalate", patterns: ["acmeword"], labels: { osa: "s61.porn" } }] })), /not a osa category/);
  assert.throws(() => validatePack(pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "escalate", patterns: ["acmeword"], labels: { azure: "x" } as never }] })), /unknown label scheme/);
  assert.throws(() => validatePack(pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "escalate", patterns: ["acmeword"], category: "spicy" as never }] })), /unknown category/);
  const m = defaultComposition.meta["abuse.placeholder_hard"];
  assert.deepEqual(m, { pack: "cast.harassment", blockOnly: "standalone", category: "hate", labels: { osa: "s62.abuse", dsa: "STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH", llamaGuard: "S10", openai: "hate" } });
  // Every rule in a built-in pack except allow rules has a category.
  for (const p of builtinPacks) for (const r of p.rules) if (r.severity !== "allow") assert.ok(r.category, `${r.id} has no category`);
  const a = composePacks([pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "escalate", patterns: ["acmeword"], category: "spam" }] })]).manifest[0].fingerprint;
  const b = composePacks([pack({ rules: [{ id: "acme.word", kind: "phrase", severity: "escalate", patterns: ["acmeword"], category: "scam" }] })]).manifest[0].fingerprint;
  assert.notEqual(a, b);
});
