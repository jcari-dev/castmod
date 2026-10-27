import { test } from "node:test";
import assert from "node:assert/strict";
import { C_END, C_START, displayOrder, F_INVISIBLE, F_LINK, F_NON_ASCII, F_SYMBOL, Normalizer } from "../src/normalize.js";
import { CONFUSABLES } from "../tools/unicode-def.js";

const nz = new Normalizer(2000);
const norm = (s: string) => (nz.run(s), nz.normString());
const compact = (s: string) => (nz.run(s), nz.compactString());

test("normalized surface: lowercase, separators collapsed, trimmed", () => {
  assert.equal(norm("  Hello,   WORLD!!  "), "hello world");
  assert.equal(norm("gg_wp...ez"), "gg wp ez");
  assert.equal(norm(""), "");
  assert.equal(norm("!!!"), "");
  assert.equal(norm("😂 lol 😂"), "lol");
});

test("unicode folding: accents, fullwidth, confusables, invisibles", () => {
  assert.equal(norm("naïve café"), "naive cafe");
  assert.equal(norm("ＦＲＥＥ"), "free");
  assert.equal(norm("frее"), "free"); // Cyrillic е
  assert.equal(norm("fr\u200bee"), "free");
  assert.equal(norm("ﬁne"), "fine"); // ligature
  assert.equal(norm("привет"), "пpиbet".replace("п", "п")); // non-confusable letters are kept, lowercased
});

test("compact surface: leet folded, separators removed, runs collapsed", () => {
  assert.equal(compact("f r 3 3  f.o.l.l.o.w"), "frefolow");
  assert.equal(compact("pl@ceh0lder"), "placeholder".replace("ll", "l"));
  assert.equal(compact("heeeeyyy"), "hey");
});

test("compact token flags mark original token boundaries", () => {
  nz.run("free subscription");
  const s = nz.compactString();
  assert.equal(s, "fresubscription");
  assert.ok(nz.compactFlags[0] & C_START);
  assert.ok(nz.compactFlags[2] & C_END); // 'e' ends "free"
  assert.ok(nz.compactFlags[3] & C_START); // 's' starts "subscription"
  assert.ok(nz.compactFlags[s.length - 1] & C_END);
  assert.equal(nz.compactFlags[6] & C_END, 0); // 's' in "subs" is mid-token
});

test("flags", () => {
  nz.run("hello");
  assert.equal(nz.flags, 0);
  nz.run("see example.com");
  assert.ok(nz.flags & F_LINK);
  nz.run("https://x");
  assert.ok(nz.flags & F_LINK);
  nz.run("end. of");
  assert.equal(nz.flags & F_LINK, 0);
  nz.run("pl@ce");
  assert.ok(nz.flags & F_SYMBOL);
  nz.run("café");
  assert.ok(nz.flags & F_NON_ASCII);
  nz.run("a\u200bb");
  assert.ok(nz.flags & F_INVISIBLE);
});

test("shape stats", () => {
  nz.run("AAAAAAh");
  assert.equal(nz.maxRun, 6);
  assert.equal(nz.upper, 6);
  assert.equal(nz.letters, 7);
});

test("input is truncated at maxLen", () => {
  const small = new Normalizer(10);
  small.run("a".repeat(5) + " " + "b".repeat(100));
  assert.ok(small.normLen <= 10);
});

test("hash is stable and surface-based", () => {
  nz.run("Hello World");
  const a = nz.hash();
  nz.run("hello   world!!");
  assert.equal(nz.hash(), a);
  nz.run("hello there");
  assert.notEqual(nz.hash(), a);
});

test("ASCII byte fast path and generic path produce identical surfaces", async () => {
  const { Rng } = await import("../tools/rng.js");
  const r = new Rng(17);
  const a = new Normalizer(2000);
  const alphabet = "abcXYZ019 .,:/-_@$!?\t\n'\"";
  for (let i = 0; i < 5000; i++) {
    let s = "";
    for (let k = 8 + r.int(120); k > 0; k--) s += alphabet[r.int(alphabet.length)];
    a.run(s); // >= 8 chars of ASCII: encodeInto + scanAscii
    const fast = [a.normString(), a.compactString(), Array.from(a.compactFlags.subarray(0, a.compactLen)).join(), a.flags, a.maxRun, a.letters, a.upper, a.hash()];
    (a as unknown as { scanString(s: string): void }).scanString(s); // generic Unicode path
    const slow = [a.normString(), a.compactString(), Array.from(a.compactFlags.subarray(0, a.compactLen)).join(), a.flags, a.maxRun, a.letters, a.upper, a.hash()];
    assert.deepEqual(fast, slow, JSON.stringify(s));
  }
});

/**
 * Independent oracle: the textbook definition (whole-string NFKD, drop marks/format chars,
 * fold confusables, lowercase, collapse separators), written for clarity not speed.
 * The per-code-point fold table must agree with it on every BMP input.
 */
function oracle(text: string): [string, string] {
  const conf = new Map(Object.entries(CONFUSABLES));
  const leetMap: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", $: "s" };
  const units: string[] = [];
  // Hangul syllables stay composed (documented choice in tools/unicode-def.ts). Decomposing per
  // code point equals whole-string NFKD up to the order of combining marks, which are dropped.
  const decomposed = [...text].map((cp) => (/[\uac00-\ud7a3]/.test(cp) ? cp : cp.normalize("NFKD"))).join("");
  for (const ch of decomposed) {
    if (/[\p{Mn}\p{Me}\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(ch)) continue;
    const c = conf.get(ch) ?? ch;
    if (c.charCodeAt(0) < 128) units.push(c);
    else if (/[가-힣]/.test(c)) units.push(c);
    else if (/[\p{L}\p{N}]/u.test(c)) {
      for (const l of c.toLowerCase().normalize("NFKD")) if (!/[\p{Mn}\p{Me}]/u.test(l)) units.push(conf.get(l) ?? (l.length > 1 ? " " : l));
    } else units.push(" ");
  }
  let norm = "";
  let compact = "";
  for (const u of units) {
    const word = u.charCodeAt(0) >= 128 || /[a-z0-9]/i.test(u);
    if (word) norm += u.toLowerCase();
    else if (norm && !norm.endsWith(" ")) norm += " ";
    const cp = word ? (leetMap[u.toLowerCase()] ?? u.toLowerCase()) : leetMap[u];
    if (cp && !compact.endsWith(cp)) compact += cp;
  }
  return [norm.trimEnd(), compact];
}

test("fold table agrees with the whole-string NFKD oracle (random BMP text)", async () => {
  const { Rng } = await import("../tools/rng.js");
  const r = new Rng(23);
  const nz = new Normalizer(2000);
  const ranges = [[0x20, 0x7e], [0xa0, 0x24f], [0x300, 0x36f], [0x370, 0x3ff], [0x400, 0x4ff], [0x2000, 0x206f], [0x2460, 0x24ff], [0x3040, 0x30ff], [0xac00, 0xac40], [0xfb00, 0xfb06], [0xfe70, 0xfeff], [0xff01, 0xff5e]];
  for (let i = 0; i < 20_000; i++) {
    let s = "";
    for (let k = 1 + r.int(30); k > 0; k--) {
      const [lo, hi] = ranges[r.int(ranges.length)];
      s += String.fromCharCode(lo + r.int(hi - lo + 1));
    }
    nz.run(s);
    // Bidi controls append the display order behind a barrier (tested in evasion.test.ts).
    const shown = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/.test(s) ? displayOrder(s) : null;
    const want = oracle(s);
    if (shown !== null) {
      const d = oracle(shown);
      if (want[0] && d[0]) want[0] += ` \n ${d[0]}`;
      else want[0] += d[0];
      if (want[1] && d[1]) want[1] += `\n${d[1]}`;
      else want[1] += d[1];
    }
    assert.deepEqual([nz.normString(), nz.compactString()], want, JSON.stringify(s));
  }
});

test("astral: math alphanumerics and regional indicators fold to letters, emoji separate", () => {
  const nz = new Normalizer(2000);
  nz.run("𝐟𝐫𝐞𝐞 𝓯𝓸𝓵𝓵𝓸𝔀");
  assert.equal(nz.normString(), "free follow");
  nz.run("🇫🇷🇪🇪");
  assert.equal(nz.normString(), "free");
  nz.run("gg😂😂😂gg");
  assert.equal(nz.normString(), "gg gg");
  assert.equal(nz.maxRun, 3);
});
