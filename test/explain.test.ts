import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules, describeFeatures, FEAT_OBFUSCATED, FEAT_PHRASE_HIT } from "../src/index.js";
import { generateCorpus } from "../tools/corpus.js";
import { simulateStream } from "../tools/simulate.js";

test("explain agrees with check() on the whole corpus (content only)", () => {
  const a = new Cast({ rules: defaultRules, rate: false, repeat: false });
  const b = new Cast({ rules: defaultRules, rate: false, repeat: false });
  for (const s of generateCorpus(1337, 0.2)) {
    const e = a.explain({ text: s.text });
    const r = b.check({ text: s.text });
    assert.equal(e.verdict, r.verdict, s.text);
    assert.equal(e.score, r.score, s.text);
    assert.deepEqual(e.reasons, r.reasons, s.text);
    assert.equal(e.features, r.features, s.text);
  }
});

test("explain reports the ladder, rejected boundary matches and the decision", () => {
  const c = new Cast({ rules: defaultRules });
  const e = c.explain({ text: "free subscription box" });
  assert.equal(e.verdict, "allow");
  const rejected = e.matches.filter((m) => !m.accepted);
  assert.ok(rejected.some((m) => m.stage === "compact" && /token boundaries/.test(m.why)), JSON.stringify(e.matches));
  assert.ok(e.ladder.find((s) => s.level === 7)!.ran);
  assert.match(e.decision, /^allow/);

  const o = c.explain({ text: "p l a c e h o l d e r b a d w o r d" });
  assert.equal(o.verdict, "block");
  assert.ok(o.features & FEAT_OBFUSCATED, describeFeatures(o.features).join());
  assert.ok(o.features & FEAT_PHRASE_HIT);
  assert.deepEqual(o.featureNames.includes("obfuscated"), true);
  assert.match(o.decision, /block-severity rule fired \(abuse\.placeholder_hard\)/);
  assert.equal(o.route, "ascii-bytes");
  assert.equal(o.surfaces.compact, "placeholderbadword");
});

test("explain is side-effect free unless observe is set", () => {
  const c = new Cast({ rules: [], rate: { burst: 1, perSecond: 0.0001, score: 40 }, repeat: false });
  for (let i = 0; i < 5; i++) c.explain({ text: "x", userId: "u", timestamp: 1 + i });
  assert.equal(c.verdictOf({ text: "x", userId: "u", timestamp: 10 }), "allow"); // bucket untouched by explain
  const e = c.explain({ text: "x", userId: "u", timestamp: 11 }, { observe: true });
  assert.equal(e.verdict, "block");
  assert.ok(e.featureNames.includes("rate"));
});

test("explain routes: unicode fold and empty", () => {
  const c = new Cast({ rules: defaultRules });
  assert.equal(c.explain({ text: "naïve café" }).route, "unicode-fold");
  const empty = c.explain({ text: "😂😂 !!" });
  assert.equal(empty.route, "empty");
  assert.ok(empty.featureNames.includes("empty"));
});

test("regex ladder entries say why they ran or were skipped", () => {
  const c = new Cast({ rules: defaultRules });
  const skipped = c.explain({ text: "hello there" }).ladder.filter((s) => s.name.startsWith("regex:"));
  assert.ok(skipped.length > 0 && skipped.every((s) => !s.ran && /cannot match/.test(s.why)));
  const ran = c.explain({ text: "dm me for promo" }).ladder.find((s) => s.name.startsWith("regex:"))!;
  assert.ok(ran.ran && /required literal was found/.test(ran.why));
});

test("determinism: the same message sequence gives identical outputs on fresh engines", () => {
  const stream = simulateStream(7, 120_000);
  const run = () => {
    const c = new Cast({ rules: defaultRules });
    return stream.map((m) => {
      const r = c.check(m);
      return `${r.verdict}|${r.score}|${r.features}|${r.reasons.join(",")}`;
    });
  };
  assert.deepEqual(run(), run());
});

test("determinism: injected clock replaces Date.now for messages without timestamps", () => {
  let t = 1_000_000;
  const mk = () => new Cast({ rules: [], repeat: false, rate: { burst: 2, perSecond: 1, score: 40 }, clock: () => (t += 100) });
  const seq = (c: Cast) => Array.from({ length: 10 }, () => c.verdictOf({ text: "hi", userId: "u" }));
  t = 1_000_000;
  const a = seq(mk());
  t = 1_000_000;
  const b = seq(mk());
  assert.deepEqual(a, b);
  assert.ok(a.includes("block"));
});

test("stats count checks, cache hits and scans without affecting results", () => {
  const c = new Cast({ rules: defaultRules });
  for (let i = 0; i < 5; i++) c.check({ text: "same text" });
  // The cache has room, so the first sighting is admitted (the doorkeeper only filters when full).
  assert.deepEqual(c.stats, { checks: 5, cacheHits: 4, contentScans: 1 });
});
