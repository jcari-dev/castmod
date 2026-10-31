/**
 * The fast paths of docs/PERFORMANCE.md ("Fast paths on normal chat") skip work only when it
 * provably cannot change a result. Each test below targets one skip and fails if that skip is
 * made unsound (checked by breaking each one on purpose: see the comment on each test).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules, type Rule } from "../src/index.js";
import { displayOrder, Normalizer } from "../src/normalize.js";
import { Rng } from "../tools/rng.js";

const phrase = (patterns: string[], forms: ("normalized" | "compact")[] = ["normalized", "compact"], id = "p"): Rule => ({ id, kind: "phrase", severity: "block", patterns, forms });
const fresh = (rules: Rule[]) => new Cast({ rules, rate: false, repeat: false, cacheSize: 0 });

test("ASCII-only patterns: text that folds to ASCII is still scanned", () => {
  // Breaking it: not counting folded units (fullwidth, math letters, lookalikes) in asciiUnits.
  const c = fresh([phrase(["free"])]);
  assert.equal(c.verdictOf({ text: "ｆｒｅｅ" }), "block"); // fullwidth
  assert.equal(c.verdictOf({ text: "\u{1d41f}\u{1d42b}\u{1d41e}\u{1d41e}" }), "block"); // math bold
  assert.equal(c.verdictOf({ text: "frее" }), "block"); // Cyrillic lookalikes
  assert.equal(c.verdictOf({ text: "ありがとう ｆ ｒ ｅ ｅ" }), "block"); // spaced out, compact surface
  assert.equal(c.verdictOf({ text: "ありがとう" }), "allow");
});

test("ASCII-only patterns: leetspeak symbols count as ASCII units", () => {
  // Breaking it: counting only letters and digits (lo !== 0), not compact-only symbols (cp !== 0).
  const c = fresh([phrase(["scam"], ["compact"])]);
  assert.equal(c.verdictOf({ text: "$c@m" }), "block");
  assert.equal(c.verdictOf({ text: "あ $c@m" }), "block");
  assert.equal(c.verdictOf({ text: "あ $c@" }), "allow");
  const d = fresh([phrase(["sas"], ["compact"])]);
  assert.equal(d.verdictOf({ text: "あ $@$" }), "block"); // symbols only: no ASCII letter at all
});

test("non-ASCII patterns are always scanned", () => {
  // Breaking it: skipping on asciiUnits === 0 without checking the automaton's alphabet.
  const c = fresh([phrase(["привет"]), phrase(["ありがとう"], ["normalized"], "q")]);
  assert.equal(c.verdictOf({ text: "привет" }), "block");
  assert.equal(c.verdictOf({ text: "どうもありがとう" }), "allow"); // inside a longer word
  assert.equal(c.verdictOf({ text: "どうも ありがとう" }), "block");
});

test("ASCII-only patterns: a bidi display surface is counted too", () => {
  // Breaking it: letting the display pass overwrite asciiUnits instead of adding to it.
  const c = fresh([phrase(["free"])]);
  assert.equal(c.verdictOf({ text: "\u202eeerf" }), "block");
  assert.equal(c.verdictOf({ text: "あ \u202eeerf\u202c い" }), "block");
  // Backspaces erase the word from the display order, so only the stored order holds ASCII.
  assert.equal(c.verdictOf({ text: "あ free\b\b\b\b" }), "block");
});

test("shape skip: each kind of shape limit still fires just past its threshold", () => {
  // Breaking it: dropping any one clause of shapesMayFire.
  const shapes: Rule[] = [
    { id: "run", kind: "shape", severity: "escalate", maxRepeatedRun: 5 },
    { id: "caps", kind: "shape", severity: "escalate", maxCapsRatio: 0.5 },
    { id: "len", kind: "shape", severity: "escalate", maxLength: 30 },
    { id: "reps", kind: "shape", severity: "escalate", maxPhraseRepeats: 2 },
  ];
  const c = new Cast({ rules: shapes, rate: false, repeat: false, cacheSize: 0 });
  const reasons = (t: string) => c.check({ text: t }).reasons;
  assert.deepEqual(reasons("aaaaa"), []);
  assert.deepEqual(reasons("aaaaaa"), ["run"]);
  assert.deepEqual(reasons("ABCDEFabcdef"), []);
  assert.deepEqual(reasons("ABCDEFGabcde"), ["caps"]);
  assert.deepEqual(reasons("x".repeat(15) + " " + "y".repeat(14)), ["run"]);
  assert.deepEqual(reasons("abc def ghi jkl mno pqr stu vwx"), ["len"]);
  assert.deepEqual(reasons("hello there friend ".repeat(3)), ["len", "reps"]);
});

test("probe routing: non-ASCII after the probed prefix still takes the Unicode path", () => {
  // Breaking it: trusting the probe alone for texts longer than it.
  const nz = new Normalizer(4096);
  nz.run("a".repeat(31) + "é");
  assert.equal(nz.route, 1);
  nz.run("hello chat ".repeat(10) + "é");
  assert.equal(nz.route, 1);
  assert.equal(nz.normString(), ("hello chat ".repeat(10) + "e").trim());
  nz.run("hello chat ".repeat(10));
  assert.equal(nz.route, 0);
  nz.run("é" + "a".repeat(40));
  assert.equal(nz.route, 1);
});

test("script counts start from zero on every text", () => {
  // Breaking it: not clearing a bucket after a text that used it.
  const nz = new Normalizer(4096);
  nz.run("привет как дела");
  const cyr = nz.foreignScript;
  assert.equal(nz.foreignLetters, 13);
  nz.run("ありがとう");
  assert.notEqual(nz.foreignScript, cyr);
  assert.equal(nz.foreignLetters, 5);
  nz.run("hello");
  assert.equal(nz.foreignScript, 0);
  assert.equal(nz.foreignLetters, 0);
  nz.run("да");
  assert.equal(nz.foreignScript, cyr);
  assert.equal(nz.foreignLetters, 2);
});

test("bidi display order: run-level reversal gives the same output as the per-character version", () => {
  // The digest was computed with the per-character implementation it replaced,
  // on 20,000 seeded texts of 1 to 2,500 code points drawn from bidi controls, deletion controls,
  // paragraph separators, RTL and LTR letters, marks, surrogates and emoji.
  const pool = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x200e, 0x200f, 0x61c, 8, 127, 10, 13, 0x2029, 0x1c, 0x85, 0x5d0, 0x5d1, 0x627, 0x628, 97, 98, 99, 65, 49, 50, 32, 46, 33, 0x430, 0x3042, 0x4e00, 0x301, 0x200b, 0xd835, 0xdc1a, 0xd800, 0x1f600];
  const r = new Rng(11);
  let a = 0x811c9dc5;
  let moved = 0;
  for (let t = 0; t < 20000; t++) {
    const len = 1 + r.int(t % 10 === 0 ? 2500 : 40);
    let s = "";
    for (let i = 0; i < len; i++) s += String.fromCodePoint(pool[r.int(pool.length)]);
    const o = displayOrder(s);
    if (o === null) {
      a = Math.imul(a ^ 0xffff, 0x01000193);
      continue;
    }
    moved++;
    for (let i = 0; i < o.length; i++) a = Math.imul(a ^ o.charCodeAt(i), 0x01000193);
    a = Math.imul(a ^ 0xfffe, 0x01000193);
  }
  assert.equal(`${moved}:${(a >>> 0).toString(16)}`, "16537:2e344828");
});

