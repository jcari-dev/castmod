# castmod API reference

**What you'll get:** every public export of `castmod`, with its type, a short example and its determinism properties. This is a reference page (Diátaxis): look things up here. To learn the library start to finish, use the [tutorial](GETTING_STARTED.md) instead; for the reasons behind the design, see [RATIONALE.md](RATIONALE.md).

<!-- snippet-prelude: import { Cast, Tier0, defaultRules, presets, describeFeatures, type AiModerator } from "castmod"; import { attachDiscord } from "castmod/adapters/discord"; const cast = new Cast(); const rules = defaultRules; const msg = { text: "hello chat", userId: "u1", channelId: "c1", timestamp: 1767225600000 }; const queue: unknown[] = []; const modQueue: unknown[] = []; const client = { on() {} }; const myModel = (_t: string) => 0; -->

The examples are run by `test/docs-snippets.test.ts` with this setup:

```ts signature
import { Cast, Tier0, defaultRules, presets, describeFeatures } from "castmod";
import { attachDiscord } from "castmod/adapters/discord";
const cast = new Cast();                     // defaultRules, standard preset
const rules = defaultRules;
const msg = { text: "hello chat", userId: "u1", channelId: "c1", timestamp: 1767225600000 };
// plus stand-ins: queue, modQueue, client, myModel
```

`ts signature` blocks are type declarations. The examples under them are runnable.

`test/docs-api.test.ts` checks this page against the code:
- Every export of `src/index.ts` and of each subpath in `package.json` `exports` must have a heading or table row here.
- Every public member of `Cast`, `Tier0` and `CastClient` must be documented.
- Every `###` heading must name something that really exists.

So this page can't silently drift. New to castmod? Start with [GETTING_STARTED.md](GETTING_STARTED.md).

**Determinism in one paragraph.** A `Cast` is a pure function of three things:
- its config (summarised by `cast.fingerprint`)
- the sequence of messages it has seen
- their timestamps

Pass `timestamp` on every message, or inject `clock`, and the same input gives the same output on every run (checked on Node 22 and the browser bundle). The cache never changes a result. Behaviour state (rate, repeat, raid, channel script profile) is the only memory, and it depends only on the messages and their timestamps. Things that are *not* deterministic are called out below: the AI half of `Tier0`, network calls, and wall-clock defaults.

Contents:
- [Core](#core): `Cast`, `createCast`, `defaultRules`, `presets`, `ConfigError`
- [Types](#types): messages, results, rules, config
- [AI cascade](#ai-cascade): `Tier0`, `openAiModerator`, `perspectiveModerator`
- [Servers and wire format](#servers-and-wire-format): `createHttpServer`, `createStreamServer`, `CastClient`, `encodeTsv`, `parseTsv`, sharding
- [Platform adapters](#platform-adapters): `castmod/adapters/discord`, `/twitch`, `/youtube`, and `castmod/web` for browsers
- [Feature bits](#feature-bits): `FEAT_*`, `FEATURE_NAMES`, `describeFeatures`
- [Rule packs and policy](#rule-packs-and-policy): `composePacks`, `PolicyEngine`, `ageTiers`, labels, private lists
- [Low-level building blocks](#low-level-building-blocks): `Normalizer`, `AhoCorasick`, `CompiledRegex`, `RegexSyntaxError`

---

## Core

### `Cast`

```ts signature
class Cast {
  constructor(config?: Partial<CastConfig>);   // every field optional; rules default to defaultRules
}
```

The engine. Build one per process (or per shard) and reuse it: construction compiles the rules (Aho-Corasick automata, regexes, domain table), which takes milliseconds, while a check takes microseconds.

```ts
const zeroConfig = new Cast();                                    // placeholder rules, standard preset
const custom = new Cast({ ...presets.tiny, rules: defaultRules }); // your rules, small-memory preset
zeroConfig.check({ text: "p l a c e h o l d e r b a d w o r d" }); // { verdict: "block" ... }
custom.check({ text: "hello chat" }); // { verdict: "allow" ... }
```

- Without `rules`, castmod uses `defaultRules`, whose abuse terms are **placeholders**. Pass your own lists for real moderation.
- Throws `ConfigError` on an invalid config. The message names the rule and field.
- Single-threaded: don't share one instance across worker threads. To use more cores, run shards (`castmod serve --shards N`).
- Memory is bounded by `maxTrackedKeys` (at most 237 bytes per tracked user, measured) and `cacheSize`.

#### `cast.check(msg)`

```ts signature
check(msg: ChatMessage): CheckResult
```

Moderates one message and updates behaviour state (rate, repeat, raid, channel profile).

```ts
cast.check({ text: "FR33 f.o.l.l.o.w.e.r.s", userId: "u1", channelId: "c1", timestamp: 1767225600000 });
// { verdict: "escalate", score: 45, reasons: ["spam.engagement_bait"], features: 1538 }
```

- `verdict`: what to do. `allow` means nothing; `block` means delete or hide it; `escalate` means hand it to your AI tier or a human.
- `reasons`: rule and signal ids. Two things to know:
  - An `allow` can still carry `log`-severity reasons (e.g. `shape.caps` on "NOOOOO"), so decide on `verdict`, not on whether `reasons` is empty.
  - An applied allow override shows as `allowRule>suppressedRule` (e.g. `ok.game_term>abuse.soft`).
- **Determinism:** deterministic given the config, the message sequence and timestamps. Without `timestamp`, `clock` (default `Date.now`) is used for behaviour state only; content verdicts never depend on time.

#### `cast.verdictOf(msg)`

```ts signature
verdictOf(msg: ChatMessage): Verdict
```

The same decision as `check`, but it allocates nothing: no result object, no reasons array. The score and features of the last call are in `cast.lastScore` and `cast.lastFeatures`. Use it on the hottest paths; on the production mix it measured within a few percent of `check` (most messages there hit the cache).

```ts
if (cast.verdictOf(msg) !== "allow") queue.push({ msg, score: cast.lastScore });
```

**Determinism:** identical to `check`. `check` and `verdictOf` can be mixed on one engine.

#### `cast.lastScore`

```ts signature
lastScore: number
```

Score of the most recent `check` or `verdictOf`. Overwritten by the next call.

#### `cast.lastFeatures`

```ts signature
lastFeatures: number
```

Feature bitmask of the most recent call (see [Feature bits](#feature-bits)).

#### `cast.checkBatch(msgs)`

```ts signature
checkBatch(msgs: ChatMessage[]): CheckResult[]
```

`check` over an array, in order. It's exactly equivalent to a loop, so order matters for behaviour state.

#### `cast.mask(text, opts?)`

```ts signature
mask(text: string, opts?: MaskOptions): string
```

Returns the text with every match of a phrase or regex rule replaced, for when you'd rather show a message with the words hidden than remove it. Disguised spellings (`f.r.e.e`, fullwidth, zero-width characters) are masked where they sit in the original text, and nothing outside a match changes. It's pure: no cache, no behaviour state.

```ts
cast.mask("you are a placeholderbadword"); // "you are a ******************"
cast.mask("f.r.e.e f.o.l.l.o.w.e.r.s here"); // "******* ***************** here"
```

- **What's masked:** only words. Shape rules, links and behaviour signals never mask anything.
- **Allow rules:** an allow rule that matches cancels the rules it names, as in `check()`.
- **Inside a match:** spaces stay, and invisible characters and accent marks are removed.
- **Bad options:** they throw `ConfigError`, naming the option and the value.
- **Per channel:** `PolicyEngine` has `mask(msg, opts?, ctx?)`, which uses the rules of the message's channel.

More: [RULES.md](RULES.md) §8.

#### `cast.checkText(text)`

```ts signature
checkText(text: string): CheckResult
```

Content-only check for text that isn't a chat line: usernames, stream titles, bios. It touches no behaviour state, so it is a pure function of the config and the text.

```ts
cast.checkText("free-nitro.example").verdict; // "block"
```

#### `cast.explain(msg, opts?)`

```ts signature
explain(msg: ChatMessage, opts?: { observe?: boolean }): ExplainResult
```

Everything the engine did for one message:
- each step of the cost ladder (ran or skipped, and why)
- every match, including those a word-boundary check rejected
- the normalized and compact surfaces
- how the verdict was resolved
- the fingerprint

```ts
const e = cast.explain({ text: "FR33 f.o.l.l.o.w.e.r.s" });
e.surfaces;  // { normalized: "fr33 f o l l o w e r s", compact: "frefolowers" }
e.matches;   // [{ rule: "spam.engagement_bait", stage: "compact", accepted: true, ... }]
e.decision;  // how floors and thresholds produced "escalate"
```

- **Determinism:** side-effect free by default. It never reads or fills the cache and doesn't update behaviour state, so calling it doesn't change later verdicts.
- `{ observe: true }` records the message like `check` would and reports its behaviour signals.
- Also available as `castmod explain <text>` and `POST /v1/explain`.

#### `cast.surface(text)`

```ts signature
surface(text: string): string
```

castmod's normalized form of a text: lowercased, lookalikes folded, invisibles removed, single spaces. `Tier0` uses it as the dedupe key, so "FREE  ｆollowers" and "free followers" share one AI answer. Pure.

#### `cast.noteRaid(channelId, timestamp?, graceMs?)`

```ts signature
noteRaid(channelId: string, timestamp?: number, graceMs = 60_000): void
```

Tells castmod that the platform announced a friendly raid or host. Raid signals in that channel are suppressed for `graceMs`, so the incoming viewers saying hello together aren't flagged. The Twitch adapters call it for you.

**Determinism:** stateful. Replays must include the raid events at the same timestamps.

#### `cast.reload(rules)`

```ts signature
reload(rules: Rule[]): void
```

Atomically swaps in a new rule set. If the new set is invalid it throws `ConfigError` and the old rules stay active. The content cache is cleared, `fingerprint` changes, and behaviour state is kept. `castmod serve --watch` calls this when the config file changes.

#### `cast.fingerprint`

```ts signature
fingerprint: string  // e.g. "castmod-0.2.0/unicode-16.0-55dac82d/b720bc8ece5776f3" (defaultRules)
```

Identifies everything that can change a verdict:
- the package version
- the Unicode table digest
- the canonical semantic config (rules, thresholds, behaviour settings)

Cache and tracking sizes that never change a result aren't included. Same fingerprint + same message sequence = same outputs. Log it with your decisions, and put it in replay headers. `GET /healthz` returns it.

#### `cast.stats`

```ts signature
readonly stats: { checks: number; cacheHits: number; contentScans: number }
```

Counters for metrics (`GET /metrics` exports them). They are never part of a result, so they can't affect determinism.

#### `cast.behavior`

```ts signature
readonly behavior: Behavior | null
```

The behaviour tracker, or `null` when rate, repeat and unusual-script checks are all off. Exposed for metrics (`trackedUsers`, `trackedChannels`). Treat everything else on it as internal.

### `createCast`

```ts signature
function createCast(config?: Partial<CastConfig>): Cast
```

`new Cast(config)` as a function, for code styles that prefer factories. `createCast()` with no argument gives a working engine with the placeholder `defaultRules`.

### `defaultRules`

```ts signature
const defaultRules: Rule[]
```

A starter rule set:
- **Abuse:** placeholder terms (`placeholderbadword`, `fakeslurone`, `fakeinsult`...). Swap in your own lists from private config, and never commit real slur lists.
- **Spam and scams:** engagement bait, crypto scams, "DM me for promo".
- **Links:** trusted domains, shorteners, blocked domains.
- **Shapes:** character flood, caps, wall of text.

How to write real rules: [RULES.md](RULES.md) and [POLICY.md](POLICY.md).

### `presets`

```ts signature
const presets: { tiny: Preset; standard: Preset; heavy: Preset }  // Preset = Omit<CastConfig, "rules">
```

Data-only sizing presets. Spread one into your config:

```ts
new Cast({ ...presets.tiny, rules });
```

| preset | for | settings |
|---|---|---|
| `tiny` | Raspberry Pi, 128 MB containers | cache 1,024, 10k tracked keys, 1,000-char inputs, 8 MB automaton budget |
| `standard` | the defaults | |
| `heavy` | big servers, huge rule sets | cache 65,536, 1M tracked keys, 256 MB automaton budget |

**Determinism:** presets trade memory for headroom, not accuracy. Verdicts are identical except where a bound is reached: input length, or tracked-key eviction (which is why `maxTrackedKeys` is in the fingerprint).

### `ConfigError`

```ts signature
class ConfigError extends Error  // name "ConfigError", message "castmod config: rule \"x\": ..."
```

Thrown by `new Cast`, `createCast` and `reload` for any invalid config, naming the rule and field. Invalid configs fail loudly at load, never silently at check time.

---

## Types

All types are exported as types only (`import type { ... } from "castmod"`).

### `Verdict`

```ts signature
type Verdict = "allow" | "escalate" | "block";
```

- `allow`: confidently clean; no AI call.
- `block`: a deterministic rule fired; no AI call.
- `escalate`: risky but ambiguous; hand it to the AI tier. See [SCOPE.md](SCOPE.md).

### `Severity`

```ts signature
type Severity = "log" | "allow" | "escalate" | "block";
```

What a rule recommends when it fires:
- `log`: adds score and a reason only.
- `allow`: an explicit override that suppresses the rules it names in `overrides`.

### `Form`

```ts signature
type Form = "normalized" | "compact";
```

Which text surface a phrase rule is matched on:
- `normalized`: words separated by single spaces.
- `compact`: separators removed, leet folded, runs collapsed. It catches "f r 3 3  f.o.l.l.o.w.e.r.s".

### `ChatMessage`

```ts signature
interface ChatMessage {
  text: string;
  userId?: string;      // behaviour checks are per user (or per channel+user, see userScope)
  channelId?: string;   // raid + script-profile checks are per channel
  messageId?: string;   // echoed back in the result
  timestamp?: number;   // epoch ms; pass it for deterministic replays
  trusted?: boolean;    // mods / VIPs: skip behaviour checks and link penalties
  newUser?: boolean;    // platform hint (Twitch first-msg): counts toward raid scoring
}
```

Ids longer than 128 characters are truncated for state keys.

### `CheckResult`

```ts signature
interface CheckResult {
  verdict: Verdict;
  score: number;
  reasons: string[];   // rule / signal ids that contributed
  features: number;    // bitmask, see describeFeatures()
  messageId?: string;
}
```

### `MaskOptions`

```ts signature
interface MaskOptions {
  char?: string;      // default "*": exactly one visible character
  keep?: MaskKeep;    // default "none"
  rules?: string[];   // default: every escalate or block rule; exact ids or "prefix.*"
}
```

### `MaskKeep`

```ts signature
type MaskKeep = "none" | "first" | "first-last";   // keep the first letter (words of 2+), or first and last (3+)
```

### `ExplainResult`

```ts signature
interface ExplainResult extends CheckResult {
  featureNames: string[];
  route: "ascii-bytes" | "unicode-fold" | "empty";
  surfaces: { normalized: string; compact: string };
  matches: ExplainMatch[];
  ladder: LadderStep[];
  decision: string;
  fingerprint: string;
}
```

### `ExplainMatch`

```ts signature
interface ExplainMatch {
  rule: string;
  stage: "normalized" | "compact" | "regex-trigger" | "regex" | "domain" | "shape";
  text?: string;
  span?: [number, number];
  accepted: boolean;   // false = the automaton matched but a boundary check rejected it
  why: string;
}
```

### `LadderStep`

```ts signature
interface LadderStep { level: number; name: string; ran: boolean; why: string }
```

One rung of the cost ladder: did it run, and why or why not.

### `Rule`

```ts signature
type Rule = PhraseRule | RegexRule | DomainRule | ShapeRule;
```

Every rule has:
- `id`
- `severity`
- optional `score`: an integer added to the total
- `overrides`: allow rules only; the rule ids, `prefix.*` or `*` they may suppress. A wildcard never suppresses a block rule.
- `demotes`: log and escalate rules only; the block rules (exact ids) this rule turns into escalate when both fire, for counter-speech and quotation markers. Demotion never allows.

Rules are plain JSON, so they can live in a config file. Writing rules: [RULES.md](RULES.md).

### `PhraseRule`

```ts signature
interface PhraseRule {
  id: string; kind: "phrase"; severity: Severity; score?: number; overrides?: string[]; demotes?: string[];
  patterns: string[];
  forms?: Form[];                         // default ["normalized"]
  wholeWord?: boolean;                    // default true: no Scunthorpe matches
  compactSeverity?: "escalate" | "block"; // severity when only the compact surface matched
  embedded?: "escalate" | "block";        // opt-in: a 6+ unit pattern inside a longer token fires <id>@embedded
  reversed?: "escalate" | "block";        // opt-in: the phrase spelled backwards fires <id>@reversed
}
```

Literal phrases, matched with Aho-Corasick. Cost doesn't grow with the number of phrases: going from 10 to 50,000 phrases cost about 8% more per message ([numbers.html](numbers.html)).

### `RegexRule`

```ts signature
interface RegexRule {
  id: string; kind: "regex"; severity: Severity; score?: number; overrides?: string[]; demotes?: string[];
  pattern: string;
  gate?: "auto" | "always" | "warm" | "digits";  // default "auto"
  minDigits?: number;                     // gate "digits" only: the fewest ASCII digits any match contains
}
```

A regex over the normalized surface, run by castmod's own linear-time engine. It doesn't backtrack, so it can't be hit by ReDoS.

| gate | runs the regex | changes results? |
|---|---|---|
| `auto` | only when a literal it needs appears | no, it's sound by construction. Patterns with no usable literal are rejected. |
| `always` | on every message | no |
| `warm` | only when something else already looks suspicious | yes, opt-in |
| `digits` | only when the normalized surface has at least `minDigits` ASCII digits | no, if every match contains `minDigits` digits: that is the rule author's claim, so test it |

### `DomainRule`

```ts signature
interface DomainRule {
  id: string; kind: "domain"; severity: Severity; score?: number; overrides?: string[]; demotes?: string[];
  domains: string[];   // suffix match: "example.com" covers "a.example.com"
}
```

Links are found by a linear scanner that folds lookalike characters, so `ｆｒｅｅ-ｎｉｔｒｏ.example` matches `free-nitro.example`. A link to a domain no rule mentions adds `unknownLinkScore`, which defaults to the escalate threshold, so an unknown link from an untrusted sender escalates. The domain of an email address is not a link, unless the `@` sits inside a URL (`https://twitch.tv@evil.example`). `blockLinks: true` blocks every message with a link from an untrusted sender, trusted domains included (reason `link.any`).

### `ShapeRule`

```ts signature
interface ShapeRule {
  id: string; kind: "shape"; severity: Severity; score?: number; overrides?: string[]; demotes?: string[];
  maxRepeatedRun?: number;   // one character repeated more than this
  maxCapsRatio?: number;     // uppercase / letters above this (at >= 12 letters)
  maxLength?: number;        // UTF-16 units
  maxPhraseRepeats?: number; // more than this many whole repetitions of one 3+ unit phrase (40+ unit surface)
}
```

### `CastConfig`

```ts signature
interface CastConfig {
  rules: Rule[];
  thresholds?: { escalate: number; block: number };  // default 30 / 80
  unknownLinkScore?: number;                          // default: the escalate threshold
  blockLinks?: boolean;                               // default false: block every link from untrusted senders
  rate?: RateConfig | false;
  repeat?: RepeatConfig | false;
  anomaly?: AnomalyConfig;
  cacheSize?: number;            // default 16384; 0 disables
  maxInputLength?: number;       // default 4096
  overlong?: "escalate" | "scan-prefix";  // default "escalate"
  maxAutomatonBytes?: number;    // default 64 MB
  userScope?: "global" | "channel";       // "channel" when sharding
  maxTrackedKeys?: number;       // default 100_000
  clock?: () => number;          // default Date.now
}
```

Everything except `cacheSize` and `clock` is part of the fingerprint. Use `userScope: "channel"` with `castmod serve --shards N`, so N shards give exactly the same verdicts as one engine.

### `RateConfig`

```ts signature
interface RateConfig {
  burst: number; perSecond: number; score: number;
  cooldownMs?: number;              // default 10_000
  action?: "block" | "escalate";    // default "block": a throttle, not a judgement
}
```

Per-user token bucket. Default: `{ burst: 8, perSecond: 1, score: 40, cooldownMs: 10_000 }`. Pass `rate: false` to disable it.

### `RepeatConfig`

```ts signature
interface RepeatConfig {
  userMax: number; channelMax: number; windowMs: number; score: number;
  raidShare?: number;        // default 0.05
  newUserMessages?: number;  // default 3: raid scoring only for accounts this new
  raidScore?: number;        // default 40
  minLen?: number;           // default 6
  action?: "block" | "escalate";  // for a user's own repeats; raids always escalate
}
```

Per-user duplicate filter, plus channel-wide raid and copypasta detection. Default: `{ userMax: 3, channelMax: 20, raidShare: 0.05, newUserMessages: 3, windowMs: 30_000, score: 45, raidScore: 40 }`.

### `AnomalyConfig`

```ts signature
interface AnomalyConfig {
  mixedScript?: AnomalyAction;    // "frее" with a Cyrillic е
  styled?: AnomalyAction;         // 𝐟𝐫𝐞𝐞, ｆｒｅｅ, 🅵🆁🅴🅴
  zalgo?: AnomalyAction;          // stacked combining marks
  unusualScript?: AnomalyAction;  // a script rare in this channel (needs channelId)
  unusualShare?: number;          // default 0.02
  minForeignLetters?: number;     // default 3
}
```

"Weird shape" signals can escalate, but never block. How castmod treats disguised text: [EVASION.md](EVASION.md).

### `AnomalyAction`

```ts signature
type AnomalyAction = "escalate" | "log" | "off";  // default "escalate"
```

---

## AI cascade

### `Tier0`

```ts signature
class Tier0 {
  constructor(cast: Cast, opts: Tier0Options);
}
```

castmod in front of any AI moderator:
- `allow` and `block` are answered synchronously by castmod.
- Only `escalate` reaches the AI.

```ts
import { openAiModerator } from "castmod";
const tier0 = new Tier0(cast, {
  ai: openAiModerator({ apiKey: process.env.OPENAI_API_KEY! }),
  budgetPerMinute: 60,
});
await tier0.moderate({ text: "never send btc to strangers", channelId: "c1", timestamp: Date.now() }); // { verdict: "allow", decidedBy: "ai", castVerdict: "escalate", reasons: ["scam.crypto_phrase", "ai.allow"], ... }
```

Cost controls:
- **Micro-batching:** up to `batchSize` escalations per AI call, waiting at most `batchWaitMs`.
- **Dedupe:** answers are cached by `cast.surface(text)`, and identical in-flight requests share one call, so a spam wave costs one call.
- **Per-channel budget:** a token bucket that refills on message time.
- **Fallbacks:** `overBudget` and `onError` both default to `"escalate"`, which means unresolved: leave it to a human. They never silently allow.

**Determinism:** castmod's half is deterministic, and so are the budget and dedupe decisions given timestamps. The AI's answers are not; that's why they sit behind castmod.

Runnable version: [examples/ai-cascade.mjs](../examples/ai-cascade.mjs).

#### `tier0.moderate(msg)`

```ts signature
moderate(msg: ChatMessage): Promise<Tier0Result>
```

Checks one message with castmod, and asks the AI only when castmod escalates.

#### `tier0.health`

```ts signature
readonly health: { timeouts; queueFull; circuitRejected; circuitOpens; circuit: "closed" | "open" | "half-open"; queued; inFlightCalls }
```

Resilience state: AI call timeouts, a bounded queue and a circuit breaker. When the circuit is open, escalations take the `onError` fallback without calling the AI. `tier0Metrics(tier0)` exports these counters. Details: [RESILIENCE.md](RESILIENCE.md).

#### `tier0.flush()`

```ts signature
flush(): void
```

Sends any queued escalations now, without waiting for the batch timer. Call it on shutdown.

#### `tier0.stats`

```ts signature
readonly stats: { messages; decidedByCast; sentToAi; aiCalls; aiDeduped; overBudget; aiErrors }
```

What the cascade saved. `decidedByCast / messages` is the share decided without AI.

### `Tier0Options`

```ts signature
interface Tier0Options {
  ai: AiModerator;
  batchSize?: number;        // default 32
  batchWaitMs?: number;      // default 20
  dedupeSize?: number;       // default 10_000; 0 disables
  budgetPerMinute?: number;  // default 60, per channel
  overBudget?: "escalate" | "allow" | "block";  // default "escalate"
  onError?: "escalate" | "allow" | "block";     // default "escalate"; also used on timeout, circuit open, queue full
  timeoutMs?: number;        // default 5000, per AI call
  maxConcurrent?: number;    // default 4 AI calls in flight
  maxQueue?: number;         // default 1000 escalations waiting for a call slot
  failureThreshold?: number; // default 5 consecutive failures open the circuit; 0 disables the breaker
  cooldownMs?: number;       // default 10000: an open circuit fails fast, then tries one probe call
  now?: () => number;        // clock for the circuit breaker's cooldown; default Date.now (inject one in tests)
}
```

### `Tier0Result`

```ts signature
interface Tier0Result extends CheckResult {
  decidedBy: "cast" | "ai" | "ai-cached" | "over-budget" | "ai-error" | "ai-unavailable";
  castVerdict: Verdict;   // castmod's own verdict before the AI
  aiReason?: string;
}
```

### `AiModerator`

```ts signature
type AiModerator = (batch: AiRequest[]) => Promise<AiDecision[]>;
```

Any async function that returns one decision per request, in order. Two ready-made moderators ship (`openAiModerator` and `perspectiveModerator`, below), but none is required: a local model, a hosted LLM or a human queue all fit:

```ts
const ai: AiModerator = async (batch) => batch.map((r) => ({ verdict: myModel(r.text) > 0.9 ? "block" : "allow" }));
```

### `AiRequest`

```ts signature
interface AiRequest { text: string; normalized: string; reasons: string[] }
```

What the AI sees: the raw text, castmod's normalized surface, and why castmod escalated. Useful context for a prompt.

### `AiDecision`

```ts signature
interface AiDecision { verdict: "allow" | "block"; reason?: string }
```

### `openAiModerator`

```ts signature
function openAiModerator(opts: { apiKey: string; model?: string; endpoint?: string }): AiModerator
```

The OpenAI moderation endpoint (`omni-moderation-latest`), with one batched request per call:
- `flagged` → `block`, otherwise `allow`
- the flagged categories become the `reason`

Uses global `fetch`. It's tested against the documented response shape, not the live API (this repo has no key), so check OpenAI's current docs.

### `perspectiveModerator`

```ts signature
function perspectiveModerator(opts: { apiKey: string; threshold?: number }): AiModerator
```

Google Perspective API, one request per message (it has no batch endpoint). Messages with TOXICITY ≥ `threshold` (default 0.85) are blocked. Sent with `doNotStore: true`.

---

## Servers and wire format

### `createHttpServer`

```ts signature
function createHttpServer(cast: Cast, opts?: HttpOptions): CastHttpServer // an http.Server with drain(graceMs)
```

The language-agnostic API, also available as `castmod serve` and from the `castmod/http` subpath. You call `.listen()` yourself.

| endpoint | body | returns |
|---|---|---|
| `POST /v1/check` | `{"text", "user_id"?, "channel_id"?, "message_id"?, "timestamp"?, "trusted"?, "new_user"?}` (camelCase accepted) | a `CheckResult` |
| `POST /v1/batch` | `{"messages": [...]}`, up to 10,000 | `{"results": [...]}` in order |
| `POST /v1/tsv` | length-prefixed TSV (see `encodeTsv`) | one verdict byte per message, then details for non-allow |
| `POST /v1/explain` | same as `/v1/check` | an `ExplainResult` (side-effect free) |
| `POST /v1/raid` | `{"channel_id", "timestamp"?, "grace_ms"?}`; needs `Authorization: Bearer <token>` if a token is set | `{"ok": true}` |
| `GET /healthz` | | `{"ok": true, "fingerprint"}` |
| `GET /metrics` | | Prometheus text |

- **Hardening:** 1 MB body cap (413), request and header timeouts, connection cap, constant-time token compare.
- **Determinism:** responses have no wall-clock fields; add `?timing=1` to get `latency_us`. The JSON is byte-identical to `JSON.stringify` of the result.

Embedding it: [examples/http-sidecar.mjs](../examples/http-sidecar.mjs). Running it in production: [OPERATIONS.md](OPERATIONS.md).

#### `HttpOptions`

```ts signature
interface HttpOptions {
  token?: string;               // required for /v1/raid when set
  maxConnections?: number;      // default 256
  maxConnectionsPerIp?: number; // default off
  headersTimeoutMs?: number;    // default 5000
  requestTimeoutMs?: number;    // default 10000
  admission?: AdmissionOptions; // load shedding: maxInFlight, lagTargetMs, queueTargetMs, maxHeapRatio
  log?: Logger;
  registry?: Registry;          // Prometheus metrics
}
```

Exported from `castmod/http`.

### `createStreamServer`

```ts signature
function createStreamServer(cast: Cast, opts?: StreamOptions): CastStreamServer // a net.Server with drain(graceMs); options: token, maxConnections, partialMs, idleMs, log, registry
```

A persistent connection (TCP, Unix socket or Windows named pipe) for a firehose. It speaks NDJSON by default: one JSON object per line in, exactly one result line out, in order. Control lines:
- `{"op":"raid","channel_id":...}`
- `{"op":"ping"}`
- `{"op":"auth","token":...}`

Send `cast1 tsv` as the first line to switch to the TSV framing.

It has backpressure, a 64 KiB line cap and idle timeouts. CLI: `castmod serve --stream-port N` or `--socket PATH`.

### `CastClient`

```ts signature
class CastClient {
  constructor(o?: { host?: string; port?: number; shards?: number; timeoutMs?: number });
}
```

A Node client for `castmod serve` (one process or `--shards N`):
- It speaks TSV, and routes each message to the shard that owns its channel (`shardFor`).
- It sends to all shards in parallel and returns results in the original order.
- If a shard is down, its messages come back as `escalate` with reason `shard.unavailable`, never `allow`.

#### `client.stats`

```ts signature
readonly stats: { requests; failures; overloaded; shortCircuited }
```

Counts requests, failures, shed answers (the server said it was overloaded) and messages answered without contacting a shard during a cooldown.

#### `client.check(messages)`

```ts signature
check(messages: ChatMessage[]): Promise<{ verdict: Verdict; score: number; reasons: string[] }[]>
```

Results don't include `features`.

### `encodeTsv`

```ts signature
function encodeTsv(messages: ChatMessage[], baseMs?: number): Buffer
```

The reference encoder for the `/v1/tsv` request body:
- a header line: `baseMs` or `-`
- one record per message: `flags \t user \t channel \t dt \t byteLen \t text\n`, where flags is `t` for trusted and `n` for new user

The text is never escaped, so it arrives exactly as sent. Port it to other languages in about 15 lines.

### `parseTsv`

```ts signature
function parseTsv(buf: Buffer): { messages: ChatMessage[] }
```

The server-side parser. It validates the whole body before anything is moderated, so a malformed request never half-applies behaviour state. It throws on bad input.

### `shardFor`

```ts signature
function shardFor(channelId: string | undefined, shards: number): number
```

The shard that owns a channel: `jumpHash(fnv1a64(channelId), shards)`, or 0 for no channel. Use it to route from other languages exactly like `CastClient` does.

### `jumpHash`

```ts signature
function jumpHash(key: bigint, n: number): number
```

Jump consistent hash (Lamping & Veach): a bucket in `[0, n)`. Growing from n to n+1 shards moves only 1/(n+1) of the channels. Pure.

### `fnv1a64`

```ts signature
function fnv1a64(s: string): bigint
```

FNV-1a 64-bit hash over UTF-16 code units. Stable across platforms. Pure.

---

## Platform adapters

The adapters are typed structurally: they describe only the fields they read, so castmod doesn't depend on discord.js, tmi.js or Google's SDK. Full walkthroughs are in [INTEGRATIONS.md](INTEGRATIONS.md).

### `castmod/adapters/discord`

#### `attachDiscord`

```ts signature
function attachDiscord(client: DiscordClientLike, cast: Cast, opts?: DiscordOptions): void
```

Hooks `messageCreate`:
- Skips bots and empty content.
- Calls `onFlag` for every non-allow message.
- On block, deletes the message (`deleteBlocked`, default true) and times the author out if `timeoutMs` is set.
- Uses `createdTimestamp`, so replays are deterministic.

With `checkEdits: true` it also hooks `messageUpdate` and checks the new text and its links, with the same actions. An edit isn't counted as another message, so rate, repeat and raid checks never see it. Updates that leave the text alone (a link preview, a pin) are skipped. Off by default.

```ts
attachDiscord(client, cast, { timeoutMs: 60_000, onFlag: (r, m) => modQueue.push({ r, m }) });
```

#### `DiscordOptions`

```ts signature
interface DiscordOptions {
  isTrusted?(m: DiscordMessageLike): boolean;
  onFlag?(result: CheckResult, m: DiscordMessageLike): void;
  deleteBlocked?: boolean;   // default true
  timeoutMs?: number;        // default off
  checkEdits?: boolean;      // default false: check a message again when its text is edited
}
```

#### `DiscordMessageLike`

The fields of a discord.js v14 `Message` that the adapter reads: `id`, `content`, `channelId`, `createdTimestamp`, `author { id, bot }`, `member.timeout()`, `delete()`.

#### `DiscordClientLike`

```ts signature
interface DiscordClientLike { on(event: "messageCreate", listener: (m: DiscordMessageLike) => void): unknown }
```

### `castmod/adapters/twitch`

All three entry points use the same channel id, `#<login>`, so you can mix them and replays line up.

#### `attachTwitch`

```ts signature
function attachTwitch(client: TwitchClientLike, cast: Cast, opts?: TwitchOptions): void
```

For a tmi.js client:
- **Trust:** moderators, VIPs and the broadcaster are trusted by default.
- **Raids:** a `raided` event calls `noteRaid`.
- **New chatters:** `first-msg` becomes `newUser`.
- **On block:** deletes the message (`deleteBlocked`, default true) and times the user out if `timeoutSeconds` is set.
- **Determinism:** `tmi-sent-ts` is the timestamp.

#### `TwitchOptions`

```ts signature
interface TwitchOptions {
  isTrusted?(tags: TwitchTags): boolean;
  onFlag?(result: CheckResult, channel: string, tags: TwitchTags, message: string): void;
  deleteBlocked?: boolean;    // default true; the bot must be a moderator
  timeoutSeconds?: number;    // default off
}
```

#### `TwitchTags`

The tmi.js `ChatUserstate` fields the adapter reads: `id`, `user-id`, `username`, `mod`, `subscriber`, `badges`, `tmi-sent-ts`, `first-msg`.

#### `TwitchClientLike`

The tmi.js `Client` subset the adapter uses: `on("message")`, `on("raided")`, and optionally `deleteMessage()` and `timeout()`.

#### `parseTwitchIrcLine`

```ts signature
function parseTwitchIrcLine(line: string): TwitchIrcEvent | null
```

Parses one raw IRC line (IRCv3 tags unescaped, `/me` ACTION unwrapped). It returns:
- a `"message"` event for PRIVMSG
- a `"raid"` event for USERNOTICE `msg-id=raid`
- `null` for everything else (PING, JOIN, ROOMSTATE, other notices)

Pure.

#### `TwitchIrcEvent`

```ts signature
interface TwitchIrcEvent { kind: "message" | "raid"; channel: string; tags: Record<string, string>; login?: string; text?: string }
```

#### `handleTwitchIrcLine`

```ts signature
function handleTwitchIrcLine(cast: Cast, line: string, isTrusted?: (tags) => boolean):
  { event: TwitchIrcEvent; message?: ChatMessage; result?: CheckResult } | null
```

Parses one raw line, checks chat messages and calls `noteRaid` for raids. Acting on the result is up to you: Twitch removed IRC `/delete`, so deleting goes through Helix (see [examples/twitch-irc.mjs](../examples/twitch-irc.mjs)).

#### `twitchIrcToMessage`

```ts signature
function twitchIrcToMessage(ev: TwitchIrcEvent, isTrusted?: (tags) => boolean): ChatMessage
```

Maps a PRIVMSG event to a `ChatMessage`:
- `user-id` → `userId`
- `tmi-sent-ts` → `timestamp`
- `first-msg=1` → `newUser`

#### `twitchIrcTrusted`

```ts signature
function twitchIrcTrusted(tags: Record<string, string>): boolean
```

The default trust rule for raw tags: `mod=1`, or a broadcaster, moderator or VIP badge.

#### `handleEventSub`

```ts signature
function handleEventSub(cast: Cast, body: EventSubBody, opts?: { timestamp?: string | number; isTrusted? }):
  { kind: "message"; message; result; event } | { kind: "raid"; channelId } | null
```

Accepts either transport's body: a webhook `{subscription, event}` or a WebSocket frame `{metadata, payload}`.
- `channel.chat.message` is checked.
- `channel.raid` calls `noteRaid` on the raided channel.
- Anything else returns `null`: welcome, keepalive and other subscription types.

The event has no timestamp of its own. For webhooks, pass the `Twitch-Eventsub-Message-Timestamp` header; WebSocket frames carry it already.

Verifying webhook signatures is your job; [examples/twitch-eventsub.mjs](../examples/twitch-eventsub.mjs) shows how.

#### `eventSubToMessage`

```ts signature
function eventSubToMessage(ev: EventSubChatMessageEvent, timestamp?: string | number, isTrusted?): ChatMessage
```

#### `eventSubTrusted`

```ts signature
function eventSubTrusted(ev: EventSubChatMessageEvent): boolean
```

Trusts broadcaster, moderator and VIP badges.

#### `EventSubBody`

The union of the webhook body and the WebSocket frame shapes.

#### `EventSubChatMessageEvent`

The fields of a `channel.chat.message` event that castmod reads:
- `broadcaster_user_id`, `broadcaster_user_login`
- `chatter_user_id`, `chatter_user_login`
- `message_id`, `message.text`, `message_type`, `badges`

#### `EventSubRaidEvent`

The `channel.raid` event fields: `to_broadcaster_user_login`, `from_broadcaster_user_login`, `viewers`.

### `castmod/adapters/youtube`

#### `pollYouTubeLiveChat`

```ts signature
function pollYouTubeLiveChat(cast: Cast, opts: YouTubePollOptions): Promise<void>
```

Polls `liveChatMessages.list` until `signal` aborts:
- follows `nextPageToken`
- honours `pollingIntervalMillis`, waiting at least 1 s between polls
- calls `onFlag` for every flagged message
- deletes blocked ones unless `deleteBlocked: false`

It throws on an HTTP error, for example when the chat has ended. `fetch` and `sleep` are injectable.

#### `YouTubePollOptions`

```ts signature
interface YouTubePollOptions {
  liveChatId: string;
  accessToken: string;       // youtube.force-ssl scope to delete
  onFlag?(result: CheckResult, item: YouTubeChatItem): void;
  deleteBlocked?: boolean;   // default true
  signal?: AbortSignal;
  fetch?: typeof fetch;      // default global fetch
  sleep?(ms: number): Promise<void>;
}
```

#### `moderateYouTubeItems`

```ts signature
function moderateYouTubeItems(cast: Cast, items: YouTubeChatItem[]): { item: YouTubeChatItem; result: CheckResult }[]
```

Checks one page of items and returns only the flagged ones. It makes no network calls.
- Only `textMessageEvent` items are checked.
- Moderators and the owner are trusted.
- `publishedAt` is the timestamp.

Use it if you fetch pages yourself, or with the newer streaming endpoint.

#### `YouTubeChatItem`

The `liveChatMessage` fields castmod reads:
- `id`
- `snippet`: `type`, `liveChatId`, `publishedAt`, `displayMessage`, `textMessageDetails`
- `authorDetails`: `channelId`, `isChatModerator`, `isChatOwner`, `isChatSponsor`

---

### `castmod/web`

The engine for browsers, bundlers, Deno, Bun and edge workers. It exports `Cast`, `createCast`, `defaultRules`, `presets`, the feature bits, `Tier0`, `openAiModerator`, `perspectiveModerator`, `ConfigError` and all types, with no Node-only imports (no servers, sockets or `Buffer`).

```ts signature
import { Cast } from "castmod/web";
```

**Determinism:** `test/web.test.ts` walks its import graph for Node built-ins. It also checks that the compiled browser bundle gives byte-identical results and fingerprint to Node on a mixed corpus. Recipe: [examples/browser/](../examples/browser/).

## Rule packs and policy

`defaultRules` is built from versioned **packs**: named, fingerprinted groups of rules, one per harm area. A **policy** layers packs, private word lists, strictness, age tiers and per-channel settings on top. The full guides are [RULES.md](RULES.md) (packs, lists, overrides) and [POLICY.md](POLICY.md) (what may block, channel policy, audit records). Below is the reference.

### `builtinPacks`

```ts signature
const builtinPacks: readonly RulePack[]   // every pack shipped with castmod (placeholder terms only)
```

### `defaultPackIds`

```ts signature
const defaultPackIds: readonly string[]   // the packs on by default ("cast.promo" is opt-in)
```

### `defaultPacks`

```ts signature
const defaultPacks: RulePack[]            // builtinPacks filtered to defaultPackIds
```

### `defaultComposition`

```ts signature
const defaultComposition: Composition     // composePacks(defaultPacks): rules, manifest, provenance, meta
```

`defaultRules` is `defaultComposition.rules`.

### `namePack`

```ts signature
const namePack: RulePack                  // rules for usernames and display names (used by checkName)
```

### `composePacks`

```ts signature
function composePacks(packs: RulePack[], opts?: { overrides?, lists?, ambiguousBlocks?: "escalate" | "keep", unambiguous? }): Composition
```

Composes packs into one rule set. It's pure and deterministic: rules come in pack order, then rule order. It throws `ConfigError` on namespace clashes, on overrides that exceed a pack's `maxSeverity`, and on overrides that name nothing.

```ts
import { composePacks, builtinPacks } from "castmod";
const spamOnly = composePacks(builtinPacks.filter((p) => p.pack === "cast.spam"));
spamOnly.manifest[0].pack; // "cast.spam"
```

### `PACK_FORMAT`

```ts signature
const PACK_FORMAT = "cast-pack/1"
```

### `loadPackFile`

```ts signature
function loadPackFile(path: string): RulePack   // reads and validates a pack JSON file
```

### `loadPrivateLists`

```ts signature
function loadPrivateLists(packs: RulePack[], opts?: LoadListsOptions): ResolvedLists
```

Loads the private word lists that pack rules name in `list`, from `opts.dir` or `CASTMOD_PRIVATE_LISTS`. A missing list throws by default, so a missing slur list can't silently fall back to placeholders.

### `parseList`

```ts signature
function parseList(text: string, name?: string): string[]   // one term per line; # comments and blanks skipped
```

### `isUnambiguous`

```ts signature
function isUnambiguous(text: string): boolean   // whether a list file's header marks it unambiguous (its rules may block under PolicyEngine)
```

### `loadPolicyFile`

```ts signature
function loadPolicyFile(path: string): GlobalPolicy   // reads a policy JSON (PolicyFile), loads its packs and private lists
```

### `PolicyEngine`

```ts signature
class PolicyEngine {
  constructor(global?: GlobalPolicy);
  setChannel(channelId: string, policy: ChannelPolicy | undefined): void;
  policyFor(channelId?: string, relation?: Relation): CompiledPolicy;
  check(msg: ChatMessage, ctx?: CheckContext): CheckResult;
  verdictOf(msg: ChatMessage, ctx?: CheckContext): Verdict;
  noteRaid(channelId: string, timestamp?: number, graceMs?: number): void;
  explain(msg: ChatMessage, opts?: { observe?: boolean } & CheckContext): PolicyExplain;
  audit(msg: ChatMessage, result: CheckResult, ctx?: CheckContext): AuditRecord;
  statementOfReasons(msg: ChatMessage, result: CheckResult, opts?: StatementOptions, ctx?: CheckContext): DsaStatementOfReasons | null;
  checkName(channelId: string | undefined, displayName: string): CheckResult;
  mask(msg: ChatMessage, opts?: MaskOptions, ctx?: CheckContext): string;
  readonly policies: number;
}
```

The same `check` / `verdictOf` / `explain` shape as `Cast`, routed per channel and per relation ("known" or "stranger"), with these additions:
- **`audit`:** gives one record per decision, without the message text, for audit logs and appeals.
- **`statementOfReasons`:** fills the fields a DSA Art. 17 statement of reasons asks for. That's designed to support an operator's obligation; it isn't compliance on its own.

Details are in [POLICY.md](POLICY.md).

### `compilePolicy`

```ts signature
function compilePolicy(global: GlobalPolicy, channel?: ChannelPolicy, channelId?: string): CompiledPolicy
```

Resolves one channel's effective config, with the layer that set each value. Pure.

### `HUMAN_REVIEW_CATEGORIES`

```ts signature
const HUMAN_REVIEW_CATEGORIES: readonly Category[]   // self_harm, threat, grooming, grooming_signal, illegal: audit records set humanReview
```

### `CATEGORY_TEXT`

```ts signature
const CATEGORY_TEXT: Record<Category, string>   // plain-language category names for explanations and notices
```

### `strictnessPresets`

```ts signature
const strictnessPresets: Record<"relaxed" | "standard" | "strict", { thresholds, unknownLinkScore }>
```

Policy strictness. Unlike the sizing `presets`, these change verdicts. All three make score-only blocks impossible (`UNREACHABLE_SCORE`).

### `UNREACHABLE_SCORE`

```ts signature
const UNREACHABLE_SCORE = 1_000_000
```

### `ageTiers`

```ts signature
const ageTiers: Record<"kids-u9" | "kids-u13" | "teen" | "general" | "floor", AgeTierPreset>
```

Audience presets with neutral names. Choosing one: [AGE_TIERS.md](AGE_TIERS.md). They're starting points modelled on public guidance, not ratings or certifications.

### `validatePack`

```ts signature
function validatePack(p: unknown): void   // throws ConfigError naming the pack, rule and field
```

### `validatePolicy`

```ts signature
function validatePolicy(p: unknown, where?: string): void
```

### `validateChannelPolicy`

```ts signature
function validateChannelPolicy(c: unknown, where?: string): void
```

### `CATEGORIES`

```ts signature
const CATEGORIES: readonly Category[]   // castmod's harm categories, which age tiers and category overrides act on
```

### `OSA_KINDS`

```ts signature
const OSA_KINDS   // UK Online Safety Act 2023 s.61 / s.62 content kinds, used in rule labels
```

### `DSA_CATEGORIES`

```ts signature
const DSA_CATEGORIES   // EU DSA Transparency Database statement categories (STATEMENT_CATEGORY_*)
```

### `LLAMA_GUARD_CATEGORIES`

```ts signature
const LLAMA_GUARD_CATEGORIES   // Llama Guard 3 hazard categories S1-S14
```

### `OPENAI_CATEGORIES`

```ts signature
const OPENAI_CATEGORIES   // OpenAI moderation categories
```

Rule labels in these four schemes let you hand an escalation to an AI moderator, or file an audit, without translating categories. They're labels, not claims of compliance ([safety-standards.html](safety-standards.html)).

### `tier0Metrics`

```ts signature
function tier0Metrics(t: Tier0, prefix?: string): string   // Prometheus text for a Tier0 gateway; append it to your bot's /metrics
```

### Types for packs, policy and servers

| type | what it describes |
|---|---|
| `RulePack` | a pack file: `format`, `pack` id, semantic `version`, `namespaces`, `maxSeverity` (the most any rule or override may do), `rules` |
| `PackRule` | a `Rule` plus optional `list` (private list name), `note`, `category`, `labels`, `blockOnly: "standalone"` |
| `RuleLabels` | the same rule in external schemes: `osa`, `dsa`, `llamaGuard`, `openai` |
| `RuleMeta` | per-rule pack id, category, labels and `blockOnly`, kept outside the compiled rules |
| `RuleOverride` | operator or channel changes to one rule: `enabled`, `severity`, `score`, `compactSeverity`, add or remove patterns and domains |
| `PackOverride` | `enabled` for a whole pack, plus per-rule `RuleOverride`s |
| `PackManifestEntry` | one composed pack: version, fingerprint, rule ids, list status, overridden rules |
| `ListStatus` | where a list-backed rule's terms came from (private or placeholder), with a count and digest, never the terms |
| `Composition` | `composePacks` output: `rules`, `manifest`, `provenance` (rule to pack fingerprint), `meta` |
| `ResolvedLists` | loaded private lists by name, plus the set marked unambiguous |
| `LoadListsOptions` | `dir`, and `missing: "error" \| "placeholder"` |
| `PolicyFile` | a policy JSON: a `GlobalPolicy` with pack ids and `privateLists` options |
| `GlobalPolicy` | packs, enabled and locked packs, overrides, lists, strictness, engine `config`, `channels`, `maxPolicies` |
| `ChannelPolicy` | one channel: `ageTier`, `strictness`, `thresholds`, `categories`, `links`, `languages`, `emoteHeavy`, `packs`, `protectedNames`, `strangers` |
| `AudienceOverlay` | stricter settings for messages from strangers |
| `LinkPolicy` | per-channel `allow` and `block` domains, and what an `unknown` link does |
| `CompiledPolicy` | one channel's resolved `config`, `fingerprint`, `strictness` and which layer set each value |
| `PolicyExplain` | `ExplainResult` plus policy and provenance details (redacted under a COPPA-mode tier) |
| `AuditRecord` | one decision for audit logs: rule ids, categories, labels, `detection: "automated"`, `humanReview`, `notice` for the sender. It never holds the message text. |
| `CheckContext` | `relation`: "known" or "stranger" |
| `Relation` | `"known" \| "stranger"` |
| `StatementOptions` | inputs for `statementOfReasons`: final decision, ids, territorial scope, legal ground, appeal route |
| `DsaStatementOfReasons` | the DSA Transparency Database fields, plus a `cast` block with rule ids, packs and fingerprint |
| `Category` | one of `CATEGORIES` |
| `Strictness` | `"relaxed" \| "standard" \| "strict"` |
| `AgeTier` | `"kids-u9" \| "kids-u13" \| "teen" \| "general" \| "floor"` |
| `AgeTierPreset` | a tier's audience, strictness, category actions, packs, unknown-link handling, COPPA mode and what it was modelled on |
| `CategoryAction` | `"block" \| "escalate" \| "log" \| "off"` for every rule in a category |
| `CastHttpServer` | the `createHttpServer` result: a `node:http` Server plus `admission`, `metrics`, `reload(rules)` (zero-downtime swap) and `drain(graceMs)` |
| `CastStreamServer` | the `createStreamServer` result: a `node:net` Server plus `streamStats` and `drain(graceMs)` |
| `StreamOptions` | `token`, `maxConnections`, `partialMs`, `idleMs`, `registry`, `log`, and `setTimer` (injectable timer for the partial-line deadline, for deterministic tests) |
| `CastClientOptions` | `host`, `port`, `shards`, `timeoutMs`, `cooldownMs`, `onUnavailable` ("escalate" by default), batch size and `onFailure` |
| `ClientResult` | `{ verdict, score, reasons }` |

## Feature bits

`CheckResult.features` packs many yes/no facts into one integer: cheap to log, compare and aggregate. The bits are stable within a major version.

### `describeFeatures`

```ts signature
function describeFeatures(mask: number): string[]
```

```ts
describeFeatures(1538).join(","); // "link_hint,phrase_hit,obfuscated"
```

### `FEATURE_NAMES`

```ts signature
const FEATURE_NAMES: readonly string[]  // index = bit position; "" for the reserved bit 13
```

| constant | bit | meaning |
|---|---|---|
| `FEAT_NON_ASCII` | 0 | non-ASCII text (Unicode route) |
| `FEAT_LINK_HINT` | 1 | something link-shaped (`a.b` or `://`) |
| `FEAT_LEET_SYMBOL` | 2 | `@` or `$` used as letters |
| `FEAT_INVISIBLE` | 3 | zero-width or format characters present |
| `FEAT_CAPS` | 4 | ≥ 12 letters and > 70% uppercase |
| `FEAT_CHAR_RUN` | 5 | one character repeated ≥ 8 times |
| `FEAT_LONG` | 6 | longer than 500 UTF-16 units |
| `FEAT_EMPTY` | 7 | nothing left after normalization (emoji / punctuation only) |
| `FEAT_TRUNCATED` | 8 | longer than `maxInputLength`; only the prefix was scanned |
| `FEAT_PHRASE_HIT` | 9 | a phrase rule matched |
| `FEAT_OBFUSCATED` | 10 | a rule matched only on the compact surface |
| `FEAT_UNKNOWN_LINK` | 11 | a link to a domain no rule covers |
| `FEAT_REGEX_RAN` | 12 | the regex tier ran |
| `FEAT_TRUSTED` | 14 | trusted sender |
| `FEAT_RATE` | 15 | over the rate limit or cooling down |
| `FEAT_REPEAT` | 16 | repeated the same message |
| `FEAT_RAID` | 17 | part of a raid or copypasta wave |
| `FEAT_UNUSUAL_SCRIPT` | 18 | the message's script is rare in this channel |
| `FEAT_MIXED_SCRIPT` | 19 | a word mixes Latin / Cyrillic / Greek letters |
| `FEAT_STYLED` | 20 | 3+ styled letters |
| `FEAT_ZALGO` | 21 | 3+ combining marks stacked on one character |

There's deliberately no "cache hit" bit: results must not depend on cache state.

---

## Low-level building blocks

These are exported for tools, benchmarks and the curious. They're the engine's internals: the shapes are stable within a minor version, but most apps never need them.

### `Normalizer`

```ts signature
class Normalizer {
  constructor(maxLen: number);
  run(text: string): void;
  normString(): string;
  compactString(): string;
}
```

Builds the normalized and compact surfaces in one pass, with frozen Unicode fold tables and no ICU at runtime. It reuses its buffers, so it's not reentrant. Prefer `cast.surface(text)`. How the folding works: [EVASION.md](EVASION.md).

### `AhoCorasick`

```ts signature
class AhoCorasick {
  constructor(patterns: ArrayLike<number>[], maxBytes?: number);
  scan(buf: Uint16Array, len: number, onMatch: (id: number, end: number) => boolean | void): void;
  any(buf: Uint16Array, len: number): boolean;
}
```

A dense DFA over a compressed alphabet: one table lookup per character, whatever the pattern count. It throws if the automaton would exceed `maxBytes`. Performance notes: [PERFORMANCE.md](PERFORMANCE.md).

### `CompiledRegex`

```ts signature
class CompiledRegex {
  constructor(pattern: string);
  testString(s: string): boolean;
  readonly literals: string[] | null;   // prefilter literals used by gate "auto"
  readonly source: string;
}
```

castmod's Thompson-NFA regex engine. It's linear in the text for every pattern, so `(a+)+b` is harmless. It supports the common syntax: classes, `\b`, `\w`, `\d`, alternation, bounded repeats. It throws `RegexSyntaxError` on anything else, and on more than 4,096 NFA states.

### `RegexSyntaxError`

```ts signature
class RegexSyntaxError extends Error
```

Thrown for unsupported or invalid regex syntax (lookaround, named groups, backreferences...). Check with `instanceof`. Inside a rule it surfaces as a `ConfigError` naming the rule.

## Next steps

- [INTEGRATIONS.md](INTEGRATIONS.md): these APIs wired to real platforms.
- [config.schema.json](config.schema.json): the same config as a JSON Schema.
- [RATIONALE.md](RATIONALE.md): why the API is shaped this way.
