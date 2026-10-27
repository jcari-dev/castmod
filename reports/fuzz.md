# Fuzz run

2026-10-26T23:18:42.300Z, `node --expose-gc dist/bench/fuzz.js --count 100000000 --seed 1`, 1255 s, Node v22.14.0. Deterministic: replay any index with the same seed.

| check | result |
|---|---|
| inputs | 100,000,000 |
| crashes (check() threw) | 0 |
| hangs (> 50 ms on a fresh engine, best of 3) | 0 (wall-clock trips re-timed: 2) |
| slowest single call (wall clock, includes preemption) | 180.88 ms at index 89285008 |
| invalid verdicts | 0 |
| reason ids with control characters | 0 |
| surfaces checked (every 100th input) | 1,000,000 |
| surfaces with raw control characters or unpaired surrogates | none |

No failures.
