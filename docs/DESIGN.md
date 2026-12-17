# castmod design record

Every path in the engine and why it is there. Sources are cited as:
- **L n**: a level of the engine's cost ladder (L0 is the cheapest check)
- **measured**: a number from this repo's own benches and tests

Current numbers are in [`reports/`](../reports).

## Principles

1. **Deterministic.** For a fixed config, output is a pure function of the message sequence. That requires each message to carry a timestamp, or a `clock` to be injected. The rest of the contract is "same fingerprint + same messages = same outputs":
   - No ICU at runtime. A test enforces this.
   - No randomness, no timers, no wall clock.
   - Caching never changes a result. A cache-hit feature bit was removed to keep it that way.
   - Regex runs on castmod's own engine.
2. **Cheapest work first (L0-L11).** Expensive tiers run only when cheap ones say they are needed, and every "only when" is sound: it never changes a result, it only skips work that could not matter.
3. **Hot / warm / cold path.**
   - **Hot path:** a clean message costs one normalize pass plus one interleaved DFA pass.
   - **Warm path:** link parsing, regex and explanations.
   - **Cold path:** compile, validate, generate tables.
4. **No allocation on the hot path.** Normalizer buffers, DFA tables, stamps and callbacks are allocated once. Fast mode (`verdictOf`) allocates nothing per message.
5. **Every claim is measured.** Where a measurement contradicted the plan, the measurement won, and those cases are listed below.

## Pipeline, stage by stage

### L0: exact result cache
- **What:** content verdict cached by raw text; texts of 256 units or fewer only.
- **Why:**
  - Chat repeats itself ("W", "KEKW"). Measured: about 24 ns per hit versus about 400 ns per scan.
  - Keyed by raw text, not normalized text. A hit then skips normalization entirely, and a hash collision can never return a wrong verdict.
- **Admission:** a doorkeeper (TinyLFU). A text is cached the second time its normalized hash is seen.
  - Measured: without it, a working set just above capacity drove hit rate to about 0 (387 → 122 ns/msg).
- **Eviction:** CLOCK (second chance), O(1).
  - Measured: `Map.keys().next()` eviction collapsed to about 40k msgs/s under churn, because V8 iterators skip deleted holes.
- **Rules reload clears the cache.**

### L1: metadata
- **Behaviour signals** need only user, channel and time. The engine finds the user's state with one `Map` lookup.
- **Overlong input** (L0) is escalated without a full scan (`overlong: "escalate"`, the default; see [API.md](API.md) for `"scan-prefix"`).
  - Measured: padding to 2,018 characters hid a block term.
  - The default `maxInputLength` of 4096 covers Discord Nitro's 4000-character messages.

### L2: byte scan and routing by composition
- **Messages of 8+ units:** one `TextEncoder.encodeInto` call copies the string and answers "pure ASCII?" (bytes written equals units read).
- **Pure ASCII:** goes to `scanAscii`, a single byte loop with no Unicode branches.
  - Measured: byte loops are about 2× faster than `charCodeAt` on sliced or concatenated strings.
- **Shorter than 8 units:** a plain loop is cheaper than the native call (measured).
- **Everything else:** goes to `scanString`, the per-code-point fold path.

### L3/L4: normalized and compact surfaces
- Both surfaces are built in the same pass.
- **Normalized** is lowercase words separated by single spaces.
- **Compact** additionally folds leetspeak, removes separators and collapses runs.
- **Token-boundary flags on compact.** Compact chars carry flags marking where original tokens started and ended. Compact matches must start and end on a token boundary, so "free subscription" does not match "free subs".
- **`compactSeverity`** lets an obfuscated-only hit escalate while a plain hit blocks.
- **Hashing:** FNV-1a of the normalized surface, fused into the scan and folded to 30 bits. That keeps it a V8 small integer, which is a fast `Map` key.

### L7/L8: Unicode fold and confusables
- **Per-code-point fold table**, the approach ICU uses for its own data. For each code point it applies, in order:
  1. NFKD
  2. drop marks and default-ignorables
  3. fold confusables
  4. lowercase
  5. classify
- **Frozen at build time.** `tools/gen-unicode.ts` writes `src/unicode-tables.ts`: 32 KB of RLE plus zigzag varints, decoded once at load.
  - **Why frozen:** Node's ICU version changes Unicode behaviour between releases, and lazily filling the table caused latency spikes that depended on message history. With a frozen table, output is byte-identical on every runtime.
  - The table digest is tested against the generator.
- **Plane 1 has its own flat table.** That plane holds emoji, math alphanumerics, enclosed letters and regional indicators. Measured: a `Map` per emoji cost about 3 ns/char, and the flat table also removes an allocation-spray attack vector.
- **Planes 2+ are constant.** Tags and variation selectors are invisible; everything else is a separator.
- **Overrides:**
  - Regional indicators fold to a–z ("🇫🇷" spells "fr").
  - Negative circled and squared letters fold to letters ("🅗🅔🅛🅛🅞" was empty before).
  - Ideographic and halfwidth full stops fold to "." (UTS #46).
  - Hangul syllables stay composed. Decomposing them helped no rule and was 75% of the table size.
- **Invisible characters** are every Default_Ignorable_Code_Point, not just category Cf. This closed the Hangul-filler bypass "frㅤee".
- **Verification:** an independent whole-string NFKD oracle agrees on 20,000 random strings.

### L5/L6: Aho-Corasick
- **Design:**
  - One dense DFA per surface over a compressed alphabet. Characters that appear in no pattern map to class 0 and reset to the root.
  - Each table entry stores the next state pre-multiplied by k, with the output bit packed into bit 0. One load per character, no multiply.
  - Both surfaces are scanned in one interleaved loop. Two independent load chains overlap in the CPU, so the second scan costs little extra.
  - States are numbered in BFS order (root = 0) for cache locality.
  - The trie is built with sparse children, and a memory budget is checked before the dense table is allocated. Oversized rule sets fail with a clear error.
- **Rejected alternatives:**
  - Teddy/FDR need SIMD.
  - Bloom and bigram prefilters let nearly everything through.
  - Bitap and Rabin-Karp do more work per character than one DFA load.
  - One automaton for both surfaces would complicate the outputs.
- **Measured:** about 2.5 ns/char per surface. Rule count barely matters: 10 rules and 50,000 rules cost about the same per message.

### L7 boundaries, rule firing, scoring
- **Boundary checks** run only on automaton hits. Each rule fires at most once per message, tracked with epoch stamps, so there is no clearing per message.
- **Severity floors:**
  - A `block` rule always blocks.
  - An `escalate` rule always at least escalates.
  - Weak signals add up through the score.
- **Allow rules suppress only the rules they name**.
  - A wildcard never covers a block rule.
  - Measured bypass this closed: appending an allow-listed phrase cancelled an unrelated escalation.
- **Behaviour-only totals are capped below block**. Every automated block must trace to a content rule.
- **Reasons are sorted by rule index**, so output never depends on match order.

### L9: links
- **When:** only if the normalizer saw something link-shaped ('.' between word characters, or "://").
- **How:**
  - A linear hand-written host scanner, not a regex. Measured: the earlier regex was quadratic, at 4.6 s on 100 KB.
  - Hosts fold through the same frozen tables, so Cyrillic and fullwidth lookalike domains hit domain rules.
  - Domain rules use suffix matching.
  - A bare "word.word" counts as a link only with a common TLD, a scheme or "www.".

### L11: regex
- **Engine:** castmod's own Thompson-NFA simulation (Thompson 1968; Cox 2007).
  - O(text length × pattern size) for every pattern, so ReDoS is impossible by construction. Measured: `(a+)+b` on 4,000 characters takes milliseconds; V8 Irregexp needed 25 s on 28 characters.
  - Identical on every runtime, and runs directly on the normalized buffer.
- **Supported syntax:** a JavaScript-compatible subset, checked against V8 on more than 30,000 differential cases. Backreferences and lookaround are rejected at load.
- **Gating** (codesearch, Cox 2012): every match must contain one of the regex's extracted literals, and Aho-Corasick finds those for free.
  - Sound by construction, and property-tested.
  - Gating never changes a result. The old hand-written triggers could ("promo\w*" missed "promocode").
- **`gate: "warm"`** is an explicit opt-in for patterns that can't be gated.

### L10/L11 not built: fuzzy matching and ML
- Both are out of scope ([SCOPE.md](SCOPE.md)): no ML inside castmod, and no fuzzy matching on the hot path.
- `explain()` reports them as levels 12/13 with that reason.

### Behaviour
- **Rate limit:** token bucket plus cooldown. Once a user runs dry, every message stays flagged until the cooldown passes, so a flooder can't slip one message through per refill.
  - Measured: flooder catch rate went from 64% to 90%.
- **Monotonic time** per user and per channel. Out-of-order platform events can't refill the bucket a second time.
- **Repeats:** a 4-slot ring that evicts the least-recently-seen slot, so interleaving can't flush the spam line.
  - A copy counts while the gap since the previous copy is under `windowMs`.
  - Lines under 6 characters are ignored ("LUL" is chat).
- **Raids:** Space-Saving heavy hitters (Metwally et al., 2005) with forward decay (Cormode et al., 2009).
  - Fixed memory: K slots per channel, about 2 KB.
  - Flags on the lower bound, so table churn can only under-count.
  - No clear-everything cliff.
  - A doorkeeper keeps one-off lines out of the table. Measured: `raid()` had been 40% of the production-mix profile.
  - The decay weight uses `Math.exp`, reused within a 16 ms tick. Measured: 219 → 155 ns/msg.
- **Raid requires all of**:
  - frequency above `channelMax`
  - share of channel traffic above `raidShare`
  - a new account
- **Raid is suppressed during:**
  - the channel's cold start
  - a platform-announced raid (`noteRaid`)
  - "!command" lines
- **Trusted users** skip behaviour checks but still count toward channel volume.
- **Simulator results:** hype trains, friendly raids, giveaways, thank-you chains and emote combos are 0% flagged.
- **Users and channels** live in CLOCK maps. Measured: a regular survives a wave of 200k one-shot accounts; with FIFO the regular was evicted and came back as "new".

### Explain mode, features, fingerprint
- **`check()`** returns reason ids and a feature bitmask. `verdictOf()` allocates nothing.
- **`explain()`:**
  - recomputes everything
  - reports every ladder level as ran or skipped, with the reason
  - lists every match, including those rejected at a boundary
  - shows the surfaces, the route and how the verdict was decided
  - is side-effect free unless called with `{ observe: true }`
- **Fingerprint:** version + Unicode table digest + canonical semantic config.

## Where measurement overrode intuition

| Assumption | What the measurement showed | Change |
|---|---|---|
| Whole-string `normalize("NFKD")` is fast enough | 10-50 ns/char; lazy per-code-point fill depended on history | Frozen per-code-point tables |
| A separate fold pass then scan | Lost to V8's NFKD quick-check on already-normalized scripts | Fused single pass |
| `Map.keys().next()` FIFO eviction is O(1) | O(deleted holes) under churn: 40k msgs/s | Ring / CLOCK slots |
| A 4K FIFO cache is enough | Working set slightly above capacity gave about 0% hit rate | Doorkeeper admission and 16K entries |
| A domain regex is fine | Quadratic on "a.a.a…", 4.6 s | Linear scanner |
| `2 ** x` decay per message is cheap | `raid()` was 40% of the profile | Doorkeeper, `Math.exp`, 16 ms tick |
| Module-scope tables in hot loops | Context load plus TDZ check, about 40% slower | Hoisted to locals |

## Tier-0 role (docs/SCOPE.md)

castmod is a filter in front of AI moderation. It outputs `allow` / `block` / `escalate`.

- **Throttling is a fact, not a judgement.** Rate-limit and duplicate signals `block` by default, because an AI can't add context to "30 messages in 10 s". Measured: escalating them sent 6.4% of a simulated stream to the AI; blocking them leaves 1.9%.
- **Raids and weird shapes `escalate`.** These are genuinely uncertain: they need context.
- **Weird-shape signals:** computed in the existing Unicode pass, so free on ASCII.
  - **Mixed script inside one word** (UTS #39 §5): Latin with Cyrillic or Greek, as in "frее" with a Cyrillic е.
  - **Styled letters**: 3+ fullwidth, math, circled or negative forms.
  - **Zalgo**: 3+ stacked combining marks.
  - **Unusual script for the channel**: a forward-decayed per-channel script profile, the same machinery as the raid table. A main script below 2% of recent traffic escalates, and bilingual channels learn their second script.
  - **Script data:** a frozen 4 KB script table generated with the fold tables. It is a fixed list of script buckets; no language lists grow.
  - **None of these signals can block.**
- **`Tier0` gateway:**
  - micro-batching
  - dedupe by normalized text (a spam wave costs one AI call; in-flight requests are shared)
  - a per-channel token-bucket budget on message time
  - explicit over-budget and error fallbacks
- **Measured on the simulated stream:** 98.1% decided without AI (53× fewer AI calls), 0 known-bad messages let through and 0 clean messages blocked on the labelled corpus. All three are gated in `npm test`.
- **Early exit:** a surface shorter than the automaton's shortest pattern skips the DFA. This is sound: nothing can match.

## Network layer and multicore

Every option was measured on one machine, with each finding cross-checked.

**Findings:**
- The engine costs about 0.15 µs/msg. JSON decode plus encode is 3–4× that.
- The quoted "2 µs/msg" over HTTP was mostly the client waiting on sequential requests.

**What was built:**
- **Hand JSON serializer.**
  - A clean result is a constant string.
  - Output is byte-identical to `JSON.stringify` (golden test).
  - Encode time dropped from about 0.17 to 0.02 µs/msg.
- **Length-prefixed TSV (`/v1/tsv`).**
  - The body is decoded once as latin1; only texts with high bytes are decoded as UTF-8.
  - The parser is validated and bounded, and fuzzed: it never hangs and names the bad record.
  - The response is one verdict byte per message.
  - Measured end to end: about 2× JSON (1.6M vs 0.84M msgs/s per server core, 4 in flight).
- **Deterministic responses:** `latency_us` appears only with `?timing=1`.
- **Fingerprint** now includes `maxTrackedKeys` (eviction changes verdicts under memory pressure) and the anomaly settings.
- **Keys are flattened before insertion.** A slice of a request body would otherwise pin the whole body: 194 MB for 200 keys.
- **`--shards N`** runs channel-sharded processes routed by jump consistent hash (Lamping & Veach 2014).
  - Hash modulo N would move about all channels when N changes; jump hash moves about 1/N.
  - A supervisor restarts crashed shards and logs state-reset markers.
  - The client fails toward `escalate`.
  - Measured: 1 → 2 → 4 → 8 shards gives 2.0 → 3.9 → 6.8 → 8.3M msgs/s.

**Rejected, with measurements:**

| Idea | Why |
|---|---|
| `worker_threads` | Structured clone (0.72 µs/msg) costs more than the parse it offloads (0.37) |
| `SharedArrayBuffer` rings | No gain at realistic batch sizes, and timing-dependent shared state breaks determinism |
| `node:cluster` / `reusePort` | They balance connections, not channels, and `reusePort` doesn't exist on Windows |
| HTTP/2 | Slowest option measured, and it loses ordering |
| WebSocket | Needs a dependency, and slower than NDJSON in the sketch |
| Native add-ons | Break the zero-dependency rule |

**Deferred:**
- An in-process `CastPool`.

The NDJSON/TSV stream socket (`createStreamServer`) and `userScope: "channel"` were deferred at first and are now built ([API.md](API.md)).

## Adversarial code review

An adversarial code review tried to break the engine's claims and found 8 bugs, each reproduced. All are fixed, each with a regression test that fails on the old code (`test/review-regressions.test.ts`):

1. **Expansion characters slipped past the scan cap.** U+FDFA folds to 18 units, so 1,000 of them pushed a phrase past the cap and the message was allowed. Now, hitting the fold-buffer cap counts as truncation, which means an escalation.
2. **Raid detection died after an idle channel.** The forward-decay weight overflowed to Infinity after about 1,024 half-lives (around 3 hours), and raids were never seen again in that channel. Renormalization now moves the landmark all the way to "now" using an exact power-of-two scale.
3. **Allow overrides missed `compactSeverity` shadow rules.** Naming a rule now also covers its compact shadow.
4. **`compactSeverity` was accepted on allow rules**, which created an escalate-severity shadow. Validation now rejects it.
5. **An allow-listed link lifted the behaviour-only block cap.** The cap now checks content score and floor, not the reasons list.
6. **Invisible and combining characters split hosts.** `ev​il.com` evaded a domain rule. Dropped characters are now skipped inside hosts.
7. **Memory was bounded by key count, not bytes.** 100 KB ids made 10 GB possible. Ids are now capped at 128 units, and HTTP rejects longer ones.
8. **Non-finite timestamps poisoned a user's state forever.** JSON `1e400` parses to Infinity. Non-finite timestamps now fall back to the clock.

The review confirmed these held up:
- The cache never changes a result.
- Regex gating is sound, and the fold table is idempotent on every output unit.
- The ASCII and Unicode paths agree on 200k random strings.
- Compact boundaries produced no false positives.
- Wildcards never suppress block rules.
- There are no ICU calls at runtime.

## Deferred (needs a decision or data)

- **UTS #39 confusables subset.** About 1,100 more lookalikes. It needs `confusables.txt` from unicode.org and a precedence list for digit-shaped letters. Not used yet; using it depends on its licence terms.
- **mixed-script signal per token.** It depends on B3.
- **template hash for raids** ("buy followers 123" vs "124"), behind a flag. It needs real chat to tune false positives.
- **GCRA token bucket.** Equivalent behaviour, so there is no reason to change yet.
- **Real-world accuracy.** The synthetic corpus proves mechanics, not accuracy. Replay real logs (`tools/replay.ts`) to measure it.
