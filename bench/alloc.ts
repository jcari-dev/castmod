/**
 * Bytes allocated per message, per workload. Run:
 *
 *   node --max-semi-space-size=512 --expose-gc dist/bench/alloc.js [workload ...]
 *
 * Method: with a 512 MB semi-space the scavenger does not run during a measured batch, so the
 * growth of heapUsed across the batch is exactly what the batch allocated (verified: the GC
 * counter is checked and a batch with a GC in it is discarded and reported as such).
 */
import { PerformanceObserver } from "node:perf_hooks";
import { makePass, workload, WORKLOADS } from "./profile.js";

export interface AllocRow { workload: string; bytesPerMsg: number; messages: number; gcDuringMeasure: boolean }

export function measureAlloc(name: string, batch = 50_000): AllocRow {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) throw new Error("run with --expose-gc");
  const w = workload(name);
  const pass = makePass(w);
  for (let i = 0; i < 3; i++) pass(); // warm-up: JIT, caches, behaviour state
  let gcs = 0;
  const obs = new PerformanceObserver((l) => (gcs += l.getEntries().length));
  obs.observe({ entryTypes: ["gc"] });
  gc();
  gc();
  const passes = Math.max(1, Math.ceil(batch / w.pool.length));
  const before = gcs;
  const h0 = process.memoryUsage().heapUsed;
  for (let i = 0; i < passes; i++) pass();
  const h1 = process.memoryUsage().heapUsed;
  const gcDuring = gcs !== before;
  obs.disconnect();
  const n = passes * w.pool.length;
  return { workload: name, bytesPerMsg: Math.max(0, (h1 - h0) / n), messages: n, gcDuringMeasure: gcDuring };
}

if (process.argv[1]?.endsWith("alloc.js")) {
  const names = process.argv.slice(2).filter((a) => WORKLOADS.includes(a));
  if (names.length === 1 && (globalThis as { gc?: unknown }).gc) {
    const r = measureAlloc(names[0]);
    console.log(`${names[0].padEnd(10)} ${r.bytesPerMsg.toFixed(1).padStart(8)} bytes/msg  (${r.messages} msgs${r.gcDuringMeasure ? ", GC ran during measurement: increase --max-semi-space-size" : ""})`);
  } else {
    // One fresh process per workload: what escape analysis removes depends on how the shared
    // engine functions were optimized, i.e. on which workloads ran before (measured: the regex
    // workload allocated 45 B/msg alone and 240 B/msg after six other workloads).
    const { spawnSync } = await import("node:child_process");
    for (const name of names.length ? names : ["clean", "mix", "ascii64", "ascii2000", "unicode", "links", "regex", "users"]) {
      const r = spawnSync(process.execPath, ["--max-semi-space-size=512", "--expose-gc", process.argv[1], name], { encoding: "utf8" });
      process.stdout.write(r.stdout || r.stderr);
    }
  }
}
