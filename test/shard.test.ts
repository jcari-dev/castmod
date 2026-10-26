import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { Cast, CastClient, defaultRules, jumpHash, shardFor } from "../src/index.js";
import { simulateStream } from "../tools/simulate.js";

test("jump hash: balanced, stable, and moves only ~1/N keys when N grows", () => {
  const keys = Array.from({ length: 20_000 }, (_, i) => `channel_${i}`);
  const counts = new Array(8).fill(0);
  for (const k of keys) counts[shardFor(k, 8)]++;
  for (const c of counts) assert.ok(c > 2000 && c < 3000, String(counts));
  let moved = 0;
  for (const k of keys) if (shardFor(k, 8) !== shardFor(k, 9)) moved++;
  assert.ok(moved / keys.length < 0.15, `moved ${moved}`); // ideal 1/9 = 11%
  assert.equal(jumpHash(0n, 1), 0);
  assert.equal(shardFor("x", 1), 0);
});

test("sharded serve gives the same verdicts as one engine; dead shard fails toward escalate", async () => {
  const port = 19000 + (process.pid % 500) * 2;
  const sup = spawn(process.execPath, ["dist/src/cli.js", "serve", "--shards", "3", "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"] });
  try {
    // wait until all three shards answer
    for (let tries = 0; ; tries++) {
      const ok = await Promise.all([0, 1, 2].map((i) => fetch(`http://127.0.0.1:${port + i}/healthz`).then((r) => r.ok, () => false)));
      if (ok.every(Boolean)) break;
      if (tries > 100) throw new Error("shards did not start");
      await new Promise((r) => setTimeout(r, 100));
    }
    // Multi-channel stream where each user stays in one channel (channel-scoped state is identical).
    const base = simulateStream(7, 60_000).filter((m) => !m.event);
    const msgs = base.map(({ actor, ...m }, i) => ({ ...m, channelId: `ch${(m.userId ?? "x").length % 5}${i % 1 === 0 ? (m.userId ?? "").slice(-1) : ""}` }));
    const client = new CastClient({ port, shards: 3 });
    const remote = [];
    for (let i = 0; i < msgs.length; i += 500) remote.push(...(await client.check(msgs.slice(i, i + 500))));
    const local = new Cast({ rules: defaultRules });
    const expected = msgs.map((m) => local.check(m));
    assert.deepEqual(remote.map((r) => r.verdict), expected.map((r) => r.verdict));
    // The compact TSV response carries reasons only for non-allow results (by design).
    assert.deepEqual(remote.map((r) => (r.verdict === "allow" ? [] : r.reasons)), expected.map((r) => (r.verdict === "allow" ? [] : r.reasons)));
    assert.ok(expected.some((r) => r.verdict !== "allow"));
    // A client pointed at a shard that is not there gets escalate, never allow.
    const broken = new CastClient({ port: port + 100, shards: 1, timeoutMs: 500 });
    const r = await broken.check([{ text: "hello" }]);
    assert.deepEqual([r[0].verdict, r[0].reasons], ["escalate", ["shard.unavailable"]]);
  } finally {
    sup.kill();
  }
});

test("userScope channel: per-channel engines give exactly the verdicts of one engine", () => {
  // Users post in several channels; channel-scoped state makes shards independent.
  const base = simulateStream(9, 90_000).filter((m) => !m.event);
  const msgs = base.map(({ actor, ...m }, i) => ({ ...m, channelId: `ch${i % 7}` }));
  const cfg = { rules: defaultRules, userScope: "channel" as const };
  const single = new Cast(cfg);
  const expected = msgs.map((m) => single.check(m).verdict);
  const shards = [0, 1, 2].map(() => new Cast(cfg));
  const got = msgs.map((m) => shards[shardFor(m.channelId, 3)].check(m).verdict);
  assert.deepEqual(got, expected);
  // Global scope differs here (users span channels) -- that's why channel scope exists.
  const g = new Cast({ rules: defaultRules });
  const gs = [0, 1, 2].map(() => new Cast({ rules: defaultRules }));
  const a = msgs.map((m) => g.check(m).verdict);
  const b = msgs.map((m) => gs[shardFor(m.channelId, 3)].check(m).verdict);
  assert.notDeepEqual(a, b);
});
