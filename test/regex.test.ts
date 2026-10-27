import { test } from "node:test";
import assert from "node:assert/strict";
import { CompiledRegex, extractLiterals, parseRegex, RegexSyntaxError } from "../src/regex.js";
import { Rng } from "../tools/rng.js";

function randomPattern(r: Rng, depth = 0): string {
  const atoms = ["a", "b", " ", "c", ".", "\\w", "\\d", "\\s", "[ab]", "[^a]", "[a-c ]", "\\b", "^", "$", "1"];
  const k = r.int(depth > 2 ? 3 : 7);
  if (k === 0 || k === 1 || k === 2) {
    let a = r.pick(atoms);
    if (!["\\b", "^", "$"].includes(a) && r.chance(0.4)) a += r.pick(["*", "+", "?", "{2}", "{1,3}", "{0,2}", "*?", "+?"]);
    return a;
  }
  if (k === 3) return `(?:${randomPattern(r, depth + 1)}|${randomPattern(r, depth + 1)})`;
  if (k === 4) return `(${randomPattern(r, depth + 1)})${r.pick(["*", "+", "?", ""])}`;
  return randomPattern(r, depth + 1) + randomPattern(r, depth + 1);
}

test("differential: matches V8 RegExp on random patterns and inputs", () => {
  const r = new Rng(808);
  let checked = 0;
  for (let i = 0; i < 3000; i++) {
    const p = randomPattern(r);
    let ours: CompiledRegex;
    try {
      ours = new CompiledRegex(p);
    } catch (e) {
      if (e instanceof RegexSyntaxError) continue;
      throw e;
    }
    const js = new RegExp(p);
    for (let j = 0; j < 20; j++) {
      const s = Array.from({ length: r.int(12) }, () => r.pick(["a", "b", "c", " ", "1", "x"])).join("");
      assert.equal(ours.testString(s), js.test(s), `/${p}/ on ${JSON.stringify(s)}`);
      checked++;
    }
  }
  assert.ok(checked > 30_000, `only ${checked} checks`);
});

test("linear time on patterns that make backtracking engines explode", () => {
  const evil = ["(a+)+b", "(a|aa)*c", "(a*)*b", "(\\w+\\s?)+$x", "(.*a){12}x"];
  const input = "a".repeat(4000);
  for (const p of evil) {
    const re = new CompiledRegex(p);
    const t0 = performance.now();
    assert.equal(re.testString(input), false, p);
    assert.ok(performance.now() - t0 < 500, `/${p}/ took ${performance.now() - t0} ms`);
  }
});

test("unsupported syntax is rejected at load", () => {
  for (const p of ["(a)\\1", "(?=a)", "(?!a)", "(?<n>a)", "a{40}", "a{3,2}", "\\p{L}", "*a", "a**", "(a", "a)", "[a", "\\", "{1}", "\\k<n>", "\\07"]) {
    assert.throws(() => new CompiledRegex(p), RegexSyntaxError, p);
  }
});

test("literal extraction (codesearch prefilter)", () => {
  const lit = (p: string) => extractLiterals(parseRegex(p));
  assert.deepEqual(lit("\\bdm me for (promo|collab)\\b"), ["dm me for promo", "dm me for collab"]);
  assert.deepEqual(lit("promo\\w*"), ["promo"]);
  assert.deepEqual(lit("(free|cheap) (followers|viewers)")?.sort(), ["cheap followers", "cheap viewers", "free followers", "free viewers"]);
  assert.deepEqual(lit("(buy|get) \\d+ followers"), [" followers"]);
  assert.equal(lit("\\w+"), null);
  assert.equal(lit("ab|c"), null); // "c" is shorter than 3
  assert.equal(lit("(abc)?def?"), null); // "de" only: too short
  assert.deepEqual(lit("x*abcd"), ["abcd"]);
});

test("gating soundness: whenever a regex matches, one of its literals occurs", () => {
  const r = new Rng(91);
  for (let i = 0; i < 2000; i++) {
    const p = randomPattern(r) + r.pick(["abc", "bca", "(?:aab|bba)", "c1c"]) + randomPattern(r);
    let re: CompiledRegex;
    try {
      re = new CompiledRegex(p);
    } catch {
      continue;
    }
    if (!re.literals) continue;
    for (let j = 0; j < 30; j++) {
      const s = Array.from({ length: r.int(16) }, () => r.pick(["a", "b", "c", " ", "1", "abc", "bca", "aab", "bba", "c1c"])).join("");
      if (re.testString(s)) assert.ok(re.literals.some((l) => s.includes(l)), `/${p}/ matched ${JSON.stringify(s)} without any of ${JSON.stringify(re.literals)}`);
    }
  }
});

test("lazy DFA: identical to the NFA on random patterns, long inputs, non-ASCII, reused caches", () => {
  const r = new Rng(909);
  const alphabet = ["a", "b", "c", " ", "1", "x", "_", "\n", "\u00a0", "\u2028", "й", "ж", "語", "\uff21"];
  let checked = 0;
  for (let i = 0; i < 1500; i++) {
    const p = randomPattern(r);
    let re: CompiledRegex;
    try {
      re = new CompiledRegex(p);
    } catch (e) {
      if (e instanceof RegexSyntaxError) continue;
      throw e;
    }
    for (let j = 0; j < 30; j++) {
      const s = Array.from({ length: r.int(j < 20 ? 16 : 300) }, () => r.pick(alphabet)).join("");
      assert.equal(re.testString(s, "dfa"), re.testString(s, "nfa"), `/${p}/ on ${JSON.stringify(s)}`);
      checked++;
    }
  }
  assert.ok(checked > 30_000, `only ${checked} checks`);
});

test("lazy DFA: state explosion flushes the bounded cache, then falls back to the NFA (still linear)", () => {
  // (a|b)*a(a|b){12}: the DFA needs 2^13 states, far over the cache; results must not change.
  const re = new CompiledRegex("(a|b)*a(a|b){12}c");
  const r = new Rng(5);
  const s = Array.from({ length: 4000 }, () => (r.chance(0.5) ? "a" : "b")).join("") + "c";
  const t0 = performance.now();
  assert.equal(re.testString(s), re.testString(s, "nfa"));
  assert.ok(re.dfaStats.fallbacks > 0, JSON.stringify(re.dfaStats));
  // Many inputs on one instance: the cache fills, flushes, and every answer still matches the NFA.
  for (let i = 0; i < 40; i++) {
    const t = Array.from({ length: 400 }, () => (r.chance(0.5) ? "a" : "b")).join("") + "c";
    assert.equal(re.testString(t), re.testString(t, "nfa"));
  }
  assert.ok(re.dfaStats.flushes > 0, JSON.stringify(re.dfaStats));
  assert.ok(performance.now() - t0 < 2000, `${performance.now() - t0} ms`);
  // Unicode classes: \s covers U+00A0 and U+3000, \w is ASCII-only, '.' stops at U+2028.
  const u = new CompiledRegex(String.raw`\bx\s.y\b`);
  assert.equal(u.testString("x\u00a0zy"), true);
  assert.equal(u.testString("x\u3000\u2028y"), false);
  assert.equal(u.testString("ax zy"), false);
});

test("counted repetition (Turonova et al., USENIX Security 2022): bounded at load, linear at match time", () => {
  // Counter bounds and NFA size are capped at load time, so a counter cannot blow the automaton up.
  for (const p of ["a{33}", "((a{32}){32}){4}", "((a|b){0,32}){0,32}c", "((a{32}){32}){32}"]) assert.throws(() => new CompiledRegex(p), RegexSyntaxError, p);
  // The published attack shapes against non-backtracking matchers: counters after an unbounded
  // prefix (exponential DFA), nested counters, counters over word classes. Each must give the
  // NFA's answer and cost at most c x m per character (m = NFA states); c = 60 ns is ~10x the
  // measured constant, so only a superlinear or per-state blow-up fails it.
  const r = new Rng(3);
  const inputs = [
    Array.from({ length: 4096 }, () => (r.chance(0.5) ? "a" : "b")).join(""),
    Array.from({ length: 4096 }, () => (r.chance(0.2) ? " " : "abcxyz"[r.int(6)])).join(""),
    "x".repeat(4096),
  ];
  for (const p of [".*a.{32}", "(.*a){32}", "[^a]*a[^a]{32}$", String.raw`\w{1,32}x\w{1,32}`, "(a|b){32}c", "(a|b)*a(a|b){32}c", "(a{32}){32}", "(.{1,32}){1,32}", "(x{0,32}y?){32}z", String.raw`(\w{0,32}\s){0,32}z`]) {
    const re = new CompiledRegex(p);
    assert.ok(re.stateCount <= 4096);
    for (const s of inputs) {
      assert.equal(re.testString(s), re.testString(s, "nfa"), `/${p}/`);
      let best = Infinity;
      for (let k = 0; k < 3; k++) {
        const t0 = performance.now();
        re.testString(s);
        best = Math.min(best, performance.now() - t0);
      }
      const bound = (60e-6 * re.stateCount + 1e-3) * s.length; // ms
      assert.ok(best <= bound, `/${p}/ took ${best.toFixed(2)} ms > ${bound.toFixed(2)} ms (m = ${re.stateCount})`);
    }
  }
});
