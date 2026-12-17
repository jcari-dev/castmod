/**
 * Performance suite. Runs anywhere Node 20+ runs; results are tagged with the machine so runs
 * from different boxes can be compared.
 *
 *   npm run bench                 full suite (~1.5 min)
 *   npm run bench -- --quick      short run for CI / slow machines
 *   npm run bench -- --http       also measure the HTTP batch API end to end
 *
 * Rigor (see docs/PERFORMANCE.md, "Methodology"):
 *   --runs N        trials per scenario (default 9, quick 5); the reported value is the median
 *                   trial, with a distribution-free confidence interval and the spread (MAD/median)
 *   --pin CPU|none  pin the whole process to one logical CPU (default 2) and raise its priority
 *   --max-load F    a trial is "noisy" when other processes used more than F of the machine
 *                   (default 0.10); noisy trials are flagged and the run is marked noisy
 *   --strict        refuse to run (exit 3) if the machine is still busy after --wait S (60 s)
 *   --no-history    don't append to reports/bench-history.jsonl
 *   --only REGEX    run only the scenarios whose name matches
 *   --preset NAME   tiny | standard | heavy (src/presets.ts) for the content and production scenarios
 *
 * Writes reports/bench-latest.{md,json} and appends a line (with every trial) to
 * reports/bench-history.jsonl; `node dist/bench/gate.js` compares it against a baseline.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, totalmem, arch, platform } from "node:os";
import { join } from "node:path";
import { GCProfiler } from "node:v8";
import { argValue, defaultPinCpu, loadBetween, pinSelf, raisePriority, snap, waitForQuiet } from "./env.js";
import { changepoints, mannKendall, summarize, type Summary } from "./stats.js";
import { Cast, defaultRules, presets, type CastConfig, type ChatMessage, type Rule } from "../src/index.js";
import { generateCorpus } from "../tools/corpus.js";
import { Rng } from "../tools/rng.js";
import { simulateStream } from "../tools/simulate.js";

const QUICK = process.argv.includes("--quick");
const HTTP = process.argv.includes("--http");
const OUT = argValue("--out") ?? "reports";
const TRIAL_MS = QUICK ? 80 : 200;
const RUNS = Number(argValue("--runs") ?? (QUICK ? 5 : 9));
const MAX_LOAD = Number(argValue("--max-load") ?? 0.1);
const STRICT = process.argv.includes("--strict");
// --preset tiny|standard|heavy: apply a config preset to the content and production scenarios.
const PRESET_NAME = (argValue("--preset") ?? "standard") as keyof typeof presets;
const PRESET = presets[PRESET_NAME];
const ONLY = argValue("--only") ? new RegExp(argValue("--only")!) : null;
const gc = (globalThis as { gc?: () => void }).gc;
const WARM_MAX = QUICK ? 60 : 150;
let sink = 0;
/** Fold a result (verdict string or CheckResult) into a number. */
function digestOf(v: unknown): number {
  if (typeof v === "string") return v.charCodeAt(0);
  const r = v as { score?: number; features?: number };
  return ((r.score ?? 0) * 131 + (r.features ?? 0)) | 0;
}

// ---------- environment: pin, prioritise, check the machine is quiet ----------
const pinArg = argValue("--pin") ?? String(defaultPinCpu());
const pin = pinArg === "none" ? { pinned: false, cpus: [] as number[], how: "disabled (--pin none)" } : pinSelf(pinArg.split(",").map(Number));
const priority = raisePriority();
const quiet = waitForQuiet(MAX_LOAD, STRICT ? Number(argValue("--wait") ?? 60) : 0, pin.cpus);
if (STRICT && !quiet.quiet) {
  console.error(`refusing to benchmark: other processes use ${(quiet.load.others * 100).toFixed(0)}% of the machine (limit ${(MAX_LOAD * 100).toFixed(0)}%). Results would not be comparable.`);
  process.exit(3);
}
// --procs N: run the suite in N fresh processes, one after another, and combine them. Needed for
// comparisons ACROSS runs: an A/A experiment (bench/ab.ts) showed the same code landing 5-15%
// apart in different processes (heap layout, JIT timing), far more than the spread of trials
// inside one process. Per-process medians are the unit the regression gate tests.
const PROCS = Math.max(1, Number(argValue("--procs") ?? 1));
const env = { pinned: pin.pinned, cpus: pin.cpus, pinHow: pin.how, priority, startLoad: +quiet.load.others.toFixed(3), maxLoad: MAX_LOAD, runs: RUNS, trialMs: TRIAL_MS, procs: PROCS, preset: PRESET_NAME, execArgv: process.execArgv.join(" ") };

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
  /** ns/msg of every trial, in run order. */
  trials?: number[];
  stats?: Summary;
  /** Highest share of the machine used by other processes during any trial. */
  loadMax?: number;
  /** Some trial ran on a busy machine, or the trials disagree by more than 5% (MAD/median). */
  noisy?: boolean;
  /** With --procs N: the median trial of each process (the gate's unit of replication). */
  procMedians?: number[];
  /** Warm-up: 10 ms batches run, and the batch index where steady state began (last changepoint). */
  warmup?: { batches: number; steadyFrom: number; steady: boolean };
  /** Mann-Kendall test on the trials: p < 0.01 means they drift (no steady state); flagged noisy. */
  trendP?: number;
  /** Checksum of the results of the first pass (fresh engine, deterministic): equal across runs and processes. */
  checksum?: number;
}
const results: Result[] = [];
let extras: Record<string, unknown> = {};

if (PROCS > 1) {
  // Parent: run each process with the same flags, collect its JSON report, then combine.
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const children: { results: Result[]; extras: Record<string, unknown> }[] = [];
  const passthrough = process.argv.slice(2).filter((a, i, all) => a !== "--procs" && all[i - 1] !== "--procs" && a !== "--out" && all[i - 1] !== "--out" && a !== "--http");
  for (let p = 0; p < PROCS; p++) {
    const dir = mkdtempSync(join(tmpdir(), "cast-bench-"));
    const r = spawnSync(process.execPath, [...process.execArgv, process.argv[1], ...passthrough, "--procs", "1", "--no-history", "--out", dir], { stdio: ["ignore", "ignore", "inherit"] });
    if (r.status !== 0) process.exit(r.status ?? 1);
    children.push(JSON.parse(readFileSync(join(dir, "bench-latest.json"), "utf8")));
    console.log(`process ${p + 1}/${PROCS} done`);
  }
  for (const first of children[0].results) {
    const same = children.map((c) => c.results.find((x) => x.name === first.name)!).filter(Boolean);
    const procMedians = same.map((x) => x.nsPerMsg);
    const st = summarize(procMedians);
    const med = (k: "p50ns" | "p99ns" | "p999ns" | "maxns") => (same[0][k] === undefined ? undefined : summarize(same.map((x) => x[k]!)).median);
    results.push({
      name: first.name, msgsPerSec: 1e9 / st.median, nsPerMsg: st.median, note: first.note,
      p50ns: med("p50ns"), p99ns: med("p99ns"), p999ns: med("p999ns"), maxns: Math.max(...same.map((x) => x.maxns ?? 0)) || undefined,
      gcCount: same.reduce((s, x) => s + (x.gcCount ?? 0), 0), gcMs: +same.reduce((s, x) => s + (x.gcMs ?? 0), 0).toFixed(1),
      trials: same.flatMap((x) => x.trials ?? []), stats: st, procMedians: procMedians.map((x) => +x.toFixed(2)),
      loadMax: Math.max(...same.map((x) => x.loadMax ?? 0)), noisy: same.some((x) => x.noisy) || st.rsd > 0.05,
      warmup: same[0].warmup, trendP: Math.min(...same.map((x) => x.trendP ?? 1)), checksum: same[0].checksum,
    });
    // Determinism check across processes: the first pass on a fresh engine must give identical results.
    if (same.some((x) => x.checksum !== same[0].checksum)) {
      console.error(`checksum mismatch across processes for "${first.name}": ${same.map((x) => x.checksum).join(", ")}`);
      process.exit(4);
    }
  }
  extras = children[0].extras;
}
const PARENT = PROCS > 1;

// ---------- GC accounting ----------
// v8.GCProfiler reports synchronously. (This suite used a PerformanceObserver before, whose
// entries are delivered asynchronously, i.e. after the synchronous trials had already been
// summed: every scenario reported 0 GCs.)
function withGc<T>(fn: () => T): { value: T; gcCount: number; gcMs: number } {
  const p = new GCProfiler();
  p.start();
  const value = fn();
  const stats = p.stop()?.statistics ?? [];
  return { value, gcCount: stats.length, gcMs: stats.reduce((s, e) => s + e.cost, 0) / 1000 };
}

// ---------- harness ----------
/**
 * Throughput: warm up, then `runs` timed trials of ~TRIAL_MS each. The reported value is the
 * median trial (robust to the odd trial a context switch or GC landed in); every trial is kept
 * so a later run can be compared with a rank test (bench/gate.ts).
 */
function throughput(name: string, pool: ChatMessage[], run: (m: ChatMessage) => unknown, note?: string, retime = false, runs = RUNS): Result {
  const n = pool.length;
  let pass = 0;
  const onePass = () => {
    // Every result is folded into `sink`, so the JIT can't drop the call as dead code (Costa et
    // al., IEEE TSE 2021, https://doi.org/10.1109/TSE.2019.2925345).
    if (retime) {
      // keep virtual time moving forward across passes for behaviour state
      const shift = ++pass * 3_600_000;
      for (let i = 0; i < n; i++) {
        const m = pool[i];
        m.timestamp = (m as { t0?: number }).t0! + shift;
        sink = (sink * 31 + digestOf(run(m))) | 0;
      }
    } else for (let i = 0; i < n; i++) sink = (sink * 31 + digestOf(run(pool[i]))) | 0;
  };
  sink = 0;
  onePass();
  const checksum = sink;
  // Warm-up until steady state: 10 ms batches; stop once the last changepoint of the (log)
  // per-message time series is at least 10 batches back (at least 20 batches, at most WARM_MAX).
  const batchNs: number[] = [];
  let steadyFrom = 0, steady = false;
  while (batchNs.length < WARM_MAX) {
    const t0 = performance.now();
    let done = 0;
    while (performance.now() - t0 < 10) {
      onePass();
      done += n;
    }
    batchNs.push(((performance.now() - t0) * 1e6) / done);
    if (batchNs.length >= 20 && batchNs.length % 5 === 0) {
      const cps = changepoints(batchNs.map(Math.log));
      steadyFrom = cps.length ? cps[cps.length - 1] : 0;
      if (batchNs.length - steadyFrom >= 10) {
        steady = true;
        break;
      }
    }
  }
  gc?.();
  const trials: number[] = [];
  let loadMax = 0;
  const g = withGc(() => {
  for (let k = 0; k < runs; k++) {
    const s0 = snap();
    let done = 0;
    const t0 = performance.now();
    let t = t0;
    while (t - t0 < TRIAL_MS) {
      onePass();
      done += n;
      t = performance.now();
    }
    trials.push(((t - t0) * 1e6) / done);
    const load = loadBetween(s0, snap(), pin.cpus);
    if (load.others > loadMax) loadMax = load.others;
  }
  });
  const st = summarize(trials);
  const trendP = mannKendall(trials).p;
  const r: Result = {
    name, msgsPerSec: 1e9 / st.median, nsPerMsg: st.median, gcCount: g.gcCount, gcMs: +g.gcMs.toFixed(1), note,
    trials: trials.map((x) => +x.toFixed(2)), stats: st, loadMax: +loadMax.toFixed(3),
    noisy: loadMax > MAX_LOAD || st.rsd > 0.05 || trendP < 0.01 || !steady,
    warmup: { batches: batchNs.length, steadyFrom, steady }, trendP: +trendP.toPrecision(3), checksum,
  };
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

const want = (name: string) => !PARENT && (ONLY === null || ONLY.test(name));

// ---------- data ----------
const corpus = generateCorpus(1337, QUICK ? 0.3 : 1);
const clean = corpus.filter((s) => s.category === "clean").map((s) => ({ text: s.text }));
const bad = corpus.filter((s) => s.expect !== "allow").map((s) => ({ text: s.text }));
const stream = simulateStream(7).map((m) => ({ ...m, t0: m.timestamp }));
// Production-like mix: the simulated stream with 3% content violations sprinkled in.
const rng = new Rng(5);
const mix: ChatMessage[] = stream.map((m) => (rng.chance(0.03) ? { ...m, text: rng.pick(bad).text } : m));

const contentOnly = (extra: Partial<CastConfig> = {}): Cast => new Cast({ ...PRESET, rules: defaultRules, rate: false, repeat: false, ...extra });

// ---------- scenarios ----------
console.log(`castmod bench${QUICK ? " (quick)" : ""}: ${cpus()[0]?.model ?? "unknown cpu"}, node ${process.version}${gc ? "" : " (run with --expose-gc for memory numbers)"}`);
console.log(`pinned: ${pin.pinned ? `CPU ${pin.cpus.join(",")} (${pin.how})` : pin.how}, priority ${priority}, other load at start ${(quiet.load.others * 100).toFixed(1)}%, ${RUNS} trials x ${TRIAL_MS} ms per scenario\n`);

if (want("content: clean chat, no cache")) {
  const c = contentOnly({ cacheSize: 0 });
  const r = throughput("content: clean chat, no cache", clean, (m) => c.verdictOf(m), "pure scan cost per message");
  latency(r, clean, (m) => c.verdictOf(m));
}
if (want("content: violations only, no cache")) {
  const c = contentOnly({ cacheSize: 0 });
  const r = throughput("content: violations only, no cache", bad, (m) => c.check(m), "every message matches: warm path + reasons");
  latency(r, bad, (m) => c.check(m));
}
if (want("production mix: default config, check()")) {
  const c = new Cast({ ...PRESET, rules: defaultRules });
  const r = throughput("production mix: default config, check()", mix, (m) => c.check(m), "stream sim + 3% violations, cache + rate + repeat + raid", true);
  latency(r, mix, (m) => c.check(m));
}
if (want("production mix: default config, verdictOf()")) {
  const c = new Cast({ ...PRESET, rules: defaultRules });
  throughput("production mix: default config, verdictOf()", mix, (m) => c.verdictOf(m), "fast mode, no result object", true);
}
if (want("cache-hot: short emote/hype lines")) {
  const c = contentOnly();
  const emotes = clean.filter((m) => m.text.length < 16);
  throughput("cache-hot: short emote/hype lines", emotes, (m) => c.verdictOf(m), "repeated short lines hit the LRU");
}

// Adversarial: max-length junk designed to be slow.
if (want("adversarial: 2000-char worst cases")) {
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
if (want("length")) {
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
    const res = throughput(`length ${len} chars`, pool, (m) => c.verdictOf(m), undefined, false, 3);
    scale[len] = res.nsPerMsg;
    results.pop();
  }
  extras.lengthScalingNsPerMsg = scale;
}

// Rule-count scaling: how big can the rule set get before it matters?
if (want("rules")) {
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
    const res = throughput(`rules ${count}`, clean, (m) => c.verdictOf(m), undefined, false, 3);
    results.pop();
    rows[count] = { patterns: count * 2, buildMs: +buildMs.toFixed(1), heapMB: gc ? +(h1 - h0).toFixed(1) : null, nsPerMsg: +res.nsPerMsg.toFixed(0) };
  }
  extras.ruleScaling = rows;
}

// Memory per tracked user.
if (gc && want("memory")) {
  const c = new Cast({ rules: defaultRules, maxTrackedKeys: 200_000 });
  const users = QUICK ? 50_000 : 200_000;
  const h0 = heapMB();
  for (let i = 0; i < users; i++) c.verdictOf({ text: "hello there", userId: `user_${i}`, channelId: "c", timestamp: 1e12 + i });
  const h1 = heapMB();
  extras.bytesPerTrackedUser = Math.round(((h1 - h0) * 1048576) / users);
}

// HTTP end to end: the server runs in its own process (as in production); the client sends
// 1000-message batches sequentially and with 4 in flight. JSON (/v1/batch) vs TSV (/v1/tsv).
if (HTTP && !PARENT) {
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
  pinned: pin.pinned,
};
const prod = results.find((r) => r.name.startsWith("production mix: default config, check()"));
const cost = prod && {
  msgsPerSecPerCore: Math.round(prod.msgsPerSec),
  msgsPerDayPerCore: Math.round(prod.msgsPerSec * 86400),
  coresFor10kMsgsPerSec: +(10_000 / prod.msgsPerSec).toFixed(4),
  cpuPercentAt1kMsgsPerSec: +((1000 / prod.msgsPerSec) * 100).toFixed(3),
};
const noisy = results.some((r) => r.noisy);
const report = { date: new Date().toISOString(), quick: QUICK, machine, env, noisy, results, extras, cost };

const fmt = (n: number | undefined, d = 0) => (n === undefined ? "-" : n.toLocaleString("en-US", { maximumFractionDigits: d }));
const us = (ns: number | undefined) => (ns === undefined ? "-" : (ns / 1000).toFixed(2));
const L: string[] = [];
L.push(`# Cast benchmark`, ``, `${report.date} on **${machine.cpu}** (${machine.cores} threads, ${machine.memGB} GB, ${machine.os}), Node ${machine.node}${QUICK ? ", quick mode" : ""}. Single thread, ${pin.pinned ? `pinned to CPU ${pin.cpus.join(",")}` : `not pinned (${pin.how})`}, priority ${priority}.`, ``);
L.push(`Each scenario: ${RUNS} trials of ~${TRIAL_MS} ms after warm-up${PARENT ? `, in each of ${PROCS} separate processes; msgs/s and ns/msg are the **median of the per-process medians**, and CI and spread are across processes` : `. msgs/s and ns/msg are the **median trial**`}; "95% CI" is the distribution-free interval for the median (order statistics); "spread" is MAD/median; "load" is the highest share of the machine other processes used during a trial. Other load at start: ${(quiet.load.others * 100).toFixed(1)}%.${noisy ? " **Noisy run: some trials ran on a busy machine or disagreed by more than 5% (marked ⚠). Don't use it as a baseline.**" : ""}`, ``);
L.push(`| scenario | msgs/s | ns/msg | 95% CI ns | spread | load | warm-up | p50 µs | p99 µs | p99.9 µs | max µs | GCs (ms) | note |`, `|---|---|---|---|---|---|---|---|---|---|---|---|---|`);
for (const r of results) {
  const ci = r.stats ? `${fmt(r.stats.ciLo)}–${fmt(r.stats.ciHi)}` : "-";
  const sp = r.stats ? `${(r.stats.rsd * 100).toFixed(1)}%` : "-";
  const ld = r.loadMax !== undefined ? `${(r.loadMax * 100).toFixed(0)}%${r.noisy ? " ⚠" : ""}` : "-";
  const wu = r.warmup ? `${r.warmup.batches * 10} ms${r.warmup.steady ? "" : " (no steady state)"}${(r.trendP ?? 1) < 0.01 ? ", trend" : ""}` : "-";
  L.push(`| ${r.name} | ${fmt(r.msgsPerSec)} | ${fmt(r.nsPerMsg)} | ${ci} | ${sp} | ${ld} | ${wu} | ${us(r.p50ns)} | ${us(r.p99ns)} | ${us(r.p999ns)} | ${us(r.maxns)} | ${r.gcCount ?? "-"}${r.gcMs !== undefined ? ` (${r.gcMs})` : ""} | ${r.note ?? ""} |`);
}
if (cost) L.push(``, `### Cost`, ``, `- one core: **${fmt(cost.msgsPerSecPerCore)} msgs/s**, ${fmt(cost.msgsPerDayPerCore)} msgs/day`, `- 10k msgs/s needs **${cost.coresFor10kMsgsPerSec} cores**`, `- 1k msgs/s uses **${cost.cpuPercentAt1kMsgsPerSec}%** of one core`);
if (extras.lengthScalingNsPerMsg) L.push(``, `### Message length scaling (ns/msg)`, ``, "```", JSON.stringify(extras.lengthScalingNsPerMsg, (_, v) => (typeof v === "number" ? Math.round(v) : v)), "```");
if (extras.ruleScaling) {
  L.push(``, `### Rule count scaling`, ``, `| phrases | AC patterns | build ms | heap MB | ns/msg |`, `|---|---|---|---|---|`);
  for (const [k, v] of Object.entries(extras.ruleScaling as Record<string, { patterns: number; buildMs: number; heapMB: number | null; nsPerMsg: number }>)) L.push(`| ${k} | ${v.patterns} | ${v.buildMs} | ${v.heapMB ?? "-"} | ${v.nsPerMsg} |`);
}
if (extras.bytesPerTrackedUser !== undefined) L.push(``, `Memory per tracked user (rate + repeat state): **~${extras.bytesPerTrackedUser} bytes**`);

// Compare with the previous run on the same machine (and the same pinning).
mkdirSync(OUT, { recursive: true });
const hist = join(OUT, "bench-history.jsonl");
const key = `${machine.cpu}|${machine.cores}|${machine.os}|${QUICK}|${machine.pinned}|${PRESET_NAME}|${env.execArgv}`;
let prev: typeof report | undefined;
if (existsSync(hist)) {
  for (const line of readFileSync(hist, "utf8").split("\n")) {
    if (!line) continue;
    const r = JSON.parse(line) as typeof report;
    if (`${r.machine.cpu}|${r.machine.cores}|${r.machine.os}|${r.quick}|${r.machine.pinned ?? false}|${r.env?.preset ?? "standard"}|${r.env?.execArgv ?? "--expose-gc"}` === key) prev = r;
  }
}
if (prev) {
  L.push(``, `### vs previous run on this machine (${prev.date})`, ``, `Median to median, for orientation only; \`node dist/bench/gate.js\` decides whether a change is real.`, ``, `| scenario | before ns/msg | now ns/msg | change |`, `|---|---|---|---|`);
  for (const r of results) {
    const p = prev.results.find((x) => x.name === r.name);
    if (p) L.push(`| ${r.name} | ${fmt(p.nsPerMsg)} | ${fmt(r.nsPerMsg)} | ${(((r.nsPerMsg - p.nsPerMsg) / p.nsPerMsg) * 100).toFixed(1)}% |`);
  }
}
const md = L.join("\n") + "\n";
writeFileSync(join(OUT, "bench-latest.md"), md);
writeFileSync(join(OUT, "bench-latest.json"), JSON.stringify(report, null, 2));
if (!process.argv.includes("--no-history")) appendFileSync(hist, JSON.stringify(report) + "\n");
console.log(md);
if (sink === 42) console.log(""); // keeps `sink` observable
