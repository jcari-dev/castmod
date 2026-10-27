/**
 * Worst-case guarantees (docs/PERFORMANCE.md, "Worst-case guarantees"). Each test fails if a
 * bound is violated:
 *  - time linear in input length on hostile input families (timing with a wide margin: 8x the
 *    length may cost at most 20x; quadratic behaviour would cost 64x),
 *  - deterministic work bounds (automaton callbacks, regex DFA cache) that don't depend on timing,
 *  - memory bounded per user, per channel and per regex, and in total by the configured caps.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { AhoCorasick } from "../src/aho.js";
import { Cast, defaultRules, type ChatMessage } from "../src/index.js";
import { CompiledRegex } from "../src/regex.js";
import { sleepMs } from "../bench/env.js";
import { families } from "../bench/worst.js";
import { Rng } from "../tools/rng.js";

/** Minimum over batches of the mean time per check(): least sensitive to other processes. */
function minNs(cast: Cast, msgs: ChatMessage[]): number {
  for (let i = 0; i < 3; i++) for (const m of msgs) cast.check(m);
  let best = Infinity;
  for (let b = 0; b < 7; b++) {
    const t0 = process.hrtime.bigint();
    let n = 0;
    do {
      for (const m of msgs) cast.check(m);
      n += msgs.length;
    } while (Number(process.hrtime.bigint() - t0) < 3e6);
    best = Math.min(best, Number(process.hrtime.bigint() - t0) / n);
  }
  return best;
}

test("bounds: check() time is linear in input length on every hostile family", () => {
  const cast = new Cast({
    rules: [
      ...defaultRules,
      { id: "re.trap", kind: "regex", severity: "escalate", pattern: "(a|b)*a(a|b){12}c", gate: "always" },
      { id: "nest", kind: "phrase", severity: "log", wholeWord: false, patterns: Array.from({ length: 30 }, (_, i) => "x".repeat(i + 3)) },
    ],
    cacheSize: 0, rate: false, repeat: false,
  });
  const fams = families();
  const r = new Rng(1);
  fams["regex trap"] = (len) => Array.from({ length: len - 1 }, () => (r.chance(0.5) ? "a" : "b")).join("") + "c";
  fams["nested patterns"] = (len) => "x".repeat(len);
  const bad: string[] = [];
  for (const [name, gen] of Object.entries(fams)) {
    const at = (len: number) => minNs(cast, Array.from({ length: 3 }, (_, i) => ({ text: gen(len) + (i ? String(i) : "") })));
    const ratio = at(4096) / at(512);
    if (ratio > 20) bad.push(`${name}: 8x longer input cost ${ratio.toFixed(1)}x`);
  }
  assert.deepEqual(bad, []);
});

test("bounds: input beyond maxInputLength costs nothing extra (truncated before any scan)", () => {
  const cast = new Cast({ rules: defaultRules, cacheSize: 0, rate: false, repeat: false });
  const gen = families()["random printable ascii"];
  const base = gen(4096);
  const atCap = minNs(cast, [{ text: base }]);
  const huge = minNs(cast, [{ text: base + gen(60_000) }]);
  assert.ok(huge < atCap * 3, `64k input ${huge.toFixed(0)} ns vs 4k ${atCap.toFixed(0)} ns`);
  assert.ok(cast.check({ text: base + "x" }).reasons.includes("input.truncated"));
});

test("bounds: Aho-Corasick makes at most len x maxOutputs callbacks (nested-pattern trap)", () => {
  const pats = Array.from({ length: 30 }, (_, i) => Uint16Array.from("x".repeat(i + 3), (c) => c.charCodeAt(0)));
  const ac = new AhoCorasick(pats);
  assert.equal(ac.maxOutputs, 30);
  const text = new Uint16Array(4096).fill(120);
  let calls = 0;
  ac.scan(text, text.length, () => void calls++);
  assert.ok(calls <= text.length * ac.maxOutputs, `${calls} callbacks`);
});

test("bounds: the regex DFA cache never exceeds its limits, whatever the input", () => {
  const re = new CompiledRegex("(a|b)*a(a|b){12}c");
  const r = new Rng(9);
  let peak = 0;
  for (let k = 0; k < 30; k++) {
    const s = Array.from({ length: 4000 }, () => (r.chance(0.5) ? "a" : "b")).join("") + "c";
    assert.equal(re.testString(s), re.testString(s, "nfa"));
    const c = re.dfaCache();
    assert.ok(c.states <= c.maxStates && c.setWords <= c.maxSetWords, JSON.stringify(c));
    peak = Math.max(peak, c.states);
  }
  const c = re.dfaCache();
  assert.ok(c.tableBytes <= 128 * 1024, `${c.tableBytes} table bytes`);
  assert.ok(peak > 0);
  // Wide state sets (~120 NFA states per DFA state): here the SET budget binds before the state
  // count does (1024 states x 120 > 64k words). Without it this regex alone held ~0.5 MB of sets.
  const wide = new CompiledRegex("[ab]*(?:a[ab]{31}c|b[ab]{31}d|a[ab]{30}e|b[ab]{30}f|a[ab]{29}g|b[ab]{29}h|a[ab]{28}i|b[ab]{28}j)");
  for (let k = 0; k < 60; k++) {
    const s = Array.from({ length: 4000 }, () => (r.chance(0.5) ? "a" : "b")).join("") + "c";
    assert.equal(wide.testString(s), wide.testString(s, "nfa"));
    const w = wide.dfaCache();
    assert.ok(w.states <= w.maxStates && w.setWords <= w.maxSetWords, JSON.stringify(w));
  }
});

function heap(): number {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) return NaN;
  gc();
  sleepMs(30);
  gc();
  const m = process.memoryUsage();
  return m.heapUsed + m.arrayBuffers;
}

test("bounds: memory per tracked user and per tracked channel, and the caps hold", { skip: !(globalThis as { gc?: unknown }).gc && "needs --expose-gc (npm test)" }, () => {
  const T0 = 1_700_000_000_000;
  {
    const c = new Cast({ rules: [], maxTrackedKeys: 20_000, cacheSize: 0 });
    const h0 = heap();
    for (let i = 0; i < 20_000; i++) for (let j = 0; j < 4; j++) c.verdictOf({ text: `line number ${j} from someone`, userId: `user_${i}_padpad`, timestamp: T0 + i * 10 + j });
    const perUser = (heap() - h0) / 20_000;
    assert.ok(perUser < 320, `${perUser.toFixed(0)} bytes per tracked user`);
    // 5x the cap: still exactly the cap.
    for (let i = 0; i < 100_000; i++) c.verdictOf({ text: "hi", userId: `churn_${i}`, timestamp: T0 + 1e7 + i });
    assert.equal(c.behavior!.trackedUsers, 20_000);
  }
  {
    const c = new Cast({ rules: [], rate: false, maxTrackedKeys: 16_000, cacheSize: 0 }); // channel cap max(1024, 16000 >> 4) = 1024
    const h0 = heap();
    let t = T0;
    for (let ch = 0; ch < 1024; ch++) for (let rep = 0; rep < 2; rep++) for (let l = 0; l < 140; l++) c.verdictOf({ text: `distinct long line number ${l} for the table`, channelId: `channel_${ch}`, timestamp: (t += 1) });
    const perChannel = (heap() - h0) / 1024;
    assert.ok(perChannel < 8 * 1024, `${perChannel.toFixed(0)} bytes per full channel`);
    for (let ch = 0; ch < 5000; ch++) c.verdictOf({ text: "hello there everyone", channelId: `other_${ch}`, timestamp: (t += 1) });
    assert.equal(c.behavior!.trackedChannels, 1024);
  }
});
