# Cast benchmark

2026-10-26T22:36:12.614Z on **13th Gen Intel(R) Core(TM) i9-13900K** (32 threads, 31.7 GB, win32-x64), Node v22.14.0. Single thread, pinned to CPU 2, priority high.

Each scenario: 9 trials of ~200 ms after warm-up, in each of 3 separate processes; msgs/s and ns/msg are the **median of the per-process medians**, and CI and spread are across processes; "95% CI" is the distribution-free interval for the median (order statistics); "spread" is MAD/median; "load" is the highest share of the machine other processes used during a trial. Other load at start: 38.0%. **Noisy run: some trials ran on a busy machine or disagreed by more than 5% (marked ⚠). Don't use it as a baseline.**

| scenario | msgs/s | ns/msg | 95% CI ns | spread | load | p50 µs | p99 µs | p99.9 µs | max µs | GCs (ms) | note |
|---|---|---|---|---|---|---|---|---|---|---|---|
| content: clean chat, no cache | 2,122,616 | 471 | 467–478 | 0.9% | 47% ⚠ | 0.40 | 1.50 | 2.40 | 529.30 | 291 (64.5) | pure scan cost per message |
| content: violations only, no cache | 1,438,312 | 695 | 681–705 | 1.3% | 53% ⚠ | 0.50 | 1.60 | 6.10 | 827.50 | 507 (112.5) | every message matches: warm path + reasons |
| production mix: default config, check() | 4,744,981 | 211 | 189–257 | 10.2% | 97% ⚠ | 0.20 | 0.80 | 2.10 | 7610.30 | 86 (20.8) | stream sim + 3% violations, cache + rate + repeat + raid |
| production mix: default config, verdictOf() | 5,265,072 | 190 | 185–200 | 2.7% | 61% ⚠ | - | - | - | - | 27 (6.6) | fast mode, no result object |
| cache-hot: short emote/hype lines | 25,861,823 | 39 | 38–41 | 0.5% | 55% ⚠ | - | - | - | - | 0 (0) | repeated short lines hit the LRU |
| adversarial: 2000-char worst cases | 24,457 | 40,888 | 39,989–41,457 | 1.4% | 45% ⚠ | 31.90 | 174.90 | 292.30 | 876.40 | 200 (41.9) | unicode noise, emoji walls, combining storms, link spam, NFKD bombs |

### Cost

- one core: **4,744,981 msgs/s**, 409,966,386,826 msgs/day
- 10k msgs/s needs **0.0021 cores**
- 1k msgs/s uses **0.021%** of one core

### Message length scaling (ns/msg)

```
{"16":417,"64":1647,"256":9948,"1024":46150,"2000":91190}
```

### Rule count scaling

| phrases | AC patterns | build ms | heap MB | ns/msg |
|---|---|---|---|---|
| 10 | 20 | 1 | 2.5 | 522 |
| 100 | 200 | 1.5 | 2.6 | 519 |
| 1000 | 2000 | 6.6 | 4.1 | 529 |
| 10000 | 20000 | 90.3 | 17.2 | 539 |
| 50000 | 100000 | 566.9 | 70 | 534 |

Memory per tracked user (rate + repeat state): **~196 bytes**
