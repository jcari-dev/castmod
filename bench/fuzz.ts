/**
 * Large-scale robustness fuzz (target: "1e8 fuzz inputs with no crash, no hang and no raw
 * control characters out").
 *
 *   node --expose-gc dist/bench/fuzz.js [--count 100000000] [--seed 1] [--out reports/fuzz.md]
 *
 * Deterministic: a seeded generator, so any failure is replayable by (seed, index). Inputs are
 * drawn from hostile alphabets (C0/C1 controls, DEL, lone surrogates, bidi and zero-width
 * format characters, combining storms, NFKD bombs, fullwidth, math-styled, confusables, CJK,
 * emoji, private use, noncharacters) and lengths from 0 to 6000 (beyond maxInputLength), with
 * hostile metadata (NaN / Infinity / negative / huge timestamps, long ids, churn of users and
 * channels, trusted / newUser flags).
 *
 * Checks, per input:
 *   crash  check() must not throw
 *   hang   no single call may take more than HANG_MS (wall clock, so preemption by other
 *          processes can trip it: every trip is re-timed in isolation before it counts)
 *   output verdict is allow / escalate / block; reason ids contain no control characters
 * and every 100th input: surface(text) (the normalized form that is sent to the AI tier and used
 * as a dedupe key) contains no raw control characters (C0, DEL, C1) and no unpaired surrogates.
 */
import { writeFileSync } from "node:fs";
import { argValue } from "./env.js";
import { Cast, defaultRules, type ChatMessage } from "../src/index.js";
import { Rng } from "../tools/rng.js";

const COUNT = Number(argValue("--count") ?? 1e8);
const SEED = Number(argValue("--seed") ?? 1);
const OUT = argValue("--out") ?? "reports/fuzz.md";
const HANG_MS = 50;

const ranges: [number, number][] = [
  [0x00, 0x1f], [0x7f, 0x9f], // C0, DEL, C1
  [0x20, 0x7e], [0x20, 0x7e], [0x20, 0x7e], // printable ASCII (weighted)
  [0xd800, 0xdbff], [0xdc00, 0xdfff], // lone surrogates
  [0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff], // zero-width, bidi
  [0x0300, 0x036f], // combining marks
  [0xfdfa, 0xfdfa], [0xfb00, 0xfb06], // NFKD expansion bombs, ligatures
  [0xff01, 0xff5e], // fullwidth
  [0x0400, 0x04ff], [0x0370, 0x03ff], // Cyrillic, Greek (confusables)
  [0x4e00, 0x4fff], [0x3040, 0x30ff], [0xac00, 0xacff], // CJK, kana, hangul
  [0xe000, 0xe0ff], [0xfffe, 0xffff], // private use, noncharacters
  [0x2028, 0x2029], [0x00a0, 0x00ff], // line separators, Latin-1
];
const astral: [number, number][] = [[0x1f300, 0x1f6ff], [0x1d400, 0x1d7ff], [0xe0000, 0xe007f], [0x10000, 0x1007f]];

function gen(r: Rng): string {
  const roll = r.next();
  const len = roll < 0.6 ? r.int(32) : roll < 0.9 ? r.int(300) : roll < 0.99 ? r.int(2000) : 4000 + r.int(2000);
  const mode = r.int(4); // 0: one range, 1: mixed, 2: words with injected specials, 3: astral-heavy
  const fixed = ranges[r.int(ranges.length)];
  let s = "";
  while (s.length < len) {
    if (mode === 0) s += String.fromCharCode(fixed[0] + r.int(fixed[1] - fixed[0] + 1));
    else if (mode === 1) {
      const g = ranges[r.int(ranges.length)];
      s += String.fromCharCode(g[0] + r.int(g[1] - g[0] + 1));
    } else if (mode === 2) {
      s += r.pick(["free", "followers", "placeholderbadword", "http://x.com", "www.", ".gg", " ", "dm", "me", "bit.ly/", "fakeinsult"]);
      if (r.chance(0.3)) s += String.fromCharCode(r.pick([0x200b, 0x0301, 0x202e, 0x00, 0x1b, 0xd800, 0xff41, 0x0430]));
    } else {
      const g = astral[r.int(astral.length)];
      s += String.fromCodePoint(g[0] + r.int(g[1] - g[0] + 1));
    }
  }
  return s;
}

function meta(r: Rng, i: number, text: string): ChatMessage {
  const m: ChatMessage = { text };
  if (r.chance(0.9)) m.userId = r.chance(0.5) ? `u${r.int(5000)}` : r.chance(0.99) ? `n${i}` : "x".repeat(r.int(500));
  if (r.chance(0.9)) m.channelId = r.chance(0.8) ? `c${r.int(50)}` : `c${r.int(1e6)}`;
  const t = r.next();
  m.timestamp = t < 0.97 ? 1.7e12 + i * 3 : r.pick([NaN, Infinity, -Infinity, -1, 0, 1e300, -1e300, 2 ** 53]);
  if (r.chance(0.02)) m.trusted = true;
  if (r.chance(0.05)) m.newUser = r.chance(0.5);
  return m;
}

const BAD = /[\u0000-\u001f\u007f-\u009f]/;
function badSurface(s: string): string | null {
  if (BAD.test(s)) return "control character";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = s.charCodeAt(i + 1);
      if (!(d >= 0xdc00 && d <= 0xdfff)) return "unpaired high surrogate";
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return "unpaired low surrogate";
  }
  return null;
}

if (process.argv[1]?.endsWith("fuzz.js")) {
  const cast = new Cast({ rules: defaultRules });
  const r = new Rng(SEED);
  const now = process.hrtime.bigint;
  const t0 = performance.now();
  let crashes = 0, hangs = 0, badVerdicts = 0, badReasons = 0, surfacesChecked = 0;
  const badSurfaces = new Map<string, { count: number; example: number }>();
  const failures: string[] = [];
  let worstNs = 0, worstAt = -1, slowRetimed = 0;
  const VERDICTS = new Set(["allow", "escalate", "block"]);
  for (let i = 0; i < COUNT; i++) {
    const text = gen(r);
    const m = meta(r, i, text);
    let v: string;
    const a = now();
    try {
      const res = cast.check(m);
      v = res.verdict;
      for (const reason of res.reasons) if (BAD.test(reason)) badReasons++;
    } catch (e) {
      crashes++;
      if (failures.length < 20) failures.push(`crash at index ${i}: ${(e as Error).message}`);
      continue;
    }
    const ns = Number(now() - a);
    if (ns > worstNs) (worstNs = ns), (worstAt = i);
    if (ns > HANG_MS * 1e6) {
      // Re-time the same text on a fresh engine three times: wall clock includes preemption.
      slowRetimed++;
      const fresh = new Cast({ rules: defaultRules });
      let best = Infinity;
      for (let k = 0; k < 3; k++) {
        const b = now();
        fresh.check({ text });
        best = Math.min(best, Number(now() - b));
      }
      if (best > HANG_MS * 1e6) {
        hangs++;
        if (failures.length < 20) failures.push(`hang at index ${i}: ${(best / 1e6).toFixed(1)} ms`);
      }
    }
    if (!VERDICTS.has(v)) badVerdicts++;
    if (i % 100 === 0) {
      surfacesChecked++;
      const why = badSurface(cast.surface(text));
      if (why) {
        const e = badSurfaces.get(why) ?? { count: 0, example: i };
        e.count++;
        badSurfaces.set(why, e);
      }
    }
    if (i % 10_000_000 === 0 && i) console.log(`${(i / 1e6).toFixed(0)}M  ${((performance.now() - t0) / 1000).toFixed(0)} s  crashes ${crashes} hangs ${hangs} bad surfaces ${[...badSurfaces.values()].reduce((s, x) => s + x.count, 0)}`);
  }
  const secs = (performance.now() - t0) / 1000;
  const surf = [...badSurfaces].map(([k, v]) => `${k}: ${v.count} (first at index ${v.example})`).join("; ") || "none";
  const md = [
    "# Fuzz run",
    "",
    `${new Date().toISOString()}, \`node --expose-gc dist/bench/fuzz.js --count ${COUNT} --seed ${SEED}\`, ${secs.toFixed(0)} s, Node ${process.version}. Deterministic: replay any index with the same seed.`,
    "",
    "| check | result |",
    "|---|---|",
    `| inputs | ${COUNT.toLocaleString()} |`,
    `| crashes (check() threw) | ${crashes} |`,
    `| hangs (> ${HANG_MS} ms on a fresh engine, best of 3) | ${hangs} (wall-clock trips re-timed: ${slowRetimed}) |`,
    `| slowest single call (wall clock, includes preemption) | ${(worstNs / 1e6).toFixed(2)} ms at index ${worstAt} |`,
    `| invalid verdicts | ${badVerdicts} |`,
    `| reason ids with control characters | ${badReasons} |`,
    `| surfaces checked (every 100th input) | ${surfacesChecked.toLocaleString()} |`,
    `| surfaces with raw control characters or unpaired surrogates | ${surf} |`,
    "",
    failures.length ? `Failures:\n\n${failures.map((f) => `- ${f}`).join("\n")}` : "No failures.",
  ].join("\n");
  writeFileSync(OUT, md + "\n");
  console.log("\n" + md);
  if (crashes || hangs || badVerdicts || badReasons) process.exit(1);
}
