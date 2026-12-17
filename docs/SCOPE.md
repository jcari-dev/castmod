# What castmod is for (and what it is not)

**castmod is a deterministic tier-0 filter that runs in front of AI moderation.** It decides the obvious cases in microseconds, for almost nothing, and hands everything that needs judgement to an AI. It does not try to understand chat.

```
message ─► castmod (µs, deterministic) ─┬─ allow     clean: no AI call                   (most of chat)
                                        ├─ block     a deterministic fact: no AI call
                                        └─ escalate  risky but ambiguous ─► AI tier (context, intent)
```

## castmod decides: facts that are true regardless of meaning

| Fact | Verdict |
|---|---|
| A banned term, even when obfuscated (leet, spacing, lookalikes, invisibles, styled letters) | block |
| A blocked domain, including lookalike spellings | block |
| Flooding past the rate limit, or a user repeating the same line | block (a throttle, not a judgement; configurable) |
| Obviously clean chat | allow |
| A risky phrase whose meaning depends on context ("send btc", "free followers") | escalate |
| A weird shape: mixed scripts in one word, styled text, zalgo, a script that is rare for this channel | escalate (never block) |
| Raid-like waves from new accounts | escalate |
| Input too long to scan fully | escalate |

## The AI tier decides: anything needing context

Sarcasm, intent, "is this harassment", reclaimed words, quotes, jokes and warnings ("never send btc to strangers"). castmod escalates these instead of guessing. `Tier0` (src/tier0.ts) connects any AI with:
- micro-batching
- dedupe by normalized text, so a spam wave costs one call
- a per-channel budget
- explicit fallbacks when the budget is exceeded or the AI errors

## How success is measured (`npm run eval`, gated in `npm test`)

1. **Share decided without AI** on production-like traffic. Higher is cheaper.
2. **Known-bad messages let through as allow.** It must stay at 0 on the labelled corpus.
3. **Clean messages blocked.** It must stay at 0.
4. **Cost per million messages** with castmod in front versus everything sent to the AI.

## Non-goals (write these down so the project stays focused)

- **No context or intent detection.** That is the AI's job.
- **No ML inside castmod.** No models, embeddings or probabilities. Same input, same output, forever.
- **No growing language lists.** Lookalike folding is a small fixed set, frozen in the Unicode tables. Foreign scripts are noticed by shape, not understood.
- **No fuzzy matching on the hot path.** Phonetic misspellings and reversed text go to the AI if anything else looks off.
- **No dashboard.** castmod is a library, CLI and API; use `/metrics` with your own tooling.

**The test for any new feature:** does it make the deterministic decision faster, cheaper or harder to evade? If not, it belongs on the AI side.
