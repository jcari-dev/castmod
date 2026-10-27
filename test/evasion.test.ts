import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules } from "../src/index.js";
import { displayOrder, Normalizer } from "../src/normalize.js";
import { punycodeDecode, skeleton } from "../src/domains.js";
import { domainToUnicode } from "node:url";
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
