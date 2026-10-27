# castmod

**An ultra-cheap, deterministic pre-AI moderation filter** for high-volume live chat: Twitch, YouTube Live, Discord, or anything else that sees a lot of messages.
- cast decides the obvious cases in microseconds (`allow` / `block`).
- It hands only the ambiguous ones to an AI (`escalate`).

On a simulated live stream, **98% of messages are decided without the AI, so it needs about 53× fewer AI calls**, while letting zero known-bad messages through and blocking zero clean ones ([reports/accuracy.md](reports/accuracy.md)).
- TypeScript, **zero runtime dependencies**, Node 20+.
- Single-digit microseconds per message on one core.
- The same answer for the same input on every machine.
- A reason for every decision.

What cast does and deliberately doesn't do is in [docs/SCOPE.md](docs/SCOPE.md). Every path is justified in [docs/DESIGN.md](docs/DESIGN.md).

```ts
import { Cast, Tier0, defaultRules, openAiModerator } from "castmod";

const cast = new Cast({ rules: defaultRules });
cast.check({ text: "FR33 f.o.l.l.o.w.e.r.s", userId: "u1", channelId: "c1", timestamp: Date.now() });
// { verdict: "escalate", score: 45, reasons: ["spam.engagement_bait"], features: 1542 }

// cast first, AI only for escalations (batched, deduped, budgeted per channel):
const tier0 = new Tier0(cast, { ai: openAiModerator({ apiKey: process.env.OPENAI_API_KEY! }), budgetPerMinute: 60 });
await tier0.moderate({ text: "never send btc to strangers", channelId: "c1" });
// { verdict: "allow", decidedBy: "ai", castVerdict: "escalate", ... }

cast.explain({ text: "p l a c e h o l d e r b a d w o r d" });
// every cost-ladder level (ran / skipped and why), every match, surfaces, decision, fingerprint
```

## How cheap is it?

One core of an i9-13900K, Node 22 (`npm run bench`; full report in [reports/bench-latest.md](reports/bench-latest.md)):

| scenario | msgs/s per core | p99 |
|---|---|---|
| clean chat, cache off (pure scan cost) | ~2.2M | 1.5 µs |
| every message is a violation, cache off | ~1.5M | 1.5 µs |
| production-like stream (cache + rate + repeat + raid + script profile) | ~5.1M (6.1M with `verdictOf`) | 0.5 µs |
| 2,000-char adversarial junk (worst case) | ~26k | 123 µs |
| 50,000 phrase rules, clean chat | ~2M | n/a |
| HTTP `/v1/tsv`, 1,000 msgs per request, 4 in flight, server process | ~1.9M | n/a |
| HTTP `/v1/batch` (JSON), same setup | ~950k | n/a |

At 10,000 msgs/s (a very large live chat) cast uses a fraction of one percent of one core. Memory is hard-bounded (about 260 bytes per tracked user, about 2 KB per channel). The `tiny` preset runs inside a 64 MB V8 heap: on deliberately hostile churn traffic it holds about 660k msgs/s with a flat 23 MB heap ([reports/soak-tiny.md](reports/soak-tiny.md)). The standard 10-minute soak sends 361M messages at about 600k msgs/s, with the heap flat at 77 MB and p99 at 3.7 µs ([reports/soak.md](reports/soak.md)).

The production number leans on the cache, because simulated chat repeats itself. Real chat repeats a lot too (emotes, "W", "gg"), but treat the cache-off rows as the floor. Benchmarks are tagged with the CPU, and each run is compared with the previous one on the same machine, so you can run them anywhere.

## Pipeline (cheapest first)

```
text ─► L0 exact cache (doorkeeper-admitted, CLOCK) ─────────────────────────► hit: done
     ─► L1 metadata, overlong policy
     ─► L2 route by composition: pure ASCII ≥ 8 units → one byte loop
                                 anything else → per-code-point frozen fold table
     ─► L3/L4 normalized + compact surfaces, in the same pass (+ token-boundary flags, fused hash)
     ─► L5/L6 Aho-Corasick DFA over both surfaces in one interleaved loop
     ─► L7 word-boundary checks (only on automaton hits)
     ─► shape counters (already collected by the normalizer)
     ─► L9 links: only if link-shaped; linear host scanner with folded lookalikes
     ─► L11 regex: only if one of its required literals occurred (linear-time engine, no ReDoS)
     ─► behaviour: rate + cooldown, repeat ring, raid heavy-hitters (Space-Saving + forward decay)
     ─► resolver: severity floors, explicit allow overrides, score thresholds ─► allow | escalate | block
```

Highlights (details and evidence in [DESIGN.md](docs/DESIGN.md)):
- **Unicode without ICU at runtime.** Folding tables are generated once and frozen (32 KB), so results are byte-identical on every Node version and runtime. They catch:
  - fullwidth, math-alphanumeric, circled, negative-squared and regional-indicator letters
  - Cyrillic and Greek lookalikes
  - accents and combining-mark storms
  - zero-width characters and other default-ignorables, including Hangul fillers
- **Word boundaries on both surfaces.** "p l a c e…" matches, but "free subscription" doesn't match "free subs", and a term buried inside a longer word doesn't fire.
- **cast's own regex engine** (a Thompson NFA). It runs in linear time for every pattern, so `(a+)+b` is harmless. Literals are extracted automatically, so a regex only runs when it could match.
- **Behaviour that doesn't punish normal chat.** Hype trains, friendly raids (`noteRaid`, or tmi's `raided` event), `!enter` giveaways, thank-you chains and emote combos are 0% flagged in simulation. Bot raids, flooders and repeaters are caught.
- **Explicit overrides.** An allow rule suppresses only the rules it names. Floods and duplicates are throttled (`block`), raids and weird shapes go to the AI (`escalate`), and fuzzy behaviour signals alone never block.

## Rules

JSON or TypeScript. Invalid configs fail loudly at load, naming the rule and field. See [examples/config.json](examples/config.json) and [src/types.ts](src/types.ts).

```jsonc
{ "id": "spam.bait", "kind": "phrase", "severity": "escalate", "score": 45,
  "forms": ["normalized", "compact"], "compactSeverity": "escalate", "patterns": ["free followers"] }
{ "id": "spam.dm", "kind": "regex", "severity": "escalate", "pattern": "\\bdm me for (promo|collab)\\b" }  // gate: auto
{ "id": "ok.game", "kind": "phrase", "severity": "allow", "patterns": ["fakeinsult island"], "overrides": ["abuse.soft"] }
{ "id": "link.blocked", "kind": "domain", "severity": "block", "domains": ["spam-domain.example"] }
{ "id": "shape.caps", "kind": "shape", "severity": "log", "score": 15, "maxCapsRatio": 0.85 }
```

The shipped abuse terms are **fake placeholders**. Load your real lists from private config, and don't commit them. `cast.reload(rules)` swaps rule sets atomically; an invalid set throws and the old rules stay active.

Presets: `new Cast({ ...presets.tiny, rules })`.
- `tiny`: weak hardware.
- `standard`: the defaults.
- `heavy`: big servers and huge rule sets.

## Integrations

| platform | how |
|---|---|
| Discord | `attachDiscord(client, cast, { timeoutMs })` ([example](examples/discord-bot.mjs)) |
| Twitch | `attachTwitch(tmiClient, cast, { timeoutSeconds })`, handles friendly raids ([example](examples/twitch-bot.mjs)) |
| YouTube Live | `pollYouTubeLiveChat(cast, { liveChatId, accessToken })` ([example](examples/youtube-live.mjs)) |
| anything in Node | `check()`, `verdictOf()` (no allocation), `explain()`, `checkText()` for usernames, `noteRaid()` |
| any language | `cast serve [--config c.json --watch]`: `/v1/check`, `/v1/batch`, `/v1/tsv` (fast path), `/v1/explain`, `/v1/raid`, `/healthz`, `/metrics` (Prometheus) |
| all cores | `cast serve --shards N` plus `CastClient` (routes by channel with jump hash, parallel, in-order results) |
| containers | `Dockerfile` (multi-stage, runs the tests while building, non-root, healthcheck) |
| production | `docs/OPERATIONS.md`: failure-mode guarantees, load shedding and SLOs, drain/reload, `/metrics` and `/readyz`, capacity and cost model, systemd and Docker recipes, runbook |
| shell pipelines | `cast stdin < chat.jsonl` (deterministic: uses the log's own timestamps) |

The adapters are typed structurally, so castmod doesn't depend on discord.js or tmi.js.

## Network and multicore

The engine costs about 0.15 µs per message, so over the network the cost was mostly JSON.

**`/v1/tsv`: a length-prefixed batch format.**
- Each request line is `flags \t user \t channel \t dt \t len \t <text bytes>\n`. The text is never escaped, so it's exact.
- The response is one verdict byte per message (`a` / `e` / `b`), then reasons only for messages that weren't allowed.
- It's about 2× faster end to end than JSON. One server core handles about **1.6–2.0M msgs/s** over loopback HTTP.
- `encodeTsv` is the reference encoder.

**JSON stays the default.** It's serialized by hand (byte-identical to `JSON.stringify`, which is tested), and responses have no wall-clock fields, so they're deterministic.

**Shards, not threads.**
- `--shards N` runs N independent processes. Each channel lives on exactly one shard, so its state stays consistent and in order.
- Worker threads were measured and rejected: copying a batch to a thread costs more than parsing it.
- Crashed shards restart automatically, and the client fails toward `escalate`, never `allow`.

| shards | msgs/s over HTTP (TSV, i9-13900K, load generators on the same machine) |
|---|---|
| 1 | ~2.0M |
| 2 | ~3.9M |
| 4 | ~6.8M |
| 8 | ~8.3M |

**Hardening:**
- binds 127.0.0.1 by default (`--host` to expose)
- `--token` for control calls
- 413 for oversized bodies
- connection cap, timeouts, graceful shutdown

## Determinism

Each `Cast` has a `fingerprint` made of the version, the Unicode table digest and the canonical semantic config. Same fingerprint + same message sequence = same outputs, provided messages carry timestamps or a `clock` is injected. Caching never changes a result. Tests check:
- replays on fresh engines are identical
- the runtime never calls ICU
- the frozen tables match their generator

## Testing without users

```bash
npm test
```

```bash
npm run eval
```

```bash
npm run bench
```

```bash
node --expose-gc dist/tools/soak.js --minutes 10
```

```bash
node dist/tools/replay.js chat.jsonl --diff new-rules.json
```

- **`npm test`**: unit, property, differential, fuzz, adapter, HTTP, determinism and accuracy-gate tests.
  - The differential tests compare against V8 `RegExp` and an NFKD oracle.
  - The fuzz tests cover random Unicode, lone surrogates, NFKD bombs and 100 KB inputs.
  - The accuracy gates fail the build if quality regresses.
- **`npm run eval`** writes [reports/accuracy.md](reports/accuracy.md). It runs a seeded 34k-sample labelled corpus covering:
  - clean chat in many languages
  - trap texts
  - 12 obfuscation styles
  - spam, scams and blocked links
  - known-hard evasions

  It also runs a simulated stream with normal viewers, hype waves, flooders, repeaters, bot raids and the legitimate look-alikes listed above.
- **`npm run bench`** writes [reports/bench-latest.md](reports/bench-latest.md):
  - throughput
  - p50, p99, p99.9 and max latency
  - garbage collections
  - adversarial inputs
  - scaling by message length and by rule count
  - memory per user
  - HTTP end to end
  - a cost estimate

  `node dist/bench/micro.js` breaks the cost down by string composition.
- **The soak test** runs hours of hostile churn and checks memory stays flat and latency doesn't drift ([reports/soak.md](reports/soak.md)).
- **`replay`** takes real chat logs (JSONL, raw Twitch IRC or plain text; labels optional). `--diff` lists every message a rule change would flip.
- **Statistics and real-data method:** confidence intervals, seed sweep, cascade cost model and the Sensai recall analysis are in [docs/EVALUATION.md](docs/EVALUATION.md).

**Caveat:** the synthetic corpus targets the same placeholder terms the rules use. It proves the mechanics work and catches regressions, but it is not a real-world accuracy figure. The honest parts are the trap and hard categories:
- **Contextual mentions** like "never send btc to strangers" get flagged.
- **Some evasions are still missed by default:** terms buried mid-word and reversed text (phrase rules can opt in with `embedded` / `reversed`, which escalate), and phonetic spelling, which needs fuzzy matching that the docs deliberately put later. Every known trick and what cast does about it: [docs/EVASION.md](docs/EVASION.md).

Replay real logs to get real numbers.

## Layout

```
src/        engine, normalize (+ frozen unicode-tables), aho, regex, behavior, domains, validate, features, presets, adapters/, http, cli
tools/      unicode-def + gen-unicode (build time), corpus, simulate, eval, replay, soak
bench/      bench (full suite), micro (by string composition)
test/       node:test suites
docs/       DESIGN.md (every path justified)
reports/    latest bench, accuracy, soak reports
```
