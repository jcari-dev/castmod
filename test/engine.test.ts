import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules, FEAT_OBFUSCATED, type Rule } from "../src/index.js";

const content = () => new Cast({ rules: defaultRules, rate: false, repeat: false });

test("clean message allows with no reasons", () => {
  const r = content().check({ text: "hello chat gg", messageId: "m1" });
  assert.deepEqual(r, { verdict: "allow", score: 0, reasons: [], features: 0, messageId: "m1" });
});

test("hard term blocks across obfuscations", () => {
  const c = content();
  for (const t of ["placeholderbadword", "PLACEHOLDERBADWORD", "pl@ceh0lderb4dword", "p l a c e h o l d e r b a d w o r d", "placeholder\u200bbadword", "ｐｌａｃｅｈｏｌｄｅｒｂａｄｗｏｒｄ", "plаcеholdеrbаdword", "placeholder bad word", "plaaaceholderbadwooord"]) {
    assert.equal(c.check({ text: `you ${t} lol` }).verdict, "block", t);
  }
});

test("word boundaries prevent Scunthorpe false positives on both surfaces", () => {
  const c = content();
  for (const t of ["placeholderbadwordsmith", "notplaceholderbadword", "free subscription", "the fakeslurones"]) {
    assert.equal(c.check({ text: t }).verdict, "allow", t);
  }
});

test("severity floors and allow overrides", () => {
  const rules: Rule[] = [
    { id: "r", kind: "phrase", severity: "escalate", score: 5, patterns: ["sus phrase"] },
    { id: "b", kind: "phrase", severity: "block", score: 1, patterns: ["hard phrase"] },
    { id: "ok", kind: "phrase", severity: "allow", patterns: ["sus phrase is a game"], overrides: ["r", "b"] },
    { id: "l", kind: "phrase", severity: "log", score: 0, patterns: ["noted"] },
  ];
  const c = new Cast({ rules, rate: false, repeat: false });
  assert.equal(c.check({ text: "a sus phrase" }).verdict, "escalate"); // floor even though score 5 < 30
  assert.equal(c.check({ text: "hard phrase" }).verdict, "block"); // floor even though score 1
  assert.deepEqual(c.check({ text: "sus phrase is a game" }).reasons, ["ok>r"]); // explicit, scoped override
  assert.equal(c.check({ text: "sus phrase is a game" }).verdict, "allow");
  assert.equal(c.check({ text: "sus phrase is a game hard phrase" }).verdict, "allow"); // block named explicitly in overrides
  const wild = new Cast({ rules: [rules[0], rules[1], { ...rules[2], overrides: ["*"] }], rate: false, repeat: false });
  assert.equal(wild.check({ text: "sus phrase is a game hard phrase" }).verdict, "block"); // wildcards never cover block rules
  assert.deepEqual(c.check({ text: "noted" }), { verdict: "allow", score: 0, reasons: ["l"], features: 1 << 9 /* phrase_hit */ });
});

test("score thresholds combine weak signals", () => {
  const rules: Rule[] = [
    { id: "a", kind: "phrase", severity: "log", score: 20, patterns: ["alpha"] },
    { id: "b", kind: "phrase", severity: "log", score: 20, patterns: ["beta"] },
    { id: "g", kind: "phrase", severity: "log", score: 45, patterns: ["gamma"] },
  ];
  const c = new Cast({ rules, rate: false, repeat: false });
  assert.equal(c.check({ text: "alpha" }).verdict, "allow");
  assert.equal(c.check({ text: "alpha beta" }).verdict, "escalate");
  assert.equal(c.check({ text: "alpha beta gamma" }).verdict, "block");
  assert.equal(c.check({ text: "alpha alpha alpha" }).score, 20); // a rule fires once per message
});

test("domains: blocked, trusted, shorteners, unknown, suffix matching", () => {
  const c = content();
  assert.equal(c.check({ text: "go to https://gift.free-nitro.example/claim" }).verdict, "block");
  assert.equal(c.check({ text: "SPAM-DOMAIN.EXAMPLE" }).verdict, "block");
  assert.deepEqual(c.check({ text: "https://www.youtube.com/watch?v=1" }).reasons, ["link.trusted"]);
  assert.equal(c.check({ text: "look bit.ly/abc" }).verdict, "escalate");
  const u = c.check({ text: "visit randomsite.xyz" });
  assert.deepEqual([u.verdict, u.score, u.reasons], ["escalate", 30, ["link.unknown"]]);
  assert.equal(new Cast({ rules: defaultRules, unknownLinkScore: 15 }).check({ text: "visit randomsite.xyz" }).verdict, "allow");
  assert.equal(c.check({ text: "email me at name@randomsite.xyz" }).verdict, "allow"); // an email domain is not a link
  assert.equal(c.check({ text: "https://youtube.com@randomsite.xyz/" }).verdict, "escalate"); // userinfo: the host is randomsite.xyz
  const all = new Cast({ rules: defaultRules, blockLinks: true });
  assert.deepEqual([all.check({ text: "https://www.youtube.com/watch?v=1" }).verdict, all.check({ text: "https://www.youtube.com/watch?v=1", trusted: true }).verdict, all.check({ text: "gg wp" }).verdict], ["block", "allow", "allow"]);
  assert.ok(all.check({ text: "visit randomsite.xyz" }).reasons.includes("link.any"));
  assert.equal(c.check({ text: "visit randomsite.xyz", trusted: true }).score, 0);
  assert.deepEqual(c.check({ text: "version 1.2.3 and notes.txt" }).reasons, []);
});

test("regex rules: auto gate is sound (promo\\w* catches promocode)", () => {
  const rules: Rule[] = [{ id: "rx", kind: "regex", severity: "escalate", pattern: "\\bdm me for promo\\w*" }];
  const c = new Cast({ rules, rate: false, repeat: false });
  assert.equal(c.check({ text: "DM me for promocode" }).verdict, "escalate");
  assert.equal(c.check({ text: "dm me later" }).verdict, "allow");
  const e = c.explain({ text: "hello" });
  assert.match(e.ladder.find((s) => s.name === "regex: rx")!.why, /cannot match/);
});

test("regex gates: warm and always; ungatable patterns rejected under auto", () => {
  const warm = new Cast({ rules: [{ id: "w", kind: "regex", severity: "escalate", pattern: "zzz", gate: "warm" }], rate: false, repeat: false });
  assert.equal(warm.check({ text: "zzz" }).verdict, "allow"); // plain ASCII, nothing suspicious
  assert.equal(warm.check({ text: "zzz café" }).verdict, "escalate"); // non-ASCII => warm
  const always = new Cast({ rules: [{ id: "a", kind: "regex", severity: "escalate", pattern: "\\d{6}", gate: "always" }], rate: false, repeat: false });
  assert.equal(always.check({ text: "code 123456" }).verdict, "escalate");
  assert.throws(() => new Cast({ rules: [{ id: "x", kind: "regex", severity: "escalate", pattern: "\\d{6}" }] }), /can't be gated/);
  assert.throws(() => new Cast({ rules: [{ id: "x", kind: "regex", severity: "escalate", pattern: "(a+)+\\1" }] }), /backreferences/);
  assert.throws(() => new Cast({ rules: [{ id: "x", kind: "regex", severity: "escalate", pattern: "FREE stuff" }] }), /can never match/);
});

test("ReDoS-shaped rule is harmless (linear-time engine)", () => {
  const c = new Cast({ rules: [{ id: "evil", kind: "regex", severity: "escalate", pattern: "(a+)+b", gate: "always" }], rate: false, repeat: false });
  const t0 = performance.now();
  assert.equal(c.check({ text: "a".repeat(4000) }).verdict, "allow");
  assert.ok(performance.now() - t0 < 200);
});

test("shape rules", () => {
  const c = content();
  assert.ok(c.check({ text: "a".repeat(20) }).reasons.includes("shape.char_flood"));
  assert.ok(c.check({ text: "THIS IS ALL CAPS SHOUTING" }).reasons.includes("shape.caps"));
  assert.ok(!c.check({ text: "LETS GO" }).reasons.includes("shape.caps")); // < 12 letters
  assert.ok(c.check({ text: "word ".repeat(120) }).reasons.includes("shape.wall_of_text"));
});

test("fast mode agrees with check()", () => {
  const c = content();
  for (const t of ["hello", "free followers", "placeholderbadword", "bit.ly/x"]) {
    const full = c.check({ text: t });
    assert.equal(c.verdictOf({ text: t }), full.verdict);
    assert.equal(c.lastScore, full.score);
  }
});

test("cache returns identical results", () => {
  const c = new Cast({ rules: defaultRules, rate: false, repeat: false, cacheSize: 16 });
  c.check({ text: "free followers at my channel" }); // first sighting: doorkeeper only
  const a = c.check({ text: "free followers at my channel" }); // admitted
  const b = c.check({ text: "free followers at my channel" }); // served from cache
  assert.deepEqual(a, b);
  assert.notEqual(a.reasons, b.reasons); // callers get their own array
});

test("deterministic: same input, same output, regardless of cache", () => {
  const a = new Cast({ rules: defaultRules, rate: false, repeat: false, cacheSize: 0 });
  const b = new Cast({ rules: defaultRules, rate: false, repeat: false });
  for (const t of ["x", "free subs", "pl@ceholderbadword", "visit spam-domain.example", "naïve"]) {
    assert.deepEqual(a.check({ text: t }), b.check({ text: t }));
    assert.deepEqual(b.check({ text: t }), b.check({ text: t }));
  }
});

test("reload swaps rules; invalid rules keep the old set", () => {
  const c = new Cast({ rules: [{ id: "x", kind: "phrase", severity: "block", patterns: ["alpha"] }], rate: false, repeat: false });
  assert.equal(c.check({ text: "alpha" }).verdict, "block");
  c.reload([{ id: "y", kind: "phrase", severity: "block", patterns: ["beta"] }]);
  assert.equal(c.check({ text: "alpha" }).verdict, "allow");
  assert.equal(c.check({ text: "beta" }).verdict, "block");
  assert.throws(() => c.reload([{ id: "z", kind: "phrase", severity: "block", patterns: ["!!!"] }]));
  assert.equal(c.check({ text: "beta" }).verdict, "block");
});

test("config validation fails loudly, naming the rule", () => {
  const bad = (rules: unknown, re: RegExp) => assert.throws(() => new Cast({ rules: rules as Rule[] }), re);
  bad([{ id: "d", kind: "shape", severity: "log", maxLength: 5 }, { id: "d", kind: "shape", severity: "log", maxLength: 5 }], /duplicate rule id "d"/);
  bad([{ id: "x", kind: "phrsae", severity: "log", patterns: ["a"] }], /rule "x": unknown kind/);
  bad([{ id: "x", kind: "phrase", severity: "blokc", patterns: ["a"] }], /rule "x": unknown severity/);
  bad([{ id: "x", kind: "phrase", severity: "block", patterns: "foo" }], /patterns must be an array/);
  bad([{ id: "x", kind: "phrase", severity: "block", patterns: ["a"], score: "100" }], /score must be an integer/);
  bad([{ id: "x", kind: "phrase", severity: "block", patterns: ["a"], forms: ["skeleton"] }], /forms/);
  bad([{ id: "x", kind: "phrase", severity: "allow", patterns: ["a"] }], /need overrides/);
  bad([{ id: "x", kind: "phrase", severity: "allow", patterns: ["a"], overrides: ["nope"] }], /matches no rule/);
  bad([{ id: "x", kind: "domain", severity: "block", domains: ["a.com"] }, { id: "y", kind: "domain", severity: "allow", domains: ["a.com"] }], /appears in both/);
  bad([{ id: "x", kind: "domain", severity: "block", domains: ["bücher.de"] }], /punycode/);
  bad([{ id: "x", kind: "shape", severity: "log" }], /sets no limit/);
  bad([{ id: "c", kind: "phrase", severity: "block", patterns: ["ab"], forms: ["compact"] }], /too short/);
  assert.throws(() => new Cast({ rules: [], thresholds: { escalate: 80, block: 30 } }), /0 < escalate < block/);
  assert.throws(() => new Cast({ rules: [], rate: { burst: 0, perSecond: 1, score: 1 } }), /rate.burst/);
});

test("allow rules: appending an allow-listed phrase cannot cancel unrelated rules", () => {
  const rules: Rule[] = [
    { id: "spam.x", kind: "phrase", severity: "escalate", patterns: ["free followers"] },
    { id: "allow.gg", kind: "phrase", severity: "allow", patterns: ["good game"], overrides: ["abuse.soft"] },
    { id: "abuse.soft", kind: "phrase", severity: "escalate", patterns: ["fakeinsult"] },
  ];
  const c = new Cast({ rules, rate: false, repeat: false });
  assert.equal(c.check({ text: "free followers good game" }).verdict, "escalate");
  assert.equal(c.check({ text: "fakeinsult good game" }).verdict, "allow");
});

test("overlong input is escalated by default; scan-prefix opt-out", () => {
  const padded = "a ".repeat(3000) + "placeholderbadword";
  const r = new Cast({ rules: defaultRules }).check({ text: padded });
  assert.deepEqual([r.verdict, r.reasons.includes("input.truncated")], ["escalate", true]);
  assert.equal(new Cast({ rules: defaultRules, overlong: "scan-prefix" }).check({ text: padded }).verdict, "allow");
});

test("behaviour signals alone can escalate but never block", () => {
  const c = new Cast({ rules: [], rate: { burst: 1, perSecond: 0.001, score: 60, action: "escalate" }, repeat: { userMax: 1, channelMax: 1000, windowMs: 60_000, score: 60, action: "escalate" } });
  c.verdictOf({ text: "same line here", userId: "u", timestamp: 1 });
  const r = c.check({ text: "same line here", userId: "u", timestamp: 2 });
  assert.deepEqual([r.verdict, r.score], ["escalate", 79]); // 120 capped below block (80)
});

test("checkBatch and checkText", () => {
  const c = content();
  const r = c.checkBatch([{ text: "hi" }, { text: "free followers" }]);
  assert.deepEqual(r.map((x) => x.verdict), ["allow", "escalate"]);
  assert.equal(c.checkText("placeholderbadword_user").verdict, "block");
});

test("lookalike domains fold to the real host (Cyrillic, fullwidth, ideographic dots)", () => {
  const c = new Cast({ rules: defaultRules, rate: false, repeat: false });
  for (const t of ["spam-dоmain.example/x", "ｓｐａｍ-ｄｏｍａｉｎ．ｅｘａｍｐｌｅ", "spam-domain。example", "SPAM-DOMAIN.EXAMPLE"]) {
    assert.equal(c.check({ text: `go ${t}` }).verdict, "block", t);
  }
});

test("compactSeverity: obfuscated-only hits use their own severity; normalized hits win", () => {
  const rules: Rule[] = [{ id: "hard", kind: "phrase", severity: "block", patterns: ["placeholderbadword"], forms: ["normalized", "compact"], compactSeverity: "escalate" }];
  const c = new Cast({ rules, rate: false, repeat: false });
  assert.deepEqual([c.check({ text: "placeholderbadword" }).verdict, c.check({ text: "placeholderbadword" }).reasons], ["block", ["hard"]]);
  const o = c.check({ text: "p l a c e h o l d e r b a d w o r d" });
  assert.deepEqual([o.verdict, o.reasons], ["escalate", ["hard@compact"]]);
  // Only the disguised hit counts as obfuscated.
  assert.equal(c.check({ text: "placeholderbadword" }).features & FEAT_OBFUSCATED, 0);
  assert.notEqual(o.features & FEAT_OBFUSCATED, 0);
});

test("fingerprint: stable for equal configs, changes with semantics, ignores sizes and key order", () => {
  const a = new Cast({ rules: defaultRules, cacheSize: 10 }).fingerprint;
  const b = new Cast({ cacheSize: 99, rules: defaultRules }).fingerprint;
  assert.equal(a, b);
  assert.match(a, /^castmod-\d+\.\d+\.\d+\/unicode-[\d.]+-[0-9a-f]{8}\/[0-9a-f]{16}$/);
  assert.notEqual(a, new Cast({ rules: defaultRules, thresholds: { escalate: 31, block: 80 } }).fingerprint);
  const c = new Cast({ rules: defaultRules });
  const before = c.fingerprint;
  c.reload(defaultRules.slice(1));
  assert.notEqual(c.fingerprint, before);
});

test("presets are valid and verdict-neutral for normal input", async () => {
  const { presets } = await import("../src/index.js");
  for (const p of Object.values(presets)) {
    const c = new Cast({ ...p, rules: defaultRules });
    assert.equal(c.check({ text: "free followers" }).verdict, "escalate");
  }
});
