# Cast behaviour checks on VTuber 1B (aggregates only)

Generated 2026-10-27T00:14:38.444Z by `npm run reproduce -- --vtuber <dir>`.

## Behaviour checks vs real bans (H12)

Source: VTuber 1B (ODC-PDDL), 52 videos sampled with seed 7. 1,997,014 messages, 305,385 (user, channel) pairs, 2,735 banned. Only the rate check can fire (no message text).

| metric | value [95% CI] |
|---|---|
| messages flagged | 0.000% [0.000, 0.000] |
| pairs flagged | 0.000% [0.000, 0.001] |
| base rate of banned pairs | 0.896% [0.863, 0.930] |
| precision: flagged pairs later or already banned | undefined: no pair was flagged |
| ban rate, flagged vs not flagged (risk ratio) | undefined: no pair was flagged |
| recall: banned pairs flagged | 0.00% [0.00, 0.14] |
| lead time: flagged banned pairs flagged before the ban | not available: the source has no ban times for these pairs |
| flags per 1M messages from never-banned users | 0 (0 of 1,936,800) |

### Exploratory: stricter rate limits (not pre-registered)

| rate limit | pairs flagged | precision (banned among flagged) | risk ratio vs not flagged | recall of banned pairs | flags per 1M messages, never-banned users |
|---|---|---|---|---|---|
| default (burst 8, 1/s) | 0 | - | - | 0.00% [0.00, 0.14] | 0 |
| burst 5, 1 per 2 s | 60 | 51.67% [39.31, 63.82] | 58.34 [45.54, 74.73] | 1.13% [0.80, 1.60] | 45 |
| burst 3, 1 per 5 s | 651 | 16.13% [13.50, 19.15] | 18.69 [15.62, 22.36] | 3.84% [3.18, 4.63] | 1692 |
| burst 2, 1 per 10 s | 3,586 | 4.16% [3.55, 4.86] | 4.85 [4.12, 5.70] | 5.45% [4.66, 6.36] | 11343 |
