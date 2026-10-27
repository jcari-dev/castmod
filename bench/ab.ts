/**
 * Interleaved, counterbalanced A/B benchmark of two builds of cast: the way every optimization
 * in docs/PERFORMANCE.md was accepted or rejected.
 *
 *   cp -r dist ../base-dist           (snapshot the build BEFORE the change)
 *   ...edit, npm run build...
 *   node dist/bench/ab.js --base ../base-dist [--cand dir] [--workloads mix,clean] [--procs 6] [--pairs 9] [--ms 100]
 *
 * Design, and why each piece is there:
 *  - Both builds run in the same process, trials alternating A,B / B,A, so slow drift in machine
 *    state (turbo, thermal, other tenants) hits both equally. Each adjacent pair gives a ratio B/A.
 *  - An A/A run (same code on both sides) showed that WHICHEVER ENGINE IS CONSTRUCTED SECOND ran
 *    4-8% faster or slower depending on the process: heap layout and cache-set effects, the
 *    "measurement bias" of Mytkowicz et al. (ASPLOS 2009). That is as big as the wins we hunt.
 *    So the experiment is repeated in `procs` separate processes, half constructing A first and
 *    half B first, and each A-first process is paired with a B-first one: the geometric mean of
 *    their ratios cancels a multiplicative order bias. The process, not the trial, is the unit of
 *    replication (Kalibera & Jones, "Rigorous Benchmarking in Reasonable Time", ISMM 2013).
 *  - Result: geometric-mean ratio over the process pairs with a Student-t 95% CI on the log
 *    ratios. A change counts only when the CI excludes 1.0.
 *  - Each build has its own copy of the driver loop (see makePass), so no call site is shared.
 */
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { argValue, defaultPinCpu, loadBetween, pinSelf, raisePriority, snap } from "./env.js";
import { median } from "./stats.js";
import { makePass, workload, WORKLOADS, type CastModule } from "./profile.js";

const baseDir = argValue("--base");
if (!baseDir) {
  console.error("usage: node dist/bench/ab.js --base <old dist dir> [--cand <dist dir>] [--workloads a,b] [--procs N] [--pairs N] [--ms N] [--pin CPU|none]");
  process.exit(2);
}
const pairs = Number(argValue("--pairs") ?? 9);
const ms = Number(argValue("--ms") ?? 100);
const procs = Math.max(2, Number(argValue("--procs") ?? 6) & ~1);
const names = (argValue("--workloads") ?? "mix,clean,ascii2000").split(",").filter((n) => WORKLOADS.includes(n));
const pinArg = argValue("--pin") ?? String(defaultPinCpu());
const candDir = argValue("--cand") ?? resolve(fileURLToPath(import.meta.url), "../..");
const child = argValue("--child"); // "ab" | "ba": construction order in this child process

/** Two-sided Student-t quantile for 95%, df 1..30 (beyond: 1.96 + small correction). */
function t975(df: number): number {
  const T = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131, 2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];
  return df <= 30 ? T[df - 1] : 1.96 + 2.4 / df;
}

if (child) {
  const pin = pinArg === "none" ? { pinned: false, cpus: [] as number[] } : pinSelf(pinArg.split(",").map(Number));
  raisePriority();
  const gc = (globalThis as { gc?: () => void }).gc;
  const A = (await import(pathToFileURL(resolve(baseDir, "src/index.js")).href)) as CastModule;
  const B = (await import(pathToFileURL(resolve(candDir, "src/index.js")).href)) as CastModule;
  const trial = (pass: () => void, n: number): number => {
    let done = 0;
    const t0 = performance.now();
    let t = t0;
    while (t - t0 < ms) {
      pass();
      done += n;
      t = performance.now();
    }
    return ((t - t0) * 1e6) / done;
  };
  const out: Record<string, { a: number[]; b: number[]; load: number }> = {};
  for (const name of names) {
    let wa, wb;
    if (child === "ba") (wb = workload(name, B)), (wa = workload(name, A));
    else (wa = workload(name, A)), (wb = workload(name, B));
    const pa = makePass(wa), pb = makePass(wb);
    const n = wa.pool.length;
    for (const w0 = performance.now(); performance.now() - w0 < 300; ) (pa(), pb());
    gc?.();
    const a: number[] = [], b: number[] = [];
    let load = 0;
    for (let k = 0; k < pairs; k++) {
      const s0 = snap();
      if (k & 1) (b.push(trial(pb, n)), a.push(trial(pa, n)));
      else (a.push(trial(pa, n)), b.push(trial(pb, n)));
      load = Math.max(load, loadBetween(s0, snap(), pin.cpus).others);
    }
    out[name] = { a, b, load };
  }
  process.stdout.write(JSON.stringify(out));
} else {
  console.log(`A = ${resolve(baseDir)}\nB = ${candDir}\n${procs} processes (half A-first, half B-first) x ${pairs} interleaved pairs x ${ms} ms, pinned to ${pinArg}\n`);
  const runs: { order: string; data: Record<string, { a: number[]; b: number[]; load: number }> }[] = [];
  for (let p = 0; p < procs; p++) {
    const order = p & 1 ? "ba" : "ab";
    const r = spawnSync(process.execPath, ["--expose-gc", fileURLToPath(import.meta.url), ...process.argv.slice(2), "--child", order, "--cand", candDir], { encoding: "utf8", maxBuffer: 64 << 20 });
    if (r.status !== 0) {
      console.error(r.stderr);
      process.exit(1);
    }
    runs.push({ order, data: JSON.parse(r.stdout) });
    process.stderr.write(".");
  }
  process.stderr.write("\n");
  for (const name of names) {
    // Per process: median of the pair ratios. Then pair each A-first process with a B-first one.
    const per = runs.map((r) => {
      const { a, b } = r.data[name];
      return median(a.map((x, i) => b[i] / x));
    });
    const logs: number[] = [];
    for (let i = 0; i + 1 < per.length; i += 2) logs.push(0.5 * (Math.log(per[i]) + Math.log(per[i + 1])));
    const k = logs.length;
    const mean = logs.reduce((s, x) => s + x, 0) / k;
    const sd = Math.sqrt(logs.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, k - 1));
    const half = k > 1 ? (t975(k - 1) * sd) / Math.sqrt(k) : Infinity;
    const est = Math.exp(mean), lo = Math.exp(mean - half), hi = Math.exp(mean + half);
    const orderBias = Math.exp(median(per.filter((_, i) => !(i & 1)).map(Math.log)) - median(per.filter((_, i) => i & 1).map(Math.log)));
    const aMed = median(runs.flatMap((r) => r.data[name].a)), bMed = median(runs.flatMap((r) => r.data[name].b));
    const load = Math.max(...runs.map((r) => r.data[name].load));
    const verdict = hi < 1 ? `B FASTER by ${((1 - est) * 100).toFixed(1)}%` : lo > 1 ? `B SLOWER by ${((est - 1) * 100).toFixed(1)}%` : "no significant difference";
    console.log(
      `${name.padEnd(10)} A ${aMed.toFixed(0).padStart(7)}  B ${bMed.toFixed(0).padStart(7)} ns/msg   B/A ${est.toFixed(3)} [${lo.toFixed(3)}, ${hi.toFixed(3)}] 95% CI   ` +
        `order bias x${orderBias.toFixed(3)}   per-process ${per.map((x) => x.toFixed(3)).join(" ")}   load<=${(load * 100).toFixed(0)}%   -> ${verdict}`,
    );
  }
}
