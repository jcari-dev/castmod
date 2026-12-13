import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules } from "../src/index.js";
import { displayOrder, Normalizer } from "../src/normalize.js";
import { punycodeDecode, skeleton } from "../src/domains.js";
import { domainToUnicode } from "node:url";
import { readFileSync } from "node:fs";
import { EVASIONS, OPT_IN_RULES, runEvasion } from "../tools/evasion.js";
import { Rng } from "../tools/rng.js";

const def = new Cast({ rules: defaultRules, rate: false, repeat: false });
const opt = new Cast({ rules: OPT_IN_RULES, rate: false, repeat: false });

for (const family of new Set(EVASIONS.map((e) => e.family))) {
  test(`evasion catalogue: ${family}`, () => {
    for (const e of EVASIONS.filter((x) => x.family === family)) {
      const { verdict, reasons } = runEvasion(e, def, opt);
      assert.equal(verdict, e.verdict, `${e.name} (${e.outcome}): ${JSON.stringify(e.text)} -> ${verdict} [${reasons}]`);
      if (e.reason !== undefined) assert.ok(reasons.includes(e.reason), `${e.name}: expected reason ${e.reason}, got [${reasons}]`);
    }
  });
}

test("display order: the UAX #9 cases that reorder Latin text", () => {
  assert.equal(displayOrder("\u202eabc"), "cba");
  assert.equal(displayOrder("\u202eabc\u202c def"), "cba def");
  // LRO nested in RLO: the inner run is reversed twice, so it reads forward but moves.
  assert.equal(displayOrder("a\u202eb\u202dcd\u202c\u202ce"), "acdbe");
  // An RTL paragraph (first strong is RLM) with RLMs between the words swaps the words.
  assert.equal(displayOrder("\u200ffollowers \u200ffree"), "free followers");
  // Paragraphs are independent.
  assert.equal(displayOrder("x\n\u202edab\nz"), "x\nbad\nz");
  // Nothing moves: null, so callers skip the extra surface.
  assert.equal(displayOrder("\u200eplain"), null);
  assert.equal(displayOrder("hello"), null);
  assert.equal(displayOrder(""), null);
});

test("display order: unterminated, unmatched and too-deep controls stay bounded", () => {
  assert.equal(displayOrder("\u202c\u2069abc"), null); // stray PDF / PDI are ignored
  const deep = "\u202e\u202d".repeat(100) + "abc";
  const t0 = performance.now();
  displayOrder(deep.repeat(20));
  assert.ok(performance.now() - t0 < 50);
});

test("bidi display surface: appended behind a barrier, shape stats unchanged", () => {
  const nz = new Normalizer(500);
  nz.run(`\u202e${"drowdab"}`);
  assert.equal(nz.normString(), "drowdab \n badword");
  assert.equal(nz.compactString(), "drowdab\nbadword");
  assert.equal(nz.letters, 7); // the stored text's letters, not doubled
});

test("bidi display surface: the seam never joins the two surfaces into a phrase", () => {
  const c = new Cast({ rules: [{ id: "p", kind: "phrase", severity: "block", patterns: ["alpha beta"], forms: ["normalized", "compact"] }], rate: false, repeat: false });
  assert.equal(c.check({ text: "alpha \u202eateb" }).verdict, "block"); // displays "alpha beta"
  assert.equal(c.check({ text: "\u202eahpla\u202c beta" }).verdict, "block"); // displays "alpha beta"
  // Stored "ateb alpha" displays "beta alpha": the stored surface ends with "alpha" and the
  // display surface starts with "beta", but no one sees "alpha beta".
  assert.equal(c.check({ text: "\u202eateb\u202c alpha" }).verdict, "allow");
  // Regex rules test each order on its own: no \s across the seam, and anchors work in both.
  const re = new Cast({ rules: [
    { id: "s", kind: "regex", severity: "block", pattern: "alpha\\s+beta" },
    { id: "a", kind: "regex", severity: "block", pattern: "^gamma delta$" },
  ], rate: false, repeat: false });
  assert.equal(re.check({ text: "\u202eateb\u202c alpha" }).verdict, "allow");
  assert.deepEqual(re.check({ text: "\u202eatled ammag" }).reasons, ["a"]); // displays "gamma delta"
});

test("links: styled letters outside the BMP fold into the host like any other lookalike", () => {
  const c = new Cast({ rules: [{ id: "d", kind: "domain", severity: "block", domains: ["evil.com"] }], rate: false, repeat: false });
  for (const t of ["see evil.com", "see \u{1D41E}\u{1D42F}\u{1D422}\u{1D425}.com"]) assert.equal(c.check({ text: t }).verdict, "block", t);
});

test("punycode decoder agrees with node:url (ICU) on random labels", () => {
  const r = new Rng(5);
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789-äöüéèçñøåжщфыйαβγδ中文日本한국";
  let checked = 0;
  for (let i = 0; i < 3000; i++) {
    let label = "";
    for (let k = 1 + r.int(12); k > 0; k--) label += alphabet[r.int(alphabet.length)];
    const ascii = new URL(`http://${label}.com`).hostname.split(".")[0];
    if (!ascii.startsWith("xn--")) continue;
    const want = domainToUnicode(`${ascii}.com`).split(".")[0];
    const got = punycodeDecode(ascii.slice(4));
    assert.ok(got !== null, ascii);
    assert.equal(String.fromCodePoint(...got!), want, ascii);
    checked++;
  }
  assert.ok(checked > 1000);
  for (const bad of ["", "-", "a-", "99999999999", "zzzzzzzzzzzzzzzz", "a".repeat(200)]) punycodeDecode(bad); // never throws
});

test("ASCII skeleton", () => {
  assert.equal(skeleton("y0utube.com"), skeleton("youtube.com"));
  assert.equal(skeleton("rnicrosoft.com"), skeleton("microsoft.com"));
  assert.equal(skeleton("tvvitch.tv"), skeleton("twitch.tv"));
  assert.equal(skeleton("github.com"), skeleton("g1thub.com"));
  assert.notEqual(skeleton("youtube.com"), skeleton("yotube.com"));
});

test("lookalike link checks only run for hosts no rule covers (exact matches keep their rule)", () => {
  const c = new Cast({ rules: defaultRules, rate: false, repeat: false });
  for (const t of ["https://clips.twitch.tv/x", "https://www.youtube.com/watch", "https://github.com/a/b", "https://en.wikipedia.org/wiki/X"]) {
    const r = c.check({ text: t });
    assert.equal(r.verdict, "allow", t);
    assert.ok(!r.reasons.includes("link.homograph"), t);
  }
});

test("compact matching keeps letter runs for short patterns: coot is not cot, bet is not beet", () => {
  // Neutral stand-ins: a short pattern and an everyday word that differs only by a doubled letter.
  const c = new Cast({ rules: [{ id: "w", kind: "phrase", severity: "block", patterns: ["cot", "beet"], forms: ["normalized", "compact"] }], rate: false, repeat: false });
  for (const t of ["a coot on the lake", "lots of coots", "bet on it", "co ot"]) assert.equal(c.check({ text: t }).verdict, "allow", t);
  // The terms themselves, spaced, dotted, leet and stretched 3+ times still match.
  for (const t of ["cot", "c o t", "c.o.t", "b e e t", "b33t", "beeeeet", "c0t"]) assert.equal(c.check({ text: t }).verdict, "block", t);
  // Long terms still match with one letter doubled (a typo or a disguise).
  assert.equal(new Cast({ rules: defaultRules, rate: false, repeat: false }).check({ text: "placeholderbaddword" }).verdict, "block");
  const why = c.explain({ text: "coot" }).matches.find((m) => m.stage === "compact");
  assert.ok(why && !why.accepted && /doubled or single letter/.test(why.why));
  // A neighbouring word that ends or starts with the same letter is not part of the run.
  for (const t of ["tic c.o.t", "c.o.t today", "tic c o t too", "cab b.e.e.t"]) {
    assert.equal(c.check({ text: t }).verdict, "block", t);
    assert.notEqual(c.mask(t), t, t);
  }
  for (const t of ["c.o.t t", "tic co ot"]) assert.equal(c.check({ text: t }).verdict, "allow", t);
});

test("mask() follows the same letter-run rule as check(): coot is not masked when the list has cot", () => {
  // Neutral stand-ins for a short list word and an everyday word one doubled letter away.
  const c = new Cast({ rules: [{ id: "w", kind: "phrase", severity: "block", patterns: ["cot", "beet"], forms: ["normalized", "compact"] }], rate: false, repeat: false });
  assert.equal(c.mask("a coot on the lake"), "a coot on the lake");
  assert.equal(c.mask("bet on it"), "bet on it");
  assert.notEqual(c.mask("a cot here"), "a cot here");
  assert.notEqual(c.mask("c o t"), "c o t");
  assert.notEqual(c.mask("cooooot"), "cooooot");
  // Property: on every golden input, mask() changes the text exactly when check() reports the rule.
  const { rows } = JSON.parse(readFileSync("test/golden/verdicts.json", "utf8")) as { rows: { text: string }[] };
  const r = new Rng(9);
  const extra = Array.from({ length: 2000 }, () => ["cot", "coot", "c o t", "c0t", "beet", "bet", "b e e t", "cots"][r.int(8)] + " " + ["", "x", "lol", "co", "ot"][r.int(5)]);
  for (const text of [...rows.map((x) => x.text), ...extra]) {
    const fired = c.check({ text }).reasons.includes("w");
    assert.equal(c.mask(text) !== text, fired, JSON.stringify(text));
  }
});
