/**
 * Regressions found in a code review. Each test reproduces a finding that was confirmed by
 * running it against the pre-fix build.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, type Rule } from "../src/index.js";

const T0 = 1_700_000_000_000;

test("1: expansion characters can't push a term past the scan cap", () => {
  const rules: Rule[] = [{ id: "b", kind: "phrase", severity: "block", patterns: ["buy followers"] }];
  const r = new Cast({ rules, rate: false, repeat: false }).check({ text: "ﷺ".repeat(1000) + " buy followers" });
  assert.notEqual(r.verdict, "allow");
  assert.ok(r.reasons.includes("input.truncated"), JSON.stringify(r));
});

test("2: raid detection survives a long idle gap (forward-decay renormalization)", () => {
  const cfg = { rules: [], rate: false as const, repeat: { userMax: 100, channelMax: 10, raidShare: 0.05, windowMs: 30_000, score: 45 } };
  const run = (gapMs: number) => {
    const c = new Cast(cfg);
    c.verdictOf({ text: "first message here", userId: "a", channelId: "c", timestamp: T0 });
    c.verdictOf({ text: "second message here", userId: "b", channelId: "c", timestamp: T0 + gapMs });
    let flagged = 0;
    const start = T0 + gapMs + 60_000;
    for (let t = 0; t < 40_000; t += 400) c.verdictOf({ text: `background line ${t}`, userId: `bg${t % 30}`, channelId: "c", timestamp: start + t });
    for (let i = 0; i < 300; i++) if (c.verdictOf({ text: "coordinated raid line with forty chars xx", userId: `n${i}`, channelId: "c", timestamp: start + 40_000 + i * 20 }) !== "allow") flagged++;
    return flagged;
  };
  const baseline = run(1_000);
  assert.ok(baseline > 100, `baseline ${baseline}`);
  assert.equal(run(4 * 3_600_000), baseline); // 4 h idle: identical behaviour
  assert.equal(run(30 * 24 * 3_600_000), baseline); // 30 days idle
});

test("3: an allow rule naming a rule also suppresses its compact shadow", () => {
  const rules: Rule[] = [
    { id: "spam", kind: "phrase", severity: "block", patterns: ["free followers"], forms: ["normalized", "compact"], compactSeverity: "escalate" },
    { id: "fp", kind: "phrase", severity: "allow", patterns: ["streamer"], overrides: ["spam"] },
  ];
  const c = new Cast({ rules, rate: false, repeat: false });
  assert.equal(c.check({ text: "streamer free followers" }).verdict, "allow");
  assert.equal(c.check({ text: "streamer fr ee fol lowers" }).verdict, "allow");
  assert.equal(c.check({ text: "fr ee fol lowers" }).verdict, "escalate");
});

test("4: compactSeverity is rejected on allow rules", () => {
  assert.throws(
    () => new Cast({ rules: [{ id: "ok", kind: "phrase", severity: "allow", patterns: ["good stuff"], forms: ["normalized", "compact"], compactSeverity: "escalate", overrides: ["*"] }] }),
    /compactSeverity is not valid on allow rules/,
  );
});

test("5: allow-listed domains don't lift the behaviour-only block cap", () => {
  const c = new Cast({
    rules: [{ id: "ok.link", kind: "domain", severity: "allow", domains: ["twitch.tv"] }],
    rate: { burst: 1, perSecond: 0.001, score: 40, action: "escalate" },
    repeat: { userMax: 1, channelMax: 1000, windowMs: 60_000, score: 45, action: "escalate" },
  });
  const v = [0, 1, 2].map((i) => c.check({ text: "hello friends twitch.tv/x", userId: "u", timestamp: T0 + i }));
  assert.equal(v[2].verdict, "escalate");
});

test("6: invisible and combining characters can't split a blocked host", () => {
  const c = new Cast({ rules: [{ id: "evil", kind: "domain", severity: "block", domains: ["evil.com"] }], rate: false, repeat: false });
  for (const t of ["ev\u200bil.com", "e\u00advil.com", "evi\u0301l.com", "evil\u2060.com", "evil。com"]) assert.equal(c.check({ text: `see ${t}` }).verdict, "block", JSON.stringify(t));
});

test("7: huge user / channel ids are bounded in size", () => {
  const c = new Cast({ rules: [], maxTrackedKeys: 1000 });
  const big = "x".repeat(100_000);
  globalThis.gc?.();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 2000; i++) c.verdictOf({ text: "hi", userId: big + i, channelId: big + (i % 50), timestamp: T0 + i });
  globalThis.gc?.();
  const grew = process.memoryUsage().heapUsed - before;
  assert.ok(grew < 50 * 1048576, `heap grew ${(grew / 1048576).toFixed(0)} MB`);
});

test("8: non-finite timestamps fall back to the clock instead of poisoning state", () => {
  let t = T0;
  const c = new Cast({ rules: [], repeat: false, rate: { burst: 2, perSecond: 1, score: 40, cooldownMs: 0 }, clock: () => t });
  c.verdictOf({ text: "a", userId: "v", timestamp: Infinity });
  for (let i = 0; i < 20; i++) {
    t += 60_000;
    assert.equal(c.verdictOf({ text: "b", userId: "v", timestamp: t }), "allow", `message ${i}`);
  }
  c.verdictOf({ text: "c", userId: "w", timestamp: NaN });
});
