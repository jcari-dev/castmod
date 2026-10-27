/**
 * Long fuzz run for the worst-case properties: N inputs (default 1e8) split over
 * worker processes. Every input goes through the Normalizer and the full engine (verdictOf), and is
 * checked for:
 *   - no throw, a valid verdict
 *   - no raw control, format, combining, surrogate or default-ignorable unit on either surface
 *     (except the documented barrier unit 10 before a display-order surface)
 *   - time: the slowest batch of 100 inputs is reported (a hang would show here, and the run
 *     would never finish)
 *
 *   node dist/tools/fuzz-long.js [--n 100000000] [--workers 8] [--seed 1]
 * Prints one JSON line per worker and a total; exits 1 on any failure. Deterministic per seed.
 */
import { fork } from "node:child_process";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import { Normalizer } from "../src/normalize.js";
import { Rng } from "./rng.js";
import { OPT_IN_RULES } from "./evasion.js";

const POOLS: [number, number][] = [
  [0x20, 0x7e], [0x00, 0x1f], [0x7f, 0x9f], [0x300, 0x36f], [0x400, 0x4ff], [0x370, 0x3ff], [0x530, 0x58f], [0x5d0, 0x5ea], [0x600, 0x6ff],
  [0x250, 0x2af], [0x13a0, 0x13ff], [0xa4d0, 0xa4ff], [0x1d00, 0x1dbf], [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x206f], [0x2500, 0x25ff],
  [0x2800, 0x28ff], [0x3000, 0x30ff], [0x4e00, 0x4fff], [0xac00, 0xd7a3], [0xfe00, 0xfe0f], [0xff00, 0xffef], [0xfb00, 0xfdff], [0xd800, 0xdfff],
  [0xfff0, 0xffff], [0x1d400, 0x1d7ff], [0x1f100, 0x1f1ff], [0x1f300, 0x1faff], [0x20000, 0x2ffff], [0xe0000, 0xe007f], [0xe0100, 0xe01ef], [0xf0000, 0x10ffff],
];
const WORDS = ["placeholderbadword", "fakeslurone", "free followers", "https://", "xn--", ".com", "www.", "youtube.com", "spam-domain.example", "\u202e", "\u0008", "(", ")"];

/** Units that must never appear on a surface: C0/C1 controls, surrogates, Cf, Mn, Me, default-ignorables. */
function forbiddenTable(): Uint8Array {
  const t = new Uint8Array(65536);
  const re = /[\p{Cc}\p{Cf}\p{Mn}\p{Me}\p{Default_Ignorable_Code_Point}]/u;
  for (let c = 0; c < 65536; c++) {
    if (c >= 0xd800 && c <= 0xdfff) t[c] = 1;
    else if (re.test(String.fromCharCode(c))) t[c] = 1;
  }
  return t;
}

function worker(seed: number, n: number): void {
  const r = new Rng(seed);
  const nz = new Normalizer(4096);
  const castA = new Cast({ rules: defaultRules, rate: false, repeat: false, cacheSize: 0 });
  const castB = new Cast({ rules: OPT_IN_RULES, rate: false, repeat: false, cacheSize: 0 });
  const bad = forbiddenTable();
  const out = { seed, inputs: 0, failures: 0, first: [] as string[], maxBatchMs: 0, units: 0, ms: 0 };
  const fail = (why: string, s: string) => {
    out.failures++;
    if (out.first.length < 5) out.first.push(`${why}: ${JSON.stringify(s)}`);
  };
  const t0 = performance.now();
  let tb = t0;
  for (let i = 0; i < n; i++) {
    const long = i % 10_000 === 0;
    let s = "";
    for (let k = long ? 4096 : r.int(48); k > 0; k--) {
      if (r.chance(0.05)) s += r.pick(WORDS);
      else {
        const [lo, hi] = r.pick(POOLS);
        s += String.fromCodePoint(lo + r.int(hi - lo + 1));
      }
    }
    out.units += s.length;
    try {
      nz.run(s);
      for (const [buf, len, barrier] of [[nz.norm, nz.normLen, 10], [nz.compact, nz.compactLen, 10]] as const) {
        for (let j = 0; j < len; j++) {
          const u = buf[j];
          if (bad[u] === 1 && u !== barrier) {
            fail(`unit U+${u.toString(16)} on a surface`, s);
            break;
          }
        }
      }
      const v = (i & 1 ? castB : castA).verdictOf({ text: s });
      if (v !== "allow" && v !== "escalate" && v !== "block") fail(`verdict ${v}`, s);
    } catch (e) {
      fail(`threw ${(e as Error).message}`, s);
    }
    out.inputs++;
    if (i % 100 === 99) {
      const now = performance.now();
      if (now - tb > out.maxBatchMs) out.maxBatchMs = now - tb;
      tb = now;
    }
  }
  out.ms = Math.round(performance.now() - t0);
  out.maxBatchMs = Math.round(out.maxBatchMs * 1000) / 1000;
  process.stdout.write(JSON.stringify(out) + "\n");
}

const arg = (name: string, d: number) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? d : Number(process.argv[i + 1]);
};

if (process.argv[1]?.endsWith("fuzz-long.js")) {
  if (process.argv.includes("--worker")) worker(arg("--seed", 1), arg("--n", 1000));
  else {
    const n = arg("--n", 1e8);
    const workers = arg("--workers", 8);
    const seed = arg("--seed", 1);
    const per = Math.ceil(n / workers);
    let done = 0;
    const totals = { inputs: 0, failures: 0, units: 0, maxBatchMs: 0, wallMs: 0 };
    const t0 = Date.now();
    for (let w = 0; w < workers; w++) {
      const child = fork(process.argv[1], ["--worker", "--seed", String(seed * 1000 + w), "--n", String(Math.min(per, n - per * w))], { stdio: ["ignore", "pipe", "inherit", "ipc"] });
      let buf = "";
      child.stdout!.on("data", (d) => (buf += d));
      child.on("exit", (code) => {
        const res = JSON.parse(buf || "{}");
        console.log(JSON.stringify(res));
        totals.inputs += res.inputs ?? 0;
        totals.failures += code === 0 ? res.failures ?? 0 : 1;
        totals.units += res.units ?? 0;
        totals.maxBatchMs = Math.max(totals.maxBatchMs, res.maxBatchMs ?? 0);
        if (++done === workers) {
          totals.wallMs = Date.now() - t0;
          console.log(JSON.stringify({ total: true, node: process.versions.node, ...totals }));
          process.exitCode = totals.failures === 0 && totals.inputs === n ? 0 : 1;
        }
      });
    }
  }
}
