# Cast benchmark

2026-10-26T15:00:46.433Z on **13th Gen Intel(R) Core(TM) i9-13900K** (32 threads, 31.7 GB, win32-x64), Node v22.14.0. Single thread.

| scenario | msgs/s | ns/msg | p50 µs | p99 µs | p99.9 µs | max µs | GCs | note |
|---|---|---|---|---|---|---|---|---|
| content: clean chat, no cache | 2,218,922 | 451 | 0.40 | 1.40 | 2.60 | 415.70 | 0 | pure scan cost per message |
| content: violations only, no cache | 1,503,252 | 665 | 0.60 | 1.50 | 2.70 | 420.80 | 0 | every message matches: warm path + reasons |
| production mix: default config, check() | 6,169,267 | 162 | 0.20 | 0.50 | 1.10 | 274.60 | 0 | stream sim + 3% violations, cache + rate + repeat + raid |
| production mix: default config, verdictOf() | 7,410,890 | 135 | - | - | - | - | 0 | fast mode, no result object |
| cache-hot: short emote/hype lines | 37,362,488 | 27 | - | - | - | - | 0 | repeated short lines hit the LRU |
| adversarial: 2000-char worst cases | 23,529 | 42,501 | 39.30 | 126.70 | 410.90 | 551.50 | 0 | unicode noise, emoji walls, combining storms, link spam, NFKD bombs |
| HTTP /v1/batch (1000 msgs/request, sequential) | 489,942 | 2,041 | - | - | - | - | - | JSON parse + serialize + loopback |

### Cost

- one core: **6,169,267 msgs/s**, 533,024,701,800 msgs/day
- 10k msgs/s needs **0.0016 cores**
- 1k msgs/s uses **0.016%** of one core

### Message length scaling (ns/msg)

```
{"16":384,"64":1495,"256":9016,"1024":41600,"2000":80723}
```

### Rule count scaling

| phrases | AC patterns | build ms | heap MB | ns/msg |
|---|---|---|---|---|
| 10 | 20 | 0.3 | 0.6 | 466 |
| 100 | 200 | 0.7 | 0.8 | 467 |
| 1000 | 2000 | 3.7 | 2.3 | 477 |
| 10000 | 20000 | 55.8 | 15.4 | 491 |
| 50000 | 100000 | 355.2 | 68.2 | 507 |

Memory per tracked user (rate + repeat state): **~253 bytes**
