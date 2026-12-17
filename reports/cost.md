# Cast cascade cost model

Generated 2026-12-13T03:22:30.236Z by tools/eval.ts (model: tools/costmodel.ts). AI price $1 per 1,000 messages judged, **illustrative**: savings ratios do not depend on it, dollars scale linearly with it.

```
AI items, all to AI  = M x (1 - hBase)
AI items, cascade    = M x e x (1 - hEsc)
savings              = (1 - hBase) / (e x (1 - hEsc))     (cast CPU adds ~$0.000003 per 1M messages)
```

e = share castmod escalates, hEsc = answer-cache hit rate on escalations (src/tier0.ts dedupes by normalized text), hBase = the same cache in front of an all-to-AI pipeline. A cache is not unique to cast, so the fair baseline has hBase > 0.

**Quality is not in this model.** Anything castmod allows never reaches the AI. On real moderator-removed chat castmod currently flags 1.31% (reports/real-sensai.md), so with today's placeholder rules a cascade would pass almost every real removal unreviewed. The savings are only worth having once tier-0 recall on real removals is acceptable; see docs/EVALUATION.md.

## Measured escalation rates (the e input)

| traffic | e [95% CI] | savings at hEsc = hBase = 0 (CI) | source |
|---|---|---|---|
| real normal chat, with channel | 0.020% [0.016, 0.025] | 4909x (3956x to 6093x) | reports/real-sensai.md (Sensai Feb 2021) |
| real normal chat, no channel | 0.045% [0.039, 0.052] | 2237x (1933x to 2588x) | reports/real-sensai.md (Sensai Feb 2021) |
| simulated stream, 3% injected bad | 1.891% [1.720, 2.078] | 52.9x (48.1x to 58.1x) | reports/accuracy.md |
| synthetic corpus (~40% bad, worst case) | 13.311% [12.960, 13.671] | 7.5x (7.3x to 7.7x) | reports/accuracy.md |

The 53x headline is the simulated-stream row. It depends mostly on how much bad traffic the stream carries (next table) and on what share of that castmod escalates rather than blocks.

## Escalation vs injected bad rate (simulated stream; 3% row at corpus scale 1, others at 0.25)

| injected bad | e | savings (hEsc = hBase = 0) |
|---|---|---|
| 0.00% | 0.80% | 125x |
| 0.50% | 0.99% | 101x |
| 1.00% | 1.18% | 84.9x |
| 3.00% | 1.89% | 52.9x |
| 5.00% | 2.64% | 37.8x |
| 10.00% | 4.51% | 22.2x |

## Sensitivity: savings factor (all-to-AI cost / cascade cost)

| escalation e | cascade $ per 1M (no cache) | hEsc 0%, hBase 0% | hEsc 0%, hBase 30% | hEsc 30%, hBase 0% | hEsc 30%, hBase 30% | hEsc 60%, hBase 0% | hEsc 60%, hBase 30% |
|---|---|---|---|---|---|---|---|
| real normal chat (0.020%) | $0.204 | 4909x | 3437x | 7013x | 4909x | 12273x | 8591x |
| real normal chat, no channel (0.045%) | $0.447 | 2237x | 1566x | 3195x | 2237x | 5591x | 3914x |
| 0.5% | $5.000 | 200x | 140x | 286x | 200x | 500x | 350x |
| simulated stream (1.89%) | $18.91 | 52.9x | 37.0x | 75.6x | 52.9x | 132x | 92.6x |
| 5% | $50.00 | 20.0x | 14.0x | 28.6x | 20.0x | 50.0x | 35.0x |
| corpus worst case (13.31%) | $133.11 | 7.5x | 5.3x | 10.7x | 7.5x | 18.8x | 13.1x |

## Dedupe hit rates measured so far

| where | hit rate | source |
|---|---|---|
| simulated stream, escalations | 80.57% | reports/accuracy.md (synthetic phrase list: optimistic) |
| simulated stream, all messages | 82.67% | reports/accuracy.md (synthetic phrase list: optimistic) |

With both caches at the simulated rates (fair baseline, both sides cached), the simulated stream gives 47.2x: caching helps both sides about equally, so it does not explain the 53x.

Real-chat dedupe rates come from tools/replay.ts (cost section) on your own logs. The Sensai sample has no timestamps and is not guaranteed to be in stream order, so its hit rate is indicative only.

**Reading it:** at real normal-chat escalation rates the cascade is thousands of times cheaper, but that traffic carries almost nothing to catch. With a few percent of borderline traffic the ratio falls to tens, and a fair cached baseline trims it further. Quote a range with its assumptions, never a single factor.
