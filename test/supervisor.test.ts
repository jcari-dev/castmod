// Supervisor lifecycle: capped exponential backoff, reset after health, liveness watchdog, drain,
// and a real shard killed mid-batch (client fails toward escalate, the shard comes back).
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { Cast, CastClient, defaultRules } from "../src/index.js";
import { shardFor, superviseShards as superviseShardsForTest, type ShardProcess } from "../src/shard.js";
import type { ChatMessage } from "../src/types.js";

class FakeChild extends EventEmitter implements ShardProcess {
  static pids = 1000;
  readonly pid = FakeChild.pids++;
  killed: string[] = [];
  sent: unknown[] = [];
  connected = true;
  constructor(private readonly onDrain: "exit" | "ignore" = "exit") {
    super();
  }
  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    this.killed.push(signal);
    setImmediate(() => this.emit("exit", null, signal));
    return true;
  }
  send(msg: unknown): boolean {
    this.sent.push(msg);
    if (this.onDrain === "exit" && (msg as { op?: string }).op === "drain") setImmediate(() => this.emit("exit", 0, null));
    return true;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms: number, what: string) {
  for (const end = Date.now() + ms; !cond(); await sleep(10)) if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
}
const logs: { level: string; event: string; fields?: Record<string, unknown> }[] = [];
const log = (level: string, event: string, fields?: Record<string, unknown>) => void logs.push({ level, event, fields });

test("crash loop: restart delays double (min..max), then reset after a healthy run", async () => {
  // Asserts the delays the supervisor chose (logged restart_in_ms), which are deterministic, and
  // only lower-bounds the wall-clock gaps: a loaded machine (or Windows' 15.6 ms timer tick) can
  // only make timers late, never early.
  const exits: { at: number; delay: number }[] = [];
  const spawnTimes: number[] = [];
  let healthy = false;
  const sup = superviseShardsForTest({
    shards: 1,
    basePort: 0,
    args: [],
    entry: "",
    log: (level, event, fields) => {
      log(level, event, fields);
      if (event === "shard_exit") exits.push({ at: Date.now(), delay: fields!.restart_in_ms as number });
    },
    minBackoffMs: 40,
    maxBackoffMs: 320,
    healthyAfterMs: 150,
    livenessMs: 0,
    spawn: () => {
      spawnTimes.push(Date.now());
      const c = new FakeChild();
      // Crash immediately, unless we are in the "healthy" phase (run 200 ms, then crash).
      setTimeout(() => c.emit("exit", 1, null), healthy ? 200 : 1);
      return c;
    },
  });
  const waitExits = async (n: number) => {
    for (const end = Date.now() + 10_000; exits.length < n; await sleep(10)) if (Date.now() > end) throw new Error(`only ${exits.length} exits`);
  };
  await waitExits(6);
  assert.deepEqual(exits.slice(0, 6).map((e) => e.delay), [40, 80, 160, 320, 320, 320]);
  for (let i = 1; i < 6; i++) assert.ok(spawnTimes[i] - exits[i - 1].at >= exits[i - 1].delay - 2, `restart ${i} came early`);
  // A run longer than healthyAfterMs resets the backoff to the minimum.
  healthy = true;
  const n = exits.length;
  await waitExits(n + 2);
  assert.equal(exits[n + 1].delay, 40, `after a healthy run the delay is min again: ${exits.map((e) => e.delay).join(",")}`);
  assert.ok(logs.some((l) => l.event === "shard_exit" && l.fields?.state_reset === true));
  await sup.stop(100);
});

test("a pending restart keeps the supervisor process alive when every shard is down", () => {
  // Children that exit at once and nothing else in the process: only the restart timers remain.
  const script = `
    import { EventEmitter } from "node:events";
    import { superviseShards } from "./dist/src/shard.js";
    let spawned = 0;
    const sup = superviseShards({ shards: 1, basePort: 1, args: [], entry: "", minBackoffMs: 50, livenessMs: 0, log: () => {},
      spawn: () => { spawned++; const c = Object.assign(new EventEmitter(), { pid: spawned, kill: () => true }); setImmediate(() => c.emit("exit", 1, null)); return c; } });
    process.on("exit", () => console.log(spawned));
    await new Promise((r) => { const t = setInterval(() => spawned >= 3 && (clearInterval(t), r()), 10); t.unref(); });
    await sup.stop(0);`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 20_000 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Number(r.stdout) >= 3, `restarted ${r.stdout.trim()} times before the process exited`);
});

test("liveness: a shard that stops heartbeating is SIGKILLed and restarted", async () => {
  const kids: FakeChild[] = [];
  const sup = superviseShardsForTest({
    shards: 1,
    basePort: 0,
    args: [],
    entry: "",
    log,
    minBackoffMs: 10,
    livenessMs: 1000, // 33x the heartbeat period: a loaded machine can't fake a silence
    spawn: () => {
      const c = new FakeChild();
      kids.push(c);
      return c;
    },
  });
  // The first child heartbeats for a while, then hangs (stops sending).
  const beat = setInterval(() => kids[0].emit("message", { op: "hb" }), 30);
  await sleep(1500);
  assert.deepEqual(kids[0].killed, [], "a heartbeating shard is left alone");
  clearInterval(beat);
  await until(() => kids[0].killed.length > 0, 20_000, "watchdog kill");
  assert.deepEqual(kids[0].killed, ["SIGKILL"]);
  await until(() => kids.length >= 2, 20_000, "restart");
  assert.ok(kids.length >= 2, "restarted after the kill");
  assert.ok(logs.some((l) => l.event === "shard_unresponsive"));
  await sup.stop(100);
});

test("stop: drain over IPC, SIGKILL whatever ignores it after the grace period", async () => {
  const kids: FakeChild[] = [];
  const sup = superviseShardsForTest({
    shards: 2,
    basePort: 0,
    args: [],
    entry: "",
    log,
    livenessMs: 0,
    spawn: (i) => {
      const c = new FakeChild(i === 0 ? "exit" : "ignore");
      kids.push(c);
      return c;
    },
  });
  const t0 = Date.now();
  await sup.stop(200);
  assert.deepEqual(kids[0].sent, [{ op: "drain", graceMs: 200 }]);
  assert.deepEqual(kids[0].killed, []);
  assert.deepEqual(kids[1].killed, ["SIGKILL"]);
  assert.ok(Date.now() - t0 >= 200);
  assert.equal(kids.length, 2, "no restarts while stopping");
});

test("real shards: one killed mid-batch -> its messages escalate (never allow), others answer, it comes back", async () => {
  const port = 23100 + (process.pid % 300) * 4;
  const sup = spawn(process.execPath, ["dist/src/cli.js", "serve", "--shards", "2", "--port", String(port)], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  sup.stderr.on("data", (d) => (stderr += d));
  const health = (i: number) => fetch(`http://127.0.0.1:${port + i}/healthz`).then((r) => r.ok, () => false);
  try {
    for (let tries = 0; !(await health(0)) || !(await health(1)); tries++) {
      if (tries > 100) throw new Error("shards did not start");
      await sleep(100);
    }
    const pidOf = (shard: number) => {
      const line = stderr.split("\n").reverse().find((l) => l.includes('"shard_ready"') && l.includes(`"shard":${shard}`));
      return JSON.parse(line!).pid as number;
    };
    const msgs: ChatMessage[] = Array.from({ length: 30_000 }, (_, i) => ({ text: i % 7 ? `hello chat ${i % 500}` : "pl4ceholderb4dword", channelId: `ch${i % 50}`, userId: `u${i % 3000}`, timestamp: 1_700_000_000_000 + i }));
    const client = new CastClient({ port, shards: 2, timeoutMs: 3000, cooldownMs: 200 });
    const shardOf = (m: ChatMessage) => shardFor(m.channelId, 2);
    const pending = client.check(msgs);
    setTimeout(() => process.kill(pidOf(1)), 3);
    const res = await pending;
    const onDead = res.filter((_, i) => shardOf(msgs[i]) === 1);
    const onLive = res.filter((_, i) => shardOf(msgs[i]) === 0);
    assert.ok(onDead.length > 0 && onLive.length > 0);
    // Fail toward the AI tier: nothing from the dead shard comes back as allow.
    assert.ok(onDead.every((r) => r.verdict === "escalate" && r.reasons[0] === "shard.unavailable"), "dead shard -> escalate");
    // The live shard answers exactly what one engine fed the same subsequence answers.
    const local = new Cast({ rules: defaultRules });
    const expected = msgs.filter((m) => shardOf(m) === 0).map((m) => local.check(m).verdict);
    const diffs = onLive.filter((r, i) => r.verdict !== expected[i]).length;
    assert.equal(diffs, 0, `live shard differs from one engine on ${diffs} of ${expected.length} (first: ${JSON.stringify(onLive.find((r, i) => r.verdict !== expected[i]))})`);
    // The supervisor logs the state reset and restarts the shard (min backoff 1 s).
    for (let tries = 0; !stderr.includes('"shard_exit"') || !(await health(1)); tries++) {
      if (tries > 100) throw new Error(`shard 1 did not come back: ${stderr}`);
      await sleep(100);
    }
    assert.match(stderr, /"event":"shard_exit".*"shard":1.*"state_reset":true/);
    await sleep(250); // client cooldown
    const again = await client.check(msgs.slice(0, 2000));
    assert.ok(again.every((r) => !r.reasons.includes("shard.unavailable")), "restarted shard answers again");
  } finally {
    sup.kill();
  }
});
