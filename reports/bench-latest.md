# Cast benchmark

2026-10-26T12:40:29.407Z on **13th Gen Intel(R) Core(TM) i9-13900K** (32 threads, 31.7 GB, win32-x64), Node v22.14.0. Single thread.

| scenario | msgs/s | ns/msg | p50 µs | p99 µs | p99.9 µs | max µs | GCs | note |
|---|---|---|---|---|---|---|---|---|
| content: clean chat, no cache | 2,448,206 | 408 | 0.40 | 1.10 | 1.90 | 385.00 | 0 | pure scan cost per message |
| content: violations only, no cache | 1,731,318 | 578 | 0.50 | 1.20 | 2.90 | 434.60 | 0 | every message matches: warm path + reasons |
| production mix: default config, check() | 8,338,002 | 120 | 0.10 | 0.30 | 0.80 | 340.90 | 0 | stream sim + 3% violations, cache + rate + repeat + raid |
| production mix: default config, verdictOf() | 8,643,626 | 116 | - | - | - | - | 0 | fast mode, no result object |
| cache-hot: short emote/hype lines | 41,389,480 | 24 | - | - | - | - | 0 | repeated short lines hit the LRU |
| adversarial: 2000-char worst cases | 21,212 | 47,143 | 30.30 | 233.80 | 424.10 | 760.00 | 0 | unicode noise, emoji walls, combining storms, link spam, NFKD bombs |
| HTTP /v1/batch (1000 msgs/request, sequential) | 444,222 | 2,251 | - | - | - | - | - | JSON parse + serialize + loopback |

### Cost

- one core: **8,338,002 msgs/s**, 720,403,335,516 msgs/day
- 10k msgs/s needs **0.0012 cores**
- 1k msgs/s uses **0.012%** of one core

### Message length scaling (ns/msg)

```
{"16":447,"64":1474,"256":6570,"1024":27947,"2000":52779}
```

### Rule count scaling

| phrases | AC patterns | build ms | heap MB | ns/msg |
|---|---|---|---|---|
| 10 | 20 | 0.4 | 0.6 | 451 |
| 100 | 200 | 1.4 | 0.7 | 461 |
| 1000 | 2000 | 7.4 | 2.2 | 530 |
| 10000 | 20000 | 145 | 15.3 | 501 |
| 50000 | 100000 | 767.4 | 68.1 | 491 |

Memory per tracked user (rate + repeat state): **~261 bytes**
