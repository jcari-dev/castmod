# Performance

**What you'll get:** what castmod costs per message, how that was measured, the worst-case bounds and the arguments behind them, and one command that reproduces every number. Read this to size a deployment, review a performance claim, or change a hot path without breaking a bound.

castmod is a cheap first check designed to be combined with other moderation; it helps, it does not decide everything. Every number below is labelled **measured**, **synthetic** (generated traffic) or **estimate**, and comes with its command and conditions. Measurements ran on one Intel i9-13900K (Windows 11, Node 22.14.0) **while five other processes were running on it**. Read section 2 before comparing numbers from different runs.

## Try it

Measure castmod on your own machine in a few seconds. The program checks 1M messages through the fast path and prints the cost per message:

```js
import { Cast, defaultRules } from "castmod";

const cast = new Cast({ rules: defaultRules });
const texts = ["gg wp", "that boss was hard", "what rank are you", "W", "first time here, hi chat"];
let t = Date.now();
const n = 1_000_000;
let blocked = 0;
const t0 = performance.now();
for (let i = 0; i < n; i++) {
  const v = cast.verdictOf({ text: texts[i % 5], userId: `u${i % 2000}`, channelId: "c1", timestamp: (t += 3) });
  if (v === "block") blocked++;
}
const ns = ((performance.now() - t0) * 1e6) / n;
console.log(`${ns.toFixed(0)} ns per message, ${Math.round(1e9 / ns).toLocaleString()} msgs/s on one core (${blocked} blocked)`);
```

For the full suite with confidence intervals, run `npm run bench`. To reproduce everything on this page, run `npm run build` and then `node dist/bench/reproduce.js` (section 11).

## 1. Scorecard

Pass/fail against the project's performance targets, with the evidence for each.

| bar | result | evidence |
|---|---|---|
| ≥ 5M msgs/s per core on the production mix, with a 95% CI | **pass**, measured: `check()` **5.78M msgs/s**, 95% CI [5.71M, 5.88M] (173 ns [170, 175]); `verdictOf()` 5.87M msgs/s [5.71M, 5.95M]. 10 processes × 9 trials, P-core pinned, other load 46–79% | `node --expose-gc dist/bench/bench.js --procs 10 --only production` → [reports/bench-speedbar.md](../reports/bench-speedbar.md) |
| p99.9 < 10 µs in-process | **pass**, measured: p99.9 **1.0 µs** (p99 0.5 µs, p50 0.2 µs, per-call timing incl. ~30–60 ns timer overhead); the max (7.5 ms) is preemption by other processes | same run, latency columns |
| 0 GCs over 10M messages on the hot path | **pass**, measured: 0 GCs over 10,017,084 `verdictOf()` calls (the previous code: 21 scavenges) | [test/perf-gc.test.ts](../test/perf-gc.test.ts) |
| time linear in input length, proven and enforced | **pass**: proofs in section 5; 17 hostile families fit exponents 0.93–1.14 | [test/perf-bounds.test.ts](../test/perf-bounds.test.ts), `node --expose-gc dist/bench/worst.js` |
| memory bounded, proven and enforced | **pass**: formulas in section 5.3; caps hold under 5× overload | [test/perf-bounds.test.ts](../test/perf-bounds.test.ts) |
| 1e8 fuzz inputs: no crash, no hang, no raw control characters out | **pass**, measured: 100,000,000 hostile inputs, 0 crashes, 0 hangs (> 50 ms re-timed on a fresh engine; 2 wall-clock trips were preemption), 0 invalid verdicts, 0 reason ids with control characters; 1,000,000 surfaces checked (every 100th input), none with raw control characters or unpaired surrogates. 1,255 s, seed 1 | [reports/fuzz.md](../reports/fuzz.md), `node --expose-gc dist/bench/fuzz.js` |

## 2. Methodology

Each method below answers a specific failure mode of benchmarking, documented in the literature.

| problem | what castmod's harness does | source |
|---|---|---|
| Interference from other processes, core migration on hybrid CPUs | Pins the whole process to one logical CPU (Windows `ProcessorAffinity`, Linux `taskset -a`) and raises its priority. Records other processes' CPU share during every trial, flags trials above 10%, and `--strict` refuses to run on a busy machine (exit 3). | `bench/env.ts` |
| Timings are skewed, not normal | Reports the median of N trials with a distribution-free 95% CI from order statistics, plus the spread (MAD/median). | Hoefler & Belli 2015; Le Boudec 2010, ch. "Summarizing performance data, confidence intervals" |
| Warm-up length unknown (V8 has several JIT tiers) | Runs 10 ms batches until the last changepoint in the time series is ≥ 10 batches back. Then a Mann–Kendall test on the trials flags any remaining drift. | Barrett et al. 2017; Verwaest et al. 2023 (Maglev); Mann 1945 |
| Dead-code elimination of the measured call | Folds every result into a checksum. The first pass's checksum must be identical across processes (exit 4 otherwise), which doubles as a determinism check. | Costa et al. 2021 |
| Layout and JIT state differ per process | Replicates in fresh processes (`--procs N`); the process is the unit of analysis. | Georges et al. 2007; Kalibera & Jones 2013; Mytkowicz et al. 2009 |
| Before/after runs see different machine states | `bench/ab.ts` runs both builds in one process with interleaved trials, in counterbalanced processes, and reports the ratio B/A with a t-CI on log ratios. | Kalibera & Jones 2013 |
| "Is this slower?" decided by eye | `bench/gate.ts`: one-sided exact Mann–Whitney test on per-process medians, p < 0.01 **and** > 5% slower. A noisy run is inconclusive, never pass or fail. | Mann & Whitney 1947 |

**Hypothesis 0 (A/A): the same code measured twice gives ratio 1.0. Rejected.**
- One build A/B'd against an identical copy came out "4.4% slower", p = 0.0005.
- Swapping which engine was constructed first flipped the sign (0.930 vs 1.084).
- Across six processes the per-process ratio ranged 0.90–1.18 on the production mix.
- A shared driver call site added a further 2–4% bias. It went polymorphic over the two builds' engine classes. Each build now gets its own `new Function` copy of the loop.

Consequence: single-process before/after comparisons on V8 can be off by more than the effects measured here. Every decision on this page uses the counterbalanced multi-process design. This matches Mytkowicz et al.'s finding that setup alone can bias results; no layout randomizer like Stabilizer (Curtsinger & Berger 2013) exists for V8.

**Results must not change.** Before any optimization, `test/perf-equivalence.test.ts` pinned FNV digests of the exact output stream on the pre-change code. It covers 600k hostile messages with eviction churn, out-of-order and far-future time, raids, mixed scripts and three regex gates; a coverage test checks that every behaviour signal and gate fired. Every change below kept the digests bit-identical, except where stated.

## 3. Hypotheses tested and results

Each change was stated as a hypothesis, tested with `bench/ab.ts` (6–8 processes, 95% CI), and kept only if the CI excluded 1.0. B/A is new time ÷ old time.

| # | hypothesis | outcome | B/A [95% CI] |
|---|---|---|---|
| W1 | Per-user state as a 16-double row of one `Float64Array` beats one object per user (boxed doubles under pointer compression). | supported: production mix 185 → 178 ns; 200k-user churn 1,215 → 1,154 ns; 254 → 197 B per user | 0.951 [0.933, 0.969]; 0.950 [0.932, 0.969] |
| R1 | A one-entry last-key memo in front of `ClockMap`'s Map saves a lookup. | **rejected**, removed | 1.019 [0.993, 1.046] |
| W2 | A lazy DFA over the Thompson NFA removes per-message re-simulation. | supported: gate-always regex, 2000 chars, 89.6 → 13.5 µs | 0.150 [0.142, 0.158] |
| W3 | Bailing to the NFA when the DFA doesn't amortize (> 64 new states and > 1 per 8 chars), resuming at the current position, caps hostile-input overhead. | supported: regex trap 4096 chars 1,089 → 507 µs | 0.575 [0.572, 0.578] (ablation) |
| W4.H1 | The 16 B/msg on the `verdictOf` path is the timestamp boxed when passed from engine to `observe()`. | rejected (still 20.2 B/msg) | n/a |
| W4.H2 | …boxed when passed from `observe()` to `raid()`. | rejected (36.7 B/msg) | n/a |
| W4.H3 | Passing time through a `Float64Array` end to end removes it. | rejected (20.5 B/msg) | n/a |
| W4.H4 | It's message-shape polymorphism on the timestamp load. | rejected (33.1 B/msg) | n/a |
| W4.H5 | It's the boxing of a double timestamp: Smi timestamps drop it to 4.5 B/msg. The source is the ternary in `now()`, which merges the raw double with a tagged `clock()` result. Plus behaviour helpers receiving the double as an argument, plus double stores into object fields. | **supported**: with time via `Behavior.clock`, two plain stores, `ChannelState` doubles in a `Float64Array`, and an open-addressing slot index, the sampled allocation is ~0.5 B/msg with and without inlining | `verdictOf` mix 0.895 [0.867, 0.925]; churn 0.783 [0.724, 0.846] |
| W5 | Admit to the result cache freely while it has room (TinyLFU filters only at eviction). Two hot texts sharing a doorkeeper slot otherwise evict each other's mark forever. | supported for its purpose: recurring rescans 36 → 0 per pass; speed n.s. | 1.008 [0.942, 1.078] |

W4.H5 is the 0-GC result in the scorecard. W5 changed a stats expectation in `test/explain.test.ts` (first sighting is now cached when the cache has room); verdicts are unchanged.

### 3.1 Fast paths on normal chat

**In short:** on the bake-off's normal-chat workload castmod now runs about **1.7× as fast** as before, and its worst hostile input about **1.5× as fast**, with every decision unchanged. In the bake-off run of 2026-10-31 (one pinned core, busy machine) that was 337 ns per message on normal chat (about 3.0M msgs/s; interval 312 to 383 ns) and 136 µs on the worst 2,000-character input (interval 132 to 206 µs), down from 460 ns and 273 µs in the previous run. The current run ([reports/bakeoff.md](../reports/bakeoff.md), 2026-12-13, not pinned) measures 248 ns (about 4.0M msgs/s) and 123 µs.

The workload is the speed row of [COMPARISON.md](COMPARISON.md): the first 100,000 messages of the Sensai not-moderated chat (75% Japanese, mean 10 characters), default rules plus a 450-word list as one block rule, cache and behaviour off (`bakechat` in `bench/profile.ts`). **Measured**, `bench/ab.ts`, 8 processes × 7 pairs, P-core pinned, other load up to 98% (absolute ns are inflated by that load; the ratios are what the A/B design protects).

Profile first (`node --cpu-prof dist/bench/profile.js bakechat 8`, before any change): the normalizer took about 45% (Unicode path 30%, ASCII path 8%, `encodeInto` 7%), the two automaton scans about 10%, and fixed per-message work the rest. One line stood out: `this.fired.length = 0` at 6%.

| # | hypothesis | outcome | B/A [95% CI] |
|---|---|---|---|
| F1 | Storing `length = 0` on an already empty array is a runtime call in V8, not an inlined store. Skip it when the list is empty. | supported | 0.852 [0.834, 0.871] |
| F2 | `encodeInto` (a native call that allocates its result object) costs more than a plain loop over the first 32 units, and most non-ASCII chat is recognized at its first unit. Keep `encodeInto` only for longer ASCII. | supported (64 units instead of 32: no difference, 0.997 [0.976, 1.018]) | 0.893 [0.887, 0.899] |
| F3 | The per-message `fill(0)` of the 16 script counters was the top line of the Unicode path. Clear only the buckets the text used, which the script bitmask already records. | supported | 0.932 [0.914, 0.949] |
| F4 | Every shape test is "value > threshold". If no value passes the smallest threshold of its kind, no shape rule can fire, so the loop can be skipped. | supported | 0.904 [0.878, 0.930] |
| F5 | If every pattern of both automata is ASCII (checked once at load from the class table) and the text has no ASCII letter, digit or leetspeak symbol after folding, neither scan can match. That is 64.0% of the 402,578 messages. | supported (12 processes × 9 pairs; the first 8-process run was inconclusive under 97% load) | 0.924 [0.905, 0.943] |
| F6 | The bidi display order (worst hostile input) re-scanned every character once per embedding level. Reversing runs of equal level instead (reverse their order, flip each run) gives the same order in O(runs) per level; reused typed buffers replace boxed arrays. | supported on the 2,000-character bidi junk; no change on chat | 0.690 [0.639, 0.744] |

All six together, against the code before F1 (one run, 8 processes): normal chat **0.592** [0.564, 0.621], bidi junk **0.650** [0.630, 0.671]. The other four 2,000-character hostile inputs did not change (0.98 to 1.01), except dotted letters, 1.012 [1.001, 1.023]: about 0.5 µs on 41 µs, the cost of the 32-unit probe before `encodeInto`.

Each skip is sound by argument (the table) and by test: `test/perf-fastpath.test.ts` checks each one, and `node dist/bench/mutations.js` breaks each in a copy of `dist/` and confirms a test fails (9 of 9 caught). F6 also matches the per-character version on 1.1M fuzzed texts and on a pinned digest of 20,000 seeded ones.

Gates, all held:
- golden digests (`test/perf-equivalence.test.ts`, `test/golden.test.ts`) unchanged, nothing re-pinned;
- **0 changed decisions** in 7,411,650 replayed: the Sensai not-moderated and moderated sets, Dota 2 chat, Telegram, Discord and HateCheck under three configurations (default rules with and without behaviour, and the bake-off list), plus 600,000 messages of a VTuber stream (texts redacted, real user ids and timestamps, so behaviour state is exercised); every verdict, score, reason and feature bit compared between the two builds;
- bake-off disguise score and normal-chat flag rate as in COMPARISON.md (they cannot move when no decision changes).

Ideas tried or examined and dropped:
- **One combined Aho–Corasick pass over both surfaces.** Already in place: `scanPair` runs both automata in one interleaved loop (section 4: 0.894 on long text).
- **Skipping only the compact scan.** Never scanning it (unsound) would save at most 9.4% (0.906 [0.895, 0.917]); F5 takes most of that soundly, for both scans at once. A finer rule for texts with ASCII letters would have to reason about leetspeak, collapsed runs and token boundaries, for at most what is left.
- **A separate ASCII fast path that skips shape and anomaly work.** The ASCII route already skips script and anomaly tracking (only the ASCII-art check remains, for texts with few letters), and F4 covers shapes for every text.
- **Checking 4 ASCII bytes at a time.** JavaScript has no cheap 4-unit load from a string, and on ASCII the expensive part is per-unit output (two surfaces, the run lengths and the fused hash), not the ASCII test: dropping the hash, the compact surface or run tracking from `scanAscii` saved 4%, 10% and 8% respectively, so no part dominates.
- **A Hyperscan-style literal prefilter for regex rules** (Wang et al. 2019). Already in place: the "auto" gate opens a regex only when one of its required literals is found by the same automaton pass. On this workload the regex tier ran on 265 of 100,000 messages and took 0.3% of the profile.
- **Shift-Or for short patterns** (Baeza-Yates & Gonnet 1992). It is bit-parallel over the total pattern length, which must fit a machine word; the 450 list words are 3,122 characters, so 3,122 bits per state. The dense automaton already costs one table load per unit whatever the number of patterns.
- **Byte-wide class table.** `classOf` is already 16-bit (128 KB); 8 bits works only with under 256 classes and would need a second scan loop.

## 4. Ablations: what each mechanism buys

`node dist/bench/ablate.js` switches **one** mechanism off (exact patch of a copy of `dist/`; a patch that doesn't match exactly once stops the run) and A/Bs it against the full build. Full table: [reports/ablations.md](../reports/ablations.md).

Measured, run of 2026-10-26 23:01 UTC, 6 processes per comparison. "with/without" is time with the mechanism ÷ time without it; below 1 means the mechanism saves time.

| mechanism switched off | what breaks or costs more without it | with/without [95% CI] |
|---|---|---|
| lazy DFA (W2) | gate-always regex on 2000 chars: 94.6 µs instead of 13.5 µs | **0.143** [0.138, 0.148] |
| DFA progress rule (W3) | hostile regex trap, 4096 chars: 892 µs instead of 502 µs | **0.563** [0.540, 0.586] |
| interleaved two-surface scan (`scanPair`) | 2000-char text: 13.9 µs instead of 12.4 µs; short chat: no difference (1.010 [0.975, 1.047]) | **0.894** [0.885, 0.903] |
| raid doorkeeper | production mix (`verdictOf`): 193 ns instead of 174 ns; 200k-user churn: no difference | **0.895** [0.813, 0.985] |
| 16 ms forward-decay weight tick | a channel at 1,000 msgs/s: 146 ns instead of 136 ns; churn over 2k channels: 2.0% slower without it; stream sim: no significant difference (one earlier run: 1.049 [1.048, 1.051], not replicated; see section 10) | **0.925** [0.899, 0.952] |
| CLOCK second chance (vs FIFO) | under a 300k one-shot-account flood, 200 regulars keep their rate/repeat state **100%** of the time with it, **50.8%** without (FIFO forgets a flooder's penalty and re-flags regulars as new); speed: no difference | 1.004 [0.987, 1.021] |
| admit-while-room (W5) | 36 texts per pass of the stream sim are rescanned forever (doorkeeper slot collisions); speed: no significant difference | 1.003 [0.927, 1.084] |
| per-user rows (W1), zero-allocation time path (W4) | measured as A/B against the previous build (section 3): 0.951 and 0.895 on the production mix; without W4, 21 scavenges per 10M messages instead of 0 | section 3 |

Mechanisms not ablated, and why:
- Alphabet compression in Aho–Corasick: without it a row would be 65,536 wide, and the 50k-phrase automata would exceed the 64 MB budget, so the configuration fails at load.
- BFS state numbering: it is interleaved with failure-link construction, so a patch would test a different algorithm, not the absence of the numbering.
- Epoch stamps: they live in engine.ts.

## 5. Worst-case bounds, with proofs

Notation:
- **L:** input length in UTF-16 units after truncation, L ≤ `maxInputLength` (default 4096). Longer input is cut before any scan and escalated as `input.truncated`.
- **m:** NFA states of a regex (≤ 4096, enforced at load).
- **k:** raid-table slots (≤ 128).

All bounds are per message and assume V8's hash tables (`Map`) give expected O(1) operations. The bounds are about operation counts; wall time also depends on the machine.

### 5.1 Time

**Claim N (normalizer, `src/normalize.ts`): O(L).** The fold loop visits each input unit once. It stops when either output buffer reaches its cap (4·maxInputLength + 32), and the inner loop emits at most the table's largest expansion per unit (18 units). Total work ≤ c·(L + output) ≤ c·(L + 4L + 32). Hitting the cap sets `capped`, which the engine treats like overlong input, so expansion can't hide a term past the scanned part. A text with a bidi or deletion control also gets its display order (UAX #9 subset, nesting depth ≤ 16, so levels ≤ 34): O(L) passes, plus at most 34 reversal passes over the runs of equal level, ≤ L runs, so O(L) overall with a constant of at most 34. The display text is then folded by the same loop, at most doubling the work.

**Claim A (Aho–Corasick, `src/aho.ts`): exactly L transitions and ≤ L·z callbacks.** The automaton is complete: failure links are folded into a dense `delta` table at build time (Aho & Corasick 1975). So each input unit costs exactly one class lookup and one table load, with no failure-link walk. A callback happens only at states with outputs, at most `outs(s)` ≤ z = `maxOutputs` per position (z is a property of the rule set, e.g. 30 for nested x³…x³²). Build cost is O(states × classes), checked against `maxAutomatonBytes` before allocating.

**Claim R (regex, `src/regex.ts`): O(L·m·log m) per test(), never exponential.**
1. *NFA (Thompson 1968; Cox 2007).* At each position the closure marks each state at most once (generation stamp). Each state has ≤ 2 epsilon edges, so work per position ≤ 3m. Total ≤ 3m(L+1).
2. *Lazy DFA (Rabin & Scott 1959, subset construction done lazily as in RE2; Cox 2010).* A cached transition costs O(1). Building a new DFA state costs one closure plus one step plus a sort, O(m log m). The progress rule allows at most max(64, (p+1)/8) new states by position p before the remaining input goes to the NFA, **resumed at p**, not restarted. The cache allows at most 2 flushes per call. So the DFA's extra work is ≤ (64 + L/8)·O(m log m), on top of ≤ L table loads, plus at most one NFA run over the rest.
3. Memory per regex is bounded: ≤ 128 KB of transitions, ≤ 64k interned set entries (≤ 384 KB including keys), ≤ 1024 DFA states.

**Claim B (behaviour, `src/behavior.ts`): O(k) per message, O(1) expected for the common path.**
- One `Map` lookup per user and per channel.
- `ClockMap` eviction probes ≤ 8 slots.
- The repeat ring is 4 slots.
- The raid table lookup is open addressing at load ≤ ½ (expected O(1); backward-shift deletion keeps probe runs short, Knuth TAOCP vol. 3 §6.4).
- A Space-Saving replacement scans k ≤ 128 counters for the minimum.
- The forward-decay renormalization, triggered only after ≥ 40 half-lives, scans k + 17 values.

**Counted repetition (Turoňová et al. 2022).** Counters `{n,m}` are capped at 32, and the NFA at 4096 states, at load time. Nested counters that would exceed the cap are rejected with an error naming the pattern. The published attack shapes (`.*a.{n}`, `(a|b)*a(a|b){n}`, nested counters) are tested: DFA equals NFA, and time stays ≤ c·m per character. The bound is linear in L, but **m matters**: an admissible pattern with nested optional counters, `(.{0,32}){0,32}x` (m = 2,082), measured ~12 µs per character, i.e. ~48 ms for a 4096-unit message. `CompiledRegex.stateCount` shows m at load. Bounding regex time per message independently of the config is a proposal in section 10.

### 5.2 Measured linearity

`node --expose-gc dist/bench/worst.js` times 17 hostile families at 256…4096 units. Each point is the minimum over 7 batches, because interference can only add time.

| | value |
|---|---|
| fitted exponent (slope of log t on log L), default rules | **0.93–1.14** (1.0 = linear) |
| worst family at 4096 units, default rules | random printable ASCII, 128.7 µs, ≈ 7,800 msgs/s of pure worst-case traffic per P-core |
| regex trap (gate-always explosion regex), 4096 units | 507 µs; 512 → 4096 costs 8.0× for 8× the length |
| NFKD bomb (U+FDFA ×18 expansion) | flat beyond 1024 units (output cap) |

`test/perf-bounds.test.ts` fails if any of these breaks:
- a family's 4096-unit cost exceeds 20× its 512-unit cost (8× the length; quadratic would be 64×);
- 64k-unit input costs ≥ 3× a 4k-unit input;
- Aho–Corasick callbacks exceed L·z;
- a regex DFA cache exceeds its limits (verified to fail when the set budget is removed).

### 5.3 Memory

Each figure was measured in a fresh process: JS heap + ArrayBuffers after full GC, `node --expose-gc dist/bench/worst.js --mem <name>`.

| item | formula | measured worst case |
|---|---|---|
| tracked user | 128 B row + Map entry + key string + slot bookkeeping | **237 B** (18-char ids, full repeat ring) |
| tracked channel | 8·(23 + 2k) B doubles + 4k B hashes + 1 KB doorkeeper + idx (≤ 256 B) + headers | **4.0 KB** with a full table (5.9 KB before W4) |
| result-cache entry | key ≤ 256 units + Content | **339 B** |
| automata | each of 2 ≤ `maxAutomatonBytes` (64 MB default), checked before allocating | 73.8 MB for 50k phrases (both forms) |
| one regex | NFA ≤ 4096 states + DFA ≤ 128 KB + sets ≤ 384 KB | **251 KB** driven to its limits |

Totals follow from the caps: users ≤ `maxTrackedKeys`, channels ≤ max(1024, `maxTrackedKeys`/16), cache entries ≤ `cacheSize`.

| preset | users | channels | cache entries | worst-case behaviour + cache |
|---|---|---|---|---|
| standard | 100k | 6,250 | 16,384 | ≈ 23.7 + 25.2 + 5.6 ≈ **55 MB** |
| tiny | 10k | 1,024 | 1,024 | ≈ 2.4 + 4.1 + 0.35 ≈ **6.9 MB** |

`test/perf-bounds.test.ts` asserts < 320 B per user and < 8 KB per full channel, and that counts sit exactly at their caps after 5× overload.

### 5.4 Streaming-sketch error bounds

The raid detector is Space-Saving (Metwally et al. 2005) with forward decay (Cormode et al. 2009) and a doorkeeper. `test/perf-streaming.test.ts` checks, on Zipf, uniform and fresh-key-flood streams with exact integer weights, that every tracked line has:
- count − err ≤ f: the raid signal uses this lower bound, so table churn can't invent a raid;
- count − f ≤ err;
- err ≤ N/k.

It also checks that heavy lines are tracked. Under decay with several renormalizations, it reproduces the weights exactly and checks that the lower-bound share never exceeds the true decayed share. Both tests fail when the error isn't recorded (mutation checked).

## 6. Hot-path audit

| check | result | how |
|---|---|---|
| allocation, `verdictOf` production mix | ~0.5 B/msg sampled (was 20.3 B/msg); **0 GCs over 10M** | `node dist/bench/alloc.js mixv`, `node dist/bench/alloc-sites.js mixv`, [test/perf-gc.test.ts](../test/perf-gc.test.ts) |
| allocation, other paths | clean chat with cache off 136 B/msg (`engine.ts content()` result objects; `domains.ts` host strings); `check()` 52 B/msg (its result object, by design) | `node dist/bench/alloc.js` |
| inline caches in aho / regex / behavior | **0** polymorphic or megamorphic sites on the hot path | `node --log-ic … profile.js mixv 2`, then `node dist/bench/ic-audit.js` |
| inline caches elsewhere | message fields polymorphic in the bench (2 shapes); shape-rule fields (3 shapes); string `.length`/`.charCodeAt` over V8's string representations; config-load code | same |
| deoptimizations | no deopt loops; only one-time warm-up bailouts, a one-time "wrong map" on message shape, and a one-time out-of-bounds on `charCodeAt(0)` of empty text | `node --trace-deopt dist/bench/profile.js <workload> 2` |
| Smi arithmetic | automata, regex and the raid index are Int32/Uint8/Uint16 arrays; per-message doubles live in `Float64Array`s, never in object fields or call arguments on the hot path | code review + the allocation results above |

Why these matter, from the primary sources:
- **Inline caches** make a property access one map check when the site sees one hidden class (Deutsch & Schiffman 1984; Chambers et al. 1989; Hölzle et al. 1991 for polymorphic caches).
- **Doubles in object fields:** V8 boxes a double-valued object field in a HeapNumber under pointer compression. A double passed into a non-inlined call, or merged with a tagged value, is boxed in a fresh one. Typed-array elements are never boxed (V8 blog, *Fast properties*, Bruni 2017; V8 docs, *Maps (hidden classes)*). W4's hypotheses H1–H5 show how hard this is to see without measuring.

## 7. Cheap hardware

### 7.1 Measured: one core, small heap

Command: `node <flags> dist/bench/bench.js --quick --procs 3 --pin <cpu> --preset <p> --only "content: clean|production mix: default config, check|adversarial"`. Values are medians of 3 processes. Other load during the runs was 40–72%, so absolute numbers are pessimistic.

| configuration | clean chat, cache off | production mix `check()` | 2000-char adversarial |
|---|---|---|---|
| P-core (CPU 2), standard | 463 ns (2.16M/s) | 193 ns (5.19M/s) | 44.7 µs (22.4k/s) |
| E-core (CPU 24), standard | 719 ns (1.39M/s) | 301 ns (3.32M/s) | 80.6 µs (12.4k/s) |
| E-core, standard, `--max-old-space-size=64 --max-semi-space-size=1` | | 363 ns (2.75M/s) | |
| E-core, tiny preset | | 761 ns (1.31M/s) | |
| E-core, tiny, 64 MB heap, 1 MB semi-space | | 910 ns (1.10M/s) | 34.1 µs (input capped at 1000) |

- **The tiny preset's 1024-entry cache costs most, not the small heap.** Its hit rate is 67.6% at 1024 entries vs 97.0% at 4096 (776 vs 504 ns/msg, E-core, 64 MB heap). A larger tiny-preset cache (4096 entries, at most 1 MB more) is a candidate change to `src/presets.ts`.
- **Soak**, one E-core, tiny preset, 64 MB heap, hostile churn: 27.5M messages in 2 minutes (≈ 229k msgs/s). The heap stayed flat at 23.5 MB (slope 0.00 MB/h), with p99 of 8–11 µs. Command: `node --expose-gc --max-old-space-size=64 --max-semi-space-size=1 dist/tools/soak.js --minutes 2 --preset tiny --pin 24`.
- These cheap-hardware runs predate W4 and W5, which made the hot path 10–22% faster.

### 7.2 Projection (estimate)

**These are estimates, not measurements.** Method: scale the measured P-core throughput by the ratio of Geekbench 6 single-core scores. The conservative column halves it, because castmod is more memory-bound than Geekbench (E/P-core ratio 0.64 on castmod vs 0.77 on an ALU loop) and VPS vCPUs are shared.

Scores used:
- i9-13900K: ≈ 3,000 at stock (public submissions score 3,100–3,400 at 5.6–6.1 GHz)
- DigitalOcean basic droplet vCPU: 772 ([Better Stack](https://betterstack.com/community/guides/web-servers/digitalocean-review/))
- Raspberry Pi 5: 764, and Pi 4: 340 ([Raspberry Pi](https://www.raspberrypi.com/news/benchmarking-raspberry-pi-5/)). [pimylifeup](https://pimylifeup.com/raspberry-pi-5-benchmark/) measured 247 for the Pi 4, which would make that row 27% lower.

| target, 1 core | ratio | production mix, central | conservative | pure worst case (4096-unit hostile) |
|---|---|---|---|---|
| $5–6 VPS, shared vCPU | 0.257 | ~1.3M msgs/s | ~670k | ~2,000/s |
| Raspberry Pi 5 | 0.255 | ~1.3M msgs/s | ~660k | ~2,000/s |
| Raspberry Pi 4 | 0.113 | ~590k msgs/s | ~290k | ~880/s |

Busy live chats run around 10k msgs/s, so even the conservative column leaves a wide margin. Real runs on these machines would replace this table (section 12).

## 8. Why each V8 technique works

- **Typed arrays for numeric state** (W1, W4, the automata, the raid table). Elements are raw machine numbers in a contiguous store outside the GC'd heap: no boxing, no pointer chasing, nothing for the GC to trace.
- **Doubles never cross a call or merge with a tagged value** (W4). The engine writes the message time into `Behavior.clock` with two plain stores, and every helper reads it there.
- **Premultiplied DFA states with a flag bit** (Aho–Corasick). An entry stores `next·K << 1 | hasOutput`, so the loop is one load, one shift and one test. The regex DFA stores `next·K`.
- **Alphabet compression.** Rows are as wide as the number of distinct behaviours, not 65,536, so tables stay in L1/L2. The regex classes come from cutting the code space at every predicate's interval ends.
- **Two independent DFA chains interleaved** (`scanPair`). A DFA scan is latency-bound, and two chains overlap in the out-of-order core. Ablation: 10% faster on 2000-char text, no difference on short chat.
- **Monomorphic, allocation-free callbacks** (`onNorm`/`onCompact` are class fields). No closure is allocated per message, and the call site sees one function.
- **Epoch stamps instead of clearing** (rule stamps, the regex `mark[]`). Resetting per-message state is one increment.
- **CLOCK slots instead of Map iteration for eviction.** V8's ordered hash table keeps deleted entries as holes that a fresh iterator must skip. Ablation of the second chance: regulars keep their state 100% vs 50.8% under a one-shot-account flood.

## 9. Related work

| problem | castmod's choice | published alternatives and why not (here) |
|---|---|---|
| multi-pattern matching | dense Aho–Corasick DFA over compressed classes, two surfaces interleaved (Aho & Corasick 1975) | **Wu–Manber** (1994) skips ahead by block shift tables. Its gain grows with the shortest pattern length, and castmod's rules include 3-unit patterns, where shifts are ≤ 2. **Bitmap / path-compressed nodes** (Tuck et al. 2004) and **D²FA** default transitions (Kumar et al. 2006) cut table memory at the cost of extra work per byte. castmod spends memory (bounded by `maxAutomatonBytes`) to keep one load per unit. **Hyperscan** (Wang et al. 2019) decomposes regexes into literals plus automata; castmod's gate literals are the same idea at small scale (Cox 2012). |
| regex without ReDoS | Thompson NFA + lazy DFA with a bounded cache and an amortization rule (Thompson 1968; Cox 2007, 2010) | **Backtracking with memoization** (Davis et al. 2021) bounds time but keeps backtracking semantics and memory per input. **Derivative-based matchers** (Moseley et al. 2023) add features castmod doesn't need. Counting blow-ups (Turoňová et al. 2022) are handled by load-time caps (5.1). ReDoS in practice (Davis et al. 2018; Staicu & Pradel 2018) is why the engine, not linting, provides the bound. |
| heavy hitters for raids | Space-Saving with forward decay and a doorkeeper (Metwally et al. 2005; Cormode et al. 2009) | **Misra–Gries** (1982) gives similar error bounds with deterministic decrements but no per-item error bound to gate on. **Count-Min** (Cormode & Muthukrishnan 2005) overestimates, which would invent raids. Space-Saving's lower bound can't. **Residual bounds** on skewed streams (Berinde et al. 2010) suggest sharper raid thresholds; not yet used. |
| bounded per-key state | CLOCK / SIEVE-style insertion with second chance, TinyLFU-style doorkeeper (Zhang et al. 2024; Einziger et al. 2017) | **ARC** (Megiddo & Modha 2003) and **CLOCK-Pro** (Jiang et al. 2005) adapt to recency vs frequency but need ghost lists. **S3-FIFO** (Yang et al. 2023) uses three FIFO queues. Neither was evaluated on chat traces, which none of these papers include (an open gap). |
| benchmarking | multi-process, counterbalanced A/B, changepoint warm-up, nonparametric CIs | Follows Georges et al. 2007, Kalibera & Jones 2013, Barrett et al. 2017, Hoefler & Belli 2015, Mytkowicz et al. 2009, Costa et al. 2021. Chen & Revels (2016) argue for the minimum as estimator under one-sided noise; castmod uses the minimum only for the worst-case linearity curves, and the median elsewhere. |

## 10. Threats to validity

- **Shared machine.** Other load was 15–97% during these runs.
  - The A/B design shares it between builds, but it inflates variance, and most CIs come from only 3–4 process pairs.
  - One ablation (16 ms weight tick, stream sim) gave 1.049 [1.048, 1.051] in one run and 1.028 [0.985, 1.074] on replication. A CI from 3 pairs can understate between-run variance.
  - Absolute numbers (ns/msg) are pessimistic and noisy. The scorecard's speed bar comes from the cleanest run available (section 1).
- **One CPU model** (Intel Raptor Lake, Windows). E-core runs give a second microarchitecture, but there are no ARM or AMD measurements. Section 7.2 is an estimate.
- **Synthetic traffic.** The production mix is a simulated stream plus 3% corpus violations; its cache hit rate (~98%) drives the headline. Real chat with more unique lines would be slower per message, closer to the "clean chat, cache off" row (2.1M/s on the P-core). The 0-GC bar holds for repeated texts. Every *new* text still allocates its content result (136 B) in `engine.ts`.
- **V8 version.** Node 22.14.0 only. Allocation and inlining depend on the JIT's heuristics; W4 was made robust to disabled inlining (`--no-turbo-inlining`), but other versions may differ. Node 20 and 24 have not been measured yet.
- **Hash flooding.** The time bounds assume expected O(1) `Map` operations. They aren't proven against keys crafted to collide in V8's string hash.
- **Allocation sampling.** `alloc-sites.ts` samples every 128 bytes and overstates by about 1.7× in absolute terms. Use it for *where*, and `alloc.ts` for *how much*.
- **Regex cost depends on config.** Linear in L, but the constant is the operator's regex size (5.1).

## 11. Reproduce

One command reruns every result on this page: about 1 hour, of which the 1e8 fuzz is ~30 minutes. Each step is also listed with its own command above.

```bash
node dist/bench/reproduce.js
```

Run `npm run build` first. `--quick` takes ~10 minutes with smaller counts. Section 3.1 needs data outside the repo: `CAST_BAKEOFF=<bake-off competitors folder> CAST_SENSAI=<Sensai folder> node dist/bench/ab.js --base <old dist> --workloads bakechat,bakejunk`, and `node dist/bench/mutations.js` for the mutation check. Logs go to `reports/perf-logs/`. Use a quiet machine: the bench step runs with `--strict` and refuses to start when other processes use more than 10% of the CPUs.

## 12. Open items and proposals

- **Regex time budget per message (proposal).** Count NFA work units per message and escalate (`regex.budget`) past a fixed budget. That bounds the cost of any config regex on any input and fails toward escalate. It changes verdicts, so it is not done here.
- **Allocation on cache misses** in `engine.ts content()` and `domains.ts` (136 B per new text). A scratch result object, reused unless the cache admits it, would close the gap.
- **Normalizer:** still the largest cost on normal chat after section 3.1 (most of the profile), spread over per-unit work with no single hot spot (`src/normalize.ts`).
- **Space-Saving minimum scan:** O(k) on misses; a stream-summary structure would make it O(1) but complicates decayed weights. Unmeasured.
- **Real hardware runs** (Pi 4/5, $5 VPS) to replace section 7.2, and Node 20/24 runs.

## References

Sources: the [literature map](literature.html), or checked directly where marked †.

- Aho, A. V. & Corasick, M. J. (1975). Efficient string matching: an aid to bibliographic search. CACM 18(6). https://doi.org/10.1145/360825.360855
- Baeza-Yates, R. & Gonnet, G. H. (1992). A new approach to text searching. CACM 35(10). https://www.cin.ufpe.br/~paguso/courses/if767/bib/Baeza_1992.pdf
- Barrett, E. et al. (2017). Virtual Machine Warmup Blows Hot and Cold. PACMPL 1(OOPSLA). https://doi.org/10.1145/3133876
- Berinde, R., Indyk, P., Cormode, G. & Strauss, M. (2010). Space-Optimal Heavy Hitters with Strong Error Bounds. ACM TODS 35(4). https://doi.org/10.1145/1862919.1862923
- Bruni, C. (2017). Fast Properties in V8. https://v8.dev/blog/fast-properties
- Chambers, C., Ungar, D. & Lee, E. (1989). An Efficient Implementation of SELF. OOPSLA. https://doi.org/10.1145/74877.74884
- Chen, J. & Revels, J. (2016). Robust benchmarking in noisy environments. arXiv:1608.04295 †
- Cormode, G. & Muthukrishnan, S. (2005). The Count-Min Sketch. J. Algorithms 55(1). https://doi.org/10.1016/j.jalgor.2003.12.001
- Cormode, G., Shkapenyuk, V., Srivastava, D. & Xu, B. (2009). Forward Decay. ICDE. https://doi.org/10.1109/ICDE.2009.65
- Costa, D., Bezemer, C.-P., Leitner, P. & Andrzejak, A. (2021). What's Wrong with My Benchmark Results? IEEE TSE 47(7). https://doi.org/10.1109/TSE.2019.2925345
- Cox, R. (2007). Regular Expression Matching Can Be Simple And Fast. https://swtch.com/~rsc/regexp/regexp1.html
- Cox, R. (2010). Regular Expression Matching in the Wild. https://swtch.com/~rsc/regexp/regexp3.html †
- Cox, R. (2012). Regular Expression Matching with a Trigram Index. https://swtch.com/~rsc/regexp/regexp4.html
- Curtsinger, C. & Berger, E. (2013). STABILIZER. ASPLOS. https://doi.org/10.1145/2451116.2451141
- Davis, J. C. et al. (2018). The impact of ReDoS in practice. ESEC/FSE. https://doi.org/10.1145/3236024.3236027
- Davis, J. C., Servant, F. & Lee, D. (2021). Using Selective Memoization to Defeat ReDoS. IEEE S&P. https://doi.org/10.1109/SP40001.2021.00032
- Deutsch, L. P. & Schiffman, A. M. (1984). Efficient Implementation of the Smalltalk-80 System. POPL. https://doi.org/10.1145/800017.800542
- Einziger, G., Friedman, R. & Manes, B. (2017). TinyLFU. ACM ToS 13(4). https://doi.org/10.1145/3149371
- Georges, A., Buytaert, D. & Eeckhout, L. (2007). Statistically Rigorous Java Performance Evaluation. OOPSLA. https://doi.org/10.1145/1297027.1297033
- Hoefler, T. & Belli, R. (2015). Scientific Benchmarking of Parallel Computing Systems. SC15. https://doi.org/10.1145/2807591.2807644
- Hölzle, U., Chambers, C. & Ungar, D. (1991). Optimizing Dynamically-Typed Object-Oriented Languages with Polymorphic Inline Caches. ECOOP. https://doi.org/10.1007/BFb0057013
- Jiang, S., Chen, F. & Zhang, X. (2005). CLOCK-Pro. USENIX ATC. https://www.usenix.org/conference/2005-usenix-annual-technical-conference/clock-pro-effective-improvement-clock-replacement
- Kalibera, T. & Jones, R. (2013). Rigorous Benchmarking in Reasonable Time. ISMM. https://doi.org/10.1145/2464157.2464160
- Knuth, D. E. (1998). The Art of Computer Programming, Vol. 3, 2nd ed., §6.4 (Algorithm R). Addison-Wesley †
- Kumar, S. et al. (2006). Algorithms to accelerate multiple regular expressions matching for deep packet inspection. SIGCOMM. https://arl.wustl.edu/~jon.turner/pubs/2006/sigcomm2006.pdf
- Le Boudec, J.-Y. (2010). Performance Evaluation of Computer and Communication Systems. EPFL Press †
- Mann, H. B. (1945). Nonparametric Tests Against Trend. Econometrica 13(3), 245–259. https://doi.org/10.2307/1907187 †
- Mann, H. B. & Whitney, D. R. (1947). On a test of whether one of two random variables is stochastically larger than the other. Ann. Math. Statist. 18(1). https://doi.org/10.1214/aoms/1177730491 †
- Megiddo, N. & Modha, D. (2003). ARC. USENIX FAST. https://www.usenix.org/conference/fast-03/arc-self-tuning-low-overhead-replacement-cache
- Metwally, A., Agrawal, D. & El Abbadi, A. (2005). Efficient Computation of Frequent and Top-k Elements in Data Streams. ICDT. https://doi.org/10.1007/978-3-540-30570-5_27
- Misra, J. & Gries, D. (1982). Finding Repeated Elements. Sci. Comput. Program. 2(2). https://doi.org/10.1016/0167-6423(82)90012-0
- Moseley, D. et al. (2023). Derivative Based Nonbacktracking Real-World Regex Matching with Backtracking Semantics. PLDI. https://doi.org/10.1145/3591262
- Mytkowicz, T., Diwan, A., Hauswirth, M. & Sweeney, P. (2009). Producing Wrong Data Without Doing Anything Obviously Wrong! ASPLOS. https://doi.org/10.1145/1508244.1508275
- Rabin, M. O. & Scott, D. (1959). Finite automata and their decision problems. IBM J. R&D 3(2). https://doi.org/10.1147/rd.32.0114
- Staicu, C.-A. & Pradel, M. (2018). Freezing the Web. USENIX Security. https://www.usenix.org/conference/usenixsecurity18/presentation/staicu
- Thompson, K. (1968). Regular expression search algorithm. CACM 11(6). https://doi.org/10.1145/363347.363387
- Tuck, N., Sherwood, T., Calder, B. & Varghese, G. (2004). Deterministic memory-efficient string matching algorithms for intrusion detection. INFOCOM. https://cseweb.ucsd.edu/~calder/abstracts/INFOCOM-04-IDS.html
- Turoňová, L. et al. (2022). Counting in Regexes Considered Harmful. USENIX Security. https://www.usenix.org/conference/usenixsecurity22/presentation/turonova
- V8 (n.d.). Maps (Hidden Classes) in V8. https://v8.dev/docs/hidden-classes
- Verwaest, T. et al. (2023). Maglev, V8's Fastest Optimizing JIT. https://v8.dev/blog/maglev
- Wang, X. et al. (2019). Hyperscan. NSDI. https://www.usenix.org/conference/nsdi19/presentation/wang-xiang
- Wu, S. & Manber, U. (1994). A fast algorithm for multi-pattern searching. TR-94-17, U. Arizona. https://www.cs.arizona.edu/sites/default/files/TR94-17.pdf
- Yang, J. et al. (2023). FIFO Queues are All You Need for Cache Eviction (S3-FIFO). SOSP. https://doi.org/10.1145/3600006.3613147
- Zhang, Y. et al. (2024). SIEVE is Simpler than LRU. NSDI. https://www.usenix.org/conference/nsdi24/presentation/zhang-yazhuo

## Next steps

- [DESIGN.md](DESIGN.md): why each pipeline stage exists.
- [SCOPE.md](SCOPE.md): what castmod decides and what it leaves to the AI tier.
- [reports/bench-latest.md](../reports/bench-latest.md): the latest suite run.
- [OPERATIONS.md](OPERATIONS.md): sizing and running castmod in production.
