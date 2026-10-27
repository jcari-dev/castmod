// A/B cost: old build vs new build, same process, interleaved rounds, cache off.
import { readFileSync } from "node:fs";
const A = await import("file:///<build>");
const B = await import("file:///<build>");
const EV = await import("file:///<build>");
const load = (p) => readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).text);
const nonflag = load("<data-dir>/sensai/nonflag.jsonl");
const flagged = load("<data-dir>/sensai/flagged.jsonl");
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
