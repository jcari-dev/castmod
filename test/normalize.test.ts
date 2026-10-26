import { test } from "node:test";
import assert from "node:assert/strict";
import { C_END, C_START, F_INVISIBLE, F_LINK, F_NON_ASCII, F_SYMBOL, Normalizer } from "../src/normalize.js";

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
  assert.equal(norm("fr​ee"), "free");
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
  nz.run("a​b");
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
    (a as unknown as { scan(s: string, ascii: boolean): void }).scan(s, true); // generic charCodeAt path
    const slow = [a.normString(), a.compactString(), Array.from(a.compactFlags.subarray(0, a.compactLen)).join(), a.flags, a.maxRun, a.letters, a.upper, a.hash()];
    assert.deepEqual(fast, slow, JSON.stringify(s));
  }
});
