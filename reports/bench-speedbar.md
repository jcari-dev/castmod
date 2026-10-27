# Cast benchmark

2026-10-26T23:05:49.895Z on **13th Gen Intel(R) Core(TM) i9-13900K** (32 threads, 31.7 GB, win32-x64), Node v22.14.0. Single thread, pinned to CPU 2, priority high.

Each scenario: 9 trials of ~200 ms after warm-up, in each of 10 separate processes; msgs/s and ns/msg are the **median of the per-process medians**, and CI and spread are across processes; "95% CI" is the distribution-free interval for the median (order statistics); "spread" is MAD/median; "load" is the highest share of the machine other processes used during a trial. Other load at start: 46.2%. **Noisy run: some trials ran on a busy machine or disagreed by more than 5% (marked ⚠). Don't use it as a baseline.**

| scenario | msgs/s | ns/msg | 95% CI ns | spread | load | warm-up | p50 µs | p99 µs | p99.9 µs | max µs | GCs (ms) | note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| production mix: default config, check() | 5,782,853 | 173 | 170–175 | 0.9% | 51% ⚠ | 200 ms | 0.20 | 0.50 | 1.00 | 7519.20 | 273 (54.2) | stream sim + 3% violations, cache + rate + repeat + raid |
| production mix: default config, verdictOf() | 5,872,617 | 170 | 168–175 | 0.8% | 79% ⚠ | 250 ms | - | - | - | - | 0 (0) | fast mode, no result object |

### Cost

- one core: **5,782,853 msgs/s**, 499,638,473,618 msgs/day
- 10k msgs/s needs **0.0017 cores**
- 1k msgs/s uses **0.017%** of one core
