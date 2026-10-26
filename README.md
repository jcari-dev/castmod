# castmod

Deterministic chat moderation for high-volume live chat: Twitch, YouTube Live, Discord, or anything else that sees a lot of messages. TypeScript, **zero runtime dependencies**, Node 20+.

Its design: cheap checks first, expensive checks only when something already looks suspicious, the same answer for the same input every time, and a reason for every decision.

```ts
import { Cast, defaultRules } from "castmod";

const cast = new Cast({ rules: defaultRules });
cast.check({ text: "FR33 f.o.l.l.o.w.e.r.s", userId: "u1", channelId: "c1" });
// { verdict: "review", score: 45, reasons: ["spam.engagement_bait"] }
```

## How cheap is it?

One core on an i9-13900K, Node 22 (`npm run bench`, full report in [reports/bench-latest.md](reports/bench-latest.md)):

| scenario | msgs/s/core | p99 |
|---|---|---|
| clean chat, cache off (pure scan cost) | ~2.4M | 1.1 µs |
| every message is a violation, cache off | ~1.7M | 1.2 µs |
| production-like stream (cache + rate + repeat + raid) | ~8M | 0.3 µs |
| 2000-char adversarial junk (worst case) | ~21k | 234 µs |
| HTTP `/v1/batch`, 1000 msgs/request | ~440k | |

At 10,000 msgs/s (a very large live chat) that is roughly **0.1–0.5% of one core**. Memory: ~260 bytes per tracked user, hard-capped. Rules scale flat: 50,000 phrases still cost about 0.5 µs per message (Aho-Corasick DFA).

The production number leans on the cache, because simulated chat repeats itself. Real chat repeats a lot too (emotes, "W", "gg"), but treat the cache-off rows as the floor. Run the bench on your own machine: results are tagged with the CPU and each run is compared with the previous one on the same box.

## Pipeline

```
text ──► normalize once (single pass, reusable buffers)
           ├─ normalized: "Héllo,  WORLD!!"     -> "hello world"
           └─ compact:    "fr33  f.o.l.l.o.w"   -> "frefolow"   (+ token-boundary flags)
      ──► Aho-Corasick DFA over both surfaces in one interleaved pass
      ──► shape (caps, char floods, length)        cheap counters from the normalize pass
      ──► links (only if the text looked link-like) linear scanner, suffix-matched domain rules
      ──► regex (only if a trigger word matched)    the expensive tier, gated
      ──► behaviour: rate limit + cooldown, per-user repeats, channel raids
      ──► score + severity floors ──► allow | review | block
```

- **Normalization** folds case, accents, fullwidth, ligatures, Cyrillic/Greek lookalikes and zero-width characters. Pure-ASCII text (most chat) skips Unicode entirely and is scanned as bytes.
- **Word boundaries on both surfaces.** The compact surface remembers where original tokens started and ended, so `p l a c e h o l d e r` matches but `free subscription` does not match `free subs`, and a term embedded inside a longer word doesn't fire (the Scunthorpe problem).
- **Severity floors.** `block` rules always block, `review` rules always at least review (unless an explicit `allow` rule overrides), and weak `log` signals add up through the score.
- **Behaviour.**
  - Token bucket with a cooldown, so a flooder can't slip one message through per refill.
  - Repeat detection that follows a steady repeater instead of resetting on a fixed window.
  - Raid detection with exponential decay. A message only counts as a raid when it is frequent, a large share of channel traffic and sent by new accounts. A hype wave from regulars ("TEAM BLUE LETS GO" ×60) is not punished.
- **Cache.** Content verdicts are cached by raw text with doorkeeper admission: a text is cached the second time it is seen, so the long tail of one-off messages never evicts the hot set.

## Rules

JSON or TypeScript. See [examples/config.json](examples/config.json) and [src/types.ts](src/types.ts).

```json
{ "id": "spam.bait", "kind": "phrase", "severity": "review", "score": 45,
  "forms": ["normalized", "compact"], "patterns": ["free followers"] }
{ "id": "spam.dm", "kind": "regex", "severity": "review",
  "pattern": "\\bdm me for (promo|collab)\\b", "triggers": ["dm me"] }
{ "id": "link.blocked", "kind": "domain", "severity": "block", "domains": ["spam-domain.example"] }
{ "id": "shape.caps", "kind": "shape", "severity": "log", "score": 15, "maxCapsRatio": 0.85 }
```

The shipped abuse terms are **fake placeholders** (`placeholderbadword`, `fakeslurone`, ...). Load your real lists from private config. Don't commit them.

`cast.reload(rules)` compiles a new rule set and swaps it in atomically. An invalid set throws and the old rules stay active.

## Integrations

| platform | how |
|---|---|
| Discord | `attachDiscord(client, cast, { timeoutMs })` ([example](examples/discord-bot.mjs)) |
| Twitch | `attachTwitch(tmiClient, cast, { timeoutSeconds })` ([example](examples/twitch-bot.mjs)) |
| YouTube Live | `pollYouTubeLiveChat(cast, { liveChatId, accessToken })` ([example](examples/youtube-live.mjs)) |
| anything in Node | `cast.check(msg)` / `cast.verdictOf(msg)` (no allocation) / `cast.checkText(name)` for usernames |
| any language | `cast serve --port 8787` → `POST /v1/check`, `POST /v1/batch` |
| shell pipelines | `cast stdin < chat.jsonl` |

The adapters are typed structurally, so castmod doesn't depend on discord.js or tmi.js. Pass your own client in.

One `Cast` instance holds behaviour state for the channels it sees. To scale out, shard by channel (one process per group of channels). One core already handles millions of messages per second, so most deployments never need to.

## Testing without users

There are no users yet, so every claim above is backed by generated data that is the same on every machine.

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
node dist/tools/replay.js chat.jsonl --diff new-rules.json
```

- **`npm test`**: 48 tests covering unit, property (Aho-Corasick vs naive search), fuzz (random Unicode, lone surrogates, NFKD bombs, 100 KB inputs), fast-path equivalence, adapters, and **accuracy gates** that fail the build if quality regresses.
- **`npm run eval`**: [reports/accuracy.md](reports/accuracy.md). A seeded 34k-sample labelled corpus (clean chat, other languages, trap texts, 12 obfuscation styles, spam, scams, blocked links, known-hard evasions), plus a simulated 10-minute stream with normal viewers, hype waves, flooders, repeaters and raids.
- **`npm run bench`**: [reports/bench-latest.md](reports/bench-latest.md). Throughput, p50/p99/p99.9/max latency, GC counts, adversarial inputs, scaling by message length and rule count, memory per user, HTTP end to end, and a cost estimate. Add `--quick` for slow machines or CI.
- **`replay`**: real chat logs (JSONL, raw Twitch IRC, or plain text; labels optional) produce a report with verdict shares, top reasons and examples, and precision/recall when labelled. `--diff` lists every message whose verdict a rule change would flip.

Current accuracy on the synthetic corpus:
- **Clean chat:** 0 false positives, and 0 false blocks overall.
- **Obfuscated hard terms:** 100% caught across all 12 obfuscation styles.
- **Behaviour simulation:**
  - Normal viewers and hype waves: 0% flagged.
  - Flooders: 90% flagged.
  - Repeaters: 70% flagged (the theoretical max with `userMax` 3).
  - Raids: 75% flagged (the first wave of copies always looks normal).

**Caveat:** the corpus targets the same placeholder terms the rules use, so the content numbers mainly prove the matching works and don't regress. They are not a real-world accuracy figure. The *trap* and *hard* categories are the honest part:
- **Contextual mentions** like "never send btc to strangers" get flagged.
- **Known-hard evasions** are missed, and no deterministic engine catches them: terms embedded mid-word, reversed text, phonetic spelling, regional-indicator letters.

Replay real logs to get real numbers.

## Layout

```
src/        engine (normalize, aho, behavior, domains, engine), adapters/, http, cli
tools/      corpus generator, stream simulator, eval, replay
bench/      performance suite
test/       node:test suites (compiled with tsc, run from dist/)
reports/    latest bench + accuracy reports, bench history
```

## Not built yet (by design)

- Fuzzy matching and an ML fallback. The docs call for deterministic rules, tests and benchmarks first, so these come later.
- Hot-reload from a file watcher. `reload()` exists; wiring it to a watcher is a few lines.
- A dashboard. The docs say CLI, API and core engine come first.
