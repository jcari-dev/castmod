import { test } from "node:test";
import assert from "node:assert/strict";
import { AhoCorasick } from "../src/aho.js";
import { Rng } from "../tools/rng.js";

const enc = (s: string) => Uint16Array.from(s, (c) => c.charCodeAt(0));

function naive(patterns: string[], text: string): string[] {
  const out: string[] = [];
  patterns.forEach((p, id) => {
    for (let i = text.indexOf(p); i !== -1; i = text.indexOf(p, i + 1)) out.push(`${id}@${i + p.length}`);
  });
  return out.sort();
}

function ac(patterns: string[], text: string): string[] {
  const a = new AhoCorasick(patterns.map(enc));
  const out: string[] = [];
  a.scan(enc(text), text.length, (id, end) => void out.push(`${id}@${end}`));
  return out.sort();
}

test("classic example", () => {
  assert.deepEqual(ac(["he", "she", "his", "hers"], "ushers"), naive(["he", "she", "his", "hers"], "ushers"));
});

test("overlapping, nested and duplicate patterns", () => {
  const p = ["a", "aa", "aaa", "aa", "ab", "b"];
  assert.deepEqual(ac(p, "aaaabaa"), naive(p, "aaaabaa"));
});

test("property: matches naive search on random inputs", () => {
  const r = new Rng(42);
  for (let iter = 0; iter < 400; iter++) {
    const alpha = "abcd ".slice(0, 2 + r.int(4));
    const word = (n: number) => Array.from({ length: n }, () => alpha[r.int(alpha.length)]).join("");
    const patterns = Array.from({ length: 1 + r.int(12) }, () => word(1 + r.int(5)));
    const text = word(r.int(200));
    assert.deepEqual(ac(patterns, text), naive(patterns, text), JSON.stringify({ patterns, text }));
  }
});

test("characters outside the alphabet reset the automaton", () => {
  assert.deepEqual(ac(["abc"], "abXc abc"), ["0@8"]);
});

test("any() and early stop", () => {
  const a = new AhoCorasick(["x", "y"].map(enc));
  assert.equal(a.any(enc("aaa"), 3), false);
  assert.equal(a.any(enc("aya"), 3), true);
  let n = 0;
  a.scan(enc("xxxx"), 4, () => ++n === 2);
  assert.equal(n, 2);
});
