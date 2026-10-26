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
