/**
 * Ablation study: for each non-trivial mechanism, build a copy of castmod with ONLY that mechanism
 * switched off and measure what it costs to be without it. One command reproduces the table:
 *
 *   npm run build && node dist/bench/ablate.js [--only name] [--procs 6] [--out reports/ablations.md]
 *
 * Each ablation is a set of exact text patches applied to a copy of dist/ (every patch must match
 * exactly once, or the run stops: the ablation can't silently test the wrong thing). Speed is
 * compared with bench/ab.ts (interleaved, counterbalanced, several processes): A = ablated build,
 * B = full build, so B/A < 1 means the mechanism makes castmod faster. Mechanisms whose purpose is
 * not speed report their own metric (state retention, GCs, memory).
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { argValue } from "./env.js";

interface Ablation {
  name: string;
  mechanism: string;
  patches: { file: string; from: string; to: string }[];
  workloads?: string;
  /** Extra metric, computed by importing both builds. */
  metric?: (dir: string) => Promise<string>;
}

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Hostile churn with regulars: share of a regular's messages that still find its state. */
async function retention(dir: string): Promise<string> {
  const { Cast } = (await import(pathToFileURL(join(dir, "src/index.js")).href)) as typeof import("../src/index.js");
  // burst 1, no refill: a tracked regular's 2nd+ message is rate-limited; an evicted (forgotten)
  // regular comes back with a fresh bucket and is allowed. So "blocked" = "state retained".
  const c = new Cast({ rules: [], repeat: false, maxTrackedKeys: 10_000, rate: { burst: 1, perSecond: 0.000001, score: 40, cooldownMs: 0 } });
  let t = 1e12, kept = 0, seen = 0;
  for (let i = 0; i < 300_000; i++) {
    c.verdictOf({ text: "x", userId: `bot${i}`, timestamp: (t += 1) }); // one-shot accounts
    if (i % 25 === 0) {
      const v = c.verdictOf({ text: "y", userId: `reg${(i / 25) % 200}`, timestamp: (t += 1) }); // 200 regulars, each back every 5,000 messages
      if (i >= 25 * 200) {
        seen++;
        if (v === "block") kept++;
      }
    }
  }
  return `regulars' state retained under a 300k one-shot-account flood: ${((kept / seen) * 100).toFixed(1)}% (${kept}/${seen})`;
}

/** Content rescans per pass of the stream sim once warm (cache misses that recur forever). */
async function rescans(dir: string): Promise<string> {
  const { workload, makePass } = (await import(pathToFileURL(join(dist, "bench/profile.js")).href)) as typeof import("./profile.js");
  const mod = (await import(pathToFileURL(join(dir, "src/index.js")).href)) as typeof import("../src/index.js");
  const w = workload("mixv", mod);
  const pass = makePass(w);
  for (let i = 0; i < 20; i++) pass();
  const c = w.cast as unknown as { stats: { contentScans: number } };
  const s0 = c.stats.contentScans;
  pass();
  return `${c.stats.contentScans - s0} content rescans per pass of ${w.pool.length.toLocaleString()} messages once warm`;
}

/** GCs over 10M verdictOf() on the production mix (test/perf-gc.test.ts scenario). */
function gcs(dir: string): Promise<string> {
  const test = join(dir, "test/perf-gc.test.js");
  const r = spawnSync(process.execPath, ["--test", test], { encoding: "utf8" });
  const m = /(\d+) GCs over (\d+) messages/.exec(r.stdout);
  return Promise.resolve(m ? `${m[1]} GCs over ${Number(m[2]).toLocaleString()} verdictOf() calls` : r.stdout.includes("ok 1") ? "0 GCs over 10M verdictOf() calls" : "test failed to run");
}

const ABLATIONS: Ablation[] = [
  {
    name: "no-scanpair",
    mechanism: "both phrase surfaces scanned in one interleaved loop (two independent DFA load chains)",
    patches: [{ file: "src/engine.js", from: "AhoCorasick.scanPair(c.normAc, nz.norm, nz.normLen, this.onNorm, c.compactAc, nz.compact, nz.compactLen, this.onCompact);", to: "(c.normAc.scan(nz.norm, nz.normLen, this.onNorm), c.compactAc.scan(nz.compact, nz.compactLen, this.onCompact));" }],
    workloads: "clean,ascii2000",
  },
  {
    name: "no-lazy-dfa",
    mechanism: "lazy DFA over the Thompson NFA (regex)",
    patches: [{ file: "src/regex.js", from: "    test(buf, n) {\n", to: "    test(buf, n) {\n        return this.nfaTest(buf, n);\n" }],
    workloads: "regex",
  },
  {
    name: "no-dfa-progress-rule",
    mechanism: "DFA gives up (resumes the NFA in place) when it isn't amortising",
    patches: [{ file: "src/regex.js", from: "if (this.created > DFA_FREE_STATES && this.created * DFA_MIN_CHARS_PER_STATE > p + 1)", to: "if (false)" }],
    workloads: "regextrap",
  },
  {
    name: "no-weight-tick",
    mechanism: "forward-decay weight recomputed at most every 16 ms per channel",
    patches: [{ file: "src/behavior.js", from: "if (now - f[F_WAT] >= WEIGHT_TICK_MS) {", to: "if (true) {" }],
    workloads: "mixv,users,hotchannel",
  },
  {
    name: "no-raid-doorkeeper",
    mechanism: "raid table admits a line only on its second sighting",
    patches: [{ file: "src/behavior.js", from: "if (c.door[d] !== h) {", to: "if (false) {" }],
    workloads: "mixv,users",
  },
  {
    name: "no-second-chance",
    mechanism: "CLOCK second chance in ClockMap (vs plain FIFO eviction)",
    patches: [{ file: "src/behavior.js", from: "for (let probes = 0; probes < 8 && this.ref[this.hand] === 1; probes++) {", to: "for (let probes = 0; probes < 0 && this.ref[this.hand] === 1; probes++) {" }],
    workloads: "users",
    metric: retention,
  },
  {
    name: "no-admit-while-room",
    mechanism: "result cache admits freely while it has room (doorkeeper only when full)",
    patches: [{ file: "src/engine.js", from: " || this.cache.size < this.cache.capacity", to: "" }],
    workloads: "mixv",
    metric: rescans,
  },
];

const only = argValue("--only");
const procs = argValue("--procs") ?? "6";
const out = argValue("--out") ?? "reports/ablations.md";
const rows: string[] = [];
for (const a of ABLATIONS) {
  if (only && a.name !== only) continue;
  const dir = join(tmpdir(), `cast-ablate-${a.name}`);
  if (existsSync(dir)) rmSync(dir, { recursive: true });
  mkdirSync(dir, { recursive: true });
  cpSync(dist, dir, { recursive: true });
  for (const p of a.patches) {
    const f = join(dir, p.file);
    const src = readFileSync(f, "utf8");
    const hits = src.split(p.from).length - 1;
    if (hits !== 1) throw new Error(`ablation ${a.name}: patch target found ${hits} times in ${p.file}`);
    writeFileSync(f, src.replace(p.from, p.to));
  }
  console.log(`== ${a.name}: without ${a.mechanism}`);
  const lines: string[] = [];
  if (a.workloads) {
    const r = spawnSync(process.execPath, [join(dist, "bench/ab.js"), "--base", dir, "--cand", dist, "--workloads", a.workloads, "--procs", procs, "--pairs", "5", "--ms", "80"], { encoding: "utf8" });
    for (const l of r.stdout.split("\n").filter((x) => /B\/A/.test(x))) {
      console.log(l);
      const m = /^(\S+)\s+A\s+(\d+)\s+B\s+(\d+) ns\/msg\s+B\/A ([\d.]+) \[([\d.]+), ([\d.]+)\].*-> (.*)$/.exec(l);
      if (m) lines.push(`${m[1]}: without ${m[2]} ns, with ${m[3]} ns; with/without ${m[4]} [${m[5]}, ${m[6]}] → ${m[7]}`);
    }
  }
  if (a.metric) {
    const [without, withIt] = [await a.metric(dir), await a.metric(dist)];
    console.log(`without: ${without}\nwith:    ${withIt}`);
    lines.push(`without: ${without}; with: ${withIt}`);
  }
  rows.push(`| ${a.name} | ${a.mechanism} | ${lines.join("<br>")} |`);
}
const md = [
  "# Ablations",
  "",
  `${new Date().toISOString()}, \`node dist/bench/ablate.js\` (procs ${procs}). A = build without the mechanism, B = full build; with/without < 1 means the mechanism saves time. 95% CI across processes (bench/ab.ts).`,
  "",
  "| ablation | mechanism removed | result |",
  "|---|---|---|",
  ...rows,
].join("\n");
if (!only) writeFileSync(out, md + "\n");
console.log("\n" + md);
