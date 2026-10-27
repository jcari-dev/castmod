import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const url = (dir, f) => { if (!dir) throw new Error("set BASE to a checkout of the previous commit with a built dist/"); return pathToFileURL(resolve(dir, f)).href; };
const DATA = process.env.CAST_REPLAY_DIR ?? "data/sensai";
const A = await import(url(process.env.BASE, "dist/src/index.js"));
const B = await import(url(process.env.NEW ?? ".", "dist/src/index.js"));
const file = process.argv[2];
const cfg = (m) => new m.Cast({ rules: m.defaultRules, rate: false, repeat: false, anomaly: { unusualScript: "log" } });
const a = cfg(A), b = cfg(B);
const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
let k = 0, n = 0;
for (const r of rows) {
  const m = { text: r.text, channelId: "holo", userId: "u", timestamp: 1_700_000_000_000 + (k++) * 50 };
  const x = a.check(m), y = b.check(m);
  if (x.verdict !== y.verdict) { n++; if (n <= 60) console.log(x.verdict, "->", y.verdict, y.reasons.join(","), JSON.stringify(r.text.slice(0, 100))); }
}
console.log("changed", n, "of", rows.length);
