/**
 * Open-loop load test for latency SLOs (docs/OPERATIONS.md, "SLOs").
 *
 *   node dist/bench/load.js [--port 27311] [--secs 10] [--route tsv|batch|check] [--rates 10000,100000]
 *                           [--batch 100] [--shed-lag-ms 20] [--runs 3] [--json out.json]
 *
 * Starts `castmod serve` as a child process (its own core; the generator runs here), then for each
 * rate sends batches on a fixed schedule whether or not earlier ones have answered (open loop).
 * Latency is measured from each batch's INTENDED send time, not from when it was actually sent, so
 * a stalled server is charged for the requests it delayed ("coordinated omission", Gil Tene, "How
 * NOT to Measure Latency", 2015). Reports per rate: achieved msgs/s, p50 / p99 / p99.9 batch
 * latency, shed share (503), errors, server RSS and CPU per message.
 */
import { spawn } from "node:child_process";
import { Agent, request } from "node:http";
import { encodeTsv } from "../src/wire.js";
import { simulateStream } from "../tools/simulate.js";
import type { ChatMessage } from "../src/types.js";
import { writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const arg = (n: string, d: string) => {
  const i = argv.indexOf(n);
  return i === -1 ? d : argv[i + 1];
};
const PORT = Number(arg("--port", "27311"));
const SECS = Number(arg("--secs", "10"));
const ROUTE = arg("--route", "tsv");
const BATCH = Number(arg("--batch", "100"));
const RATES = arg("--rates", "10000,100000").split(",").map(Number);
const RUNS = Number(arg("--runs", "1"));
const SERVER_FLAGS = arg("--server-flags", "").split(" ").filter(Boolean);

// A realistic multi-channel mix (normal chat, hype waves, floods, raids, scams) on a logical clock.
const base = simulateStream(7, 10 * 60_000).filter((m) => !m.event);
const SPAN = 10 * 60_000;
function messagesFor(start: number, n: number, cycle: number): ChatMessage[] {
  const out = new Array<ChatMessage>(n);
  for (let k = 0; k < n; k++) {
    const idx = (start + k) % base.length;
    const { actor, ...m } = base[idx];
    void actor;
    const c = Math.floor((start + k) / base.length) + cycle;
    out[k] = { ...m, channelId: `ch${(m.userId ?? "").length % 7}_${c % 50}`, timestamp: (m.timestamp ?? 0) + c * SPAN };
  }
  return out;
}

function encode(msgs: ChatMessage[]): { body: Buffer; path: string; type: string } {
  if (ROUTE === "tsv") return { body: encodeTsv(msgs, msgs[0].timestamp), path: "/v1/tsv", type: "text/tab-separated-values; cast=1" };
  const j = (m: ChatMessage) => ({ text: m.text, user_id: m.userId, channel_id: m.channelId, timestamp: m.timestamp });
  if (ROUTE === "check") return { body: Buffer.from(JSON.stringify(j(msgs[0]))), path: "/v1/check", type: "application/json" };
  return { body: Buffer.from(JSON.stringify({ messages: msgs.map(j) })), path: "/v1/batch", type: "application/json" };
}

const pct = (a: number[], q: number) => (a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))] : NaN);

async function scrape(): Promise<{ rss: number; checks: number; lagMax: number; buckets: [number, number][] }> {
  const text = await (await fetch(`http://127.0.0.1:${PORT}/metrics`)).text();
  const get = (name: string) => Number(text.match(new RegExp(`^${name} ([0-9.e+-]+)$`, "m"))?.[1] ?? NaN);
  // Server-side request duration histogram for the route under test (cumulative buckets).
  const route = ROUTE === "tsv" ? "/v1/tsv" : ROUTE === "check" ? "/v1/check" : "/v1/batch";
  const buckets: [number, number][] = [];
  const re = new RegExp(`^cast_http_request_duration_seconds_bucket\{route="${route.replace(/\//g, "\/")}",le="([^"]+)"\} ([0-9.e+-]+)$`, "gm");
  for (const m of text.matchAll(re)) buckets.push([m[1] === "+Inf" ? Infinity : Number(m[1]), Number(m[2])]);
  return { rss: get("cast_rss_bytes"), checks: get("cast_checks_total"), lagMax: get("cast_event_loop_lag_max_seconds"), buckets };
}

/** Upper bucket bound (ms) holding quantile q of the requests between two scrapes (server time). */
function serverQuantile(a: [number, number][], b: [number, number][], q: number): number {
  const before = new Map(a);
  const d = b.map(([le, n]) => [le, n - (before.get(le) ?? 0)] as [number, number]);
  const total = d.at(-1)?.[1] ?? 0;
  for (const [le, n] of d) if (n >= q * total) return le * 1000;
  return NaN;
}

async function runRate(rate: number, agent: Agent, pid: number) {
  const batch = ROUTE === "check" ? 1 : BATCH;
  const perSec = rate / batch;
  const total = Math.round(perSec * SECS);
  // Pre-encode every request so the generator's own cost doesn't shape the schedule.
  const reqs = Array.from({ length: Math.min(total, 2000) }, (_, i) => encode(messagesFor(i * batch, batch, 0)));
  const lat: number[] = [];
  let shed = 0;
  let errors = 0;
  let done = 0;
  const cpu0 = await cpuOf(pid);
  const before = await scrape();
  const t0 = performance.now();
  let sent = 0;
  await new Promise<void>((resolve) => {
    const finish = () => {
      if (++done === total) resolve();
    };
    const pump = () => {
      const now = performance.now();
      // Open loop: send every request whose intended time has passed.
      while (sent < total && t0 + (sent * 1000) / perSec <= now) {
        const intended = t0 + (sent * 1000) / perSec;
        const r = reqs[sent % reqs.length];
        sent++;
        const req = request({ host: "127.0.0.1", port: PORT, path: r.path, method: "POST", agent, headers: { "content-type": r.type, "content-length": r.body.length } }, (res) => {
          res.on("data", () => {});
          res.on("end", () => {
            if (res.statusCode === 503) shed++;
            else if (res.statusCode !== 200) errors++;
            else lat.push(performance.now() - intended);
            finish();
          });
        });
        req.on("error", () => {
          errors++;
          finish();
        });
        req.end(r.body);
      }
      if (sent < total) setImmediate(pump);
    };
    pump();
  });
  const wall = (performance.now() - t0) / 1000;
  const after = await scrape();
  const cpu1 = await cpuOf(pid);
  lat.sort((a, b) => a - b);
  const served = (total - shed - errors) * batch;
  return {
    route: ROUTE,
    batch,
    offered: rate,
    achieved: Math.round(served / wall),
    p50: +pct(lat, 0.5).toFixed(3),
    p99: +pct(lat, 0.99).toFixed(3),
    p999: +pct(lat, 0.999).toFixed(3),
    max: +(lat.at(-1) ?? NaN).toFixed(3),
    shedPct: +((100 * shed) / total).toFixed(2),
    errors,
    rssMB: +(after.rss / 1048576).toFixed(1),
    serverP99BucketMs: serverQuantile(before.buckets, after.buckets, 0.99),
    serverCpuUsPerMsg: cpu1 >= 0 && cpu0 >= 0 ? +((cpu1 - cpu0) / Math.max(1, after.checks - before.checks)).toFixed(3) : NaN,
    serverCpuCores: cpu1 >= 0 && cpu0 >= 0 ? +((cpu1 - cpu0) / 1e6 / wall).toFixed(2) : NaN,
  };
}

/** Child CPU time in µs (user+sys), via the server's own /proc-free report: we ask Node in the child. */
async function cpuOf(_pid: number): Promise<number> {
  try {
    const text = await (await fetch(`http://127.0.0.1:${PORT}/metrics`)).text();
    const v = text.match(/^process_cpu_seconds_total ([0-9.e+-]+)$/m)?.[1];
    return v === undefined ? -1 : Number(v) * 1e6;
  } catch {
    return -1;
  }
}

async function main() {
  const server = spawn(process.execPath, ["dist/src/cli.js", "serve", "--port", String(PORT), ...SERVER_FLAGS, "--max-connections", "1024"], { stdio: ["ignore", "ignore", "pipe"] });
  let log = "";
  server.stderr.on("data", (d) => (log += d));
  try {
    for (let i = 0; ; i++) {
      if (await fetch(`http://127.0.0.1:${PORT}/healthz`).then((r) => r.ok, () => false)) break;
      if (i > 100) throw new Error("server did not start: " + log);
      await new Promise((r) => setTimeout(r, 100));
    }
    const agent = new Agent({ keepAlive: true, maxSockets: 256 });
    // Warm-up (JIT, caches).
    await runRate(Math.min(...RATES), agent, server.pid!).catch(() => {});
    const results = [];
    for (const rate of RATES) {
      const runs = [];
      for (let k = 0; k < RUNS; k++) runs.push(await runRate(rate, agent, server.pid!));
      runs.sort((a, b) => a.p99 - b.p99);
      const median = runs[Math.floor(runs.length / 2)];
      results.push({ ...median, runs: RUNS });
      console.log(JSON.stringify({ ...median, runs: RUNS }));
    }
    const out = arg("--json", "");
    if (out) writeFileSync(out, JSON.stringify({ when: new Date().toISOString(), node: process.version, secs: SECS, flags: SERVER_FLAGS, results }, null, 2));
    agent.destroy();
  } finally {
    server.kill();
  }
}
await main();
