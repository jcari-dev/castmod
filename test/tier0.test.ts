import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules, Tier0, type AiRequest } from "../src/index.js";

const T0 = 1_700_000_000_000;

function fakeAi(log: AiRequest[][], fail = false) {
  return async (batch: AiRequest[]) => {
    log.push(batch);
    if (fail) throw new Error("boom");
    return batch.map((b) => ({ verdict: b.normalized.includes("strangers") ? ("allow" as const) : ("block" as const), reason: "fake" }));
  };
}

test("allow/block never call the AI; escalations do", async () => {
  const calls: AiRequest[][] = [];
  const t = new Tier0(new Cast({ rules: defaultRules }), { ai: fakeAi(calls), batchWaitMs: 1 });
  assert.equal((await t.moderate({ text: "hello chat", timestamp: T0 })).decidedBy, "cast");
  assert.equal((await t.moderate({ text: "placeholderbadword", timestamp: T0 })).decidedBy, "cast");
  const e = await t.moderate({ text: "never send btc to strangers", timestamp: T0 });
  assert.deepEqual([e.decidedBy, e.verdict, e.castVerdict], ["ai", "allow", "escalate"]);
  assert.equal(calls.length, 1);
  assert.deepEqual(t.stats, { messages: 3, decidedByCast: 2, sentToAi: 1, aiCalls: 1, aiDeduped: 0, overBudget: 0, aiErrors: 0 });
});

test("micro-batching and dedupe: a spam wave costs one AI call", async () => {
  const calls: AiRequest[][] = [];
  const t = new Tier0(new Cast({ rules: defaultRules, rate: false, repeat: false }), { ai: fakeAi(calls), batchWaitMs: 5, budgetPerMinute: 1000 });
  const wave = Array.from({ length: 50 }, (_, i) => t.moderate({ text: i % 2 ? "FREE followers!!" : "free   followers", channelId: "c", timestamp: T0 + i }));
  const distinct = Array.from({ length: 10 }, (_, i) => t.moderate({ text: `buy followers ${i}`, channelId: "c", timestamp: T0 + 100 + i }));
  const out = await Promise.all([...wave, ...distinct]);
  assert.ok(out.every((r) => r.verdict === "block"));
  assert.equal(calls.length, 1, `AI calls: ${calls.length}`); // one batch: 1 deduped wave line + 10 distinct
  assert.equal(calls[0].length, 11);
  const later = await t.moderate({ text: "Free Followers", channelId: "c", timestamp: T0 + 5000 });
  assert.equal(later.decidedBy, "ai-cached");
});

test("per-channel budget caps AI spend; fallback policy applies", async () => {
  const calls: AiRequest[][] = [];
  const t = new Tier0(new Cast({ rules: defaultRules, rate: false, repeat: false }), { ai: fakeAi(calls), batchWaitMs: 1, budgetPerMinute: 3, overBudget: "escalate" });
  const out = [];
  for (let i = 0; i < 10; i++) out.push(await t.moderate({ text: `cheap viewers deal ${i}`, channelId: "raided", timestamp: T0 + i }));
  assert.equal(out.filter((r) => r.decidedBy === "ai").length, 3);
  assert.equal(out.filter((r) => r.decidedBy === "over-budget").length, 7);
  assert.ok(out.at(-1)!.reasons.includes("ai.over_budget"));
  // Another channel has its own budget; time refills it.
  assert.equal((await t.moderate({ text: "cheap viewers deal x", channelId: "other", timestamp: T0 + 20 })).decidedBy, "ai");
  assert.equal((await t.moderate({ text: "cheap viewers deal y", channelId: "raided", timestamp: T0 + 60_000 })).decidedBy, "ai");
});

test("AI errors fall back to the onError policy", async () => {
  const t = new Tier0(new Cast({ rules: defaultRules }), { ai: fakeAi([], true), batchWaitMs: 1, onError: "allow" });
  const r = await t.moderate({ text: "free followers here", timestamp: T0 });
  assert.deepEqual([r.decidedBy, r.verdict], ["ai-error", "allow"]);
  assert.equal(t.stats.aiErrors, 1);
});
