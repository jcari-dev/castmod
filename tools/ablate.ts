/**
 * Ablations: for each resilience mechanism, run the same failure with the mechanism on and off and
 * measure what it buys. (Load-shedding ablations need a real server under load: bench/load.ts,
 * see reports/sre/ablation-run.log.)
 *
 *   node dist/tools/ablate.js [--json reports/sre/ablations.json]
 *
 *  1. Tier0 circuit breaker vs a hung provider: escalation latency and AI calls made.
 *  2. Tier0 bounded queue vs a hung provider: pending escalations (memory) after a burst.
 *  3. CastClient short-circuit vs a black-holed shard: time per batch while it is down.
 *  4. Supervisor backoff vs a crash-looping shard: restarts per second.
 */
import { createServer } from "node:http";
import { EventEmitter } from "node:events";
import { writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { Cast } from "../src/engine.js";
import { defaultRules } from "../src/defaults.js";
import { Tier0 } from "../src/tier0.js";
import { CastClient } from "../src/client.js";
import { superviseShards, type ShardProcess } from "../src/shard.js";
import { silentLogger } from "../src/log.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (a: number[], q: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))];

async function breaker(failureThreshold: number) {
  let calls = 0;
  const t = new Tier0(new Cast({ rules: defaultRules, rate: false, repeat: false }), {
    batchWaitMs: 1,
    timeoutMs: 200,
    failureThreshold,
    cooldownMs: 60_000,
    budgetPerMinute: 1e9,
    maxQueue: 1e9,
    ai: () => {
      calls++;
      return new Promise(() => {}); // hung provider
    },
  });
  const lat: number[] = [];
  // 100 escalations/s for 3 s, each awaited independently.
  const all: Promise<void>[] = [];
  for (let i = 0; i < 300; i++) {
    const t0 = performance.now();
    all.push(t.moderate({ text: `cheap viewers deal ${i}`, channelId: `c${i}`, timestamp: 1e12 + i }).then(() => void lat.push(performance.now() - t0)));
    await sleep(10);
  }
  await Promise.all(all);
  return { mechanism: "tier0 circuit breaker", setting: failureThreshold ? `on (threshold ${failureThreshold})` : "off", escalations: 300, aiCalls: calls, p50ms: +pct(lat, 0.5).toFixed(1), p99ms: +pct(lat, 0.99).toFixed(1) };
}

async function queue(maxQueue: number) {
  const t = new Tier0(new Cast({ rules: defaultRules, rate: false, repeat: false }), {
    batchWaitMs: 1,
    batchSize: 32,
    timeoutMs: 60_000,
    failureThreshold: 0,
    maxConcurrent: 4,
    maxQueue,
    budgetPerMinute: 1e9,
    ai: () => new Promise(() => {}),
  });
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 50_000; i++) void t.moderate({ text: `cheap viewers deal ${i}`, channelId: `c${i % 1000}`, timestamp: 1e12 + i });
  await sleep(50);
  (globalThis as { gc?: () => void }).gc?.();
  return { mechanism: "tier0 bounded queue", setting: Number.isFinite(maxQueue) ? `maxQueue ${maxQueue}` : "unbounded", burst: 50_000, waiting: t.health.queued + t.health.inFlightCalls * 32, heapGrowthMB: +((process.memoryUsage().heapUsed - before) / 1048576).toFixed(1) };
}

async function shortCircuit(cooldownMs: number) {
  const srv = createServer(() => {}); // accepts, never answers: a black-holed shard
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as AddressInfo).port;
  const c = new CastClient({ port, timeoutMs: 300, cooldownMs });
  const lat: number[] = [];
  const t0 = performance.now();
  // A bot flushing a batch every 50 ms for 3 s.
  while (performance.now() - t0 < 3000) {
    const s = performance.now();
    await c.check([{ text: "hello" }, { text: "hi" }]);
    lat.push(performance.now() - s);
    await sleep(50);
  }
  srv.closeAllConnections();
  srv.close();
  return { mechanism: "client short-circuit", setting: cooldownMs ? `on (cooldown ${cooldownMs} ms)` : "off", batches: lat.length, p50ms: +pct(lat, 0.5).toFixed(1), p99ms: +pct(lat, 0.99).toFixed(1), requestsToDeadShard: c.stats.requests };
}

class Crasher extends EventEmitter implements ShardProcess {
  kill() {
    return true;
  }
}
async function backoff(minBackoffMs: number) {
  let spawns = 0;
  const sup = superviseShards({
    shards: 1,
    basePort: 0,
    args: [],
    entry: "",
    log: silentLogger,
    minBackoffMs,
    maxBackoffMs: minBackoffMs ? 30_000 : 0,
    livenessMs: 0,
    spawn: () => {
      spawns++;
      const c = new Crasher();
      setImmediate(() => c.emit("exit", 1, null)); // dies at once (bad config, port taken)
      return c;
    },
  });
  await sleep(5000);
  await sup.stop(10);
  return { mechanism: "supervisor backoff", setting: minBackoffMs ? `on (${minBackoffMs} ms .. 30 s)` : "off (restart at once)", seconds: 5, restarts: spawns - 1, restartsPerSecond: +((spawns - 1) / 5).toFixed(1) };
}

const results = [
  await breaker(5),
  await breaker(0),
  await queue(1000),
  await queue(Infinity),
  await shortCircuit(1000),
  await shortCircuit(0),
  await backoff(1000),
  await backoff(0),
];
for (const r of results) console.log(JSON.stringify(r));
const i = process.argv.indexOf("--json");
if (i !== -1) writeFileSync(process.argv[i + 1], JSON.stringify({ when: new Date().toISOString(), node: process.version, results }, null, 2));
process.exit(0);
