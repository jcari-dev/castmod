/**
 * Reproduce every number in docs/PERFORMANCE.md with one command:
 *
 *   npm run build && node dist/bench/reproduce.js            full (about 1 hour, fuzz included)
 *   npm run build && node dist/bench/reproduce.js --quick    smaller counts (about 10 minutes)
 *
 * Each step is an ordinary command you can also run on its own (listed as it starts). Outputs go
 * to reports/: bench-latest.md, ablations.md, fuzz.md, and the console log of each step.
 * For comparable numbers run it on a quiet machine: the bench step uses --strict and refuses to
 * run (exit 3) when other processes use more than 10% of the CPUs.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";

const quick = process.argv.includes("--quick");
const node = process.execPath;
// CPU index for pinning the soak step; set CAST_PIN_CPU for your machine (24: the E-core behind docs/PERFORMANCE.md).
const pinCpu = process.env.CAST_PIN_CPU ?? "24";
const steps: { name: string; args: string[] }[] = [
  { name: "tests (bounds, zero-GC hot path, equivalence, Space-Saving, regex attacks)", args: ["--expose-gc", "--test", "dist/test/perf-gc.test.js", "dist/test/perf-bounds.test.js", "dist/test/perf-equivalence.test.js", "dist/test/perf-streaming.test.js", "dist/test/regex.test.js", "dist/test/perf-stats.test.js"] },
  { name: "benchmark suite (speed bar, latency, scaling)", args: ["--expose-gc", "dist/bench/bench.js", ...(quick ? ["--quick", "--procs", "3"] : ["--procs", "10"]), "--strict", "--wait", "300"] },
  { name: "regression gate", args: ["dist/bench/gate.js"] },
  { name: "worst case: linearity and memory", args: ["--expose-gc", "dist/bench/worst.js"] },
  { name: "allocation per message", args: ["dist/bench/alloc.js", "clean", "mix", "mixv", "ascii2000", "regex", "users"] },
  { name: "ablations", args: ["dist/bench/ablate.js", "--procs", quick ? "2" : "6"] },
  { name: "fuzz", args: ["--expose-gc", "dist/bench/fuzz.js", "--count", quick ? "1000000" : "100000000"] },
  { name: "soak, tiny preset on one core, 64 MB heap", args: ["--expose-gc", "--max-old-space-size=64", "--max-semi-space-size=1", "dist/tools/soak.js", "--minutes", quick ? "1" : "2", "--preset", "tiny", "--pin", pinCpu] },
];
mkdirSync("reports/perf-logs", { recursive: true });
let failed = 0;
for (const [i, s] of steps.entries()) {
  console.log(`\n[${i + 1}/${steps.length}] ${s.name}\n$ node ${s.args.join(" ")}`);
  const r = spawnSync(node, s.args, { encoding: "utf8", maxBuffer: 256 << 20 });
  const out = (r.stdout ?? "") + (r.stderr ?? "");
  writeFileSync(`reports/perf-logs/${i + 1}.log`, `$ node ${s.args.join(" ")}\n\n${out}`);
  console.log(out.split("\n").slice(-12).join("\n"));
  if (r.status !== 0) {
    failed++;
    console.log(`(exit ${r.status}; continuing)`);
  }
}
console.log(`\n${steps.length - failed}/${steps.length} steps succeeded. Logs in reports/perf-logs/.`);
process.exit(failed ? 1 : 0);
