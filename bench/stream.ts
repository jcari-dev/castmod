/**
 * Stream throughput: one persistent connection to `castmod serve --stream-port`, server in its own
 * process. Pipelined: the client keeps writing (respecting backpressure) and counts responses.
 *   node dist/bench/stream.js [--messages 1000000]
 */
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { encodeTsv } from "../src/wire.js";
import { simulateStream } from "../tools/simulate.js";

const i = process.argv.indexOf("--messages");
const TOTAL = i === -1 ? 1_000_000 : Number(process.argv[i + 1]);
const stream = simulateStream(7).filter((m) => !m.event).slice(0, 1000);
const httpPort = 21000 + (process.pid % 400) * 2;
const port = httpPort + 1;

const child = spawn(process.execPath, ["dist/src/cli.js", "serve", "--port", String(httpPort), "--stream-port", String(port)], { stdio: ["ignore", "ignore", "pipe"] });
await new Promise<void>((resolve) => child.stderr!.on("data", (d: Buffer) => d.toString().includes("stream_listening") && resolve()));

async function run(mode: "tsv" | "ndjson"): Promise<number> {
  const base = stream[0].timestamp!;
  const chunk =
    mode === "tsv"
      ? encodeTsv(stream.map((m) => ({ text: m.text, userId: m.userId, channelId: m.channelId, timestamp: m.timestamp })), base).subarray(String(base).length + 1)
      : Buffer.from(stream.map((m) => JSON.stringify({ text: m.text, user_id: m.userId, channel_id: m.channelId, timestamp: m.timestamp })).join("\n") + "\n");
  return new Promise((resolve) => {
    const s = connect(port, "127.0.0.1");
    let answered = 0;
    let sent = 0;
    const t0 = performance.now();
    s.on("data", (d: Buffer) => {
      if (mode === "ndjson") {
        for (let k = 0; k < d.length; k++) if (d[k] === 10) answered++;
      } else {
        // TSV: 'a' bytes plus one "\n"-terminated line per non-allow verdict.
        let k = 0;
        while (k < d.length) {
          const c = d[k];
          if (c === 97) (answered++, k++);
          else if (c === 101 || c === 98) {
            answered++;
            const nl = d.indexOf(10, k);
            k = nl === -1 ? d.length : nl + 1; // (lines never split in practice for this measurement)
          } else k++;
        }
      }
      if (answered >= TOTAL) {
        const ms = performance.now() - t0;
        s.destroy();
        resolve((TOTAL / ms) * 1000);
      }
    });
    const pump = () => {
      while (sent < TOTAL) {
        sent += 1000;
        if (!s.write(chunk)) return void s.once("drain", pump);
      }
    };
    s.write(mode === "tsv" ? `cast1 tsv\n${base}\n` : "");
    pump();
  });
}

console.log(`stream throughput, one connection, ${TOTAL.toLocaleString()} messages, server in its own process`);
for (const mode of ["ndjson", "tsv"] as const) console.log(`${mode.padEnd(7)} ${Math.round(await run(mode)).toLocaleString()} msgs/s`);
child.kill();
