// castmod in front of an AI moderator, in your bot's process: allow/block decided in microseconds,
// escalations batched to the AI with a timeout, a circuit breaker, a bounded queue and a budget.
//
//   node examples/tier0-gateway.mjs
//
// The stand-in AI below answers locally. Swap in openAiModerator({ apiKey }) (or your own async
// function) for a real one; nothing else changes.
import { Cast, Tier0, defaultRules, tier0Metrics } from "castmod";

// #region gateway
const standInAi = async (batch, signal) => {
  signal?.throwIfAborted();
  return batch.map((m) => ({ verdict: m.normalized.includes("never send") ? "allow" : "block", reason: "stand-in" }));
};

const gateway = new Tier0(new Cast({ rules: defaultRules }), {
  ai: standInAi,
  timeoutMs: 3000, // a slow provider costs at most 3 s per call, then onError
  maxConcurrent: 4, // AI calls in flight
  maxQueue: 1000, // escalations waiting; beyond this they get onError at once
  failureThreshold: 5, // consecutive failed calls before the circuit opens...
  cooldownMs: 10_000, // ...and fails fast for this long
  budgetPerMinute: 30, // AI calls per channel per minute: a hard cap on spend
  overBudget: "escalate",
  onError: "escalate", // unresolved: hand it to a human moderator
});
// #endregion

// #region use
for (const text of ["hello chat", "placeholderbadword", "reminder: never send btc to strangers", "free followers here"]) {
  const r = await gateway.moderate({ text, userId: "u1", channelId: "c1", timestamp: Date.now() });
  console.log(r.verdict, r.decidedBy);
}
// Expose these on your bot's /metrics endpoint for Prometheus.
console.log(tier0Metrics(gateway).split("\n").filter((l) => l.startsWith("cast_tier0_ai_calls_total"))[0]);
// #endregion
