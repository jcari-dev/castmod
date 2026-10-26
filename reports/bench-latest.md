# Cast benchmark

2026-10-26T17:06:56.709Z on **13th Gen Intel(R) Core(TM) i9-13900K** (32 threads, 31.7 GB, win32-x64), Node v22.14.0. Single thread.

| scenario | msgs/s | ns/msg | p50 µs | p99 µs | p99.9 µs | max µs | GCs | note |
|---|---|---|---|---|---|---|---|---|
| content: clean chat, no cache | 2,243,535 | 446 | 0.40 | 1.50 | 2.60 | 478.60 | 0 | pure scan cost per message |
| content: violations only, no cache | 1,487,140 | 672 | 0.60 | 1.50 | 2.80 | 547.30 | 0 | every message matches: warm path + reasons |
| production mix: default config, check() | 5,112,195 | 196 | 0.20 | 0.50 | 1.00 | 320.30 | 0 | stream sim + 3% violations, cache + rate + repeat + raid |
| production mix: default config, verdictOf() | 6,075,576 | 165 | - | - | - | - | 0 | fast mode, no result object |
| cache-hot: short emote/hype lines | 24,503,985 | 41 | - | - | - | - | 0 | repeated short lines hit the LRU |
| adversarial: 2000-char worst cases | 25,703 | 38,906 | 27.80 | 123.00 | 391.70 | 587.70 | 0 | unicode noise, emoji walls, combining storms, link spam, NFKD bombs |
| HTTP JSON /v1/batch, 1000 msgs/req, 1 in flight | 570,167 | 1,754 | - | - | - | - | - | server in its own process; one server core |
| HTTP JSON /v1/batch, 1000 msgs/req, 4 in flight | 950,063 | 1,053 | - | - | - | - | - | server in its own process; one server core |
| HTTP TSV /v1/tsv, 1000 msgs/req, 1 in flight | 1,062,835 | 941 | - | - | - | - | - | server in its own process; one server core |
| HTTP TSV /v1/tsv, 1000 msgs/req, 4 in flight | 1,856,247 | 539 | - | - | - | - | - | server in its own process; one server core |

### Cost

- one core: **5,112,195 msgs/s**, 441,693,657,752 msgs/day
- 10k msgs/s needs **0.002 cores**
- 1k msgs/s uses **0.02%** of one core

### Message length scaling (ns/msg)

```
{"16":407,"64":1561,"256":9358,"1024":43573,"2000":83979}
```

### Rule count scaling

| phrases | AC patterns | build ms | heap MB | ns/msg |
|---|---|---|---|---|
| 10 | 20 | 0.9 | 2.3 | 481 |
| 100 | 200 | 1.2 | 2.5 | 484 |
| 1000 | 2000 | 4.2 | 4 | 492 |
| 10000 | 20000 | 55.2 | 17.1 | 510 |
| 50000 | 100000 | 351.2 | 69.9 | 520 |

Memory per tracked user (rate + repeat state): **~253 bytes**
