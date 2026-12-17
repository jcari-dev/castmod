// The AI cascade: castmod decides the obvious cases in microseconds; only escalations reach the AI.
// Tier0 batches those, dedupes identical texts (a spam wave costs one call) and caps the spend
// per channel per minute.
//
// Run it for real:
//   OPENAI_API_KEY=... node examples/ai-cascade.mjs
// Any AI works: an AiModerator is just `async (batch) => batch.map(() => ({ verdict: "allow" | "block" }))`.
//
// Tested without a network in test/examples.test.ts (fixtures/openai-moderation.json).
import { pathToFileURL } from "node:url";
import { Cast, Tier0, defaultRules, openAiModerator } from "castmod";

// #region cascade
/** Builds the cascade. `ai` is any AiModerator; the default calls OpenAI's moderation endpoint. */
export function createCascade({ cast = new Cast({ rules: defaultRules }), ai = openAiModerator({ apiKey: process.env.OPENAI_API_KEY ?? "" }) } = {}) {
  return new Tier0(cast, {
    ai,
    budgetPerMinute: 60, // per channel; beyond it the overBudget policy applies
    overBudget: "escalate", // unresolved: leave it for a human / queue rather than guess
    onError: "escalate", // AI down? never silently allow
  });
}
// #endregion

async function main() {
  const tier0 = createCascade();
  const t0 = Date.now();
  const chat = ["hello chat!", "p l a c e h o l d e r b a d w o r d", "never send btc to strangers", "you are such a fakeinsult"];
  const results = await Promise.all(chat.map((text, i) => tier0.moderate({ text, userId: `u${i}`, channelId: "demo", timestamp: t0 + i })));
  for (const [i, r] of results.entries()) console.log(`${r.verdict.padEnd(8)} by ${r.decidedBy.padEnd(9)} ${JSON.stringify(chat[i])} ${r.aiReason ?? ""}`);
  console.log(tier0.stats);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
