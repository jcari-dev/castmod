import { test } from "node:test";
import assert from "node:assert/strict";
import { runSyntheticAblations, syntheticSafety } from "../tools/ablate-eval.js";
import { ceiling, drawSample, reliability } from "../tools/labelstudy.js";

// Every mechanism must earn its place: removing it has to break something measurable
// (docs/PREREGISTRATION.md H1-H5). If a change makes one of these a no-op, this fails.
test("ablations: each behaviour and matching mechanism is load-bearing", () => {
  const rows = Object.fromEntries(runSyntheticAblations(1337, 0.25).map((r) => [r.id, r.r]));
  const full = rows["full"];
  assert.equal(full.tier0.corpus.missedBad, 0);
  assert.ok(rows["no compact form"].tier0.corpus.missedBad > 0, "compact form no longer needed?");
  assert.ok(rows["no whole-word matching"].confusion.allow.block > 0, "whole-word matching no longer needed?");
  assert.ok(rows["no rate limit"].behavior.flooder.flagged < full.behavior.flooder.flagged / 5, "rate limit no longer needed?");
  assert.equal(rows["no repeat/raid checks"].behavior.raid.flagged, 0);
  assert.ok(rows["ignore raid announcements"].behavior.friendly.flagged > 0, "raid announcements no longer needed?");
});

test("H9: every block names a content rule or a behaviour throttle, no clean block, deterministic", () => {
  for (const s of syntheticSafety()) {
    assert.equal(s.blocks, s.contentBlocks + s.behaviourBlocks, `${s.dataset}: unexplained blocks ${s.unexplained.join(";")}`);
    assert.equal(s.cleanBlocked, 0, `${s.dataset}: clean blocked`);
    assert.ok(s.deterministic, `${s.dataset}: two fresh runs differ`);
  }
});

test("label study: seeded sampling, exclusion and ceilings", () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({ text: i % 2 ? "same line here" : `line ${i}`, truth: true, group: "deleted" }));
  const groups = new Map([["deleted", rows]]);
  const a = drawSample(groups, 10, 7), b = drawSample(groups, 10, 7);
  assert.deepEqual(a.map((x) => x.id), b.map((x) => x.id));
  const c = drawSample(groups, 10, 8, undefined, new Set(a.map((x) => x.id)));
  assert.equal(c.filter((x) => a.some((y) => y.id === x.id)).length, 0, "excluded ids drawn again");
  const labels = new Map(a.map((x, i) => [x.id, i < 3 ? "S" : "B"]));
  const ce = ceiling(a, labels);
  assert.equal(ce.text.k, 3);
  assert.ok(ce.textOrRepeat.k >= 3);
  assert.equal(reliability(labels, labels).kappa.kappa, 1);
});

test("behaviour vs bans: flooders banned in the simulator are found by the rate check", async () => {
  const { evaluateBehavior } = await import("../tools/behavior-eval.js");
  const { simulateStream } = await import("../tools/simulate.js");
  const msgs = simulateStream(1337).filter((m) => !m.event).map((m, i) => ({ text: `m${i}`, userId: m.userId, channelId: m.channelId, timestamp: m.timestamp }));
  const bans = [...new Set(msgs.filter((m) => /^f\d+$/.test(m.userId!)).map((m) => m.userId!))].map((u) => ({ userId: u, channelId: "sim_channel", timestamp: 1_700_000_000_000 + 10 * 60_000 }));
  const r = evaluateBehavior(msgs, bans);
  assert.equal(r.bannedPairs, 10);
  assert.equal(r.truePositives, 10, "every flooder flagged");
  assert.equal(r.flaggedBeforeBan, 10);
  assert.equal(r.flaggedWithBanTime, 10);
  // Undated bans (VTuber 1B before Feb 2021) still mark the pair; lead time is then unknown.
  const undated = evaluateBehavior(msgs, bans.map((b) => ({ ...b, timestamp: NaN })));
  assert.deepEqual([undated.truePositives, undated.flaggedWithBanTime, undated.flaggedBeforeBan], [10, 0, 0]);
  assert.equal(r.neverBanned.flagged, 0, "a normal viewer was rate-flagged");
  assert.equal(r.outOfOrder, 0);
});

test("behaviour vs bans: no flagged pair means undefined precision and ratio, never a fake 'supported'", async () => {
  const { behaviorMarkdown, evaluateBehavior } = await import("../tools/behavior-eval.js");
  const msgs = Array.from({ length: 50 }, (_, i) => ({ text: `m${i}`, userId: `u${i % 10}`, channelId: "c", timestamp: 1_700_000_000_000 + i * 60_000 }));
  const r = evaluateBehavior(msgs, [{ userId: "u1", channelId: "c", timestamp: NaN }]);
  assert.equal(r.flaggedPairs, 0);
  assert.equal(r.bannedPairs, 1);
  const md = behaviorMarkdown(r, "test");
  assert.match(md, /precision[^\n]*undefined: no pair was flagged/);
  assert.match(md, /risk ratio\) \| undefined/);
});
