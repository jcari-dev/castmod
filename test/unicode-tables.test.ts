import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { foldEntry, Normalizer } from "../src/normalize.js";
import { TABLES_SHA256, UNICODE_VERSION } from "../src/unicode-tables.js";
import { buildTables, generate } from "../tools/gen-unicode.js";

test("frozen tables are exactly what the generator produces (same Unicode version)", { skip: process.versions.unicode !== UNICODE_VERSION ? `host has Unicode ${process.versions.unicode}, tables are ${UNICODE_VERSION}` : false }, () => {
  assert.equal(generate().sha256, TABLES_SHA256, "src/unicode-tables.ts is stale: run npm run gen:unicode");
});

test("runtime source never calls ICU (determinism across runtimes)", () => {
  for (const f of readdirSync("src").filter((f) => f.endsWith(".ts") && f !== "unicode-tables.ts")) {
    const src = readFileSync(`src/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    assert.doesNotMatch(src, /\.normalize\(|toLowerCase\(|toUpperCase\(|\\p\{|Intl\./, `src/${f} uses ICU-dependent APIs`);
  }
});

test("fancy letters fold: negative circled/squared, math, regional indicators", () => {
  const nz = new Normalizer(200);
  for (const [input, want] of [["🅗🅔🅛🅛🅞", "hello"], ["🅷🅴🅻🅻🅾", "hello"], ["𝔣𝔯𝔢𝔢", "free"], ["🇫🇷🇪🇪", "free"], ["Ⓕⓡⓔⓔ", "free"], ["ｆｒｅｅ", "free"]] as const) {
    nz.run(input);
    assert.equal(nz.normString(), want, input);
  }
});

test("invisible characters of every kind are dropped and flagged", () => {
  const nz = new Normalizer(200);
  for (const inv of ["\u200b", "\u2060", "\ufeff", "ㅤ", "ᅟ", "ᅠ", "ﾠ", "\u180e", "\u034f", "\u{E0041}", "\u{E0100}"]) {
    nz.run(`fr${inv}ee`);
    assert.equal(nz.normString(), "free", JSON.stringify(inv));
    assert.ok(nz.flags & 8, `F_INVISIBLE for ${JSON.stringify(inv)}`);
  }
});

test("spraying distinct astral code points costs flat time (no cache, no allocation)", () => {
  const nz = new Normalizer(4096);
  const chunk = (start: number) => Array.from({ length: 1000 }, (_, i) => String.fromCodePoint(start + i)).join("");
  const time = (s: string) => {
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) nz.run(s);
    return performance.now() - t0;
  };
  time(chunk(0x1f300));
  const first = time(chunk(0x20000)); // CJK ext B
  const later = time(chunk(0x2a000)); // never seen before
  assert.ok(later < first * 3 + 5, `first ${first.toFixed(1)} ms, later ${later.toFixed(1)} ms`);
});

test("source files contain no raw bidi controls or invisible format characters (Trojan Source, CVE-2021-42574)", () => {
  // Test data for exactly these characters is easy to paste raw; it must be written as escapes,
  // or a reviewer reads different code from what runs.
  for (const dir of ["src", "tools", "test", "bench"]) {
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      const src = readFileSync(`${dir}/${f}`, "utf8");
      assert.doesNotMatch(src, /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]|\udb40[\udc00-\udfff]/, `${dir}/${f} has a raw invisible / bidi character; use an escape`);
    }
  }
});

test("source files contain no raw control characters (they break browsers and editors)", () => {
  for (const dir of ["src", "tools", "test", "bench"]) {
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      const src = readFileSync(`${dir}/${f}`, "utf8");
      assert.doesNotMatch(src, /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/, `${dir}/${f} has a raw control character; use an escape`);
    }
  }
});

test("Unicode drift: regenerating on the host's Unicode may only change what was a separator before", () => {
  // Newer Unicode versions assign new letters and emoji; in the frozen tables those were
  // unassigned, i.e. separators. Any other change (a letter that stops folding, a new invisible)
  // would silently change verdicts when the tables are regenerated, so it fails here and must be
  // reviewed. Same version on the host: this is an identity check.
  const t = buildTables();
  const kind = (v: number) => (v < 0 ? -1 : v);
  const drift: string[] = [];
  for (let cp = 0; cp < 0x20000; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const frozen = foldEntry(cp);
    const host = cp < 0x10000 ? t.bmp[cp] : t.plane1[cp - 0x10000];
    if (frozen !== 1 && kind(frozen) !== kind(host)) drift.push(`U+${cp.toString(16)}`);
  }
  assert.deepEqual(drift.slice(0, 20), [], `${drift.length} code points fold differently on Unicode ${process.versions.unicode} than in the frozen ${UNICODE_VERSION} tables`);
});
