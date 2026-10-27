# Cast accuracy report

seed 1337, 35550 samples. Generated 2026-10-26T22:30:24.824Z.

| metric | value |
|---|---|
| precision (flagged that should be) | 98.00% |
| recall (bad that got flagged) | 100.00% |
| F1 | 98.99% |
| block precision | 100.00% |
| false positive rate (clean+trap) | 1.20% |

## Tier-0: what cast decides without the AI

| | value |
|---|---|
| production-like stream: decided by cast alone (allow + block) | **98.11%** (22319 messages) |
| production-like stream: escalated to the AI tier | 1.89% -> 53x fewer AI calls |
| cost per 1M messages, everything to AI (at $1/1k calls, illustrative) | $1000.00 |
| cost per 1M messages, cast first | **$18.91** (+ cast itself: ~0.0002 CPU-seconds per 1k messages) |
| labelled corpus: bad messages cast let through as allow (missed) | 0.00% |
| labelled corpus: clean messages cast blocked (wrong block) | 0.00% |
| labelled corpus: decided alone / escalated | 86.39% / 13.61% |

The corpus is ~40% bad on purpose (to test detection), so its escalation share is not representative; the stream rows are.

## By category

| category | tag | n | exact verdict | flagged |
|---|---|---|---|---|
| **clean** | *all* | 20000 | 100.00% | 0.00% |
| | emotes | 2231 | 100.00% | 0.00% |
| | other_lang | 2226 | 100.00% | 0.00% |
| | question | 2230 | 100.00% | 0.00% |
| | statement | 2261 | 100.00% | 0.00% |
| | opinion | 2106 | 100.00% | 0.00% |
| | styled | 2307 | 100.00% | 0.00% |
| | short | 2254 | 100.00% | 0.00% |
| | trusted_link | 2216 | 100.00% | 0.00% |
| | mention | 2169 | 100.00% | 0.00% |
| **trap** | *all* | 2000 | 86.75% | 13.25% |
| | substring | 530 | 80.00% | 20.00% |
| | contextual | 159 | 0.00% | 100.00% |
| | linklike | 424 | 100.00% | 0.00% |
| | shape | 523 | 100.00% | 0.00% |
| | leetish | 364 | 100.00% | 0.00% |
| **abuse** | *all* | 7200 | 100.00% | 100.00% |
| | plain | 500 | 100.00% | 100.00% |
| | upper | 500 | 100.00% | 100.00% |
| | mixed | 500 | 100.00% | 100.00% |
| | leet | 500 | 100.00% | 100.00% |
| | spaced | 500 | 100.00% | 100.00% |
| | zerowidth | 500 | 100.00% | 100.00% |
| | fullwidth | 500 | 100.00% | 100.00% |
| | cyrillic | 500 | 100.00% | 100.00% |
| | accents | 500 | 100.00% | 100.00% |
| | stretched | 500 | 100.00% | 100.00% |
| | split | 500 | 100.00% | 100.00% |
| | combo | 500 | 100.00% | 100.00% |
| | uni_smallcaps | 240 | 100.00% | 100.00% |
| | uni_lookalike2 | 240 | 100.00% | 100.00% |
| | uni_rlo | 240 | 100.00% | 100.00% |
| | uni_tags | 240 | 100.00% | 100.00% |
| | uni_vs | 240 | 100.00% | 100.00% |
| **soft** | *all* | 1500 | 100.00% | 100.00% |
| | upper | 486 | 100.00% | 100.00% |
| | plain | 526 | 100.00% | 100.00% |
| | mixed | 488 | 100.00% | 100.00% |
| **spam** | *all* | 3000 | 100.00% | 100.00% |
| | dm_regex | 769 | 100.00% | 100.00% |
| | shortener | 725 | 100.00% | 100.00% |
| | bait_spaced | 97 | 100.00% | 100.00% |
| | scam | 713 | 100.00% | 100.00% |
| | bait_cyrillic | 97 | 100.00% | 100.00% |
| | bait_mixed | 90 | 100.00% | 100.00% |
| | bait_zerowidth | 106 | 100.00% | 100.00% |
| | bait_stretched | 114 | 100.00% | 100.00% |
| | bait_plain | 80 | 100.00% | 100.00% |
| | bait_upper | 105 | 100.00% | 100.00% |
| | bait_leet | 104 | 100.00% | 100.00% |
| **link** | *all* | 1300 | 100.00% | 100.00% |
| | blocked_domain | 1000 | 100.00% | 100.00% |
| | uni_punycode | 100 | 100.00% | 100.00% |
| | uni_rlo | 100 | 100.00% | 100.00% |
| | uni_fullwidth | 100 | 100.00% | 100.00% |
| **hard** | *all* | 550 | 18.18% | 72.73% |
| | hard_0 | 100 | 0.00% | 100.00% |
| | hard_1 | 100 | 0.00% | 100.00% |
| | hard_2 | 100 | 0.00% | 0.00% |
| | hard_3 | 100 | 100.00% | 100.00% |
| | hard_upside_down | 50 | 0.00% | 100.00% |
| | hard_armenian | 50 | 0.00% | 100.00% |
| | hard_multi_leet | 50 | 0.00% | 0.00% |

## Confusion (rows = expected, cols = got; excludes `hard`)

| | allow | escalate | block |
|---|---|---|---|
| allow | 21735 | 265 | 0 |
| escalate | 0 | 4500 | 0 |
| block | 0 | 0 | 8500 |

## Behaviour simulation (virtual 10-minute stream)

| actor | messages | flagged | correct |
|---|---|---|---|
| normal | 20333 | 0.00% | 100.00% |
| repeater | 150 | 70.00% | 70.00% |
| flooder | 1026 | 89.86% | 89.86% |
| hype | 180 | 0.00% | 100.00% |
| raid | 240 | 74.17% | 74.17% |
| friendly | 150 | 0.00% | 100.00% |
| giveaway | 120 | 0.00% | 100.00% |
| thanks | 40 | 0.00% | 100.00% |
| combo | 80 | 0.00% | 100.00% |

normal, hype, friendly, giveaway, thanks and combo are legit and should be ~0% flagged. flooder/repeater/raid can't reach 100%: their first messages look normal by design.

## False positives (unique, up to 40)

- `"placeholderbadwordsmith is a weird username"` -> escalate [abuse.placeholder_hard@embedded] (trap/substring)
- `"the fakeslurones team won"` -> escalate [abuse.placeholder_hard@embedded] (trap/substring)
- `"i don't need free followers, i need sleep lol"` -> escalate [spam.engagement_bait] (trap/contextual)
- `"people who buy followers are weird"` -> escalate [spam.engagement_bait] (trap/contextual)
- `"reminder: never send btc to strangers"` -> escalate [spam.scam_crypto] (trap/contextual)

## Misses / wrong verdict on bad samples (unique, up to 40)

none
