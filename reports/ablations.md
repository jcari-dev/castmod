# Ablations

2026-10-26T23:01:30.775Z, `node dist/bench/ablate.js` (procs 6). A = build without the mechanism, B = full build; with/without < 1 means the mechanism saves time. 95% CI across processes (bench/ab.ts).

| ablation | mechanism removed | result |
|---|---|---|
| no-scanpair | both phrase surfaces scanned in one interleaved loop (two independent DFA load chains) | clean: without 484 ns, with 489 ns; with/without 1.010 [0.975, 1.047] → no significant difference<br>ascii2000: without 13868 ns, with 12438 ns; with/without 0.894 [0.885, 0.903] → B FASTER by 10.6% |
| no-lazy-dfa | lazy DFA over the Thompson NFA (regex) | regex: without 94642 ns, with 13511 ns; with/without 0.143 [0.138, 0.148] → B FASTER by 85.7% |
| no-dfa-progress-rule | DFA gives up (resumes the NFA in place) when it isn't amortising | regextrap: without 892176 ns, with 501794 ns; with/without 0.563 [0.540, 0.586] → B FASTER by 43.7% |
| no-weight-tick | forward-decay weight recomputed at most every 16 ms per channel | mixv: without 170 ns, with 177 ns; with/without 1.042 [0.967, 1.122] → no significant difference<br>users: without 1130 ns, with 1105 ns; with/without 0.980 [0.967, 0.993] → B FASTER by 2.0%<br>hotchannel: without 146 ns, with 136 ns; with/without 0.925 [0.899, 0.952] → B FASTER by 7.5% |
| no-raid-doorkeeper | raid table admits a line only on its second sighting | mixv: without 193 ns, with 174 ns; with/without 0.895 [0.813, 0.985] → B FASTER by 10.5%<br>users: without 1134 ns, with 1153 ns; with/without 1.011 [0.971, 1.052] → no significant difference |
| no-second-chance | CLOCK second chance in ClockMap (vs plain FIFO eviction) | users: without 985 ns, with 992 ns; with/without 1.004 [0.987, 1.021] → no significant difference<br>without: regulars' state retained under a 300k one-shot-account flood: 50.8% (6000/11800); with: regulars' state retained under a 300k one-shot-account flood: 100.0% (11800/11800) |
| no-admit-while-room | result cache admits freely while it has room (doorkeeper only when full) | mixv: without 173 ns, with 173 ns; with/without 1.003 [0.927, 1.084] → no significant difference<br>without: 36 content rescans per pass of 22,562 messages once warm; with: 0 content rescans per pass of 22,562 messages once warm |
