import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, ConfigError, defaultRules, Normalizer, type Rule } from "../src/index.js";
import { Rng } from "../tools/rng.js";

const RULES: Rule[] = [
  { id: "t.bad", kind: "phrase", severity: "block", patterns: ["badword"], forms: ["normalized", "compact"] },
  { id: "t.pair", kind: "phrase", severity: "escalate", patterns: ["bad word", "word salad"] },
  { id: "t.re", kind: "regex", severity: "escalate", pattern: "kill (your)?self" },
  { id: "t.allow", kind: "phrase", severity: "allow", patterns: ["badword island"], overrides: ["t.bad"] },
  { id: "t.caps", kind: "shape", severity: "escalate", maxCapsRatio: 0.5 },
  { id: "t.flood", kind: "shape", severity: "escalate", maxRepeatedRun: 4 },
];
const cast = new Cast({ rules: RULES, rate: false, repeat: false });

test("mask: plain match, nothing outside it touched", () => {
  assert.equal(cast.mask("hello badword there"), "hello ******* there");
  assert.equal(cast.mask("hello badword there", { keep: "first" }), "hello b****** there");
  assert.equal(cast.mask("hello badword there", { keep: "first-last", char: "#" }), "hello b#####d there");
  assert.equal(cast.mask("BADWORD, ok?"), "*******, ok?");
});

test("mask: disguises are masked where they sit in the original text", () => {
  assert.equal(cast.mask("b.a.d.w.o.r.d!"), "*************!"); // separators inside the match are masked too
  assert.equal(cast.mask("f.r.e.e b.a.d.w.o.r.d"), "f.r.e.e *************");
  assert.equal(cast.mask("ｂａｄｗｏｒｄ ok"), "******* ok"); // fullwidth
  assert.equal(cast.mask("bad\u200Bword yes"), "******* yes"); // zero-width space dropped inside the match
  assert.equal(cast.mask("x \u200Bbadword\u200D y"), "x \u200B******* y"); // invisible before the match stays
  assert.equal(cast.mask("baaaddwoorrd"), "************"); // stretched letters
  assert.equal(cast.mask("b4dw0rd"), "*******"); // leetspeak on the compact surface
});

test("mask: surrogate pairs", () => {
  assert.equal(cast.mask("😀 badword 😀"), "😀 ******* 😀");
  assert.equal(cast.mask("😀badword😀"), "😀*******😀");
  // Mathematical bold letters are one code point each but two UTF-16 units: one char per letter.
  assert.equal(cast.mask("𝐛𝐚𝐝𝐰𝐨𝐫𝐝 hi", { char: "🙈" }), "🙈🙈🙈🙈🙈🙈🙈 hi");
});

test("mask: combining marks", () => {
  assert.equal(cast.mask("b\u0300adwo\u0301rd x"), "******* x"); // marks dropped with their letter
  assert.equal(cast.mask("bàdwórd x", { keep: "first" }), "b****** x");
  assert.equal(cast.mask("cafe\u0301 badword"), "cafe\u0301 *******"); // marks outside the match stay
  assert.equal(cast.mask("b\u0336a\u0336d\u0336w\u0336o\u0336r\u0336d\u0336"), "*******"); // strikethrough overlay
});

test("mask: overlapping and repeated matches merge into one span", () => {
  assert.equal(cast.mask("a bad word salad here"), "a *** **** ***** here");
  assert.equal(cast.mask("bad word salad", { keep: "first" }), "b** w*** s****");
  assert.equal(cast.mask("badword badword"), "******* *******");
  // A letter run that crosses words folds to one compact unit: the mask stays inside the match.
  assert.equal(cast.mask("a.b badword dog"), "a.b ******* dog");
  assert.equal(cast.mask("bb badword dd"), "bb ******* dd");
});

test("mask: empty and clean input", () => {
  assert.equal(cast.mask(""), "");
  assert.equal(cast.mask("   "), "   ");
  assert.equal(cast.mask("nothing to see"), "nothing to see");
  assert.equal(cast.mask("\u200B"), "\u200B");
});

test("mask: regex matches are masked by whole words", () => {
  assert.equal(cast.mask("go kill yourself now"), "go **** ******** now");
  assert.equal(cast.mask("KILL YOURSELF lol", { keep: "first" }), "K*** Y******* lol");
  assert.equal(cast.mask("kill self, then kill yourself"), "**** ****, then **** ********");
  // With $, only the match at the real end of the text is masked.
  const end = new Cast({ rules: [{ id: "e", kind: "regex", severity: "block", pattern: "buy now$" }] });
  assert.equal(end.mask("buy now buy now"), "buy now *** ***");
});

test("mask: shape and behaviour signals never mask", () => {
  const caps = "THIS IS ALL CAPS SHOUTING HERE";
  assert.notEqual(cast.checkText(caps).verdict, "allow");
  assert.equal(cast.mask(caps), caps);
  assert.equal(cast.mask("noooooooooo"), "noooooooooo");
  const links = new Cast({ rules: [{ id: "t.link", kind: "domain", severity: "block", domains: ["scam.example"] }] });
  assert.equal(links.checkText("see scam.example").verdict, "block");
  assert.equal(links.mask("see scam.example"), "see scam.example");
});

test("mask: allow rules suppress what they name, as in check()", () => {
  assert.equal(cast.checkText("badword island trip").verdict, "allow");
  assert.equal(cast.mask("badword island trip"), "badword island trip");
});

test("mask: rules option limits what is masked", () => {
  assert.equal(cast.mask("badword and kill yourself", { rules: ["t.re"] }), "badword and **** ********");
  assert.equal(cast.mask("badword and kill yourself", { rules: ["t.*"] }), "******* and **** ********");
  assert.equal(cast.mask("badword and kill yourself", { rules: ["other.*"] }), "badword and kill yourself");
  // A compact-only hit belongs to its rule's id ("t.bad@compact" counts as "t.bad").
  const shadow = new Cast({ rules: [{ id: "t.s", kind: "phrase", severity: "block", compactSeverity: "escalate", patterns: ["badword"], forms: ["normalized", "compact"] }] });
  assert.equal(shadow.mask("b.a.d.w.o.r.d", { rules: ["t.s"] }), "*************");
});

test("mask: bad options throw ConfigError", () => {
  const bad: unknown[] = [{ char: "" }, { char: "ab" }, { char: " " }, { char: "\u200B" }, { char: 5 }, { keep: "last" }, { keep: true }, { rules: "t.bad" }, { rules: [""] }, { rules: [3] }, { colour: "red" }, null, "x", []];
  for (const o of bad) assert.throws(() => cast.mask("badword", o as never), ConfigError, JSON.stringify(o));
  assert.throws(() => cast.mask("badword", { keep: "last" as never }), /keep must be "none", "first" or "first-last" \(got "last"\)/);
  assert.throws(() => cast.mask("badword", { colour: "red" } as never), /unknown option "colour"/);
  // One code point, even outside the BMP, is fine.
  assert.equal(cast.mask("badword", { char: "🙈" }), "🙈🙈🙈🙈🙈🙈🙈");
  // Options are checked even when nothing matches.
  assert.throws(() => cast.mask("", { char: "" }), ConfigError);
});

test("mask: bidi controls that hide a match in display order mask the whole text", () => {
  const t = "\u202Edrowdab";
  assert.equal(cast.checkText(t).verdict, "block");
  assert.equal(cast.mask(t), "*******"); // the control is dropped, the letters masked
});

test("mask: text past maxInputLength is not scanned", () => {
  const short = new Cast({ rules: RULES, maxInputLength: 16 });
  assert.equal(short.mask("badword ......... badword"), "******* ......... badword");
});

test("mask: deterministic, and the same on a fresh engine", () => {
  const other = new Cast({ rules: RULES, rate: false, repeat: false });
  const rng = new Rng(7);
  const parts = ["badword", "b.a.d.w.o.r.d", "ｂａｄ", "word", "salad", "bad", "kill", "yourself", "😀", "\u200B", "\u0301", " ", "  ", "x", "é", "Ⓑⓐⓓ"];
  for (let k = 0; k < 2000; k++) {
    let t = "";
    const n = rng.int(8);
    for (let j = 0; j < n; j++) t += parts[rng.int(parts.length)];
    const a = cast.mask(t, { keep: "first" });
    assert.equal(a, cast.mask(t, { keep: "first" }), t);
    assert.equal(a, other.mask(t, { keep: "first" }), t);
    // A text check() allows has nothing to mask.
    if (cast.checkText(t).verdict === "allow" && cast.checkText(t).reasons.length === 0) assert.equal(a, t, JSON.stringify(t));
  }
});

test("mask: whatever surrounds a match is copied unchanged", () => {
  const rng = new Rng(11);
  const safe = ["hello", "😀", "café", "x", "a.b", "\u200B", " ", ", ", "ｏｋ", "ok?"];
  for (let k = 0; k < 1000; k++) {
    let pre = "", post = "";
    for (let j = rng.int(4); j > 0; j--) pre += safe[rng.int(safe.length)];
    for (let j = rng.int(4); j > 0; j--) post += safe[rng.int(safe.length)];
    const t = `${pre} badword ${post}`;
    assert.equal(cast.mask(t), `${pre} ******* ${post}`, JSON.stringify(t));
  }
});

test("mask: tracked normalizer pass gives the same surfaces as the normal one", () => {
  const a = new Normalizer(512), b = new Normalizer(512);
  const rng = new Rng(3);
  const pool = "abcXYZ 019.,!?@#_-'\u200B\u200D\u0301\u0336ｆｒｅｅ𝐛😀éßﬁ\u202E\u00A0\t";
  const cps = [...pool];
  for (let k = 0; k < 3000; k++) {
    let t = "";
    for (let j = rng.int(40); j > 0; j--) t += cps[rng.int(cps.length)];
    a.run(t);
    b.runTracked(t);
    if (b.displayDiffers()) continue; // tracked mode leaves out the display-order copy
    assert.equal(b.normString(), a.normString(), JSON.stringify(t));
    assert.deepEqual(b.compact.slice(0, b.compactLen), a.compact.slice(0, a.compactLen), JSON.stringify(t));
    assert.deepEqual(b.compactFlags.slice(0, b.compactLen), a.compactFlags.slice(0, a.compactLen), JSON.stringify(t));
    // Every output unit points inside the text, in order.
    for (let u = 0; u < b.normLen; u++) {
      assert.ok(b.normFrom![u] <= b.normTo![u] && b.normTo![u] <= t.length);
      if (u > 0) assert.ok(b.normFrom![u] >= b.normFrom![u - 1]);
    }
  }
});

test("mask: default rules mask their own disguised matches", () => {
  const d = new Cast({ rules: defaultRules });
  assert.equal(d.mask("FR33 f.o.l.l.o.w.e.r.s today", { rules: ["spam.*"] }).endsWith(" today"), true);
  assert.notEqual(d.mask("FR33 f.o.l.l.o.w.e.r.s today", { rules: ["spam.*"] }), "FR33 f.o.l.l.o.w.e.r.s today");
});
