/**
 * Adversarial (worst-case) benchmark: does any input make castmod superlinear, and how much memory
 * can hostile traffic make it hold? Results feed docs/PERFORMANCE.md, "Worst-case bounds".
 *
 *   node --expose-gc dist/bench/worst.js [--pin CPU|none] [--json out.json]
 *
 * Linearity: for each hostile input family, the cost of one check() at lengths 256 .. 4096
 * UTF-16 units (4096 = the default maxInputLength; longer input is truncated before any scan).
 * Each point is the MINIMUM over 7 batches of the batch mean, the estimator least sensitive to
 * interference from other processes (a busy machine can only add time). The fitted exponent
 * (slope of log t vs log L) is ~1 for linear cost; quadratic would be ~2.
 *
 * Memory: bytes per tracked user, per tracked channel with a FULL raid table (the worst case), per
 * cache entry with a maximal key, for the automata of a large rule set, and for a regex DFA cache
 * driven to its bound. Measured as JS heap + ArrayBuffer growth after forced GC.
 */
import { writeFileSync } from "node:fs";
import { argValue, defaultPinCpu, pinSelf, raisePriority, sleepMs } from "./env.js";
import { Cast, defaultRules, type ChatMessage, type Rule } from "../src/index.js";
import { CompiledRegex } from "../src/regex.js";
import { Rng } from "../tools/rng.js";

export const LENGTHS = [256, 512, 1024, 2048, 4096];

/** Hostile input families: name -> (length) => text. Deterministic. */
export function families(): Record<string, (len: number) => string> {
  const r = new Rng(77);
  const fill = (unit: () => string) => (len: number) => {
    let s = "";
    while (s.length < len) s += unit();
    return s.slice(0, len);
  };
  const pick = (a: string) => () => a[r.int(a.length)];
  return {
    "ascii words": fill(() => r.pick(["hello ", "chat ", "this ", "is ", "a ", "normal ", "message ", "gg ", "lol "])),
    "random printable ascii": fill(() => String.fromCharCode(32 + r.int(95))),
    "cyrillic noise": fill(() => String.fromCharCode(0x400 + r.int(256))),
    "combining storm": fill(() => "á̂̃"),
    "nfkd bomb (U+FDFA x18)": fill(() => "ﷺ"),
    "emoji wall": fill(() => String.fromCodePoint(0x1f300 + r.int(0x2ff))),
    "math styled letters": fill(() => String.fromCodePoint(0x1d41a + r.int(26))),
    "link spam": fill(() => "http://x.com/ "),
    "dotted pairs (a.b.c.)": fill(pick("abc.")),
    "fake hosts (www.a-b.xyz)": fill(() => `www.${String.fromCharCode(97 + r.int(26))}-${r.int(9)}.xyz `),
    "spaced letters (f r e e)": fill(() => String.fromCharCode(97 + r.int(26)) + " "),
    "leet + separators": fill(pick("f.r.3.3-4|1_0@$!")),
    "caps runs": fill(() => "A".repeat(1 + r.int(30)) + " "),
    "near-miss of a rule": fill(() => "placeholderbadwor "),
    "rule hit every word": fill(() => "placeholderbadword "),
  };
}

function timeCheck(cast: Cast, msgs: ChatMessage[], batches = 7): number {
  for (let i = 0; i < 3; i++) for (const m of msgs) cast.check(m); // warm
  let best = Infinity;
  for (let b = 0; b < batches; b++) {
    const t0 = process.hrtime.bigint();
    let n = 0;
    do {
      for (const m of msgs) cast.check(m);
      n += msgs.length;
    } while (Number(process.hrtime.bigint() - t0) < 5e6);
    best = Math.min(best, Number(process.hrtime.bigint() - t0) / n);
  }
  return best;
}

/** Least-squares slope of log(t) on log(L). */
export function exponent(points: { len: number; ns: number }[]): number {
  const xs = points.map((p) => Math.log(p.len)), ys = points.map((p) => Math.log(p.ns));
  const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
  let num = 0, den = 0;
  for (let i = 0; i < xs.length; i++) (num += (xs[i] - mx) * (ys[i] - my)), (den += (xs[i] - mx) ** 2);
  return num / den;
}

export interface Curve { family: string; points: { len: number; ns: number }[]; exponent: number; nsPerUnitAtMax: number }

export function linearity(cast: Cast, fams = families(), lengths = LENGTHS, batches = 7): Curve[] {
  const out: Curve[] = [];
  for (const [family, gen] of Object.entries(fams)) {
    const points = lengths.map((len) => {
      // A few distinct texts per length, so the result cache (if any) can't serve repeats.
      const msgs = Array.from({ length: 4 }, (_, i) => ({ text: gen(len) + (i ? String(i) : "") }));
      return { len, ns: timeCheck(cast, msgs, batches) };
    });
    out.push({ family, points, exponent: exponent(points), nsPerUnitAtMax: points[points.length - 1].ns / lengths[lengths.length - 1] });
  }
  return out;
}

function heap(): number {
  const gc = (globalThis as { gc?: () => void }).gc!;
  gc();
  sleepMs(50); // let the concurrent ArrayBuffer sweeper release freed backing stores
  gc();
  const m = process.memoryUsage();
  return m.heapUsed + m.arrayBuffers;
}

const T0 = 1_700_000_000_000;
/** Memory scenarios, each run in its own process. Objects stay referenced until measured. */
export const MEMORY: Record<string, () => Record<string, number>> = {
  // 100k distinct users (the default maxTrackedKeys), each with a full repeat ring.
  users() {
    const c = new Cast({ rules: [], maxTrackedKeys: 100_000, cacheSize: 0 });
    const h0 = heap();
    for (let i = 0; i < 100_000; i++) for (let j = 0; j < 4; j++) c.verdictOf({ text: `line number ${j} from someone`, userId: `user_${i}_padpad`, timestamp: T0 + i * 10 + j });
    const bytes = (heap() - h0) / 100_000;
    return { bytesPerTrackedUser: bytes, trackedUsers: c.behavior!.trackedUsers };
  },
  // 2000 channels, each with its Space-Saving table FULL (every line seen twice, so it passes the
  // doorkeeper) and its script profile touched: the worst case per channel.
  channels() {
    const c = new Cast({ rules: [], rate: false, maxTrackedKeys: 32_000, cacheSize: 0 }); // channel cap = max(1024, 32000 >> 4) = 2000
    const h0 = heap();
    let t = T0;
    for (let ch = 0; ch < 2000; ch++) for (let rep = 0; rep < 2; rep++) for (let l = 0; l < 140; l++) c.verdictOf({ text: `distinct long line number ${l} for the table`, channelId: `channel_${ch}`, timestamp: (t += 1) });
    const bytes = (heap() - h0) / 2000;
    return { bytesPerTrackedChannelFull: bytes, trackedChannels: c.behavior!.trackedChannels };
  },
  // Result cache: 16384 entries (the default), keys of the maximum cacheable length (256 units).
  cache() {
    const c = new Cast({ rules: defaultRules, rate: false, repeat: false, cacheSize: 16_384 });
    const r = new Rng(3);
    const texts = Array.from({ length: 16_384 }, (_, i) => `${i} ` + Array.from({ length: 250 }, () => String.fromCharCode(97 + r.int(26))).join(""));
    const h0 = heap();
    for (let k = 0; k < 2; k++) for (const text of texts) c.verdictOf({ text }); // the doorkeeper admits on the 2nd sighting
    const bytes = (heap() - h0) / 16_384; // includes the flattened key copy
    c.verdictOf({ text: texts[0] });
    return { bytesPerCacheEntryMaxKey: bytes };
  },
  // Automata for 50k phrases (normalized + compact forms: 100k patterns).
  automata() {
    const r = new Rng(9);
    const word = () => {
      let w = "";
      for (let len = 5 + r.int(8); w.length < len; ) {
        const ch = String.fromCharCode(97 + r.int(26));
        if (ch !== w[w.length - 1]) w += ch; // the compact form collapses runs
      }
      return w;
    };
    const rules: Rule[] = [{ id: "big", kind: "phrase", severity: "block", patterns: Array.from({ length: 50_000 }, word), forms: ["normalized", "compact"] }];
    const h0 = heap();
    const c = new Cast({ rules, rate: false, repeat: false, cacheSize: 0 });
    const bytes = heap() - h0;
    c.verdictOf({ text: "x" });
    return { bytesEngineWith50kPhrases: bytes };
  },
  // One regex whose DFA is driven to its bounds (state explosion, many long random inputs).
  regex() {
    const h0 = heap();
    const re = new CompiledRegex("(a|b)*a(a|b){12}c");
    const r = new Rng(5);
    for (let k = 0; k < 50; k++) re.testString(Array.from({ length: 4000 }, () => (r.chance(0.5) ? "a" : "b")).join("") + "c");
    const bytes = heap() - h0;
    return { bytesRegexAtDfaBound: bytes, regexDfaStatesBuilt: re.dfaStats.states, regexDfaFlushes: re.dfaStats.flushes };
  },
};

if (process.argv[1]?.endsWith("worst.js") && argValue("--mem")) {
  process.stdout.write(JSON.stringify(MEMORY[argValue("--mem")!]()));
} else if (process.argv[1]?.endsWith("worst.js")) {
  const pinArg = argValue("--pin") ?? String(defaultPinCpu());
  const pin = pinArg === "none" ? { pinned: false, cpus: [] as number[], how: "off" } : pinSelf(pinArg.split(",").map(Number));
  raisePriority();
  console.log(`worst-case suite, pinned: ${pin.pinned ? pin.cpus.join(",") : pin.how}\n`);
  const results: Record<string, unknown> = {};
  for (const [name, cast] of [
    ["default rules, cache off, behaviour off", new Cast({ rules: defaultRules, cacheSize: 0, rate: false, repeat: false })],
    ["default rules + gate-always regex + nested-pattern trap", new Cast({
      rules: [
        ...defaultRules,
        { id: "re.trap", kind: "regex", severity: "escalate", pattern: "(a|b)*a(a|b){12}c", gate: "always" },
        { id: "nest", kind: "phrase", severity: "log", wholeWord: false, patterns: Array.from({ length: 30 }, (_, i) => "x".repeat(i + 3)) },
      ],
      cacheSize: 0, rate: false, repeat: false,
    })],
  ] as const) {
    const fams = families();
    if (name.includes("trap")) {
      fams["regex trap (random a/b + c)"] = ((r) => (len: number) => Array.from({ length: len - 1 }, () => (r.chance(0.5) ? "a" : "b")).join("") + "c")(new Rng(1));
      fams["nested patterns (xxxx...)"] = (len: number) => "x".repeat(len);
    }
    console.log(`== ${name}`);
    console.log(`${"family".padEnd(30)} ${LENGTHS.map((l) => `${l}`.padStart(9)).join("")}   exponent   ns/unit@4096`);
    const curves = linearity(cast, fams);
    for (const c of curves) console.log(`${c.family.padEnd(30)} ${c.points.map((p) => (p.ns / 1000).toFixed(1).padStart(9)).join("")}   ${c.exponent.toFixed(2).padStart(8)}   ${c.nsPerUnitAtMax.toFixed(1).padStart(12)}`);
    const worst = curves.reduce((a, b) => (a.points[4].ns > b.points[4].ns ? a : b));
    console.log(`(µs per check) worst at 4096: ${worst.family} ${(worst.points[4].ns / 1000).toFixed(1)} µs -> ${Math.round(1e9 / worst.points[4].ns).toLocaleString()} msgs/s of pure worst-case traffic; max exponent ${Math.max(...curves.map((c) => c.exponent)).toFixed(2)}\n`);
    results[name] = curves;
  }
  // Each memory scenario in a fresh process: ArrayBuffer backing stores of earlier scenarios are
  // freed asynchronously after GC and would otherwise be subtracted from the next measurement.
  const { spawnSync } = await import("node:child_process");
  const mem: Record<string, number> = {};
  console.log("== memory (JS heap + ArrayBuffers after full GC, one fresh process per scenario)");
  for (const name of Object.keys(MEMORY)) {
    const r = spawnSync(process.execPath, ["--expose-gc", process.argv[1], "--mem", name], { encoding: "utf8" });
    Object.assign(mem, JSON.parse(r.stdout));
  }
  for (const [k, v] of Object.entries(mem)) console.log(`${k.padEnd(30)} ${Math.round(v).toLocaleString()}`);
  results.memory = mem;
  const json = argValue("--json");
  if (json) writeFileSync(json, JSON.stringify(results, null, 2));
}
