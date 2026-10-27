// A slow or dead AI provider must never stall chat or grow memory: timeouts, circuit breaker,
// bounded queue and bounded concurrency, all failing toward the onError policy (escalate).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules, Tier0, tier0Metrics, type AiRequest } from "../src/index.js";

const T0 = 1_700_000_000_000;
const cast = () => new Cast({ rules: defaultRules, rate: false, repeat: false });
const esc = (i: number) => ({ text: `cheap viewers deal number ${i}`, channelId: `c${i}`, timestamp: T0 + i });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("slow provider: each call is cut at timeoutMs, the abort signal fires, verdict is the onError policy", async () => {
  let aborted = 0;
  const t = new Tier0(cast(), {
    batchWaitMs: 1,
    timeoutMs: 100,
    ai: (batch, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener("abort", () => aborted++);
        setTimeout(() => resolve(batch.map(() => ({ verdict: "allow" as const }))), 2000).unref();
      }),
  });
  const t0 = Date.now();
  const r = await t.moderate(esc(1));
  // The provider answers at 2000 ms; anything earlier is the 100 ms timeout (generous for load).
  assert.ok(Date.now() - t0 < 1900, `took ${Date.now() - t0} ms`);
  assert.deepEqual([r.verdict, r.decidedBy, r.reasons.at(-1)], ["escalate", "ai-error", "ai.timeout"]);
  assert.equal(aborted, 1);
  assert.equal(t.health.timeouts, 1);
  assert.equal(t.health.inFlightCalls, 0);
});

test("dead provider: circuit opens after N failures, then fails fast without calling; a good probe closes it", async () => {
  let calls = 0;
  let healthy = false;
  let clock = 0; // manual clock for the cooldown: no sleeps, no dependence on machine load
  const t = new Tier0(cast(), {
    now: () => clock,
    batchWaitMs: 1,
    failureThreshold: 3,
    cooldownMs: 150,
    ai: async (batch: AiRequest[]) => {
      calls++;
      if (!healthy) throw new Error("503 from provider");
      return batch.map(() => ({ verdict: "block" as const }));
    },
  });
  for (let i = 0; i < 3; i++) assert.equal((await t.moderate(esc(i))).decidedBy, "ai-error");
  assert.equal(t.health.circuit, "open");
  assert.equal(calls, 3);
  // Fails fast: answered without calling (or waiting on) the provider.
  const fast = await Promise.all(Array.from({ length: 50 }, (_, i) => t.moderate(esc(100 + i))));
  assert.ok(fast.every((r) => r.verdict === "escalate" && r.decidedBy === "ai-unavailable" && r.reasons.at(-1) === "ai.circuit_open"));
  assert.equal(calls, 3, "no calls while open");
  // After the cooldown, one probe; a failing probe re-opens immediately.
  clock += 149;
  assert.equal((await t.moderate(esc(199))).decidedBy, "ai-unavailable", "still open 1 ms before the cooldown ends");
  clock += 1;
  assert.equal((await t.moderate(esc(200))).decidedBy, "ai-error");
  assert.equal(calls, 4);
  assert.equal(t.health.circuit, "open");
  assert.equal(t.health.circuitOpens, 2);
  // Provider recovers: the next probe closes the circuit and traffic flows again.
  healthy = true;
  clock += 150;
  assert.equal((await t.moderate(esc(300))).decidedBy, "ai");
  assert.equal(t.health.circuit, "closed");
  assert.equal((await t.moderate(esc(301))).decidedBy, "ai");
});

test("hung provider: bounded concurrency and a bounded queue; the excess is answered at once", async () => {
  let active = 0;
  let peak = 0;
  const t = new Tier0(cast(), {
    batchSize: 4,
    batchWaitMs: 1,
    maxConcurrent: 2,
    maxQueue: 10,
    timeoutMs: 300,
    failureThreshold: 0,
    budgetPerMinute: 1e9,
    // A well-behaved moderator passes the signal to fetch, so a timed-out call really ends.
    // (One that ignores the signal keeps running after its slot is freed: documented.)
    ai: (batch, signal) => {
      active++;
      peak = Math.max(peak, active);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => {
          active--;
          resolve(batch.map(() => ({ verdict: "allow" as const })));
        }, 1000);
        signal?.addEventListener("abort", () => {
          clearTimeout(t);
          active--;
          reject(new Error("aborted"));
        });
      });
    },
  });
  const t0 = Date.now();
  const all = Array.from({ length: 500 }, (_, i) => t.moderate(esc(i)));
  await sleep(20);
  assert.ok(t.health.queued <= 10, `queue ${t.health.queued}`);
  const out = await Promise.all(all);
  const full = out.filter((r) => r.reasons.at(-1) === "ai.queue_full");
  assert.ok(full.length >= 500 - 2 * 4 - 10, `queue_full: ${full.length}`);
  assert.ok(full.every((r) => r.verdict === "escalate" && r.decidedBy === "ai-unavailable"));
  assert.ok(peak <= 2, `peak concurrency ${peak}`);
  // Everything resolved: in-flight calls timed out (300 ms), queued ones ran after them.
  assert.equal(t.health.inFlightCalls, 0);
  assert.match(tier0Metrics(t), /cast_tier0_ai_queue_full_total \d+/);
});

test("a provider returning garbage verdicts is an error, not an allow", async () => {
  const t = new Tier0(cast(), { batchWaitMs: 1, ai: async (b) => b.map(() => ({ verdict: "maybe" }) as never) });
  const r = await t.moderate(esc(1));
  assert.deepEqual([r.verdict, r.decidedBy], ["escalate", "ai-error"]);
});
