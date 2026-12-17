/**
 * Multicore scaling: `castmod serve --shards N` for N = 1, 2, 4, 8 (capped below the core count).
 * One load-generator process per shard (so the client never becomes the bottleneck), each with
 * 2 requests in flight carrying a pre-encoded 1000-message TSV batch of that shard's channels.
 *   node dist/bench/shards.js [--seconds 3]
 */
import { fork, spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { encodeTsv } from "../src/wire.js";
import { shardFor } from "../src/shard.js";
import { simulateStream } from "../tools/simulate.js";
import type { ChatMessage } from "../src/types.js";

const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i === -1 ? undefined : process.argv[i + 1];
};

// ---- load-generator mode: drive one shard, report messages sent ----
if (process.argv.includes("--load")) {
  const port = Number(arg("--port"));
  const shard = Number(arg("--shard"));
  const n = Number(arg("--n"));
  const seconds = Number(arg("--seconds"));
  const stream = simulateStream(7).filter((m) => !m.event);
  const msgs: ChatMessage[] = [];
  for (let k = 0; msgs.length < 1000; k++) {
    const ch = `ch${k % 997}`;
    if (shardFor(ch, n) !== shard) continue;
    const m: ChatMessage = stream[msgs.length % stream.length];
    msgs.push({ text: m.text, userId: m.userId, channelId: ch, timestamp: m.timestamp });
  }
  const body = new Uint8Array(encodeTsv(msgs, msgs[0].timestamp));
  let sent = 0;
  const t0 = performance.now();
  const end = t0 + seconds * 1000;
  await Promise.all(
    [0, 1].map(async () => {
      while (performance.now() < end) {
        await (await fetch(`http://127.0.0.1:${port}/v1/tsv`, { method: "POST", body })).arrayBuffer();
        sent += 1000;
      }
    }),
  );
  process.send!({ sent, ms: performance.now() - t0 });
  process.exit(0);
}

const SECONDS = Number(arg("--seconds") ?? 3);
const cores = availableParallelism();
const self = fileURLToPath(import.meta.url);

async function run(n: number): Promise<number> {
  const port = 20000 + (process.pid % 300) * 10;
  const sup = spawn(process.execPath, ["dist/src/cli.js", "serve", "--shards", String(n), "--port", String(port)], { stdio: "ignore" });
  try {
    for (let t = 0; ; t++) {
      const ok = await Promise.all(Array.from({ length: n }, (_, s) => fetch(`http://127.0.0.1:${port + s}/healthz`).then((r) => r.ok, () => false)));
      if (ok.every(Boolean)) break;
      if (t > 200) throw new Error("shards did not start");
      await new Promise((r) => setTimeout(r, 50));
    }
    const reports = await Promise.all(
      Array.from({ length: n }, (_, s) =>
        new Promise<{ sent: number; ms: number }>((resolve) => {
          const c = fork(self, ["--load", "--port", String(port + s), "--shard", String(s), "--n", String(n), "--seconds", String(SECONDS)]);
          c.on("message", (m) => resolve(m as { sent: number; ms: number }));
        }),
      ),
    );
    return reports.reduce((a, r) => a + (r.sent / r.ms) * 1000, 0);
  } finally {
    sup.kill();
    await new Promise((r) => setTimeout(r, 300));
  }
}

console.log(`shard scaling on ${cores} logical cores: TSV, 1000 msgs/request, 2 in flight per shard, one load process per shard\n`);
console.log("| shards | msgs/s | vs 1 shard |\n|---|---|---|");
let one = 0;
for (const n of [1, 2, 4, 8].filter((x) => x * 2 <= cores)) {
  const r = await run(n);
  if (n === 1) one = r;
  console.log(`| ${n} | ${Math.round(r).toLocaleString()} | ${(r / one).toFixed(2)}x |`);
}
