/**
 * Server soak: hours of steady traffic through a real `castmod serve` process over HTTP, sampling
 * memory once a minute, to test the hypothesis "the server's heap is flat under bounded state"
 * (target: a 24-hour soak shows a flat heap).
 *
 *   node dist/tools/soak-server.js [--hours 24] [--rate 20000] [--port 27461] [--out reports/sre/soak-server]
 *
 * Traffic: the realistic simulated mix (normal chat, hype, floods, raids, scams) with an endless
 * stream of new user ids and 5% never-repeated texts, so behaviour state hits maxTrackedKeys and
 * the content cache churns. Sent as /v1/tsv batches of 100 on a fixed schedule (open loop).
 * The server runs with --expose-gc and is asked to collect before each sample (POST is not
 * exposed for this: the child is forked and collects on an IPC message), so samples measure
 * live heap, not GC timing.
 * Writes <out>.jsonl incrementally (one line per minute: survives an interrupted run) and
 * <out>.json with the summary: heap slope (least squares, MB/hour) over the second half.
 */
import { fork } from "node:child_process";
import { Agent, request } from "node:http";
import { appendFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { encodeTsv } from "../src/wire.js";
import { simulateStream } from "./simulate.js";
import type { ChatMessage } from "../src/types.js";

const argv = process.argv.slice(2);
const arg = (n: string, d: string) => {
  const i = argv.indexOf(n);
  return i === -1 ? d : argv[i + 1];
};
const HOURS = Number(arg("--hours", "24"));
const RATE = Number(arg("--rate", "20000"));
const PORT = Number(arg("--port", "27461"));
const OUT = arg("--out", "reports/sre/soak-server");
const BATCH = 100;

const base = simulateStream(11, 10 * 60_000).filter((m) => !m.event);
let seq = 0;
function nextBatch(): Buffer {
  const msgs: ChatMessage[] = [];
  for (let i = 0; i < BATCH; i++, seq++) {
    const { actor, ...m } = base[seq % base.length];
    void actor;
    const cycle = Math.floor(seq / base.length);
    msgs.push({
      ...m,
      text: seq % 20 === 0 ? `${m.text} ${seq.toString(36)}` : m.text, // 5% never-repeated
      userId: `${m.userId}_${cycle}`, // new accounts every cycle: unbounded key stream
      channelId: `ch${seq % 200}`,
      timestamp: (m.timestamp ?? 0) + cycle * 600_000,
    });
  }
  return encodeTsv(msgs, msgs[0].timestamp);
}

function slope(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  return den === 0 ? 0 : num / den;
}

async function main() {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT + ".jsonl", "");
  const child = fork("dist/src/cli.js", ["serve", "--port", String(PORT)], { execArgv: ["--expose-gc"], stdio: ["ignore", "ignore", "pipe", "ipc"], env: { ...process.env, CAST_SOAK_GC: "1" } });
  let exited: number | null | undefined;
  child.on("exit", (c) => (exited = c));
  child.stderr!.on("data", () => {});
  for (let i = 0; !(await fetch(`http://127.0.0.1:${PORT}/healthz`).then((r) => r.ok, () => false)); i++) {
    if (i > 100) throw new Error("server did not start");
    await new Promise((r) => setTimeout(r, 100));
  }
  const agent = new Agent({ keepAlive: true, maxSockets: 16 });
  const t0 = performance.now();
  const end = t0 + HOURS * 3600_000;
  let sent = 0;
  let ok = 0;
  let bad = 0;
  const lat: number[] = [];
  const perSec = RATE / BATCH;
  const samples: { min: number; heapMB: number; rssMB: number; users: number; p99ms: number; maxms: number; ok: number; bad: number }[] = [];

  const sample = async () => {
    // Ask the server to collect, then read its metrics: live heap, not GC sawtooth.
    child.send({ op: "gc" });
    await new Promise((r) => setTimeout(r, 200));
    const text = await (await fetch(`http://127.0.0.1:${PORT}/metrics`)).text();
    const get = (name: string) => Number(text.match(new RegExp(`^${name} ([0-9.e+-]+)$`, "m"))?.[1] ?? NaN);
    lat.sort((a, b) => a - b);
    const s = {
      min: +((performance.now() - t0) / 60_000).toFixed(2),
      heapMB: +(get("cast_heap_bytes") / 1048576).toFixed(2),
      rssMB: +(get("cast_rss_bytes") / 1048576).toFixed(1),
      users: get("cast_tracked_users"),
      p99ms: +(lat[Math.floor(lat.length * 0.99)] ?? NaN).toFixed(3),
      maxms: +(lat.at(-1) ?? NaN).toFixed(3),
      ok,
      bad,
    };
    lat.length = 0;
    samples.push(s);
    appendFileSync(OUT + ".jsonl", JSON.stringify(s) + "\n");
  };

  const sampler = setInterval(() => void sample().catch(() => {}), 60_000);
  await new Promise<void>((resolve) => {
    const pump = () => {
      const now = performance.now();
      if (now >= end || exited !== undefined) return resolve();
      while (t0 + (sent * 1000) / perSec <= now) {
        const intended = t0 + (sent * 1000) / perSec;
        sent++;
        const body = nextBatch();
        const req = request({ host: "127.0.0.1", port: PORT, path: "/v1/tsv", method: "POST", agent, headers: { "content-length": body.length } }, (res) => {
          res.resume();
          res.on("end", () => {
            if (res.statusCode === 200) {
              ok++;
              lat.push(performance.now() - intended);
            } else bad++;
          });
        });
        req.on("error", () => bad++);
        req.end(body);
      }
      setTimeout(pump, 1);
    };
    pump();
  });
  clearInterval(sampler);
  await sample().catch(() => {});
  const half = samples.slice(Math.floor(samples.length / 2));
  const summary = {
    hours: HOURS,
    rate: RATE,
    minutes: samples.at(-1)?.min,
    batchesOk: ok,
    batchesFailed: bad,
    serverAlive: exited === undefined,
    heapSlopeMBPerHour2ndHalf: half.length > 1 ? +(slope(half.map((s) => s.min / 60), half.map((s) => s.heapMB))).toFixed(3) : null,
    rssSlopeMBPerHour2ndHalf: half.length > 1 ? +(slope(half.map((s) => s.min / 60), half.map((s) => s.rssMB))).toFixed(3) : null,
    heapMB2ndHalf: half.length ? [Math.min(...half.map((s) => s.heapMB)), Math.max(...half.map((s) => s.heapMB))] : null,
    worstMinuteP99ms: Math.max(...samples.map((s) => s.p99ms).filter(Number.isFinite)),
  };
  writeFileSync(OUT + ".json", JSON.stringify({ summary, samples }, null, 2));
  console.log(JSON.stringify(summary));
  agent.destroy();
  child.kill();
}
await main();
