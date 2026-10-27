/**
 * Performance regression gate. Compares the latest run in reports/bench-history.jsonl with a
 * baseline run from the same machine and fails only on a slowdown that is BOTH statistically
 * significant and large enough to matter.
 *
 *   node dist/bench/gate.js                         latest vs the previous comparable run
 *   node dist/bench/gate.js --baseline 2026-10-26   latest vs the last comparable run on/after a date prefix
 *   node dist/bench/gate.js --threshold 0.05 --alpha 0.01 --history reports/bench-history.jsonl
 *
 * Per scenario: one-sided Mann-Whitney U test on the per-trial ns/msg samples (H1: the
 * candidate is slower), plus the ratio of medians. A scenario REGRESSES when p < alpha AND the
 * median slowed by more than `threshold`. Both are needed: with many trials a 0.5% shift is
 * "significant" but irrelevant, and a 10% shift between two noisy runs may be pure noise.
 * With alpha = 0.01 over ~6 scenarios the family-wise false-alarm rate is below 6% (Bonferroni
 * bound), and in practice lower, since the threshold must also be crossed.
 *
 * Exit codes: 0 pass, 1 regression, 2 inconclusive (no comparable baseline with trials, or
 * either run was marked noisy: rerun on a quiet machine, ideally with --strict).
 */
import { readFileSync } from "node:fs";
import { argValue } from "./env.js";
import { mannWhitneyGreater, median } from "./stats.js";

interface Res { name: string; nsPerMsg: number; trials?: number[]; procMedians?: number[]; noisy?: boolean }
interface Run { date: string; quick: boolean; noisy?: boolean; env?: { preset?: string; execArgv?: string }; machine: { cpu: string; cores: number; os: string; node: string; pinned?: boolean }; results: Res[] }

export interface Verdict { name: string; base: number; cand: number; ratio: number; p: number; unit: "process" | "trial"; status: "ok" | "faster" | "REGRESSION" | "no data" }

/**
 * Which samples to test. Per-process medians (bench --procs N) when both runs have at least 3:
 * the process is the level where most of the variance lives, so trials from one process are not
 * independent samples. Otherwise trials, with the threshold raised to at least 10% (the largest
 * process-to-process A/A swing we measured on production mix was 15%, on content-only paths 4%).
 */
function samples(b: Res, c: Res): { a: number[]; b: number[]; unit: "process" | "trial" } | null {
  if ((b.procMedians?.length ?? 0) >= 3 && (c.procMedians?.length ?? 0) >= 3) return { a: b.procMedians!, b: c.procMedians!, unit: "process" };
  if (b.trials?.length && c.trials?.length) return { a: b.trials, b: c.trials, unit: "trial" };
  return null;
}

export function compare(base: Run, cand: Run, threshold: number, alpha: number): Verdict[] {
  const out: Verdict[] = [];
  for (const c of cand.results) {
    const b = base.results.find((x) => x.name === c.name);
    const s = b && samples(b, c);
    if (!s) {
      if (c.trials?.length) out.push({ name: c.name, base: NaN, cand: c.nsPerMsg, ratio: NaN, p: NaN, unit: "trial", status: "no data" });
      continue;
    }
    const th = s.unit === "process" ? threshold : Math.max(threshold, 0.1);
    const mb = median(s.a), mc = median(s.b);
    const ratio = mc / mb;
    const slower = mannWhitneyGreater(s.a, s.b).p;
    const faster = mannWhitneyGreater(s.b, s.a).p;
    const status = slower < alpha && ratio > 1 + th ? "REGRESSION" : faster < alpha && ratio < 1 - th ? "faster" : "ok";
    out.push({ name: c.name, base: mb, cand: mc, ratio, p: slower, unit: s.unit, status });
  }
  return out;
}

const sameMachine = (a: Run, b: Run) =>
  a.machine.cpu === b.machine.cpu && a.machine.cores === b.machine.cores && a.machine.os === b.machine.os && a.quick === b.quick && (a.machine.pinned ?? false) === (b.machine.pinned ?? false) &&
  (a.env?.preset ?? "standard") === (b.env?.preset ?? "standard") && (a.env?.execArgv ?? "--expose-gc") === (b.env?.execArgv ?? "--expose-gc");

if (process.argv[1]?.endsWith("gate.js")) {
  const file = argValue("--history") ?? "reports/bench-history.jsonl";
  const threshold = Number(argValue("--threshold") ?? 0.05);
  const alpha = Number(argValue("--alpha") ?? 0.01);
  const runs = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Run);
  const cand = runs[runs.length - 1];
  const want = argValue("--baseline");
  const hasProcs = (r: Run) => r.results.some((x) => (x.procMedians?.length ?? 0) >= 3);
  let candidates = runs.slice(0, -1).filter((r) => sameMachine(r, cand) && r.results.some((x) => x.trials?.length));
  // Prefer a baseline with per-process medians when the candidate has them (the stronger test).
  if (hasProcs(cand) && candidates.some(hasProcs)) candidates = candidates.filter(hasProcs);
  const base = want ? candidates.find((r) => r.date.startsWith(want)) ?? candidates.filter((r) => r.date >= want)[0] : candidates[candidates.length - 1];
  console.log(`candidate: ${cand.date} (${cand.machine.cpu}, node ${cand.machine.node}${cand.machine.pinned ? ", pinned" : ""}${cand.noisy ? ", NOISY" : ""})`);
  if (!base) {
    console.log("inconclusive: no earlier run from this machine with per-trial samples (run `npm run bench` once to create a baseline)");
    process.exit(2);
  }
  console.log(`baseline:  ${base.date}${base.noisy ? " (NOISY)" : ""}`);
  console.log(`rule: regression = Mann-Whitney one-sided p < ${alpha} AND median slower by > ${(threshold * 100).toFixed(0)}%\n`);
  const v = compare(base, cand, threshold, alpha);
  const w = Math.max(...v.map((x) => x.name.length));
  for (const x of v) {
    const pct = ((x.ratio - 1) * 100).toFixed(1);
    console.log(`${x.name.padEnd(w)}  [${x.unit}] ${isNaN(x.base) ? "      -" : x.base.toFixed(0).padStart(7)} -> ${x.cand.toFixed(0).padStart(7)} ns/msg  ${isNaN(x.ratio) ? "" : (x.ratio >= 1 ? "+" : "") + pct + "%"}  p=${isNaN(x.p) ? "-" : x.p.toPrecision(2)}  ${x.status}`);
  }
  const bad = v.filter((x) => x.status === "REGRESSION");
  // A busy machine slows everything down, so on a noisy run a "regression" is only a suspicion.
  if (cand.noisy || base.noisy) {
    console.log(`\ninconclusive: a run was marked noisy (busy machine or unstable trials)${bad.length ? `; ${bad.length} suspected regression(s)` : ""}. Rerun with --strict on a quiet machine.`);
    process.exit(2);
  }
  if (bad.length) {
    console.log(`\nFAIL: ${bad.length} scenario(s) regressed`);
    process.exit(1);
  }
  console.log("\nPASS");
}
