import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast } from "../src/index.js";

const T0 = 1_700_000_000_000;

test("rate limit: burst allowed, flood flagged, cooldown, refill", () => {
  const c = new Cast({ rules: [], repeat: false, rate: { burst: 3, perSecond: 1, score: 40, cooldownMs: 5_000 } });
  const v = (t: number, text = `m${t}`) => c.verdictOf({ text, userId: "u", timestamp: T0 + t });
  assert.deepEqual([v(0), v(10), v(20)], ["allow", "allow", "allow"]);
  assert.equal(v(30), "review");
  assert.equal(v(2_000), "review"); // has tokens again but still cooling down
  assert.equal(v(7_100), "allow"); // quiet for > cooldown
  assert.equal(c.verdictOf({ text: "x", userId: "other", timestamp: T0 + 40 }), "allow"); // per user
});

test("out-of-order timestamps never grant extra tokens", () => {
  const c = new Cast({ rules: [], repeat: false, rate: { burst: 2, perSecond: 1, score: 40, cooldownMs: 0 } });
  const v = (t: number, text: string) => c.verdictOf({ text, userId: "u", timestamp: T0 + t });
  assert.deepEqual([v(10_000, "a"), v(10_001, "b")], ["allow", "allow"]);
  assert.equal(v(0, "c"), "review"); // an earlier timestamp must not refill the bucket
  assert.equal(v(10_002, "d"), "review");
});

test("trusted users skip behaviour checks", () => {
  const c = new Cast({ rules: [], repeat: false, rate: { burst: 1, perSecond: 0.001, score: 40 } });
  for (let i = 0; i < 10; i++) assert.equal(c.verdictOf({ text: "x", userId: "mod", trusted: true, timestamp: T0 + i }), "allow");
});

test("user repeat: flags beyond userMax while copies keep coming", () => {
  const c = new Cast({ rules: [], rate: false, repeat: { userMax: 2, channelMax: 1000, windowMs: 10_000, score: 45 } });
  const v = (t: number, text = "same thing") => c.check({ text, userId: "u", timestamp: T0 + t });
  assert.equal(v(0).verdict, "allow");
  assert.equal(v(8_000).verdict, "allow");
  assert.deepEqual(v(16_000).reasons, ["behavior.repeat"]); // 3rd copy, each gap < window
  assert.equal(v(17_000, "SAME   thing!!").verdict, "review"); // normalization makes these equal
  assert.equal(v(40_000).verdict, "allow"); // gap > window resets
});

test("raid: many fresh accounts, same long message, large share of traffic", () => {
  const c = new Cast({ rules: [], rate: false, repeat: { userMax: 100, channelMax: 10, raidShare: 0.05, windowMs: 30_000, score: 45 } });
  const text = "copy paste this message to show support for the stream";
  let flagged = 0;
  for (let i = 0; i < 50; i++) if (c.verdictOf({ text, userId: `fresh${i}`, channelId: "c", timestamp: T0 + i * 50 }) !== "allow") flagged++;
  assert.ok(flagged >= 35, `flagged ${flagged}`);
});

test("raid: regulars in a hype wave are not punished", () => {
  const c = new Cast({ rules: [], rate: false, repeat: { userMax: 100, channelMax: 10, raidShare: 0.05, windowMs: 30_000, score: 45 } });
  // Regulars have chatted before.
  for (let u = 0; u < 50; u++) for (let k = 0; k < 4; k++) c.verdictOf({ text: `hello ${u} ${k}`, userId: `reg${u}`, channelId: "c", timestamp: T0 + k * 1000 });
  for (let u = 0; u < 50; u++) assert.equal(c.verdictOf({ text: "TEAM BLUE LETS GO HYPE", userId: `reg${u}`, channelId: "c", timestamp: T0 + 10_000 + u * 20 }), "allow");
  // The platform can override with newUser.
  assert.equal(c.verdictOf({ text: "TEAM BLUE LETS GO HYPE", userId: "reg1", channelId: "c", newUser: true, timestamp: T0 + 11_100 }), "review");
});

test("short messages never count as raids", () => {
  const c = new Cast({ rules: [], rate: false, repeat: { userMax: 1000, channelMax: 2, windowMs: 30_000, score: 45 } });
  for (let i = 0; i < 200; i++) assert.equal(c.verdictOf({ text: "KEKW", userId: `u${i}`, channelId: "c", timestamp: T0 + i }), "allow");
});

test("tracked state is bounded", () => {
  const c = new Cast({ rules: [], maxTrackedKeys: 1000 });
  for (let i = 0; i < 50_000; i++) c.verdictOf({ text: "hi there", userId: `u${i}`, channelId: `c${i % 5000}`, timestamp: T0 + i });
  assert.ok(c.behavior!.trackedUsers <= 1000 && c.behavior!.trackedChannels <= 1024);
});

test("FifoMap: capped, evicts oldest, updates in place", async () => {
  const { FifoMap } = await import("../src/behavior.js");
  const m = new FifoMap<string, number>(3);
  m.set("a", 1); m.set("b", 2); m.set("c", 3);
  m.set("a", 10); // update, no eviction
  assert.deepEqual([m.size, m.get("a")], [3, 10]);
  m.set("d", 4); // evicts "a" (oldest inserted)
  assert.deepEqual([m.get("a"), m.get("b"), m.get("d"), m.size], [undefined, 2, 4, 3]);
  m.clear();
  assert.equal(m.size, 0);
});

test("eviction stays O(1) under heavy churn", () => {
  const c = new Cast({ rules: [], maxTrackedKeys: 50_000 });
  const t0 = performance.now();
  for (let i = 0; i < 1_000_000; i++) c.verdictOf({ text: "hi", userId: `u${i}`, timestamp: T0 + i });
  assert.ok(performance.now() - t0 < 3000, `1M churned users took ${performance.now() - t0} ms`);
});
