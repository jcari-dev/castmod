import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules } from "../src/index.js";
import { Rng } from "../tools/rng.js";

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
  const inputs = ["a".repeat(100_000), "😂".repeat(50_000), "́".repeat(100_000), "ﷺ".repeat(5_000), "a.".repeat(50_000), "http://".repeat(10_000)];
  for (const text of inputs) {
    const t0 = performance.now();
    c.check({ text });
    assert.ok(performance.now() - t0 < 50, `slow on ${JSON.stringify(text.slice(0, 10))}`);
  }
});
