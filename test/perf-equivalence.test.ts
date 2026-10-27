/**
 * Performance work must never change a result. These digests were computed on the code BEFORE
 * the perf optimizations and pin the exact output of long, hostile message streams:
 * user and channel churn far beyond the tracked-key caps (eviction paths), out-of-order and
 * duplicate timestamps, repeats, raids, mixed scripts, cache hits and misses. Any semantic drift
 * in behaviour state, the automata or the regex engine changes the digest.
 *
 * History: first pinned on an earlier build. Re-pinned after an upstream change (the Unicode
 * work: new normalizer folds such as small capitals change surfaces, hence verdicts). The new
 * values were computed on the upstream build itself, WITHOUT any perf change (git archive + this
 * test), and the performance work reproduces them bit for bit.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules, type ChatMessage, type Rule } from "../src/index.js";
import { generateCorpus } from "../tools/corpus.js";
import { Rng } from "../tools/rng.js";

const seen: Record<string, number> = {};

function digest(cast: Cast, msgs: Iterable<ChatMessage>): string {
  let a = 0x811c9dc5, b = 0;
  const mix = (x: number) => {
    a = Math.imul(a ^ x, 0x01000193);
    b = (b + Math.imul(x, 0x9e3779b1)) | 0;
  };
  let n = 0;
  for (const m of msgs) {
    const r = cast.check(m);
    mix(r.verdict === "allow" ? 1 : r.verdict === "escalate" ? 2 : 3);
    mix(r.score | 0);
    mix(r.features | 0);
    for (const s of r.reasons) {
      seen[s] = (seen[s] ?? 0) + 1;
      for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i));
    }
    n++;
  }
  return `${n}:${(a >>> 0).toString(16)}:${(b >>> 0).toString(16)}`;
}

function* hostile(seed: number, count: number): Generator<ChatMessage> {
  const r = new Rng(seed);
  const corpus = generateCorpus(1337, 0.3).map((s) => s.text);
  const words = corpus.join(" ").split(/\s+/).filter(Boolean);
  const pasta = "copy paste this message if you think the boss fight was rigged by the devs again";
  let t = 1_700_000_000_000;
  for (let i = 0; i < count; i++) {
    const roll = r.next();
    let text: string;
    if (roll < 0.5) text = corpus[r.int(corpus.length)];
    else if (roll < 0.7) text = `${words[r.int(words.length)]} ${words[r.int(words.length)]} ${r.int(1000)}`;
    else if (roll < 0.8) text = pasta;
    else if (roll < 0.9) text = words[r.int(words.length)];
    else text = "привет всем " + words[r.int(words.length)];
    // Time mostly moves forward, sometimes jumps back (out-of-order events) or far ahead (idle).
    const dt = r.chance(0.02) ? -r.int(5000) : r.chance(0.001) ? 3_600_000 * (1 + r.int(48)) : r.int(40);
    t += dt;
    const user = r.chance(0.5) ? `reg${r.int(300)}` : r.chance(0.5) ? `u${i}` : `flood${r.int(5)}`;
    const channel = r.chance(0.7) ? `ch${r.int(4)}` : `ch${r.int(5000)}`;
    const m: ChatMessage = { text, userId: user, channelId: channel, timestamp: t };
    if (r.chance(0.05)) m.newUser = r.chance(0.5);
    if (r.chance(0.01)) m.trusted = true;
    if (r.chance(0.01)) delete m.userId;
    yield m;
  }
}

// Digests re-pinned for the policy rule packs: the same three values come from the rule-pack build
// without the performance work, so the optimizations change no verdict under the new default rules.
test("equivalence: behaviour + content on a hostile stream (small caps force eviction)", () => {
  const cast = new Cast({ rules: defaultRules, maxTrackedKeys: 500, cacheSize: 256 });
  assert.equal(digest(cast, hostile(42, 300_000)), "300000:abb6b4fb:a5f7f544");
});

test("equivalence: default caps", () => {
  const cast = new Cast({ rules: defaultRules });
  assert.equal(digest(cast, hostile(7, 200_000)), "200000:fb19717c:b7c44739");
});

test("equivalence: regex rules (always / auto / warm gates) on the hostile stream", () => {
  const rules: Rule[] = [
    ...defaultRules,
    { id: "re.always", kind: "regex", severity: "escalate", pattern: "(a|b|c)+[^x]*\\b(boss|devs?)\\b", gate: "always" },
    { id: "re.auto", kind: "regex", severity: "escalate", pattern: "\\b(copy|paste) (this|that) [a-z ]{3,30}(think|boss)", gate: "auto" },
    { id: "re.warm", kind: "regex", severity: "log", score: 5, pattern: "\\d{3}$|^\\w+\\s\\w+", gate: "warm" },
  ];
  const cast = new Cast({ rules, cacheSize: 0 });
  assert.equal(digest(cast, hostile(3, 100_000)), "100000:b99e8895:efccc26");
});

test("equivalence: the streams exercise every behaviour path", () => {
  // Runs after the digests (node:test runs tests in order): the counts cover all three streams.
  for (const r of ["behavior.rate", "behavior.repeat", "behavior.raid", "behavior.unusual_script", "re.always", "re.auto", "re.warm"]) assert.ok((seen[r] ?? 0) > 0, `${r} never fired: ${JSON.stringify(seen)}`);
});
