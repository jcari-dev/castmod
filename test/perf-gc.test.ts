/**
 * Performance target: "0 GCs over 10M messages on the hot path".
 *
 * Hot path = verdictOf() on the production mix (simulated stream + 3% violations, default
 * config: result cache, rate, repeat, raid, script profile), after warm-up. The messages carry
 * timestamps above the Smi range, as real ones do. A GC here would mean the per-message path
 * allocates: the test counts every collection (scavenges included) with v8.GCProfiler, which
 * reports synchronously.
 *
 * Scope, stated honestly: messages are reused objects, so the cache serves repeated texts as in a
 * long-running stream. A brand-new text (cache miss) still allocates its content result in
 * engine.ts; see docs/PERFORMANCE.md, section "Allocation".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { GCProfiler } from "node:v8";
import { Cast, defaultRules, type ChatMessage } from "../src/index.js";
import { generateCorpus } from "../tools/corpus.js";
import { Rng } from "../tools/rng.js";
import { simulateStream } from "../tools/simulate.js";

test("hot path: 0 GCs over 10M verdictOf() calls on the production mix", () => {
  const rng = new Rng(5);
  const bad = generateCorpus(1337, 0.3).filter((s) => s.expect !== "allow").map((s) => s.text);
  // One object shape for every message (as the HTTP/TSV decoders produce): a timestamp that is a
  // double from the start keeps the field's representation unboxed.
  const pool: ChatMessage[] = simulateStream(7)
    .filter((m) => m.userId !== undefined)
    .map((m) => ({ text: rng.chance(0.03) ? rng.pick(bad) : m.text, userId: m.userId, channelId: m.channelId, timestamp: m.timestamp! + 0.5 }));
  const base = Float64Array.from(pool, (m) => m.timestamp!);
  const cast = new Cast({ rules: defaultRules });
  let shift = 0;
  let check = 0;
  const pass = () => {
    shift += 3_600_000; // time moves on an hour per pass, as in a long stream
    for (let i = 0; i < pool.length; i++) {
      const m = pool[i];
      m.timestamp = base[i] + shift;
      const v = cast.verdictOf(m);
      check += v === "allow" ? 1 : v === "escalate" ? 2 : 3; // consume the result
    }
  };
  for (let i = 0; i < 20; i++) pass(); // warm-up: JIT tiers, cache admission, behaviour tables
  const passes = Math.ceil(10_000_000 / pool.length);
  const prof = new GCProfiler();
  prof.start();
  for (let i = 0; i < passes; i++) pass();
  const gcs = prof.stop()?.statistics ?? [];
  assert.ok(check > 0);
  assert.equal(gcs.length, 0, `${gcs.length} GCs over ${passes * pool.length} messages: ${gcs.slice(0, 3).map((g) => g.gcType).join(", ")}`);
});

test("cache admission: free while there is room; when full, only a text seen twice gets in", () => {
  const c = new Cast({ rules: defaultRules, cacheSize: 4, rate: false, repeat: false });
  for (const t of ["one", "two", "three", "four"]) c.verdictOf({ text: t }); // fills the cache
  c.verdictOf({ text: "one" });
  assert.equal(c.stats.contentScans, 4); // "one" was admitted on first sight
  c.verdictOf({ text: "a one-off line" }); // full: the doorkeeper keeps it out
  c.verdictOf({ text: "two" });
  assert.equal(c.stats.contentScans, 5); // "two" still cached: nothing was evicted for the one-off
  c.verdictOf({ text: "a one-off line" }); // second sighting: admitted (evicts by CLOCK)
  c.verdictOf({ text: "a one-off line" });
  assert.equal(c.stats.contentScans, 6);
});
