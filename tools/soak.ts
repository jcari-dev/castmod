/**
 * Soak test: hours of synthetic traffic through one engine, checking that memory stays flat
 * and latency doesn't drift: evidence that memory stays flat on a cheap box.
 *
 *   node --expose-gc dist/tools/soak.js [--minutes 10] [--out reports] [--preset tiny] [--pin CPU]
 *
 * --pin pins the whole process (JIT and GC threads included) to one logical CPU: a 1-vCPU box.
 * Heap limits are node flags, e.g. --max-old-space-size=64 --max-semi-space-size=1 for tiny.
 *
 * Traffic is deliberately hostile to bounded state: millions of distinct users and tens of
 * thousands of channels (far beyond maxTrackedKeys), a long tail of never-repeated texts
 * (cache churn), plus the labelled corpus. Writes reports/soak.md (or soak-<preset>.md) and .json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { defaultRules } from "../src/defaults.js";
import { presets } from "../src/presets.js";
import { Cast } from "../src/engine.js";
import { pinSelf } from "../bench/env.js";
import type { ChatMessage } from "../src/types.js";
import { generateCorpus } from "./corpus.js";
import { Rng } from "./rng.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

export interface SoakSample {
  elapsedS: number;
  messages: number;
  msgsPerSec: number;
  heapMB: number;
  rssMB: number;
  p50ns: number;
  p99ns: number;
  maxns: number;
  trackedUsers: number;
}

export function soak(minutes: number, onSample?: (s: SoakSample) => void, preset: keyof typeof presets = "standard"): { samples: SoakSample[]; verdicts: Record<string, number> } {
  const gc = (globalThis as { gc?: () => void }).gc;
  const cast = new Cast({ ...presets[preset], rules: defaultRules });
  const corpus = generateCorpus(1337).map((s) => s.text);
  const r = new Rng(2026);
  const words = corpus.join(" ").split(/\s+/).filter(Boolean);
  const msg: ChatMessage = { text: "", userId: "", channelId: "", timestamp: 0 };
  const verdicts: Record<string, number> = { allow: 0, escalate: 0, block: 0 };
  const samples: SoakSample[] = [];

  const SAMPLE_EVERY_MS = Math.max(1000, (minutes * 60_000) / 120);
  const lat = new Float64Array(200_000);
  const hr = process.hrtime.bigint;
  let now = Date.UTC(2026, 0, 1);
  let total = 0;
  const start = performance.now();
  let windowStart = start;
  let windowMsgs = 0;
  let li = 0;

  while (performance.now() - start < minutes * 60_000) {
    // A batch between clock checks keeps timer overhead out of the loop.
    for (let k = 0; k < 4096; k++) {
      const roll = r.next();
      if (roll < 0.7) msg.text = corpus[r.int(corpus.length)];
      else if (roll < 0.95) msg.text = `${words[r.int(words.length)]} ${words[r.int(words.length)]} ${r.int(1e9)}`; // never repeats
      else msg.text = words[r.int(words.length)];
      // Zipf-ish users: a hot core of regulars plus an endless stream of new accounts.
      msg.userId = r.chance(0.6) ? `reg${r.int(20_000)}` : `u${total}`;
      msg.channelId = r.chance(0.8) ? `ch${r.int(200)}` : `ch${r.int(50_000)}`;
      now += 1 + r.int(3);
      msg.timestamp = now;
      if ((total & 63) === 0) {
        const a = hr();
        verdicts[cast.verdictOf(msg)]++;
        lat[li++ % lat.length] = Number(hr() - a);
      } else verdicts[cast.verdictOf(msg)]++;
      total++;
    }
    windowMsgs += 4096;
    const t = performance.now();
    if (t - windowStart >= SAMPLE_EVERY_MS) {
      gc?.();
      const mem = process.memoryUsage();
      const n = Math.min(li, lat.length);
      const sorted = lat.slice(0, n).sort();
      const s: SoakSample = {
        elapsedS: Math.round((t - start) / 1000),
        messages: total,
        msgsPerSec: Math.round((windowMsgs / (t - windowStart)) * 1000),
        heapMB: +((mem.heapUsed + mem.arrayBuffers) / 1048576).toFixed(1),
        rssMB: +(mem.rss / 1048576).toFixed(1),
        p50ns: sorted[Math.floor(n * 0.5)] ?? 0,
        p99ns: sorted[Math.floor(n * 0.99)] ?? 0,
        maxns: sorted[n - 1] ?? 0,
        trackedUsers: cast.behavior?.trackedUsers ?? 0,
      };
      samples.push(s);
      onSample?.(s);
      li = 0;
      windowStart = performance.now();
      windowMsgs = 0;
    }
  }
  return { samples, verdicts };
}

/** Least-squares slope of heap MB per hour over the second half of the run (after warm-up). */
function heapSlopePerHour(samples: SoakSample[]): number {
  const s = samples.slice(Math.floor(samples.length / 2));
  if (s.length < 3) return 0;
  const xs = s.map((x) => x.elapsedS / 3600);
  const ys = s.map((x) => x.heapMB);
  const mx = xs.reduce((a, b) => a + b) / xs.length;
  const my = ys.reduce((a, b) => a + b) / ys.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  return den ? num / den : 0;
}

if (process.argv[1]?.endsWith("soak.js")) {
  const minutes = Number(arg("--minutes") ?? 10);
  const out = arg("--out") ?? "reports";
  const preset = (arg("--preset") ?? "standard") as keyof typeof presets;
  const pinned = arg("--pin") !== undefined ? pinSelf([Number(arg("--pin"))]) : undefined;
  if (pinned) console.log(`pinned: ${pinned.pinned ? "CPU " + pinned.cpus.join(",") : pinned.how}`);
  console.log(`soak: ${minutes} min on ${cpus()[0]?.model?.trim()}, node ${process.version}`);
  const { samples, verdicts } = soak(minutes, (s) =>
    console.log(`${String(s.elapsedS).padStart(6)}s ${s.messages.toLocaleString().padStart(14)} msgs ${s.msgsPerSec.toLocaleString().padStart(11)}/s heap ${s.heapMB} MB rss ${s.rssMB} MB p99 ${(s.p99ns / 1000).toFixed(2)}µs users ${s.trackedUsers}`),
    preset,
  );
  const slope = heapSlopePerHour(samples);
  const first = samples[Math.floor(samples.length / 2)];
  const last = samples[samples.length - 1];
  const L = [
    `# Cast soak test`,
    ``,
    `${minutes} minutes, ${last.messages.toLocaleString()} messages, ${cpus()[0]?.model?.trim()}, Node ${process.version}, flags: ${process.execArgv.join(" ") || "none"}. Single thread, preset "${preset}"${pinned?.pinned ? `, pinned to CPU ${pinned.cpus.join(",")}` : ""}.`,
    `Traffic: 70% corpus lines, 25% never-repeated texts, 5% single words; users are 60% from 20k regulars + an endless stream of new accounts; 80% of traffic in 200 channels, the rest spread over 50k.`,
    ``,
    `| | value |`,
    `|---|---|`,
    `| verdicts | allow ${verdicts.allow.toLocaleString()}, escalate ${verdicts.escalate.toLocaleString()}, block ${verdicts.block.toLocaleString()} |`,
    `| heap (JS + typed arrays), 2nd half | ${first.heapMB} → ${last.heapMB} MB |`,
    `| heap slope, 2nd half | ${slope.toFixed(2)} MB/hour |`,
    `| RSS at end | ${last.rssMB} MB |`,
    `| tracked users (cap ${(presets[preset].maxTrackedKeys ?? 100_000).toLocaleString()}) | ${last.trackedUsers.toLocaleString()} |`,
    `| throughput first / last sample | ${samples[0].msgsPerSec.toLocaleString()} / ${last.msgsPerSec.toLocaleString()} msgs/s |`,
    `| p99 first / last sample | ${(samples[0].p99ns / 1000).toFixed(2)} / ${(last.p99ns / 1000).toFixed(2)} µs |`,
    ``,
    `## Samples`,
    ``,
    `| s | messages | msgs/s | heap MB | rss MB | p50 µs | p99 µs | max µs | users |`,
    `|---|---|---|---|---|---|---|---|---|`,
    ...samples.map((s) => `| ${s.elapsedS} | ${s.messages.toLocaleString()} | ${s.msgsPerSec.toLocaleString()} | ${s.heapMB} | ${s.rssMB} | ${(s.p50ns / 1000).toFixed(2)} | ${(s.p99ns / 1000).toFixed(2)} | ${(s.maxns / 1000).toFixed(1)} | ${s.trackedUsers.toLocaleString()} |`),
  ];
  mkdirSync(out, { recursive: true });
  const name = preset === "standard" ? "soak" : `soak-${preset}`;
  writeFileSync(join(out, `${name}.md`), L.join("\n") + "\n");
  writeFileSync(join(out, `${name}.json`), JSON.stringify({ minutes, preset, execArgv: process.execArgv, slopeMBPerHour: slope, verdicts, samples }, null, 2));
  console.log(`\nheap slope (2nd half): ${slope.toFixed(2)} MB/hour -> ${out}/${name}.md`);
}
