// A/B cost: a build of the previous commit (BASE) vs this build (NEW), same process, interleaved rounds, cache off.
//   BASE=../old-checkout NEW=. CAST_REPLAY_DIR=data/sensai node docs/measurements/cost.mjs
// BASE and NEW are checkouts with a built dist/.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const url = (dir, f) => { if (!dir) throw new Error("set BASE to a checkout of the previous commit with a built dist/"); return pathToFileURL(resolve(dir, f)).href; };
const DATA = process.env.CAST_REPLAY_DIR ?? "data/sensai";
const A = await import(url(process.env.BASE, "dist/src/index.js"));
const B = await import(url(process.env.NEW ?? ".", "dist/src/index.js"));
const EV = await import(url(process.env.NEW ?? ".", "dist/tools/evasion.js"));
const load = (p) => readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).text);
const nonflag = load(`${DATA}/nonflag.jsonl`);
const flagged = load(`${DATA}/flagged.jsonl`);
const mk = (m, rules) => new m.Cast({ rules: rules ?? m.defaultRules, rate: false, repeat: false, cacheSize: 0, anomaly: { unusualScript: "off" } });
const engines = { old: mk(A), new: mk(B), "new+opt-in": mk(B, EV.OPT_IN_RULES) };
const bidiRe = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/;
const T = "placeholderbadword";
const sets = {
  "real chat, normal (402k)": nonflag,
  "real chat, moderated (402k)": flagged,
  "links, unknown host (synthetic 20k)": Array.from({ length: 20000 }, (_, i) => `check https://site${i}.example${i % 7}.com/watch?v=${i}`),
  "links, trusted host (synthetic 20k)": Array.from({ length: 20000 }, (_, i) => `https://www.youtube.com/watch?v=${i}`),
  "RLO messages (synthetic 20k)": Array.from({ length: 20000 }, (_, i) => `msg ${i} \u202e${[..."hello there friend"].reverse().join("")}`),
  "same text without RLO (synthetic 20k)": Array.from({ length: 20000 }, (_, i) => `msg ${i} ${[..."hello there friend"].reverse().join("")}`),
};
const counts = { bidiNonflag: nonflag.filter((t) => bidiRe.test(t)).length, bidiFlagged: flagged.filter((t) => bidiRe.test(t)).length, xnNonflag: nonflag.filter((t) => /xn--/i.test(t)).length, xnFlagged: flagged.filter((t) => /xn--/i.test(t)).length };
console.log(JSON.stringify(counts));
const res = {};
for (const [name, texts] of Object.entries(sets)) {
  for (const e of Object.values(engines)) for (let i = 0; i < Math.min(texts.length, 30000); i++) e.verdictOf({ text: texts[i] });
  const samples = Object.fromEntries(Object.keys(engines).map((k) => [k, []]));
  for (let round = 0; round < 7; round++) {
    for (const [k, e] of Object.entries(engines)) {
      const t0 = process.hrtime.bigint();
      for (let i = 0; i < texts.length; i++) e.verdictOf({ text: texts[i] });
      samples[k].push(Number(process.hrtime.bigint() - t0) / texts.length);
    }
  }
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  res[name] = Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, +med(v).toFixed(1)]));
  console.log(name.padEnd(40), JSON.stringify(res[name]));
}
