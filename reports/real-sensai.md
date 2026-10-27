# Cast on Sensai (aggregates only)

Generated 2026-10-26T23:52:09.250Z by `npm run reproduce -- --data <dir>`. Data: Sensai (Uechi 2021, ODC-PDDL), February 2021, 805,156 messages; populations {"hidden":374741,"deleted":27837}. No message text appears here.

## Real-data ablations (Sensai Feb 2021, content checks only)

| variant | normal flagged [95% CI] | removals caught [95% CI] | caught vs full (Newcombe diff) | removal:normal flag-rate ratio [95% CI] |
|---|---|---|---|---|
| full, no channel | 180 · 0.045% [0.039, 0.052] | 5292 · 1.315% [1.280, 1.350] | 0.000 [-0.050, 0.050] pp | 29.40 [25.34, 34.11] |
| full, with channel | 82 · 0.020% [0.016, 0.025] | 5245 · 1.303% [1.268, 1.338] | -0.012 [-0.061, 0.038] pp | 63.96 [51.43, 79.55] |
| no anomaly signals | 37 · 0.009% [0.007, 0.013] | 4670 · 1.160% [1.127, 1.194] | -0.155 [-0.203, -0.106] pp | 126.22 [91.34, 174.42] |
| no styled signal | 71 · 0.018% [0.014, 0.022] | 4776 · 1.186% [1.153, 1.220] | -0.128 [-0.177, -0.080] pp | 67.27 [53.22, 85.03] |
| no mixed-script signal | 151 · 0.038% [0.032, 0.044] | 5222 · 1.297% [1.263, 1.333] | -0.017 [-0.067, 0.032] pp | 34.58 [29.42, 40.65] |
| no zalgo signal | 176 · 0.044% [0.038, 0.051] | 5288 · 1.314% [1.279, 1.349] | -0.001 [-0.051, 0.049] pp | 30.05 [25.86, 34.91] |
| no shape rules | 144 · 0.036% [0.030, 0.042] | 625 · 0.155% [0.144, 0.168] | -1.159 [-1.197, -1.122] pp | 4.34 [3.62, 5.20] |

## Precision at the natural base rate (H10)

Sensai is 50/50 by construction; live chat is not. Precision of a cast flag (escalate or block) at base rate pi, from Sensai's per-class rates (default thresholds): TPR 1.315% [1.280, 1.350], FPR 0.045% [0.039, 0.052].

| base rate pi | 0.1% | 0.5% | 1.0% | 2.0% | 5.0% | 50% (Sensai as sampled) |
|---|---|---|---|---|---|---|
| precision of a flag | 2.9% | 12.9% | 22.9% | 37.5% | 60.7% | 96.7% |

## Selective risk vs coverage (H11)

Coverage = share decided by cast; risk = errors among decided (removal allowed or normal blocked), reweighted to pi. Bound: 95% upper confidence bound (union of four one-sided Clopper-Pearson bounds over 6 thresholds), valid for this sample if it were i.i.d. from deployment, which it is not (docs/EVALUATION.md). "Allow everything" has coverage 100% and risk = pi.

| escalate threshold | pi | coverage | selective risk | upper confidence bound | allow-all risk |
|---|---|---|---|---|---|
| 30 | 0.1% | 99.954% | 0.099% | 0.100% | 0.100% |
| 30 | 0.5% | 99.949% | 0.494% | 0.496% | 0.500% |
| 10 | 1.0% | 98.213% | 0.955% | 0.958% | 1.000% |
| 20 | 1.0% | 99.859% | 0.985% | 0.987% | 1.000% |
| 30 | 1.0% | 99.943% | 0.987% | 0.990% | 1.000% |
| 40 | 1.0% | 99.943% | 0.987% | 0.990% | 1.000% |
| 60 | 1.0% | 99.943% | 0.987% | 0.990% | 1.000% |
| 79 | 1.0% | 99.943% | 0.987% | 0.990% | 1.000% |
| 30 | 2.0% | 99.930% | 1.975% | 1.978% | 2.000% |
| 30 | 5.0% | 99.892% | 4.940% | 4.944% | 5.000% |

## Expected cost per 1,000 messages under an explicit cost matrix (Elkan 2001), pi = 1%

Costs in one unit: a removal left up = 1, a fine message blocked = 10. AI price and quality are **assumptions** (no live AI has been measured). Cast's own rates are measured on Sensai.

| scenario | AI call | AI recall | AI false positive | cascade | all to AI | allow everything |
|---|---|---|---|---|---|---|
| cheap AI, careful AI | 0.001 | 90% | 0.10% | 9.89 | 11.90 | 10.00 |
| expensive AI | 0.02 | 90% | 0.10% | 9.90 | 30.90 | 10.00 |
| trigger-happy AI | 0.001 | 95% | 2.00% | 9.96 | 199.50 | 10.00 |
| cheap, very precise AI | 0.0005 | 90% | 0.01% | 9.88 | 2.49 | 10.00 |

Reading it: with today's placeholder rules the cascade costs within 1% of "allow everything", because it passes 99.85% of removals unreviewed. "All to AI" is cheaper than both only when pi x AI recall x cost(false allow) > cost(AI call) + AI false-positive rate x (1 - pi) x cost(false block), i.e. when the AI is cheap **and** very precise (last row). The cascade's advantage over "all to AI" today is avoiding the AI's own false blocks and fees, not catching more.


## Label study

### Round 1 (exploratory; seed 20261026, 200 per stratum)

| stratum | n | W | S | X | C | B | text-only ceiling | text + repeat ceiling | needs AI (not repeated) |
|---|---|---|---|---|---|---|---|---|---|
| deleted (population 27,837) | 200 | 5 | 41 | 0 | 35 | 119 | 23.0% [17.7, 29.3] | 56.0% [49.1, 62.7] | 4.5% [2.4, 8.3] |
| hidden (population 374,741) | 200 | 4 | 3 | 0 | 14 | 179 | 3.5% [1.7, 7.0] | 49.5% [42.6, 56.4] | 1.5% [0.5, 4.3] |
| all removals, weighted | | | | | | | 4.8% [2.4%, 8.6%] | 49.9% [43.1%, 56.8%] | |

### H7 confirmatory replication (blind; seed 7, 200 new deleted rows)

| n | W | S | X | C | B | text-only ceiling | text + repeat ceiling | needs AI |
|---|---|---|---|---|---|---|---|---|
| 200 | 2 | 34 | 0 | 42 | 122 | 18.0% [13.3, 23.9] | 53.5% [46.6, 60.3] | 6.5% [3.8, 10.8] |

### H8 intra-rater reliability (blind re-label of 100 round-1 items)

Cohen's kappa 0.98 (observed agreement 99.0%, chance 57.5%); binary text-catchable agreement 99.0% [94.6, 99.8].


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
