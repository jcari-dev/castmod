# Cast on five public datasets (H19; aggregates only)

Generated 2026-10-27T02:24:32.587Z by `node dist/tools/datasets-eval.js`. Pre-registered in docs/PREREGISTRATION.md, addendum 8. Default rules, with the shipped placeholder word lists. Message text is never shown; rule ids are.

## Labelled sets (each message alone: content rules only)

| dataset | licence | class | messages | allow | escalate | block | flagged [95% CI] | rules that fired most |
|---|---|---|---|---|---|---|---|---|
| Discord scams | MIT | scam | 201 | 189 | 12 | 0 | 6.0% [3.4, 10.1] | scam.crypto_phrase (8), pii.phone (3), scam.account_threat (1) |
| Discord scams | MIT | not scam | 1,630 | 1,623 | 7 | 0 | 0.4% [0.2, 0.9] | scam.crypto_phrase (6), pii.email (1), link.unknown (1) |
| Telegram spam | CC0 | spam | 6,011 | 5,199 | 808 | 4 | 13.5% [12.7, 14.4] | shape.styled (549), shape.wall_of_text (217), pii.phone_context (161), shape.mixed_script (74) |
| Telegram spam | CC0 | not spam | 14,337 | 13,599 | 666 | 72 | 5.1% [4.8, 5.5] | pii.phone (620), shape.wall_of_text (576), pii.email (114), pii.address (64) |
| Turkish offensive posts | CC BY-SA 4.0 | offensive | 4,415 | 4,260 | 155 | 0 | 3.5% [3.0, 4.1] | link.shortener (154), shape.caps (2), shape.mixed_script (1) |
| Turkish offensive posts | CC BY-SA 4.0 | not offensive | 4,436 | 4,435 | 1 | 0 | 0.0% [0.0, 0.1] | pii.phone (1) |

## Multilingual HateCheck (Röttger et al. 2022, CC BY 4.0)

| language | hateful cases | hateful flagged | non-hateful cases | non-hateful blocked [95% CI] | non-hateful escalated | rules on non-hateful |
|---|---|---|---|---|---|---|
| arabic | 2,494 | 0.0% [0.0, 0.2] | 1,076 | 0.00% [0.00, 0.36] | 0 | - |
| dutch | 2,640 | 0.0% [0.0, 0.1] | 1,125 | 0.00% [0.00, 0.34] | 0 | - |
| french | 2,600 | 0.0% [0.0, 0.1] | 1,118 | 0.00% [0.00, 0.34] | 0 | - |
| german | 2,550 | 0.0% [0.0, 0.2] | 1,095 | 0.00% [0.00, 0.35] | 0 | - |
| hindi | 2,488 | 0.0% [0.0, 0.2] | 1,077 | 0.00% [0.00, 0.36] | 0 | - |
| italian | 2,583 | 0.0% [0.0, 0.1] | 1,107 | 0.00% [0.00, 0.35] | 0 | - |
| mandarin | 2,265 | 0.0% [0.0, 0.2] | 1,113 | 0.00% [0.00, 0.34] | 0 | - |
| polish | 2,678 | 0.0% [0.0, 0.1] | 1,137 | 0.00% [0.00, 0.34] | 0 | - |
| portuguese | 2,581 | 0.0% [0.0, 0.1] | 1,110 | 0.00% [0.00, 0.34] | 0 | - |
| spanish | 2,632 | 0.0% [0.0, 0.1] | 1,113 | 0.00% [0.00, 0.34] | 0 | - |

## Dota 2 match chat (OpenDota via Kaggle, CC BY-SA 4.0): rate, repeat, raid and content together

| matches | players who chatted | messages | escalated | blocked [95% CI] | players with any flag | signals that fired most |
|---|---|---|---|---|---|---|
| 49,772 | 303,919 | 1,439,488 | 15,286 | 0.578% [0.566, 0.591] | 4.28% [4.21, 4.35] | behavior.unusual_script (14915), behavior.rate (6798), behavior.repeat (1867), shape.caps (490), shape.mixed_script (205), abuse.counter_speech (162) |

## Pre-registered outcomes

| hypothesis | prediction | result | verdict |
|---|---|---|---|
| H19a Discord scams | >= 20% of scams flagged; <= 2% of non-scam flagged | scams flagged 6.0% [3.4, 10.1]; non-scam flagged 0.4% [0.2, 0.9] | **not supported** |
| H19b Telegram spam | spam recall < 20%; <= 2% of ham flagged | spam flagged 13.5% [12.7, 14.4]; ham flagged 5.1% [4.8, 5.5] | **not supported** |
| H19c Multilingual HateCheck | <= 1% of non-hateful cases blocked, in every language | highest: arabic 0.00% [0.00, 0.36] | **supported** |
| H19d Turkish | <= 1% of non-offensive posts blocked | blocked 0.00% [0.00, 0.09] | **supported** |
| H19e Dota 2 chat | < 0.5% of messages blocked | blocked 0.578% [0.566, 0.591] | **not supported** |

## What these numbers do not cover

- Recall on abuse measures the shipped placeholder lists, not an operator's real lists. Escalations are meant for an AI tier or a person; they are not errors in themselves.
- Dota 2 chat has no labels: blocks and flags there are counts, not error rates. Players type many short lines in bursts, which is what a rate check sees.
- The Discord set replaces links with placeholders, so castmod's link rules could not fire on it.
- Turkish and the Twitter-derived text are not live chat.
