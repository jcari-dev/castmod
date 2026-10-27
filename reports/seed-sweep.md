# Cast seed sweep

30 seeds (1..30), corpus scale 1, 3.00% injected bad in the stream. Generated 2026-10-27T00:14:04.790Z.

Each seed regenerates the corpus and the simulated stream. The spread is how much a headline number depends on which random chat the generator happened to draw; it is not real-world uncertainty (docs/EVALUATION.md).

| metric | mean | sd | min | max |
|---|---|---|---|---|
| stream decided by cast | 98.07% | 0.03% | 98.01% | 98.14% |
| stream escalated | 1.93% | 0.03% | 1.86% | 1.99% |
| fewer AI calls (x) | 51.8x | 0.9x | 50.3x | 53.8x |
| precision | 98.79% | 0.00% | 98.79% | 98.79% |
| recall | 100.00% | 0.00% | 100.00% | 100.00% |
| false positive rate | 0.72% | 0.00% | 0.72% | 0.72% |
| block precision | 100.00% | 0.00% | 100.00% | 100.00% |
| corpus missed bad | 0.00% | 0.00% | 0.00% | 0.00% |
| corpus wrong block | 0.00% | 0.00% | 0.00% | 0.00% |
| corpus escalated | 13.31% | 0.00% | 13.31% | 13.31% |
| hard evasions caught | 18.18% | 0.00% | 18.18% | 18.18% |
| flooder flagged | 89.66% | 0.25% | 89.21% | 90.18% |
| repeater flagged | 67.36% | 3.61% | 56.00% | 70.00% |
| repeater flagged, trackable lines | 70.00% | 0.00% | 70.00% | 70.00% |
| raid flagged | 74.78% | 1.02% | 72.50% | 77.08% |
| normal flagged | 0.00% | 0.00% | 0.00% | 0.00% |
| worst legit crowd flagged | 0.02% | 0.10% | 0.00% | 0.56% |
| stream dedupe hit (escalations) | 82.17% | 0.99% | 80.46% | 84.47% |
