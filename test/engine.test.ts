import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules, type Rule } from "../src/index.js";

const content = () => new Cast({ rules: defaultRules, rate: false, repeat: false });

test("clean message allows with no reasons", () => {
  const r = content().check({ text: "hello chat gg", messageId: "m1" });
  assert.deepEqual(r, { verdict: "allow", score: 0, reasons: [], features: 0, messageId: "m1" });
});

test("hard term blocks across obfuscations", () => {
  const c = content();
  for (const t of ["placeholderbadword", "PLACEHOLDERBADWORD", "pl@ceh0lderb4dword", "p l a c e h o l d e r b a d w o r d", "placeholder​badword", "ｐｌａｃｅｈｏｌｄｅｒｂａｄｗｏｒｄ", "plаcеholdеrbаdword", "placeholder bad word", "plaaaceholderbadwooord"]) {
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
    { id: "r", kind: "phrase", severity: "review", score: 5, patterns: ["sus phrase"] },
    { id: "b", kind: "phrase", severity: "block", score: 1, patterns: ["hard phrase"] },
    { id: "ok", kind: "phrase", severity: "allow", patterns: ["sus phrase is a game"] },
    { id: "l", kind: "phrase", severity: "log", score: 0, patterns: ["noted"] },
  ];
  const c = new Cast({ rules, rate: false, repeat: false });
  assert.equal(c.check({ text: "a sus phrase" }).verdict, "review"); // floor even though score 5 < 30
  assert.equal(c.check({ text: "hard phrase" }).verdict, "block"); // floor even though score 1
  assert.equal(c.check({ text: "sus phrase is a game" }).verdict, "allow"); // explicit override
  assert.equal(c.check({ text: "sus phrase is a game hard phrase" }).verdict, "block"); // allow never beats block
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
  assert.equal(c.check({ text: "alpha beta" }).verdict, "review");
  assert.equal(c.check({ text: "alpha beta gamma" }).verdict, "block");
  assert.equal(c.check({ text: "alpha alpha alpha" }).score, 20); // a rule fires once per message
});

test("domains: blocked, trusted, shorteners, unknown, suffix matching", () => {
  const c = content();
  assert.equal(c.check({ text: "go to https://gift.free-nitro.example/claim" }).verdict, "block");
  assert.equal(c.check({ text: "SPAM-DOMAIN.EXAMPLE" }).verdict, "block");
  assert.deepEqual(c.check({ text: "https://www.youtube.com/watch?v=1" }).reasons, ["link.trusted"]);
  assert.equal(c.check({ text: "look bit.ly/abc" }).verdict, "review");
  const u = c.check({ text: "visit randomsite.xyz" });
  assert.deepEqual([u.verdict, u.score, u.reasons], ["allow", 15, ["link.unknown"]]);
  assert.equal(c.check({ text: "visit randomsite.xyz", trusted: true }).score, 0);
  assert.deepEqual(c.check({ text: "version 1.2.3 and notes.txt" }).reasons, []);
});

test("regex rules are gated by triggers", () => {
  const rules: Rule[] = [{ id: "rx", kind: "regex", severity: "review", pattern: "\\bdm me for \\w+", triggers: ["dm me"] }];
  const c = new Cast({ rules, rate: false, repeat: false });
  assert.equal(c.check({ text: "DM me for promo" }).verdict, "review");
  assert.equal(c.check({ text: "dm me later" }).verdict, "allow");
});

test("untriggered regex runs only on the warm path; always runs everywhere", () => {
  const warm = new Cast({ rules: [{ id: "w", kind: "regex", severity: "review", pattern: "zzz" }], rate: false, repeat: false });
  assert.equal(warm.check({ text: "zzz" }).verdict, "allow"); // plain ASCII, nothing suspicious
  assert.equal(warm.check({ text: "zzz café" }).verdict, "review"); // non-ASCII => warm
  const always = new Cast({ rules: [{ id: "a", kind: "regex", severity: "review", pattern: "zzz", always: true }], rate: false, repeat: false });
  assert.equal(always.check({ text: "zzz" }).verdict, "review");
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

test("config validation", () => {
  assert.throws(() => new Cast({ rules: [{ id: "d", kind: "log" as never, severity: "log" }, { id: "d", kind: "shape", severity: "log" }] }), /duplicate/);
  assert.throws(() => new Cast({ rules: [{ id: "c", kind: "phrase", severity: "block", patterns: ["ab"], forms: ["compact"] }] }), /too short/);
});

test("checkBatch and checkText", () => {
  const c = content();
  const r = c.checkBatch([{ text: "hi" }, { text: "free followers" }]);
  assert.deepEqual(r.map((x) => x.verdict), ["allow", "review"]);
  assert.equal(c.checkText("placeholderbadword_user").verdict, "block");
});
