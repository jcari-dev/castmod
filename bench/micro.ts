/**
 * Micro-benchmark by string composition: one row per input shape, ns/char and worst call.
 * Use it to justify routing decisions:  node dist/bench/micro.js
 */
import { Cast, defaultRules } from "../src/index.js";

const cast = new Cast({ rules: defaultRules, rate: false, repeat: false, cacheSize: 0 });

function row(name: string, texts: string[], iters: number): void {
  for (let i = 0; i < 200; i++) for (const t of texts) cast.verdictOf({ text: t });
  let worst = 0;
  const t0 = performance.now();
  for (let i = 0; i < iters; i++) {
    for (const t of texts) {
      const a = performance.now();
      cast.verdictOf({ text: t });
      const d = performance.now() - a;
      if (d > worst) worst = d;
    }
  }
  const ns = ((performance.now() - t0) * 1e6) / (iters * texts.length);
  const chars = texts.reduce((a, t) => a + t.length, 0) / texts.length;
  console.log(`${name.padEnd(26)} ${String(Math.round(ns)).padStart(7)} ns/msg ${(ns / chars).toFixed(1).padStart(6)} ns/char  worst ${worst.toFixed(3)} ms`);
}

const ascii = Array.from({ length: 50 }, (_, k) => `hello chat this is a normal message number ${k} `.repeat(50).slice(0, 2000));
row("ascii 2000", ascii, 300);
row("ascii 64", ascii.map((s) => s.slice(0, 64)), 5000);
row("ascii 6 (short route)", ["gg wp!", "KEKW", "lol", "W"], 50000);
row("latin accents 2000", ["héllo wörld çà và ñandú ".repeat(84).slice(0, 2000)], 1000);
row("cyrillic 2000", ["привет как дела ".repeat(130).slice(0, 2000)], 1000);
row("cjk 2000", ["今日は良い天気ですね配信最高".repeat(150).slice(0, 2000)], 1000);
row("emoji 2000", ["😂🔥".repeat(500)], 1000);
row("combining 2000", ["á".repeat(1000)], 1000);
row("nfkd bomb 2000", ["ﷺ".repeat(2000)], 300);
row("math alnum 2000", ["𝐟𝐫𝐞𝐞 ".repeat(222).slice(0, 2000)], 1000);
row("links 2000", ["http://x.com/ ".repeat(140)], 1000);
row("mixed realistic", ["hola chat 😂 que tal", "привет всем", "gg wp", "naïve café", "check https://youtu.be/x"], 50000);
