# Cast behaviour checks on VTuber 1B, out of sample (H17, H18; aggregates only)

Generated 2026-10-27T02:34:40.189Z by `node dist/tools/vtuber-oos.js`. Pre-registered in docs/PREREGISTRATION.md, addenda 6 and 7.

| month | streams | messages | (user, stream) pairs | banned pairs | undated bans | moderator deletions |
|---|---|---|---|---|---|---|
| 2021-02 | 200 | 3,144,298 | 346,687 | 1,919 | 0 | 2,812 |

## H17: rate limits

| month | configuration | pairs flagged | banned among flagged | risk ratio | recall of banned pairs | flags per 1M never-banned messages [upper] | flagged before the ban |
|---|---|---|---|---|---|---|---|
| 2021-02 | P: burst 5, 1 per 2 s (preset under test) | 46 | 39.1% [26.4, 53.5] | 71.4 [49.6, 102.6] | 0.94% [0.59, 1.48] | 21 [27] | 83.3% [60.8, 94.2] |
| 2021-02 | A: burst 4, 1 per 3 s (a-priori alternative) | 231 | 19.5% [14.9, 25.1] | 36.0 [27.6, 47.0] | 2.34% [1.76, 3.12] | 191 [207] | 91.1% [79.3, 96.5] |
| 2021-02 | default: burst 8, 1 per s (reference) | 0 | - | undefined (no pair flagged) | 0.00% [0.00, 0.20] | 0 [1] | - |

**Decision rule:** A met (a) and (c) in the one month run with higher recall than P: A replaces P as the YouTube preset.

## H18a: the repeat check with message length standing in for text (upper-bound proxy)

| month | pairs flagged | banned among flagged | risk ratio | recall of banned pairs | flags per 1M never-banned messages (upper bound of the real check) | messages with a length |
|---|---|---|---|---|---|---|
| 2021-02 | 1,325 | 5.7% [4.5, 7.0] | 10.6 [8.5, 13.3] | 3.91% [3.13, 4.87] | 2195 | 100.0% |

## H18b: do removal waves come from new accounts?

| month | burst minutes | other minutes | new-account share, burst | new-account share, other | ratio [bootstrap 95%] | timed banned pairs with <= 3 messages before the ban |
|---|---|---|---|---|---|---|
| 2021-02 | 39 | 44,696 | 27.7% | 22.0% | 1.26 [0.84, 2.92] | 61.6% [59.4, 63.7] (1182 of 1919) |

## Pre-registered outcomes

| hypothesis | prediction | result | verdict |
|---|---|---|---|
| H17a 2021-02 | P: risk ratio lower bound > 10 | 71.4 [49.6, 102.6] | **supported** |
| H17b 2021-02 | P: recall < 5% | 0.94% [0.59, 1.48] | **supported** |
| H17c 2021-02 | P: < 200 flags per 1M never-banned messages | 21 (upper 27) | **supported** |
| H17d 2021-02 | P: >= 80% of flagged banned pairs flagged before the ban | 83.3% [60.8, 94.2] | **supported** |
| H18a 2021-02 | length proxy: risk ratio lower bound > 1, recall < 10% | risk ratio 10.6 [8.5, 13.3]; recall 3.91% [3.13, 4.87] | **supported** |
| H18b(a) 2021-02 | new-account share, deletion-burst vs other minutes: ratio lower bound > 1 | 1.26 [0.84, 2.92] (39 burst minutes) | **not supported** |
| H18b(b) 2021-02 | >= 50% of timed banned pairs had <= 3 messages before the ban | 61.6% [59.4, 63.7] (1182 of 1919) | **supported** |

## What these numbers do not cover

- No message text: the real repeat and raid checks hash text, so neither ran as built. H18a is a proxy whose flags are a superset of the real check's; H18b tests the raid check's premise, not the check.
- Bans mix timeouts with permanent hides, and most bans are for content, which a rate or repeat check cannot see.
- YouTube VTuber streams indexed by Holodex (Hololive, Nijisanji and others), in the months above only; other platforms and communities may differ.
- A ban is a moderator decision, not ground truth: missed bad actors count as unbanned.
