# Cast ablations and safety invariants

Generated 2026-10-26T23:51:51.394Z by `npm run reproduce`. Hypotheses: docs/PREREGISTRATION.md. Each row removes one mechanism by configuration only.

## Synthetic ablations (seed 1337, scale 1)

| removed mechanism | hyp. | missed bad | clean blocked | clean+trap flagged | substring traps flagged | stream escalated | flooders | repeaters | raid | friendly raid |
|---|---|---|---|---|---|---|---|---|---|---|
| full |  | 0 / 13000 | 0 | 0.72% [0.62, 0.84] | 0 / 530 | 1.89% [1.72, 2.08] | 89.9% [87.9, 91.6] | 70.0% [62.2, 76.8] | 74.2% [68.3, 79.3] | 0.0% [0.0, 2.5] |
| no compact form | H1 | 2397 / 13000 | 0 | 0.72% [0.62, 0.84] | 0 / 530 | 1.96% [1.78, 2.15] | 89.9% [87.9, 91.6] | 70.0% [62.2, 76.8] | 74.2% [68.3, 79.3] | 0.0% [0.0, 2.5] |
| no whole-word matching | H2 | 0 / 13000 | 106 | 2.65% [2.45, 2.87] | 424 / 530 | 1.89% [1.72, 2.08] | 89.9% [87.9, 91.6] | 70.0% [62.2, 76.8] | 74.2% [68.3, 79.3] | 0.0% [0.0, 2.5] |
| no rate limit | H3 | 0 / 13000 | 0 | 0.72% [0.62, 0.84] | 0 / 530 | 1.98% [1.81, 2.17] | 0.0% [0.0, 0.4] | 70.0% [62.2, 76.8] | 74.2% [68.3, 79.3] | 0.0% [0.0, 2.5] |
| no repeat/raid checks | H4 | 0 / 13000 | 0 | 0.72% [0.62, 0.84] | 0 / 530 | 1.12% [0.99, 1.27] | 89.9% [87.9, 91.6] | 0.0% [0.0, 2.5] | 0.0% [0.0, 1.6] | 0.0% [0.0, 2.5] |
| ignore raid announcements | H5 | 0 / 13000 | 0 | 0.72% [0.62, 0.84] | 0 / 530 | 2.41% [2.22, 2.62] | 89.9% [87.9, 91.6] | 70.0% [62.2, 76.8] | 74.2% [68.3, 79.3] | 80.0% [72.9, 85.6] |
| no anomaly signals | H6 (synthetic side) | 0 / 13000 | 0 | 0.72% [0.62, 0.84] | 0 / 530 | 1.89% [1.72, 2.08] | 89.9% [87.9, 91.6] | 70.0% [62.2, 76.8] | 74.2% [68.3, 79.3] | 0.0% [0.0, 2.5] |
| no shape rules | (exploratory) | 0 / 13000 | 0 | 0.72% [0.62, 0.84] | 0 / 530 | 1.89% [1.72, 2.08] | 89.9% [87.9, 91.6] | 70.0% [62.2, 76.8] | 74.2% [68.3, 79.3] | 0.0% [0.0, 2.5] |


## H9 safety invariants

| dataset | blocks | by a content rule | behaviour throttle | unexplained | clean blocked | two fresh runs identical | verdict hash |
|---|---|---|---|---|---|---|---|
| synthetic corpus | 8600 | 8600 | 0 | 0 | 0 | yes | `161299e38d9b06db` |
| simulated stream | 1027 | 0 | 1027 | 0 | 0 | yes | `30a56fa9f4a9e1ec` |
| Sensai, no channel | 0 | 0 | 0 | 0 | 0 | yes | `cbdf0d3959e12c2d` |

"Clean blocked" on the simulated stream counts legitimate actors (normal viewers, hype, friendly raid, giveaway, thanks, combo).

## Pre-registered hypotheses: outcomes

| hypothesis | prediction | result | verdict |
|---|---|---|---|
| H1 compact form | missed > 0 on spaced/split | 1000 wrong on spaced+split; missed bad overall 18.44% | **supported** |
| H2 whole-word | substring traps flagged > 0 and clean blocked > 0 | substring traps flagged 424/530; clean blocked 106 | **supported** |
| H3 rate limit | flooders flagged < 10% | flooders flagged 0.0% [0.0, 0.4] (full: 89.9%) | **supported** |
| H4 repeat/raid | repeaters and raid flagged < 5% | repeaters 0.0% [0.0, 2.5], raid 0.0% [0.0, 1.6] | **supported** |
| H5 raid announcements | friendly raid flagged > 1% | friendly raid flagged 80.0% [72.9, 85.6] (full: 0/150) | **supported** |
| H6a anomaly signals | removing them cuts removals caught by > 50% | 5292 -> 4670 (11.8% fewer) | **not supported** |
| H6b discrimination | removal:normal flag-rate ratio CI above 1 | 29.40 [25.34, 34.11] | **supported** |
| H6c channel profile | normal flagged falls (diff CI < 0) and removals caught fall < 15% relative | normal 180 -> 82 (diff -0.024 pp [-0.032, -0.017]); removals 5292 -> 5245 (0.9% fewer) | **supported** |
| H7 replication | text-only in [17.7%, 29.3%], text+repeat in [49.1%, 62.7%] | text-only 18.0% [13.3, 23.9]; text+repeat 53.5% [46.6, 60.3] | **supported** |
| H8 reliability | kappa >= 0.60, binary agreement >= 90% | kappa 0.98, binary 99.0% | **supported** |
| H10 base-rate precision | precision of a flag at pi = 1% < 10% | 22.9% (50/50 sample: 96.7%) | **not supported** |
| H11 selective risk | risk at default threshold, pi = 1%, >= 0.9 pi (no better than allow-all by 10%) | risk 0.987% at coverage 99.943%; allow-all 1.000%; upper confidence bound 0.990% | **supported** |
| H12 behaviour vs bans | rate-flag precision above base rate (risk-ratio CI > 1); recall < 20% | not yet run: needs VTuber 1B (one month of chats plus ban_events); then npm run reproduce -- --vtuber <data-dir>/vtuber1b | **pending** |
| H9 safety | every block names a content rule or a behaviour throttle; 0 normal chat blocked on real data; runs identical | synthetic corpus: 8600 blocks, 0 unexplained, deterministic; simulated stream: 1027 blocks, 0 unexplained, deterministic; Sensai, no channel: 0 blocks, 0 unexplained, deterministic | **supported** |
