/**
 * Where per-message allocation comes from: V8's sampling heap profiler, keeping samples of
 * objects the GC already collected (short-lived garbage is exactly what we're after).
 *
 *   node dist/bench/alloc-sites.js <workload> [seconds] [top]
 */
import { Session } from "node:inspector/promises";
import { makePass, workload } from "./profile.js";

interface HNode { callFrame: { functionName: string; url: string; lineNumber: number; columnNumber: number }; selfSize: number; children: HNode[] }

const name = process.argv[2] ?? "clean";
const seconds = Number(process.argv[3] ?? 2);
const top = Number(process.argv[4] ?? 15);
const w = workload(name);
const pass = makePass(w);
for (let i = 0; i < 3; i++) pass();
const s = new Session();
s.connect();
await s.post("HeapProfiler.startSampling", { samplingInterval: 128, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true } as never);
let n = 0;
for (const t0 = performance.now(); performance.now() - t0 < seconds * 1000; n += w.pool.length) pass();
const { profile } = (await s.post("HeapProfiler.stopSampling")) as unknown as { profile: { head: HNode } };
const by = new Map<string, number>();
let total = 0;
const walk = (node: HNode, parent: string) => {
  const f = node.callFrame;
  const here = `${f.functionName || "(anon)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}:${f.columnNumber + 1}`;
  if (node.selfSize) {
    const k = `${here}  <-  ${parent}`;
    by.set(k, (by.get(k) ?? 0) + node.selfSize);
    total += node.selfSize;
  }
  for (const c of node.children) walk(c, here);
};
walk(profile.head, "");
console.log(`${name}: ~${(total / n).toFixed(0)} sampled bytes/msg over ${n} msgs`);
for (const [k, v] of [...by].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${(v / n).toFixed(1).padStart(7)} B/msg  ${k}`);
