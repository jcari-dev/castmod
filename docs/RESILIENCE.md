# How castmod behaves under failure and overload, and why

**What you'll get:** the reasoning behind castmod's serving layer. Each mechanism is stated as a hypothesis, given an argument for its bound, measured, and ablated (run with the mechanism switched off). The page then compares the approach with published work and lists what could make the results wrong. To run castmod in production, read [OPERATIONS.md](OPERATIONS.md) instead; this page explains why it behaves that way.

castmod is one layer of a moderation stack, designed to be combined with an AI tier and human moderators. Each statement describes behaviour that was **tested or measured under stated conditions**, and the conditions are listed in [§4 Threats to validity](#4-threats-to-validity).

All measurements below come from the development machine:

- an i9-13900K (32 logical cores), Windows 11 and Node 22.14;
- loopback HTTP, with one server process;
- other benchmark processes running on the same machine at the same time.

Every number links to the JSON it came from, in `reports/sre/`. [§5](#5-reproduce) gives the command that reproduces each one.

---

## 1. Hypotheses, arguments and evidence

### H1. When castmod cannot answer, a client gets `escalate`, not `allow`

**Claim.** For every message passed to `CastClient.check()`, the result is one of two things:

- the verdict that a shard returned in a fully validated response; or
- the configured fallback, `escalate` by default, with a `shard.unavailable` or `shard.overloaded` reason.

No result is ever `undefined`.

**Argument** (case analysis over `src/client.ts`, `send()`). A shard's group is split into chunks, and each chunk ends in exactly one of five cases:

1. **Short-circuit.** The shard failed within `cooldownMs`, so `failed()` assigns the fallback to every index in the chunk.
2. **Too big.** The encoded body exceeds 1 MiB, so the chunk is split into two halves and each is sent in order. By induction on chunk size every index is assigned; a chunk of size 1 cannot be split, so it is sent and ends in case 3, 4 or 5.
3. **Transport error.** `fetch` throws or times out, or the status is not 2xx. The `catch` block calls `failed()` for the whole chunk.
4. **Response fails validation.** The first-line length must equal the chunk size, every verdict byte must be one of `a`, `e` or `b`, and every detail line's index must be in range. Any failure throws, which leads to case 3.
5. **Response passes validation.** Results are written to a local array `part` first, and copied to `out` only after the whole response has validated.

So a chunk is either fully assigned from a validated response or fully assigned the fallback. A partial assignment cannot happen.

**Evidence.** `test/client-resilience.test.ts` covers truncated answers, bad bytes, out-of-range indices, 503, timeouts and dead ports. `test/supervisor.test.ts` kills a real shard mid-batch: 0 of its messages come back `allow`, and the live shard matches a single engine with 0 differences. On the build before these fixes, a truncated answer produced `allow, undefined, undefined` (`reports/sre/regress-old.txt`).

**Ablation.** Without the chunking in case 2, a 40,000-message group to one shard escalated **40,000 of 40,000** messages, because the body was over the size limit (`regress-old.txt`).

### H2. The server's buffered request memory is bounded by its configuration

**Claim.** Request bodies held in memory are at most `maxInFlight × 1 MiB + maxConnections × 4 KiB`. With the defaults that is 64 MiB + 1 MiB.

**Argument.**

- **Data routes.** `readBody` is reached only after `admit()` has incremented `inFlight`, and `admit()` refuses once `inFlight` reaches `maxInFlight`. `readBody` stops buffering at 1 MiB and answers 413.
- **Control route.** `/v1/raid` skips admission, but its body is cut at 4 KiB, and at most `maxConnections` sockets exist.
- **Headers.** Node limits headers to 16 KiB per request.
- **Lifetime.** A body that never completes is cut by `requestTimeout` (10 s). A client that disconnects settles the read through the `close` handler, so the slot is released.

Engine state is bounded separately, by `maxTrackedKeys` and `cacheSize` (see the engine's [DESIGN.md](DESIGN.md)).

**Evidence.**

- `test/resilience-http.test.ts`: 413 for declared, streamed and control bodies; in-flight returns to 0 after disconnects.
- `tools/chaos-memory.ts`: 26.4M adversarial messages offered (every user, text and channel new) in 40 s; RSS 192.3 MB in the first half and 195.5 MB in the second, with tracked users at the 100,000 cap. Source: [chaos-memory.json](../reports/sre/chaos-memory.json).

**Limit (measured).** The bound covers buffers, not the V8 heap the state needs:

- A 48 MB or 40 MB heap ran out of memory and crashed: [chaos-memory-48mb.json](../reports/sre/chaos-memory-48mb.json), [-40mb](../reports/sre/chaos-memory-40mb.json).
- 64 MB survived: [-64mb](../reports/sre/chaos-memory-64mb.json).
- Heap-ratio shedding stops new work, but it cannot free state that is already retained.

### H3. Under overload, admitted requests keep a bounded queueing delay

**Claim.** With per-turn queue-delay shedding at target `q` (default 1 ms), an admitted request's server-side wait is at most `2(q + s_max) + 3·C·c_shed`, where:

- `s_max` is the longest single request's service time;
- `C` is the number of open connections;
- `c_shed` is the cost of refusing one request.

The admitted p99 at 2× saturation is below 5 ms.

**Argument.**

1. Node handles all sockets that became readable in one poll phase back to back. Call that one **turn**.
2. castmod records the time of the first admission in a turn, `t0`, and clears it in the check phase (`setImmediate`).
3. Request *i* in the turn is admitted only if `now − t0 ≤ q + k·c`, where `k` is the number of requests this turn has already refused and `c` = 0.2 ms is the measured cost of one refusal (the adaptive budget, below). It therefore waited at most `q + C·c` inside its own turn, plus its own service time `s_i ≤ s_max`.
4. Before its turn began, it waited at most the length of the previous turn. That turn admitted work for at most `q + C·c + s_max` and refused at most `C` requests (one per readable socket) at `c_shed` each.
5. Adding these, with `c ≈ c_shed`, gives `L ≤ 2(q + s_max) + 3·C·c_shed`.

With `q` = 1 ms, `s_max` ≈ 0.6 ms (1000-message batch), `C` = 256 and `c_shed` ≈ 0.17 ms, the bound is about 134 ms. The measured p99 is under 5 ms, because turns rarely carry 256 refusals. The bound does not depend on any timer, so it holds where timers tick every 15.6 ms (Windows).

**The adaptive budget, and the metastable mode it addresses (measured).** With a fixed `q`, 6 runs at exactly 1.0× saturation (1.8M msgs/s offered) were bimodal ([bimodal-1x.txt](../reports/sre/final/bimodal-1x.txt)):

- 3 runs served about 1.7M msgs/s with 4–7% shed;
- 2 runs fell to 0.83–0.95M msgs/s with 47–54% shed.

This is receive livelock: refusals cost 95–170 µs each (forcing 100% refusal at 2,000 requests/s cost 0.24–0.40 cores; `reports/sre/final`). A turn full of refusals leaves little time for real work, so the backlog, and the next turn's refusals, grow. It is a metastable state in the sense of Bronson et al. (2021).

Letting each turn's budget grow by 0.2 ms per refusal already paid keeps admitted work at or above refusal work. It raised the worst of 6 runs from 0.83M to 1.11M msgs/s and the mean from 1.39M to 1.48M ([adaptive-budget.txt](../reports/sre/final/adaptive-budget.txt)).

The low mode is reduced, not removed. 2 of 6 runs still served about 1.1M. That is why sizing targets 50% utilisation, and why credits (Breakwater) are the listed next step: they stop clients from sending work that would be refused.

**Evidence.** Offered 3.6M msgs/s, which is 2× the measured saturation of about 1.8M msgs/s per core (TSV, batch 1000).

- With the final controller (adaptive budget), 3 independent runs gave p99 **4.65, 4.69 and 4.79 ms**, p99.9 5.55–6.47 ms, max ≤ 8.23 ms, and 1.46–1.48M msgs/s served ([adaptive-budget.txt](../reports/sre/final/adaptive-budget.txt)).
- The ablation below was run before the adaptive budget was added:

| shedding | goodput | shed | p50 | p99 | p99.9 | max | source |
|---|---|---|---|---|---|---|---|
| queue (1 ms) + PIE (default) | 1,375,023 | 61.8% | 2.26 ms | **4.04 ms** | 4.43 ms | 4.96 ms | [abl-queue-on-b1000.json](../reports/sre/abl-queue-on-b1000.json) |
| PIE only (`--shed-queue-ms 0`) | 1,455,650 | 59.4% | 264 ms | 448 ms | 454 ms | 455 ms | [abl-queue-off-b1000.json](../reports/sre/abl-queue-off-b1000.json) |
| none (`--shed-queue-ms 0 --shed-lag-ms 0 --max-inflight 100000`) | 1,741,112 | 0% | 4,226 ms | 8,462 ms | 8,533 ms | 8,541 ms | [abl-all-off-2x.json](../reports/sre/abl-all-off-2x.json) |

Latency is measured at the client from each request's *intended* send time, counting only admitted requests. Each row is the median of 3 runs of 8 s.

**Ablation and cost.**

- At 2×, shedding costs 21% of goodput against no shedding. A refused request still pays HTTP framing: forcing 100% refusal at 2,000 req/s used 0.33 cores, or **165 µs per refusal**.
- At 83% load (1.5M msgs/s), queue shedding refuses 3.0% and holds p99 at 2.68 ms. Without it nothing is refused and p99 is 15.5 ms.
- At 400k msgs/s with batches of 100 it refuses 0%.

Refused messages are escalated by the client, so near saturation, shedding trades AI spend for latency.

**Rejected variant (measured).** Gating queue shedding on "the previous turn also exceeded `q`", which is CoDel's persistence idea at turn granularity, made turns alternate long and short. It refused 11.7% at 83% load instead of 1.5%, so it was removed (comment in `src/admission.ts`).

### H4. Sustained overload sheds a proportion, not everything; bursts shed nothing

**Claim.** The event-loop lag controller does three things:

- it starts shedding only after lag has stayed above target for a whole interval (200 ms);
- it then refuses a fraction `p` of requests, set by a proportional-integral (PI) controller;
- it stops when `p` decays to 0.

**Argument.** This is the PIE control law (RFC 8033 §4.2) on measured event-loop lag: `p ← p + α(lag − target) + β(lag − lag_prev)`, with RFC 8033's α = 1/8 and β = 5/4. It differs from the RFC in three ways, stated so they can be judged:

- the sample period is 10 ms instead of 15 ms;
- the RFC's auto-scaling of α and β for small `p` is omitted;
- the 200 ms "burst allowance" plays the role of RFC 8033's MAX_BURST of 150 ms.

Refusals are spread with error diffusion: an accumulator adds `p` per request and refuses when it reaches 1. Over `n` requests this refuses `⌊np⌋` or `⌈np⌉`, with no random number generator.

**Evidence.** `test/admission.test.ts`:

- a 120 ms stall refuses 0;
- 400 ms at 3× target refuses a fraction in (0, 1), equal to `p` within 1%, which grows while lag persists;
- recovery takes more than one quiet sample.

`test/resilience-http.test.ts`: a loop busy 50 of every 52 ms sheds some requests, answers others, and fails readiness.

**Ablation** (an earlier design that refused everything while overloaded; measured):

- At 1.1× load it halved goodput (847k against 1.67M msgs/s).
- A variant without hysteresis left p99 at 1.46 s at 1.65×.

These runs are described in [OPERATIONS.md §3](OPERATIONS.md#3-load-shedding-and-latency).

### H5. Overload does not leave a self-sustaining slow state

**Claim.** When offered load drops back below capacity, latency returns to its normal level within the next measurement window.

**Argument.** Bronson et al. (2021) define a metastable failure as one sustained by work amplification, most often retries. castmod removes the amplifiers:

- `CastClient` never retries a request. A retry would double-count rate and repeat state.
- A dead shard is skipped for `cooldownMs` instead of being probed on every batch.
- Shed requests cost a bounded 165 µs each.
- PIE's `p` decays toward 0 when lag is below target.

**Evidence.** The same server ran 3.6M msgs/s (2×) and then 500k msgs/s. In the second phase p99 was **1.22 ms** with 0% shed, the same as on a fresh server ([load-recovery.json](../reports/sre/load-recovery.json)).

**Limit.** *While* load stays at about 1.0× capacity, a low-goodput mode exists (H3, 2 of 6 runs). It ends when load drops, as shown above, but it does not end on its own at constant load. The way out is for operators to keep load below capacity (§5 of OPERATIONS) and, in future work, credits.

### H6. A rule reload never splits a batch between two rule sets

**Claim.** Every response is decided by exactly one rule set, and the `x-cast-fingerprint` header names it.

**Argument.**

- JavaScript runs one macrotask at a time.
- In the `/v1/batch` and `/v1/tsv` handlers, everything from the end of `readBody` to the response write is synchronous, with no `await`.
- `reload()` runs in a different macrotask (the file-watch timer), and it swaps a single reference (`this.c`) after compiling.

So a batch sees either the old reference or the new one, never both. A bad rule set throws inside `reload()` before the swap.

**Evidence.** `test/resilience-http.test.ts` does 40 swaps between two rule sets while 4 writers send batches. Every batch's verdicts match its fingerprint, both fingerprints are seen, and one invalid rule set is rejected with the old rules kept. `test/lifecycle-cli.test.ts` covers the same through `--watch` end to end.

### H7. A slow or dead AI provider has a bounded cost

**Claim.** With `Tier0`:

- an escalation waits at most about `batchWaitMs + (⌈maxQueue / (maxConcurrent·batchSize)⌉ + 1) · timeoutMs` before it gets the `onError` policy;
- once the circuit is open, it waits about 0;
- pending memory is at most `maxQueue + maxConcurrent·batchSize` escalations.

**Argument.**

- `unavailable()` refuses before enqueueing when `queue.length ≥ maxQueue`.
- At most `maxConcurrent` calls run, and each is bounded by `Promise.race` with a `timeoutMs` timer. The timer's `AbortSignal` is passed to the moderator so that `fetch` actually stops.
- After `failureThreshold` consecutive failures the circuit opens, and `rejectQueued()` empties the queue immediately.

With the defaults (5 s timeout, 4 calls in flight, 32 per batch, a queue of 1000), the worst case without the breaker is about 45 s. With the breaker it is about 10 s (5 failures ≈ 2 rounds). [OPERATIONS.md](OPERATIONS.md) therefore recommends `timeoutMs` of 2–3 s.

**Evidence and ablation.** All against a hung provider; `tools/ablate.ts` writes [ablations.json](../reports/sre/ablations.json).

| mechanism | on | off |
|---|---|---|
| circuit breaker (300 escalations at 100/s) | 8 AI calls, p50 0.1 ms, p99 317 ms | 93 AI calls, p50 253 ms, p99 362 ms |
| bounded queue (burst of 50,000) | 1,128 waiting, heap −2.7 MB | 50,000 waiting, heap **+60.8 MB** |

On the build before these fixes, `moderate()` never resolved against a hung provider (`regress-old.txt`).

### H8. A crashing shard costs bounded restart work, and a hung one is replaced

**Claim.**

- The restart delay after *k* consecutive short-lived crashes is `min(maxBackoff, minBackoff·2^k)`.
- So over any window of length *T*, the restarts number at most `log2(max/min) + 1 + T/max`. With the defaults that is 6 + T/30 s: at most 126 per hour, and about 1 per 30 s in steady state.
- A shard silent for `livenessMs` is SIGKILLed.

This is Armstrong's (2003) restart-intensity limit, expressed as a rate cap rather than a give-up count: a castmod shard that gives up permanently would only turn all its channels into `escalate`.

**Evidence.**

- `test/supervisor.test.ts` asserts the delay sequence (40, 80, 160, 320, 320, 320 ms at test scale), the reset after a healthy run, the watchdog kill, and the drain-then-SIGKILL stop.
- Ablation in [ablations.json](../reports/sre/ablations.json): with backoff, **0.4** restarts/s; without, **63.8** restarts/s. On Windows that rate is limited only by the 15.6 ms timer tick, and every restart forks a Node process.

### H9. Slowloris connections are cut in bounded time

**Claim.**

- A connection that sends nothing is closed after `headersTimeout` (5 s).
- Headers drip-fed one line at a time are cut at `headersTimeout`, checked every 1 s.
- A stream line must finish within 10 s of its *first* byte.

**Evidence.** `test/resilience-http.test.ts` and `test/resilience-stream.test.ts`. On the build before these fixes, a silent connection was still open after 7 s, and a line dripped at one byte per 500 ms was still open after 13 s, because every chunk restarted the timer (`regress-old.txt`).

### H10. Shedding does not change any admitted verdict

**Claim.** A message's verdict is a function of the fingerprint and the sequence of *admitted* messages before it.

**Argument.**

- Admission runs before the engine sees the request, and a refused request (503) never reaches `check()`.
- The engine's output is a deterministic function of its fingerprint and input sequence ([DESIGN.md](DESIGN.md)).
- So replaying the requests that got a 200, in order, reproduces every verdict.
- What is *not* deterministic is which requests are refused, because that depends on timing.

This is partial progress on the open problem "deterministic, replayable overload control" (track C, gap 5, of [literature.html](literature.html)). Replay is exact if the log records admission outcomes. Making the admission decisions themselves replayable, for example by driving them from logical time, is future work.

---

## 2. Related work

| Work | What it does | How castmod compares |
|---|---|---|
| CoDel: Nichols & Jacobson, "Controlling Queue Delay", ACM Queue 10(5), 2012, [doi:10.1145/2208917.2209336](https://doi.org/10.1145/2208917.2209336) | Drops on *sojourn time* above a target that persists for an interval | castmod takes the persistence rule (the burst allowance) for lag shedding. At turn granularity the same rule oscillated, so castmod rejected it (H3). |
| PIE: Pan, Natarajan, Baker & White, RFC 8033, 2017, [rfc-editor.org/rfc/rfc8033](https://www.rfc-editor.org/rfc/rfc8033) | A PI controller on queueing delay sets a drop probability (α = 1/8, β = 5/4, 15 ms update, 150 ms burst) | castmod uses the same control law on event-loop lag, with deterministic error diffusion in place of random drops (H4). |
| DAGOR: Zhou et al., "Overload Control for Scaling WeChat Microservices", SoCC 2018, [doi:10.1145/3267809.3267823](https://doi.org/10.1145/3267809.3267823) | Detects overload from the average waiting time of queued requests, and sheds by business and user priority | castmod detects on per-request in-turn waiting time (H3) and has no priorities yet. Control calls (`/v1/raid`) bypass admission, which is the only priority class. |
| Breakwater: Cho et al., OSDI 2020, [usenix.org/conference/osdi20/presentation/cho](https://www.usenix.org/conference/osdi20/presentation/cho) | Server-issued credits keep clients from sending what would be dropped, because at µs scale dropping costs about as much as serving | castmod measured exactly this effect: a refusal costs 165 µs against 600 µs to serve, which is the 21% goodput loss at 2× in H3. Credits through `CastClient` (a window in response headers) are the next step. |
| SEDA: Welsh, Culler & Brewer, SOSP 2001, [doi:10.1145/502034.502057](https://doi.org/10.1145/502034.502057) | Bounded queues between stages, with admission control per stage | castmod's stages (socket → admission → engine, and Tier0's AI queue) each have explicit bounds (H2, H7). |
| Google SRE book, Beyer et al. (eds), 2016, ch. 21–22, [sre.google/sre-book/handling-overload](https://sre.google/sre-book/handling-overload/) | Client-side throttling, retry budgets, and criticality | `CastClient` uses a retry budget of 0 (H5) and a per-shard cooldown, a simple form of client throttling. |
| Bronson et al., "Metastable Failures in Distributed Systems", HotOS 2021, [doi:10.1145/3458336.3465286](https://doi.org/10.1145/3458336.3465286); Huang et al., OSDI 2022, [usenix.org/conference/osdi22/presentation/huang-lexiang](https://www.usenix.org/conference/osdi22/presentation/huang-lexiang) | Failures that persist after the trigger is gone, sustained by work amplification | castmod has no retries, short-circuits dead shards, and PIE decays. The recovery run shows no lingering state (H5). |
| Dean & Barroso, "The Tail at Scale", CACM 56(2), 2013, [doi:10.1145/2408776.2408794](https://doi.org/10.1145/2408776.2408794) | Tail latency dominates at scale; report high percentiles | Every latency table here reports p50, p99, p99.9 and max. |
| Armstrong, PhD thesis, KTH, 2003, [erlang.org/download/armstrong_thesis_2003.pdf](https://erlang.org/download/armstrong_thesis_2003.pdf) | Supervision trees with a restart-intensity limit | castmod caps the restart *rate* with backoff instead of giving up (H8). |
| Candea & Fox, "Crash-Only Software", HotOS IX, 2003, [usenix.org/conference/hotos-ix/crash-only-software](https://usenix.org/conference/hotos-ix/crash-only-software) | Stop only by crashing, start only by recovery | An uncaught exception logs one line and exits 1, and the supervisor or systemd restarts the process. The `state_reset` log makes the lost state explicit. |
| Nygard, *Release It!* 2nd ed., 2018, [pragprog.com](https://pragprog.com/titles/mnee2/release-it-second-edition/) (practitioner source) | Circuit breakers, timeouts, bulkheads | Tier0's breaker, timeouts, and bounded queue and concurrency (H7). |
| Lamping & Veach, jump consistent hash, 2014, [arXiv:1406.2294](https://arxiv.org/abs/1406.2294) | Minimal-movement key → bucket mapping | castmod's channel routing (unchanged by this work). |
| Mirrokni, Thorup & Zadimoghaddam, "Consistent Hashing with Bounded Loads", SODA 2018, [doi:10.1137/1.9781611975031.39](https://doi.org/10.1137/1.9781611975031.39) | Caps each bin at (1+ε)× the average *number of keys* | Analysis, not implemented. A raid is a *traffic* hotspot on one key, which a key-count bound cannot split. The bound would move other channels off the hot shard, but placement then depends on arrival order, so replay would need a placement log. Rejected for now; see [§3](#3-what-was-not-done-and-why). |
| Kingman, "The single server queue in heavy traffic", Proc. Camb. Phil. Soc. 57(4), 1961, [doi:10.1017/S0305004100036094](https://doi.org/10.1017/S0305004100036094); Kleinrock, *Queueing Systems* Vol. 1, Wiley, 1975, ISBN 978-0-471-49110-1 | Waiting time grows like ρ/(1−ρ) as utilisation ρ → 1 | The reason [OPERATIONS.md §5](OPERATIONS.md#5-capacity-and-cost) sizes for 50% utilisation, and the knee measured at 83% load. |
| Tene, "How NOT to Measure Latency", QCon SF 2012, [slides](https://qconsf.com/sf2012/dl/qcon-sanfran-2012/slides/GilTene_HowNotToMeasureLatency.pdf) (practitioner talk) | Coordinated omission: closed-loop load generators hide stalls | `bench/load.ts` is open-loop and measures from intended send times. |

---

## 3. What was not done, and why

- **Bounded-load hashing for hot channels.** See the Mirrokni row above. The right fix for a raid on one channel is shedding on that shard, which works today, and the AI tier's per-channel budget. Moving the channel would not help.
- **Credit-based admission (Breakwater).** The measurements say it would recover most of the 21% goodput lost at 2×. It needs a client protocol change (a window header), so it is left for later.
- **Priorities (DAGOR).** Raid notices bypass admission. Per-channel or per-tenant priority needs a policy design first.
- **Shrinking state under heap pressure.** That would turn an out-of-memory crash on a too-small heap into degraded detection. It is an engine change, outside the serving layer.

## 4. Threats to validity

- **Shared, noisy machine.** Up to five other benchmark workloads ran at the same time, and a long soak ran alongside the later measurements. Medians of 3 runs reduce this but don't remove it. Absolute numbers are conservative; the ratios and knees are the findings. No CPU pinning was used, and Windows P-core/E-core scheduling adds variance.
- **Windows timer granularity (15.6 ms).** The lag controller's target (20 ms) is set above the measured idle noise (p50 5.6 ms, p99 6.8 ms at a 10 ms period). Linux would allow a tighter target; it was not measured here. The per-turn queue signal (H3) uses no timer.
- **Loopback only.** Every latency excludes real network round trips. A remote client adds its RTT and kernel buffering, which castmod cannot see.
- **The generator shares the host.** It competes with the server for memory bandwidth and caches. At 3.6M msgs/s it sends 3,600 requests/s from pre-encoded bodies, a small fraction of the server's cost.
- **The definition of capacity.** "2×" means 2 × 1.8M msgs/s, the measured single-core saturation for 1000-message TSV batches. Smaller batches saturate earlier, because per-request cost dominates (see the B=1 rows in OPERATIONS.md).
- **Synthetic traffic.** Load and chaos use the simulated stream (`tools/simulate.ts`) and adversarial generators, not recorded chat. Engine cost per message depends on the mix.
- **Short runs.** 8 s per load run. The soak covers time-dependent effects on memory only, at 20k msgs/s. It was planned for 24 hours but ended after 8 hours 8 minutes, with no error in its log (most likely the machine slept). In that time it handled 585.7M messages in 5,856,702 batches, 0 failed. The heap stayed between 44.6 and 55.5 MB, a slope of 0.05 MB per hour over the second half, and p99 latency stayed between 15.4 and 16.1 ms. Effects that take longer than 8 hours to appear are not covered.
- **Platform differences.** Shard kill tests use Windows `TerminateProcess`. On POSIX, `SIGKILL` behaves the same for the client, which sees a connection reset, but this was not run.

## 5. Reproduce

Build first with `npm run build`.

| Result | Command | Output |
|---|---|---|
| H1, H6, H7, H8, H9 tests | `npm test` | test report |
| Regressions on the build before these fixes | `node tools/regress-old.mjs <dist of that build>` | `reports/sre/regress-old.txt` |
| H3 / H4 at 2× | `node dist/bench/load.js --route tsv --batch 1000 --rates 3600000 --runs 3 --secs 8` (add `--server-flags "--shed-queue-ms 0"` etc. for the ablation) | stdout JSON / `--json` file |
| H5 recovery | `node dist/bench/load.js --route tsv --batch 1000 --rates 3600000,500000 --runs 1 --secs 8` | `reports/sre/load-recovery.json` |
| H2 memory | `node dist/tools/chaos-memory.js --heap-mb 96 --secs 40` | `reports/sre/chaos-memory.json` |
| H7, H8 ablations | `node --expose-gc dist/tools/ablate.js --json reports/sre/ablations.json` | `reports/sre/ablations.json` |
| Soak (flat heap) | `node dist/tools/soak-server.js --hours 24 --rate 20000 --out reports/sre/soak-server-8h` (ran 8 h 8 min) | `reports/sre/soak-server-8h.json`, `.jsonl` |

## Next steps

- [OPERATIONS.md](OPERATIONS.md): run castmod in production, with flags, recipes, metrics and a runbook.
- [DESIGN.md](DESIGN.md): the engine whose verdicts this layer protects.
- [literature.html](literature.html): the literature map these citations come from.
