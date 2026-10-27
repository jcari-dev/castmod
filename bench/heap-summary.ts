/** Allocation sites from a sampling heap profile:  node --heap-prof ... ; node dist/bench/heap-summary.js <file.heapprofile> */
import { readFileSync } from "node:fs";

interface HNode { callFrame: { functionName: string; url: string; lineNumber: number }; selfSize: number; children: HNode[] }
const root = (JSON.parse(readFileSync(process.argv[2], "utf8")) as { head: HNode }).head;
const by = new Map<string, number>();
let total = 0;
const walk = (n: HNode, stack: string) => {
  const f = n.callFrame;
  const here = `${f.functionName || "(anon)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}`;
  const key = `${here}  <-  ${stack}`;
  if (n.selfSize) by.set(key, (by.get(key) ?? 0) + n.selfSize), (total += n.selfSize);
  for (const c of n.children) walk(c, here);
};
walk(root, "");
for (const [k, v] of [...by].sort((a, b) => b[1] - a[1]).slice(0, Number(process.argv[3] ?? 15))) console.log(`${((v / total) * 100).toFixed(1).padStart(5)}%  ${k}`);
