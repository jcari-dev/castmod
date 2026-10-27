import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules } from "../src/index.js";
import { Rng } from "../tools/rng.js";
import { Normalizer } from "../src/normalize.js";

const POOLS = [
  [0x20, 0x7e], // printable ASCII
  [0x00, 0x1f], // control
  [0x300, 0x36f], // combining marks
  [0x400, 0x4ff], // Cyrillic
  [0x200b, 0x200f], // zero-width / bidi
  [0xff00, 0xffef], // fullwidth
  [0xd800, 0xdfff], // lone surrogates (invalid UTF-16 on purpose)
  [0xfb00, 0xfdff], // ligatures / presentation forms (NFKD expands some heavily)
  [0x1f300, 0x1faff], // emoji
  [0x202a, 0x202e], // bidi embeddings / overrides
  [0x2066, 0x2069], // bidi isolates
  [0x5d0, 0x5ea], // Hebrew (strong RTL)
  [0x530, 0x58f], // Armenian
  [0x250, 0x2af], // IPA (turned letters, small capitals)
  [0x13a0, 0x13ff], // Cherokee
  [0xe0000, 0xe007f], // tag characters
  [0x1d400, 0x1d7ff], // math alphanumerics
];

function randomText(r: Rng, maxLen: number): string {
  let s = "";
  const len = r.int(maxLen);
  for (let i = 0; i < len; i++) {
    const [lo, hi] = r.pick(POOLS);
    s += String.fromCodePoint(lo + r.int(hi - lo + 1));
  }
  return s;
}

test("fuzz: never throws, always returns a well-formed result", () => {
  const r = new Rng(99);
  const c = new Cast({ rules: defaultRules, maxInputLength: 500 });
  for (let i = 0; i < 20_000; i++) {
    const text = randomText(r, i % 100 === 0 ? 5000 : 80);
    const res = c.check({ text, userId: `u${i % 50}`, channelId: "c", timestamp: i });
    assert.ok(res.verdict === "allow" || res.verdict === "escalate" || res.verdict === "block");
    assert.ok(Number.isFinite(res.score));
  }
});

test("fuzz: content verdict is deterministic", () => {
  const r = new Rng(7);
  const a = new Cast({ rules: defaultRules, rate: false, repeat: false, cacheSize: 0 });
  const b = new Cast({ rules: defaultRules, rate: false, repeat: false });
  for (let i = 0; i < 5_000; i++) {
    const text = randomText(r, 60);
    assert.deepEqual(a.check({ text }), b.check({ text }), JSON.stringify(text));
  }
});

test("fuzz: injecting a hard term into random noise is still caught when separated", () => {
  const r = new Rng(3);
  const c = new Cast({ rules: defaultRules, rate: false, repeat: false });
  for (let i = 0; i < 2_000; i++) {
    const text = `${randomText(r, 20)} placeholderbadword ${randomText(r, 20)}`;
    assert.equal(c.check({ text }).verdict, "block", JSON.stringify(text));
  }
});

test("pathological inputs stay fast", () => {
  const c = new Cast({ rules: defaultRules });
  const inputs = ["a".repeat(100_000), "😂".repeat(50_000), "\u0301".repeat(100_000), "ﷺ".repeat(5_000), "a.".repeat(50_000), "http://".repeat(10_000)];
  for (const text of inputs) {
    const t0 = performance.now();
    c.check({ text });
    assert.ok(performance.now() - t0 < 50, `slow on ${JSON.stringify(text.slice(0, 10))}`);
  }
});

// ---------- properties of the normalizer (docs/EVASION.md) ----------

const BIDI = /[\u0008\u007f\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/;
/** Surfaces of a text with bidi controls are "stored order \n display order": check each part. */
const parts = (s: string, sep: string) => s.split(sep);

test("property: normalization is idempotent (every code point, and random text)", () => {
  const nz = new Normalizer(4096);
  // Exhaustive over BMP and plane 1: folding one character, then folding the result, changes nothing.
  for (let cp = 0; cp < 0x20000; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    nz.run(String.fromCodePoint(cp));
    const once = nz.normString();
    nz.run(once);
    assert.equal(nz.normString(), once, `U+${cp.toString(16)}`);
  }
  const r = new Rng(41);
  for (let i = 0; i < 20_000; i++) {
    const s = randomText(r, 60);
    nz.run(s);
    const norm = nz.normString();
    const compact = nz.compactString();
    for (const p of parts(norm, " \n ")) {
      nz.run(p);
      assert.equal(nz.normString(), p, JSON.stringify(s));
    }
    for (const p of parts(compact, "\n")) {
      nz.run(p);
      assert.equal(nz.compactString(), p, JSON.stringify(s));
    }
  }
});

test("property: no control, format, mark, surrogate or ignorable character reaches a surface", () => {
  const nz = new Normalizer(4096);
  const bad = /[\p{Cc}\p{Cf}\p{Mn}\p{Me}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;
  const r = new Rng(43);
  for (let i = 0; i < 20_000; i++) {
    const s = randomText(r, 80);
    nz.run(s);
    const norm = nz.normString();
    const compact = nz.compactString();
    // The only control allowed is the barrier before the display-order surface (bidi texts only).
    if (!BIDI.test(s)) {
      assert.ok(!norm.includes("\n") && !compact.includes("\n"), JSON.stringify(s));
    }
    for (const p of [...parts(norm, " \n "), ...parts(compact, "\n")]) assert.doesNotMatch(p, bad, JSON.stringify(s));
    assert.ok(!/^ | $|  /.test(norm.replace(/ \n /g, "")), `separators collapsed and trimmed: ${JSON.stringify(norm)}`);
  }
});

test("property: the hash is FNV-1a of the normalized surface, identical across instances and routes", () => {
  const fnv = (s: string) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    return h & 0x3fffffff;
  };
  const a = new Normalizer(4096);
  const b = new Normalizer(512);
  const r = new Rng(47);
  for (let i = 0; i < 20_000; i++) {
    const s = randomText(r, 60);
    a.run(s);
    b.run(s);
    assert.equal(a.hash(), fnv(a.normString()), JSON.stringify(s));
    assert.equal(a.hash(), b.hash(), JSON.stringify(s));
  }
  // Golden values: a change here changes every dedupe key and cache key. Bump deliberately.
  const golden: [string, number][] = [
    ["Hello, World!!", fnv("hello world")],
    ["ｆｒｅｅ ｆｏｌｌｏｗｅｒｓ", fnv("free followers")],
    ["frее", fnv("free")],
    ["ᴘʟᴀᴄᴇ", fnv("place")],
    ["\u202edrowdab", fnv("drowdab \n badword")],
  ];
  for (const [s, h] of golden) {
    a.run(s);
    assert.equal(a.hash(), h, JSON.stringify(s));
  }
});

test("property: every input terminates in linear time (8x the input, well under 64x the time)", () => {
  const c = new Cast({ rules: defaultRules, maxInputLength: 64_000, rate: false, repeat: false, cacheSize: 0 });
  const gens: [string, (n: number) => string][] = [
    ["random pools", (n) => randomText(new Rng(n), n * 2).slice(0, n)],
    ["nested bidi overrides", (n) => "\u202e\u202d\u202b\u202a".repeat(n / 8) + "ab".repeat(n / 4)],
    ["bidi per paragraph", (n) => "\u202eab\n".repeat(n / 4)],
    ["RTL / LTR alternation with RLM", (n) => "a\u200fא ".repeat(n / 4)],
    ["dotted hosts", (n) => ("https://" + "a.".repeat(120) + "com ").repeat(n / 250)],
    ["punycode labels", (n) => ("https://xn--" + "a9".repeat(28) + ".com ").repeat(n / 70)],
    ["lookalike hosts", (n) => "https://y0utube.c0m.rn.vv.cl.example ".repeat(n / 38)],
    ["combining storm", (n) => "a" + "\u0301".repeat(n - 1)],
    ["expansions", (n) => "ﷺ".repeat(n / 18)],
    ["mixed scripts", (n) => "aа".repeat(n / 2)],
  ];
  const time = (s: string) => {
    let best = Infinity;
    for (let k = 0; k < 5; k++) {
      const t0 = performance.now();
      c.check({ text: s });
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  for (const [name, gen] of gens) {
    const small = gen(4000);
    const big = gen(32_000);
    time(small);
    const ts = Math.max(time(small), 0.05);
    const tb = time(big);
    assert.ok(tb < ts * 24, `${name}: ${ts.toFixed(2)} ms at ${small.length}, ${tb.toFixed(2)} ms at ${big.length}`);
  }
});
