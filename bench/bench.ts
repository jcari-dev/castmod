/**
 * Performance suite. Runs anywhere Node 20+ runs; results are tagged with the machine so runs
 * from different boxes can be compared.
 *
 *   npm run bench                 full suite (~1 min)
 *   npm run bench -- --quick      short run for CI / slow machines
 *   npm run bench -- --http       also measure the HTTP batch API end to end
 *
 * Writes reports/bench-latest.{md,json} and appends a line to reports/bench-history.jsonl,
 * then prints the change vs the previous run on the same machine.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, totalmem, arch, platform } from "node:os";
import { join } from "node:path";
import { PerformanceObserver } from "node:perf_hooks";
import type { AddressInfo } from "node:net";
import { Cast, defaultRules, type CastConfig, type ChatMessage, type Rule } from "../src/index.js";
import { generateCorpus } from "../tools/corpus.js";
import { Rng } from "../tools/rng.js";
import { simulateStream } from "../tools/simulate.js";

const QUICK = process.argv.includes("--quick");
const HTTP = process.argv.includes("--http");
const OUT = (() => {
  const i = process.argv.indexOf("--out");
  return i === -1 ? "reports" : process.argv[i + 1];
})();
const MIN_MS = QUICK ? 300 : 1500;
const gc = (globalThis as { gc?: () => void }).gc;

interface Result {
  name: string;
  msgsPerSec: number;
  nsPerMsg: number;
  p50ns?: number;
  p99ns?: number;
  p999ns?: number;
  maxns?: number;
  gcCount?: number;
  gcMs?: number;
  note?: string;
}
const results: Result[] = [];
const extras: Record<string, unknown> = {};

// ---------- GC accounting ----------
let gcCount = 0;
let gcMs = 0;
new PerformanceObserver((list) => {
  for (const e of list.getEntries()) {
    gcCount++;
    gcMs += e.duration;
  }
}).observe({ entryTypes: ["gc"] });

// ---------- harness ----------
/** Throughput: run fn over the pool until MIN_MS elapsed. */
function throughput(name: string, pool: ChatMessage[], run: (m: ChatMessage) => unknown, note?: string, retime = false): Result {
  const n = pool.length;
  for (let i = 0; i < Math.min(n, 20_000); i++) run(pool[i]); // warm-up / JIT
  gc?.();
  const g0 = gcCount, gm0 = gcMs;
  let done = 0;
  let pass = 0;
  const t0 = performance.now();
  let t = t0;
  while (t - t0 < MIN_MS) {
    if (retime) {
      // keep virtual time moving forward across passes for behaviour state
      const shift = ++pass * 3_600_000;
      for (let i = 0; i < n; i++) {
        const m = pool[i];
        m.timestamp = (m as { t0?: number }).t0! + shift;
        run(m);
      }
    } else for (let i = 0; i < n; i++) run(pool[i]);
    done += n;
    t = performance.now();
  }
  const ms = t - t0;
  const r: Result = { name, msgsPerSec: (done / ms) * 1000, nsPerMsg: (ms * 1e6) / done, gcCount: gcCount - g0, gcMs: gcMs - gm0, note };
  results.push(r);
  return r;
}

/** Latency distribution: time each call individually (includes ~30-60ns timer overhead). */
function latency(target: Result, pool: ChatMessage[], run: (m: ChatMessage) => unknown, samples = QUICK ? 50_000 : 300_000): void {
  const lat = new Float64Array(samples);
  const now = process.hrtime.bigint;
  for (let i = 0; i < samples; i++) {
    const m = pool[i % pool.length];
    const a = now();
    run(m);
    lat[i] = Number(now() - a);
  }
  lat.sort();
  const q = (p: number) => lat[Math.min(samples - 1, Math.floor(p * samples))];
  target.p50ns = q(0.5);
  target.p99ns = q(0.99);
  target.p999ns = q(0.999);
  target.maxns = lat[samples - 1];
}

/** JS heap + typed-array backing stores (automata and buffers live outside the JS heap). */
function heapMB(): number {
  gc?.();
  gc?.();
  const m = process.memoryUsage();
  return (m.heapUsed + m.arrayBuffers) / 1048576;
}

// ---------- data ----------
const corpus = generateCorpus(1337, QUICK ? 0.3 : 1);
const clean = corpus.filter((s) => s.category === "clean").map((s) => ({ text: s.text }));
const bad = corpus.filter((s) => s.expect !== "allow").map((s) => ({ text: s.text }));
const stream = simulateStream(7).map((m) => ({ ...m, t0: m.timestamp }));
// Production-like mix: the simulated stream with 3% content violations sprinkled in.
const rng = new Rng(5);
const mix: ChatMessage[] = stream.map((m) => (rng.chance(0.03) ? { ...m, text: rng.pick(bad).text } : m));

const contentOnly = (extra: Partial<CastConfig> = {}): Cast => new Cast({ rules: defaultRules, rate: false, repeat: false, ...extra });

// ---------- scenarios ----------
console.log(`cast bench${QUICK ? " (quick)" : ""}: ${cpus()[0]?.model ?? "unknown cpu"}, node ${process.version}${gc ? "" : " (run with --expose-gc for memory numbers)"}\n`);

{
  const c = contentOnly({ cacheSize: 0 });
  const r = throughput("content: clean chat, no cache", clean, (m) => c.verdictOf(m), "pure scan cost per message");
  latency(r, clean, (m) => c.verdictOf(m));
}
{
  const c = contentOnly({ cacheSize: 0 });
  const r = throughput("content: violations only, no cache", bad, (m) => c.check(m), "every message matches: warm path + reasons");
  latency(r, bad, (m) => c.check(m));
}
{
  const c = new Cast({ rules: defaultRules });
  const r = throughput("production mix: default config, check()", mix, (m) => c.check(m), "stream sim + 3% violations, cache + rate + repeat + raid", true);
  latency(r, mix, (m) => c.check(m));
}
{
  const c = new Cast({ rules: defaultRules });
  throughput("production mix: default config, verdictOf()", mix, (m) => c.verdictOf(m), "fast mode, no result object", true);
}
{
  const c = contentOnly();
  const emotes = clean.filter((m) => m.text.length < 16);
  throughput("cache-hot: short emote/hype lines", emotes, (m) => c.verdictOf(m), "repeated short lines hit the LRU");
}

// Adversarial: max-length junk designed to be slow.
{
  const c = contentOnly({ cacheSize: 0 });
  const r = new Rng(11);
  const noise = (lo: number, hi: number) => Array.from({ length: 2000 }, () => String.fromCodePoint(lo + r.int(hi - lo))).join("");
  const adv: ChatMessage[] = [
    { text: noise(0x20, 0x7f) },
    { text: noise(0x400, 0x4ff) },
    { text: noise(0x300, 0x36f) },
    { text: noise(0x1f300, 0x1f5ff) },
    { text: "a.".repeat(1000) },
    { text: "http://x.com/ ".repeat(140) },
    { text: "ﷺ".repeat(2000) },
    { text: "placeholderbadword ".repeat(100) },
  ];
  const res = throughput("adversarial: 2000-char worst cases", adv, (m) => c.check(m), "unicode noise, emoji walls, combining storms, link spam, NFKD bombs");
  latency(res, adv, (m) => c.check(m), QUICK ? 5_000 : 20_000);
}

// Message length scaling.
{
  const c = contentOnly({ cacheSize: 0 });
  const words = clean.map((m) => m.text).join(" ").split(/\s+/);
  const r = new Rng(3);
  const scale: Record<string, number> = {};
  for (const len of [16, 64, 256, 1024, 2000]) {
    const pool = Array.from({ length: 2000 }, () => {
      let s = "";
      while (s.length < len) s += r.pick(words) + " ";
      return { text: s.slice(0, len) };
    });
    const res = throughput(`length ${len} chars`, pool, (m) => c.verdictOf(m));
    scale[len] = res.nsPerMsg;
    results.pop();
  }
  extras.lengthScalingNsPerMsg = scale;
}

// Rule-count scaling: how big can the rule set get before it matters?
{
  const r = new Rng(9);
  // Random words without adjacent repeats, so they survive the compact form's run collapsing.
  const word = () => {
    let w = "";
    for (let len = 5 + r.int(8); w.length < len; ) {
      const ch = String.fromCharCode(97 + r.int(26));
      if (ch !== w[w.length - 1]) w += ch;
    }
    return w;
  };
  const rows: Record<string, { patterns: number; buildMs: number; heapMB: number | null; nsPerMsg: number }> = {};
  for (const count of QUICK ? [10, 1_000, 10_000] : [10, 100, 1_000, 10_000, 50_000]) {
    const rules: Rule[] = [{ id: "big", kind: "phrase", severity: "block", patterns: Array.from({ length: count }, word), forms: ["normalized", "compact"] }];
    const h0 = gc ? heapMB() : 0;
    const b0 = performance.now();
    const c = new Cast({ rules, rate: false, repeat: false, cacheSize: 0 });
    const buildMs = performance.now() - b0;
    const h1 = gc ? heapMB() : 0;
    const res = throughput(`rules ${count}`, clean, (m) => c.verdictOf(m));
    results.pop();
    rows[count] = { patterns: count * 2, buildMs: +buildMs.toFixed(1), heapMB: gc ? +(h1 - h0).toFixed(1) : null, nsPerMsg: +res.nsPerMsg.toFixed(0) };
  }
  extras.ruleScaling = rows;
}

// Memory per tracked user.
if (gc) {
  const c = new Cast({ rules: defaultRules, maxTrackedKeys: 200_000 });
  const users = QUICK ? 50_000 : 200_000;
  const h0 = heapMB();
  for (let i = 0; i < users; i++) c.verdictOf({ text: "hello there", userId: `user_${i}`, channelId: "c", timestamp: 1e12 + i });
  const h1 = heapMB();
  extras.bytesPerTrackedUser = Math.round(((h1 - h0) * 1048576) / users);
}

// HTTP end to end: the server runs in its own process (as in production); the client sends
// 1000-message batches sequentially and with 4 in flight. JSON (/v1/batch) vs TSV (/v1/tsv).
if (HTTP) {
  const { spawn } = await import("node:child_process");
  const { encodeTsv } = await import("../src/wire.js");
  const port = 18000 + (process.pid % 1000);
  const child = spawn(process.execPath, ["dist/src/cli.js", "serve", "--port", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((resolve) => child.stdout!.on("data", (d: Buffer) => d.toString().includes("listening") && resolve()));
  const sample = mix.slice(0, 1000).map((m) => ({ text: m.text, userId: m.userId, channelId: m.channelId, timestamp: m.timestamp }));
  const jsonBody = JSON.stringify({ messages: sample.map((m) => ({ text: m.text, user_id: m.userId, channel_id: m.channelId, timestamp: m.timestamp })) });
  const tsvBody = new Uint8Array(encodeTsv(sample, sample[0].timestamp));
  const reqs = QUICK ? 40 : 200;
  for (const [name, path, body] of [["JSON /v1/batch", "/v1/batch", jsonBody], ["TSV /v1/tsv", "/v1/tsv", tsvBody]] as const) {
    for (const conc of [1, 4]) {
      for (let i = 0; i < 5; i++) await (await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body })).arrayBuffer(); // warm-up
      const t0 = performance.now();
      let next = 0;
      await Promise.all(Array.from({ length: conc }, async () => {
        while (next++ < reqs) await (await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body })).arrayBuffer();
      }));
      const ms = performance.now() - t0;
      results.push({ name: `HTTP ${name}, 1000 msgs/req, ${conc} in flight`, msgsPerSec: ((reqs * 1000) / ms) * 1000, nsPerMsg: (ms * 1e6) / (reqs * 1000), note: "server in its own process; one server core" });
    }
  }
  child.kill();
}

// ---------- report ----------
const machine = {
  cpu: cpus()[0]?.model?.trim() ?? "unknown",
  cores: cpus().length,
  memGB: +(totalmem() / 1073741824).toFixed(1),
  os: `${platform()}-${arch()}`,
  node: process.version,
};
const prod = results.find((r) => r.name.startsWith("production mix: default config, check()"))!;
const cost = {
  msgsPerSecPerCore: Math.round(prod.msgsPerSec),
  msgsPerDayPerCore: Math.round(prod.msgsPerSec * 86400),
  coresFor10kMsgsPerSec: +(10_000 / prod.msgsPerSec).toFixed(4),
  cpuPercentAt1kMsgsPerSec: +((1000 / prod.msgsPerSec) * 100).toFixed(3),
};
const report = { date: new Date().toISOString(), quick: QUICK, machine, results, extras, cost };

const fmt = (n: number | undefined, d = 0) => (n === undefined ? "-" : n.toLocaleString("en-US", { maximumFractionDigits: d }));
const us = (ns: number | undefined) => (ns === undefined ? "-" : (ns / 1000).toFixed(2));
const L: string[] = [];
L.push(`# Cast benchmark`, ``, `${report.date} on **${machine.cpu}** (${machine.cores} threads, ${machine.memGB} GB, ${machine.os}), Node ${machine.node}${QUICK ? ", quick mode" : ""}. Single thread.`, ``);
L.push(`| scenario | msgs/s | ns/msg | p50 µs | p99 µs | p99.9 µs | max µs | GCs | note |`, `|---|---|---|---|---|---|---|---|---|`);
for (const r of results) L.push(`| ${r.name} | ${fmt(r.msgsPerSec)} | ${fmt(r.nsPerMsg)} | ${us(r.p50ns)} | ${us(r.p99ns)} | ${us(r.p999ns)} | ${us(r.maxns)} | ${r.gcCount ?? "-"} | ${r.note ?? ""} |`);
L.push(``, `### Cost`, ``, `- one core: **${fmt(cost.msgsPerSecPerCore)} msgs/s**, ${fmt(cost.msgsPerDayPerCore)} msgs/day`, `- 10k msgs/s needs **${cost.coresFor10kMsgsPerSec} cores**`, `- 1k msgs/s uses **${cost.cpuPercentAt1kMsgsPerSec}%** of one core`);
L.push(``, `### Message length scaling (ns/msg)`, ``, "```", JSON.stringify(extras.lengthScalingNsPerMsg, (_, v) => (typeof v === "number" ? Math.round(v) : v)), "```");
L.push(``, `### Rule count scaling`, ``, `| phrases | AC patterns | build ms | heap MB | ns/msg |`, `|---|---|---|---|---|`);
for (const [k, v] of Object.entries(extras.ruleScaling as Record<string, { patterns: number; buildMs: number; heapMB: number | null; nsPerMsg: number }>)) L.push(`| ${k} | ${v.patterns} | ${v.buildMs} | ${v.heapMB ?? "-"} | ${v.nsPerMsg} |`);
if (extras.bytesPerTrackedUser !== undefined) L.push(``, `Memory per tracked user (rate + repeat state): **~${extras.bytesPerTrackedUser} bytes**`);

// Compare with the previous run on the same machine.
mkdirSync(OUT, { recursive: true });
const hist = join(OUT, "bench-history.jsonl");
const key = `${machine.cpu}|${machine.cores}|${machine.os}|${QUICK}`;
let prev: typeof report | undefined;
if (existsSync(hist)) {
  for (const line of readFileSync(hist, "utf8").split("\n")) {
    if (!line) continue;
    const r = JSON.parse(line) as typeof report;
    if (`${r.machine.cpu}|${r.machine.cores}|${r.machine.os}|${r.quick}` === key) prev = r;
  }
}
if (prev) {
  L.push(``, `### vs previous run on this machine (${prev.date})`, ``, `| scenario | before ns/msg | now ns/msg | change |`, `|---|---|---|---|`);
  for (const r of results) {
    const p = prev.results.find((x) => x.name === r.name);
    if (p) L.push(`| ${r.name} | ${fmt(p.nsPerMsg)} | ${fmt(r.nsPerMsg)} | ${(((r.nsPerMsg - p.nsPerMsg) / p.nsPerMsg) * 100).toFixed(1)}% |`);
  }
}
const md = L.join("\n") + "\n";
writeFileSync(join(OUT, "bench-latest.md"), md);
writeFileSync(join(OUT, "bench-latest.json"), JSON.stringify(report, null, 2));
appendFileSync(hist, JSON.stringify(report) + "\n");
console.log(md);
