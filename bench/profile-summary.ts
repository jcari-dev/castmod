/** Self-time table for a V8 .cpuprofile:  node dist/bench/profile-summary.js <file> [top] */
import { readFileSync } from "node:fs";

interface Node { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; hitCount: number }
const p = JSON.parse(readFileSync(process.argv[2], "utf8")) as { nodes: Node[] };
const top = Number(process.argv[3] ?? 20);
const self = new Map<string, number>();
let total = 0;
for (const n of p.nodes) {
  const f = n.callFrame;
  const key = `${f.functionName || "(anonymous)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}`;
  self.set(key, (self.get(key) ?? 0) + n.hitCount);
  total += n.hitCount;
}
for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`);

// Line-level ticks for the hottest functions (positionTicks; needs a profile from --cpu-prof).
interface PNode extends Node { positionTicks?: { line: number; ticks: number }[] }
const lines = new Map<string, number>();
for (const n of p.nodes as PNode[]) {
  for (const t of n.positionTicks ?? []) {
    const k = `${n.callFrame.url.split("/").pop()}:${t.line} (${n.callFrame.functionName || "anon"})`;
    lines.set(k, (lines.get(k) ?? 0) + t.ticks);
  }
}
if (process.argv.includes("--lines")) {
  console.log("\nhottest lines:");
  for (const [k, v] of [...lines].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
}
