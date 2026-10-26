import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { Normalizer } from "../src/normalize.js";
import { TABLES_SHA256, UNICODE_VERSION } from "../src/unicode-tables.js";
import { generate } from "../tools/gen-unicode.js";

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
  for (const inv of ["​", "⁠", "﻿", "ㅤ", "ᅟ", "ᅠ", "ﾠ", "᠎", "͏", "\u{E0041}", "\u{E0100}"]) {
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

test("source files contain no raw control characters (they break browsers and editors)", () => {
  for (const dir of ["src", "tools", "test", "bench"]) {
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      const src = readFileSync(`${dir}/${f}`, "utf8");
      assert.doesNotMatch(src, /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/, `${dir}/${f} has a raw control character; use an escape`);
    }
  }
});
