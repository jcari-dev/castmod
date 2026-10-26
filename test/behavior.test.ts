import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast } from "../src/index.js";

const T0 = 1_700_000_000_000;

test("rate limit: burst allowed, flood flagged, cooldown, refill", () => {
  const c = new Cast({ rules: [], repeat: false, rate: { burst: 3, perSecond: 1, score: 40, cooldownMs: 5_000 } });
  const v = (t: number, text = `m${t}`) => c.verdictOf({ text, userId: "u", timestamp: T0 + t });
  assert.deepEqual([v(0), v(10), v(20)], ["allow", "allow", "allow"]);
  assert.equal(v(30), "escalate");
  assert.equal(v(2_000), "escalate"); // has tokens again but still cooling down
  assert.equal(v(7_100), "allow"); // quiet for > cooldown
  assert.equal(c.verdictOf({ text: "x", userId: "other", timestamp: T0 + 40 }), "allow"); // per user
});

test("out-of-order timestamps never grant extra tokens", () => {
  const c = new Cast({ rules: [], repeat: false, rate: { burst: 2, perSecond: 1, score: 40, cooldownMs: 0 } });
  const v = (t: number, text: string) => c.verdictOf({ text, userId: "u", timestamp: T0 + t });
  assert.deepEqual([v(10_000, "a"), v(10_001, "b")], ["allow", "allow"]);
  assert.equal(v(0, "c"), "escalate"); // an earlier timestamp must not refill the bucket
  assert.equal(v(10_002, "d"), "escalate");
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
  assert.equal(v(17_000, "SAME   thing!!").verdict, "escalate"); // normalization makes these equal
  assert.equal(v(40_000).verdict, "allow"); // gap > window resets
});

/** Normal background chat so the channel is past its cold-start window. */
function warmChannel(c: Cast, until: number): void {
  for (let t = 0, i = 0; t < until; t += 500, i++) c.verdictOf({ text: `regular chat line ${i}`, userId: `bg${i % 40}`, channelId: "c", timestamp: T0 + t });
}

test("raid: many fresh accounts, same long message, large share of traffic", () => {
  const c = new Cast({ rules: [], rate: false, repeat: { userMax: 100, channelMax: 10, raidShare: 0.05, windowMs: 30_000, score: 45 } });
  warmChannel(c, 40_000);
  const text = "copy paste this message to show support for the stream";
  let flagged = 0;
  for (let i = 0; i < 50; i++) if (c.verdictOf({ text, userId: `fresh${i}`, channelId: "c", timestamp: T0 + 40_000 + i * 50 }) !== "allow") flagged++;
  assert.ok(flagged >= 35, `flagged ${flagged}`);
});

test("raid: cold start, announced friendly raid and !commands are exempt", () => {
  const cfg = { rules: [], rate: false as const, repeat: { userMax: 100, channelMax: 5, raidShare: 0.05, windowMs: 30_000, score: 45 } };
  const text = "hello from the raid party everyone";
  const burst = (c: Cast, at: number, t = text) => Array.from({ length: 40 }, (_, i) => c.verdictOf({ text: t, userId: `r${at}_${i}`, channelId: "c", timestamp: T0 + at + i * 20 })).filter((v) => v !== "allow").length;
  assert.equal(burst(new Cast(cfg), 0), 0, "cold start");
  const friendly = new Cast(cfg);
  warmChannel(friendly, 40_000);
  friendly.noteRaid("c", T0 + 40_000);
  assert.equal(burst(friendly, 40_000), 0, "announced raid");
  const giveaway = new Cast(cfg);
  warmChannel(giveaway, 40_000);
  assert.equal(burst(giveaway, 40_000, "!enter the giveaway please"), 0, "!command");
  const hostile = new Cast(cfg);
  warmChannel(hostile, 40_000);
  assert.ok(burst(hostile, 40_000) > 20, "same burst without exemptions is a raid");
});

test("raid table memory is fixed per channel (no growth, no clear-everything cliff)", () => {
  const c = new Cast({ rules: [], rate: false, repeat: { userMax: 100, channelMax: 10, raidShare: 0.05, windowMs: 30_000, score: 45 } });
  warmChannel(c, 40_000);
  // 200k distinct long lines, then a real raid: it must still be detected.
  for (let i = 0; i < 200_000; i++) c.verdictOf({ text: `unique spam line number ${i} here`, userId: `s${i}`, channelId: "c", timestamp: T0 + 40_000 + i });
  // A minute of normal chat lets the flood's weight decay (it would otherwise dominate the share).
  for (let t = 0; t < 60_000; t += 500) c.verdictOf({ text: `normal line ${t}`, userId: `bg${t % 40}`, channelId: "c", timestamp: T0 + 240_000 + t });
  let flagged = 0;
  for (let i = 0; i < 60; i++) if (c.verdictOf({ text: "the coordinated raid message text", userId: `x${i}`, channelId: "c", timestamp: T0 + 300_000 + i * 10 }) !== "allow") flagged++;
  assert.ok(flagged > 30, `flagged ${flagged}`);
});

test("raid: regulars in a hype wave are not punished", () => {
  const c = new Cast({ rules: [], rate: false, repeat: { userMax: 100, channelMax: 10, raidShare: 0.05, windowMs: 30_000, score: 45 } });
  warmChannel(c, 40_000);
  // Regulars have chatted before.
  for (let u = 0; u < 50; u++) for (let k = 0; k < 4; k++) c.verdictOf({ text: `hello ${u} ${k}`, userId: `reg${u}`, channelId: "c", timestamp: T0 + 40_000 + k * 1000 });
  for (let u = 0; u < 50; u++) assert.equal(c.verdictOf({ text: "TEAM BLUE LETS GO HYPE", userId: `reg${u}`, channelId: "c", timestamp: T0 + 50_000 + u * 20 }), "allow");
  // The platform can override with newUser.
  assert.equal(c.verdictOf({ text: "TEAM BLUE LETS GO HYPE", userId: "reg1", channelId: "c", newUser: true, timestamp: T0 + 51_100 }), "escalate");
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

test("ClockMap: capped, second chance for touched entries, updates in place", async () => {
  const { ClockMap } = await import("../src/behavior.js");
  const m = new ClockMap<string, number>(3);
  m.set("a", 1); m.set("b", 2); m.set("c", 3);
  m.set("a", 10); // update, no eviction
  assert.deepEqual([m.size, m.get("a")], [3, 10]); // get() marks "a" referenced
  m.set("d", 4); // "a" gets a second chance; "b" (unreferenced) is evicted
  assert.deepEqual([m.get("a"), m.get("b"), m.get("c"), m.get("d"), m.size], [10, undefined, 3, 4, 3]);
  m.clear();
  assert.equal(m.size, 0);
});

test("a regular survives a wave of 200k one-shot accounts", () => {
  const c = new Cast({ rules: [], repeat: false, maxTrackedKeys: 10_000, rate: { burst: 2, perSecond: 0.001, score: 40, cooldownMs: 0 } });
  c.verdictOf({ text: "hi", userId: "regular", timestamp: T0 });
  c.verdictOf({ text: "hi", userId: "regular", timestamp: T0 + 1 }); // bucket now empty
  for (let i = 0; i < 200_000; i++) {
    c.verdictOf({ text: "x", userId: `bot${i}`, timestamp: T0 + 2 + i });
    if (i % 1000 === 0) c.verdictOf({ text: "y", userId: "regular", timestamp: T0 + 2 + i }); // keeps being seen
  }
  // Still tracked (not re-created with a fresh bucket), so still rate limited.
  assert.equal(c.verdictOf({ text: "z", userId: "regular", timestamp: T0 + 300_000 }), "escalate");
});

test("repeat ring: interleaving can't flush the spam line; short lines aren't tracked", () => {
  const c = new Cast({ rules: [], rate: false, repeat: { userMax: 2, channelMax: 1000, windowMs: 60_000, score: 45 } });
  const seq = ["SPAM SPAM SPAM", "aaaaaa", "bbbbbb", "cccccc", "SPAM SPAM SPAM", "dddddd", "eeeeee", "ffffff", "SPAM SPAM SPAM"];
  const out = seq.map((text, i) => c.verdictOf({ text, userId: "u", timestamp: T0 + i * 1000 }));
  assert.equal(out[8], "escalate");
  const short = new Cast({ rules: [], rate: false, repeat: { userMax: 1, channelMax: 1000, windowMs: 60_000, score: 45 } });
  for (let i = 0; i < 10; i++) assert.equal(short.verdictOf({ text: "LUL", userId: "u", timestamp: T0 + i * 1000 }), "allow");
});

test("eviction stays O(1) under heavy churn", () => {
  const c = new Cast({ rules: [], maxTrackedKeys: 50_000 });
  const t0 = performance.now();
  for (let i = 0; i < 1_000_000; i++) c.verdictOf({ text: "hi", userId: `u${i}`, timestamp: T0 + i });
  assert.ok(performance.now() - t0 < 3000, `1M churned users took ${performance.now() - t0} ms`);
});
