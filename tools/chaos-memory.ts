/**
 * Chaos: memory pressure. Starts `castmod serve` with a deliberately small V8 heap and floods it
 * with adversarial traffic for every unbounded-looking dimension at once: unique users, unique
 * channels and unique texts (defeats the content cache), long messages, at full speed.
 *
 *   node dist/tools/chaos-memory.js [--heap-mb 96] [--secs 30] [--port 27341] [--json out.json]
 *
 * Pass = the process never dies, RSS reaches a plateau (behaviour state is capped by
 * maxTrackedKeys, the content cache by cacheSize, request bodies by maxInFlight x 1 MiB), and if
 * the heap does get tight the server sheds with 503 x-cast-shed: heap instead of crashing.
 */
import { spawn } from "node:child_process";
import { Agent, request } from "node:http";
import { writeFileSync } from "node:fs";
import { encodeTsv } from "../src/wire.js";
import type { ChatMessage } from "../src/types.js";

const argv = process.argv.slice(2);
const arg = (n: string, d: string) => {
  const i = argv.indexOf(n);
  return i === -1 ? d : argv[i + 1];
};
const HEAP = Number(arg("--heap-mb", "96"));
const SECS = Number(arg("--secs", "30"));
const PORT = Number(arg("--port", "27341"));

let seq = 0;
function batch(n: number): Buffer {
  const msgs: ChatMessage[] = [];
  for (let i = 0; i < n; i++, seq++) {
    msgs.push({
      text: `unique message ${seq} ${"lorem ipsum dolor ".repeat(1 + (seq % 8))}${seq.toString(36)}`,
      userId: `user_${seq}`,
      channelId: `chan_${seq % 50_000}`,
      timestamp: 1_700_000_000_000 + seq,
    });
  }
  return encodeTsv(msgs, msgs[0].timestamp);
}

async function metrics(): Promise<Record<string, number>> {
  const text = await (await fetch(`http://127.0.0.1:${PORT}/metrics`)).text();
  const get = (re: string) => Number(text.match(new RegExp(`^${re} ([0-9.e+-]+)$`, "m"))?.[1] ?? NaN);
  return {
    rssMB: +(get("cast_rss_bytes") / 1048576).toFixed(1),
    heapMB: +(get("cast_heap_bytes") / 1048576).toFixed(1),
    heapRatio: +get("cast_heap_ratio").toFixed(3),
    users: get("cast_tracked_users"),
    channels: get("cast_tracked_channels"),
    checks: get("cast_checks_total"),
    shedHeap: get('cast_shed_total\\{reason="heap"\\}'),
  };
}

async function main() {
  const server = spawn(process.execPath, [`--max-old-space-size=${HEAP}`, "dist/src/cli.js", "serve", "--port", String(PORT)], { stdio: ["ignore", "ignore", "pipe"] });
  let log = "";
  let exited: number | null | undefined;
  server.stderr.on("data", (d) => (log += d));
  server.on("exit", (code) => (exited = code));
  try {
    for (let i = 0; ; i++) {
      if (await fetch(`http://127.0.0.1:${PORT}/healthz`).then((r) => r.ok, () => false)) break;
      if (i > 100) throw new Error("server did not start");
      await new Promise((r) => setTimeout(r, 100));
    }
    const agent = new Agent({ keepAlive: true, maxSockets: 8 });
    const samples: (Record<string, number> & { t: number })[] = [];
    let ok = 0;
    let shed = 0;
    let errors = 0;
    const end = Date.now() + SECS * 1000;
    const sampler = setInterval(async () => {
      try {
        samples.push({ t: samples.length + 1, ...(await metrics()) });
      } catch {
        /* server busy or gone; recorded by the exit check */
      }
    }, 1000);
    const worker = async () => {
      while (Date.now() < end && exited === undefined) {
        const body = batch(1000);
        await new Promise<void>((resolve) => {
          const req = request({ host: "127.0.0.1", port: PORT, path: "/v1/tsv", method: "POST", agent, headers: { "content-length": body.length } }, (res) => {
            res.resume();
            res.on("end", () => {
              if (res.statusCode === 200) ok++;
              else if (res.statusCode === 503) shed++;
              else errors++;
              resolve();
            });
          });
          req.on("error", () => {
            errors++;
            resolve();
          });
          req.end(body);
        });
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    clearInterval(sampler);
    const final = await metrics().catch(() => null);
    const half = samples.slice(Math.floor(samples.length / 2));
    const result = {
      heapLimitMB: HEAP,
      secs: SECS,
      messages: seq,
      batchesOk: ok,
      batchesShed: shed,
      errors,
      alive: exited === undefined,
      exitCode: exited ?? null,
      peakRssMB: Math.max(...samples.map((s) => s.rssMB)),
      rssFirstHalfMaxMB: Math.max(...samples.slice(0, Math.floor(samples.length / 2)).map((s) => s.rssMB)),
      rssSecondHalfMaxMB: Math.max(...half.map((s) => s.rssMB)),
      maxTrackedUsers: Math.max(...samples.map((s) => s.users)),
      final,
      samples,
      crashLog: exited === undefined ? undefined : log.slice(-2000),
    };
    console.log(JSON.stringify({ ...result, samples: `${samples.length} samples` }, null, 2));
    const out = arg("--json", "");
    if (out) writeFileSync(out, JSON.stringify(result, null, 2));
    agent.destroy();
  } finally {
    server.kill();
  }
}
await main();
