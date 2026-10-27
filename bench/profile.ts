/**
 * Profiling driver: runs one workload in a tight loop so a profiler sees only the hot path.
 *
 *   node --cpu-prof --cpu-prof-dir=prof dist/bench/profile.js <workload> [seconds]
 *   node --trace-deopt dist/bench/profile.js <workload> 2 | grep -c "bailout"
 *   node dist/bench/profile-summary.js prof/<file>.cpuprofile 20 --lines   self-time table
 *
 * (On Windows keep --cpu-prof-dir short: a path over 260 characters makes V8 hang at exit.)
 * The same workloads drive bench/ab.ts, which compares two builds of cast.
 */
import * as current from "../src/index.js";
import type { ChatMessage, Rule } from "../src/index.js";
import { generateCorpus } from "../tools/corpus.js";
import { Rng } from "../tools/rng.js";
import { simulateStream } from "../tools/simulate.js";

/** What a workload needs from a cast build (bench/ab.ts passes an older build's module). */
export interface CastModule {
  Cast: typeof current.Cast;
  defaultRules: Rule[];
}
export type Engine = { check(m: ChatMessage): unknown; verdictOf(m: ChatMessage): unknown };
export interface Workload { cast: Engine; pool: ChatMessage[]; check: boolean }

export const WORKLOADS = ["mix", "mixv", "regextrap", "hotchannel", "ascii2000", "ascii64", "unicode", "links", "nfkd", "rules50k", "regex", "users", "clean"];

export function workload(name: string, mod: CastModule = current): Workload {
  const { Cast, defaultRules } = mod;
  const content = { rules: defaultRules, rate: false as const, repeat: false as const, cacheSize: 0 };
  const ascii = Array.from({ length: 50 }, (_, k) => ({ text: `hello chat this is a normal message number ${k} `.repeat(50).slice(0, 2000) }));
  const clean = () => generateCorpus(1337).filter((s) => s.category === "clean").map((s) => ({ text: s.text }));
  switch (name) {
    case "ascii2000": return { cast: new Cast(content), pool: ascii, check: false };
    case "ascii64": return { cast: new Cast(content), pool: ascii.map((m) => ({ text: m.text.slice(0, 64) })), check: false };
    case "clean": return { cast: new Cast(content), pool: clean(), check: false };
    case "unicode": return { cast: new Cast(content), pool: [{ text: "привет как дела ".repeat(130).slice(0, 2000) }, { text: "héllo wörld çà và ñandú ".repeat(84).slice(0, 2000) }], check: false };
    case "links": return { cast: new Cast(content), pool: [{ text: "http://x.com/ ".repeat(140) }], check: false };
    case "nfkd": return { cast: new Cast(content), pool: [{ text: "ﷺ".repeat(2000) }], check: false };
    case "rules50k": {
      const r = new Rng(9);
      const word = () => { let w = ""; for (let len = 5 + r.int(8); w.length < len; ) { const ch = String.fromCharCode(97 + r.int(26)); if (ch !== w[w.length - 1]) w += ch; } return w; };
      const rules: Rule[] = [{ id: "big", kind: "phrase", severity: "block", patterns: Array.from({ length: 50_000 }, word), forms: ["normalized", "compact"] }];
      return { cast: new Cast({ rules, rate: false, repeat: false, cacheSize: 0 }), pool: clean(), check: false };
    }
    case "regex": {
      const rules: Rule[] = [{ id: "re", kind: "regex", severity: "escalate", pattern: "(a|b|c|d)+(x|y)*\\b(free|win) [a-z]+ now", gate: "always" }];
      return { cast: new Cast({ rules, rate: false, repeat: false, cacheSize: 0 }), pool: ascii, check: false };
    }
    case "regextrap": {
      // A gate-always regex whose DFA explodes, on hostile 4096-char input (bench/worst.ts family).
      const rules: Rule[] = [{ id: "re", kind: "regex", severity: "escalate", pattern: "(a|b)*a(a|b){12}c", gate: "always" }];
      const r = new Rng(1);
      const pool = Array.from({ length: 8 }, () => ({ text: Array.from({ length: 4095 }, () => (r.chance(0.5) ? "a" : "b")).join("") + "c" }));
      return { cast: new Cast({ rules, rate: false, repeat: false, cacheSize: 0 }), pool, check: false };
    }
    case "hotchannel": {
      // One very busy channel: 1,000 msgs/s (a message every ms), 5k users, stream-sim texts.
      const lines = simulateStream(7).map((m) => m.text);
      const pool = Array.from({ length: 20_000 }, (_, i) => ({ text: lines[i % lines.length], userId: `h${(i * 7919) % 5000}`, channelId: "hot", timestamp: 1.7e12 + i + 0.5 }));
      return { cast: new Cast({ rules: defaultRules }), pool, check: false };
    }
    case "users": {
      // Behaviour state under churn: 200k distinct users over 2k channels, cache off.
      const pool = Array.from({ length: 200_000 }, (_, i) => ({ text: `hello there friend ${i % 97}`, userId: `user_${(i * 7919) % 200_000}`, channelId: `ch${i % 2000}`, timestamp: 1e12 + i * 3 }));
      return { cast: new Cast({ rules: defaultRules, cacheSize: 0 }), pool, check: false };
    }
    case "mixv": {
      // The production mix through verdictOf(): the hot path (no result object).
      const w = workload("mix", mod);
      return { ...w, check: false };
    }
    default: {
      const rng = new Rng(5);
      const bad = generateCorpus(1337).filter((s) => s.expect !== "allow").map((s) => s.text);
      const pool = simulateStream(7).map((m) => (rng.chance(0.03) ? { ...m, text: rng.pick(bad) } : m));
      return { cast: new Cast({ rules: defaultRules }), pool, check: true };
    }
  }
}

/**
 * One pass over the pool. Messages with timestamps are shifted forward by an hour per pass, so
 * behaviour state sees time move on (as in a live stream) instead of a replay of the same hour.
 */
export function makePass(w: Workload): () => void {
  const base = w.pool.map((m) => m.timestamp);
  // A fresh copy of the loop per call (new Function = its own SharedFunctionInfo, so its own
  // feedback vector and optimized code). With one shared closure, two builds' engines meet at
  // the same `cast.check(m)` call site: it goes polymorphic and favours whichever map it saw
  // first. An A/A run measured that bias at 2-4%.
  const factory = new Function("cast", "pool", "check", "base", `
    let shift = 0;
    return function pass() {
      shift += 3600000;
      for (let i = 0; i < pool.length; i++) {
        const m = pool[i];
        const t = base[i];
        if (t !== undefined) m.timestamp = t + shift;
        if (check) cast.check(m);
        else cast.verdictOf(m);
      }
    };`) as (cast: Engine, pool: ChatMessage[], check: boolean, base: (number | undefined)[]) => () => void;
  return factory(w.cast, w.pool, w.check, base);
}

if (process.argv[1]?.endsWith("profile.js")) {
  const name = process.argv[2] ?? "mix";
  const seconds = Number(process.argv[3] ?? 5);
  const w = workload(name);
  const pass = makePass(w);
  let n = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < seconds * 1000) {
    pass();
    n += w.pool.length;
  }
  const ms = performance.now() - t0;
  console.log(`${name}: ${n} msgs, ${((ms * 1e6) / n).toFixed(0)} ns/msg`);
}
