<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
    <img alt="CAST, Chat Analysis &amp; Safety Triage: the cheap check before the AI. Decide the obvious, escalate the rest." src=".github/assets/banner-light.svg" width="880">
  </picture>
</p>

<p align="center">
  <a href="LICENSE"><img alt="license: MIT" src=".github/assets/badge-license.svg"></a>
  <a href="package.json"><img alt="runtime dependencies: 0" src=".github/assets/badge-dependencies.svg"></a>
  <a href="package.json"><img alt="node: 20 or newer" src=".github/assets/badge-node.svg"></a>
  <a href="docs/API.md"><img alt="types: included" src=".github/assets/badge-types.svg"></a>
</p>

<h3 align="center">CAST checks chat messages in about a microsecond, so your AI moderator only sees the ones that need judgement.</h3>

<p align="center"><a href="https://jcari-dev.github.io/castmod/"><b>Try it live in your browser</b></a>: watch it clean a chat stream and try to sneak a message past it.</p>

<table align="center">
<tr>
<td align="center" width="33%"><h2>74 of 87</h2>disguise tricks seen through<br><sub>spacing, leet, lookalike letters, invisible characters<br><a href="docs/EVASION.md">tested, synthetic; 8 known misses listed</a></sub></td>
<td align="center" width="33%"><h2>5.78 million</h2>messages a second on one core<br><sub>synthetic stream, repeats served from cache; 2.1 to 3.7 million on real chat with the cache off<br><a href="docs/PERFORMANCE.md">measured, one desktop CPU</a></sub></td>
<td align="center" width="33%"><h2>53× fewer</h2>messages sent to paid AI<br><sub>on a simulated busy stream (95% range 48× to 58×)<br><a href="reports/cost.md">synthetic; your chat will differ</a></sub></td>
</tr>
</table>

<p align="center">It can also hide words instead of removing the message, disguised ones too: <code>f.r.e.e f.o.l.l.o.w.e.r.s</code> becomes <code>******* *****************</code>.</p>

```ts
import { Cast } from "castmod";
const cast = new Cast();
cast.check({ text: "FR33 f.o.l.l.o.w.e.r.s" }).verdict; // "escalate"
cast.mask("f.r.e.e f.o.l.l.o.w.e.r.s here"); // "******* ***************** here"
```

<p align="center">
  <b>Try it in your browser:</b> open <a href="playground/cast-playground.html">playground/cast-playground.html</a>. It's one file that works offline, so you can download it or open it from a clone.<br>
  <a href="docs/GETTING_STARTED.md">Tutorial (5 min)</a> ·
  <a href="docs/INTEGRATIONS.md">Discord, Twitch, YouTube</a> ·
  <a href="docs/API.md">API</a> ·
  <a href="docs/FAQ.md">FAQ</a> ·
  <a href="docs/LIMITATIONS.md">Limitations</a>
</p>

> **What CAST is and isn't**
>
> - **Is:** a very cheap first check. It settles the obvious messages, so your AI and your moderators see fewer of them. It's one layer, designed to be combined with AI moderation, human moderators and your platform's own safety features.
> - **Isn't:** a complete moderation system. It doesn't understand sarcasm, context, intent or who is being addressed. It reads only text, and it ships with placeholder word lists.
>
> **Not a guarantee.** CAST will miss harmful messages and will sometimes flag harmless ones. You, the operator, remain responsible for moderation decisions and legal compliance; get your own legal review. Provided "as is", without warranty ([LICENSE](LICENSE)). Details: [known limitations](docs/LIMITATIONS.md).

## How it works

Every message gets one of three answers:
- **allow:** it's clean, so post it.
- **block:** it contains a word or link on your list, even disguised, so remove it.
- **escalate:** it needs context, so your AI moderator or a person decides.

You pay for AI only on the third kind.

**Links:** trusted sites (YouTube, Twitch, Discord, GitHub, Wikipedia) pass, known-bad domains are blocked, and any other link from a regular user escalates. To remove every link instead, set `blockLinks: true`. Moderators you mark `trusted` can always post links.

```mermaid
flowchart LR
  M([chat message]) --> C{"cast<br/>about 1 µs, no network"}
  C -- "allow (most chat)" --> P([post it])
  C -- "block (a listed fact)" --> D([delete or hide])
  C -- "escalate (needs context)" --> T["Tier0<br/>batch · dedupe · budget"]
  T --> A{{your AI moderator}}
  A --> R([allow or block])
  T -. "AI down or over budget" .-> H([human review queue])
```

## Proof

You can check every number yourself. "Measured" means timed on real hardware; "synthetic" means generated test data; "real" means real chat logs.

| claim | number | kind | check it yourself | evidence |
|---|---|---|---|---|
| sees through disguised words | 74 of 87 tricks (60 matched, 14 escalated); 8 known misses | synthetic tests | `npm run build && node dist/tools/evasion.js` | [EVASION.md](docs/EVASION.md) |
| fast | 5.78 million messages a second on one core (95% range 5.71 to 5.88 million, 10 runs); repeats are served from the cache | measured, synthetic stream | `npm run build && node --expose-gc dist/bench/bench.js --procs 10 --only production` | [PERFORMANCE.md](docs/PERFORMANCE.md) |
| fewer AI calls | 53× fewer than sending everything (95% range 48× to 58×) | synthetic stream | `npm run eval` | [cost report](reports/cost.md), [EVALUATION.md](docs/EVALUATION.md) |
| doesn't block normal chat | 0 of 402,578 real YouTube messages blocked | real data | `npm run reproduce -- --data <dir>` (public dataset, see the doc) | [EVALUATION.md](docs/EVALUATION.md), [real-chat.html](docs/real-chat.html) |
| catches more disguised words than popular npm filters | flags 49 of 57 disguise tricks, against 28 for the next best of five (glin-profanity). The plain word-list filters flag slightly less normal chat: 0.20 to 0.22%, against CAST's 0.31%. | measured, same word list for all | `node tools/bakeoff.mjs` (setup in the doc) | [COMPARISON.md](docs/COMPARISON.md) |
| flood check doesn't flag real users | 0 flags on 1,997,014 real messages from 52 YouTube streams. It also caught none of the 2,735 banned (user, channel) pairs: the default limit never fires on YouTube chat. | real data, with user ids | `npm run reproduce -- --vtuber <dir>` | [EVALUATION.md](docs/EVALUATION.md), [report](reports/behavior-vtuber.md) |
| try it on your own chat | a report of what CAST would do to your log | your data, stays on your machine | `node dist/tools/replay.js your-chat.jsonl` | [REPLAY.md](docs/REPLAY.md) |
| AI cost with CAST in front | $18.91 instead of $1,000 per million messages | estimate, at an example price of $1 per 1,000 AI calls | `npm run eval` | [cost report](reports/cost.md) |
| works from a fresh clone | the whole tutorial in 9.5 s of machine time | measured | `npm test` runs it | [GETTING_STARTED.md](docs/GETTING_STARTED.md#measured) |
| every example here runs | all README and doc code blocks | tested | `npm test` | [docs-snippets test](test/docs-snippets.test.ts) |

The honest gap: with the placeholder word lists that ship, CAST flagged only 1.3% of messages real moderators removed (5,292 of 402,578), mostly through shape signals; the word lists alone caught 0.16%. Real catch rates need your real lists ([transparency card](docs/TRANSPARENCY.md)).

## Quickstart

Not on npm yet, so build the package first: run `npm ci && npm run build && npm pack` here, then `npm install ./castmod-0.1.0.tgz` in your app ([tutorial](docs/GETTING_STARTED.md)).

```ts
import { Cast } from "castmod";

const cast = new Cast(); // works with no options; the built-in bad words are placeholders

cast.check({ text: "hello chat!", userId: "u1", channelId: "demo", timestamp: Date.now() });
// { verdict: "allow", score: 0, reasons: [], features: 0 }

cast.check({ text: "FR33 f.o.l.l.o.w.e.r.s", userId: "u2", channelId: "demo", timestamp: Date.now() });
// { verdict: "escalate", score: 45, reasons: ["spam.engagement_bait"], ... }   -> ask your AI

cast.check({ text: "p l a c e h o l d e r b a d w o r d", userId: "u3", channelId: "demo", timestamp: Date.now() });
// { verdict: "block", score: 100, reasons: ["abuse.placeholder_hard"], ... }   -> delete it
```

## Inside one decision

`explain()` tells you why a message got its answer. It's safe to call from a mod tool or an appeal page, because it changes nothing.

```ts
import { Cast } from "castmod";
const cast = new Cast();

const e = cast.explain({ text: "FR33 f.o.l.l.o.w.e.r.s" });
e.surfaces.normalized;   // "fr33 f o l l o w e r s"
e.surfaces.compact;      // "frefolowers"
e.matches[0].rule;       // "spam.engagement_bait"
e.matches[0].why;        // "whole-word match on the compact surface"
e.decision;              // "escalate: an escalate-severity rule fired and no allow rule suppressed it"
e.verdict;               // "escalate"
```

In plain words:
- **Undoing the disguise:** CAST rewrote the text without spaces, dots or leet (`33` became `e`). That cleaned-up copy is the "compact" text.
- **The match:** "free followers" is on the list as "needs context", because it can be spam or a joke.
- **The answer:** CAST doesn't guess, so it hands the message on.

There's more if you want it: `e.ladder` lists every step CAST took, and `e.fingerprint` lets you replay the same decision later.

## Add your AI

Only escalated messages reach it.

```ts
import { Cast, Tier0, openAiModerator } from "castmod";

const tier0 = new Tier0(new Cast(), {
  ai: openAiModerator({ apiKey: process.env.OPENAI_API_KEY! }), // or any async (batch) => decisions
  budgetPerMinute: 60,                                           // per channel
});
await tier0.moderate({ text: "never send btc to strangers", channelId: "demo", timestamp: Date.now() }); // { verdict: "allow", decidedBy: "ai", castVerdict: "escalate", ... }
```

How `Tier0` controls cost:
- **Batching:** escalations are grouped into one AI call.
- **Dedupe:** identical texts are folded together, so a 500-bot spam wave costs one call.
- **Budget:** spend is capped per channel.
- **Failure:** if the AI is down or over budget, messages stay `escalate`, never silently allowed.

## Why CAST, and when not

Each approach below has a place. CAST is designed to sit in front of the others, not to replace them.

| | keyword list in a bot | platform AutoMod | moderation API | LLM judge | **CAST** |
|---|---|---|---|---|---|
| cost per message | ~0 | free to you | one paid or rate-limited call | one paid call | ~0 (about 1 µs of CPU) |
| added latency | none | none | a network round trip | a network round trip, often longer | none |
| handles spacing, leet, lookalikes, invisible characters | rarely | not documented | partly; character tricks fool some models [[8,10]](docs/RATIONALE.md#references) | partly | yes, by design ([EVASION.md](docs/EVASION.md)) |
| understands context and intent | no | limited | more | most | **no**: it escalates instead |
| same answer every time, with reasons | yes | category level only | varies by version | varies by run | yes: rule ids, `explain()`, fingerprint |
| your own rules and lists | yes | limited | no | via prompt | yes, JSON with a schema |
| known weak spot | evasion | over-blocking: in one audit, up to 89.5% of benign examples that use sensitive words in pedagogical or empowering contexts were blocked [[16]](docs/RATIONALE.md#references) | cost, opacity | cost, drift | everything that needs meaning |

The full comparison, with research citations: [RATIONALE.md](docs/RATIONALE.md).

## More numbers

| claim | number | kind | source |
|---|---|---|---|
| normal real chat blocked | 0 of 402,578 YouTube messages (95% upper bound 0.0010%) | measured, real data, placeholder lists | [real-chat.html](docs/real-chat.html), [TRANSPARENCY.md](docs/TRANSPARENCY.md) |
| normal real chat sent to the AI | 82 of 402,578 (0.020%) with a channel profile; 180 (0.045%) without | measured, real data | [real-sensai.md](reports/real-sensai.md) |
| removed real messages flagged | 1.3% (0.16% from the word lists), because the lists are placeholders: **no real catch rate yet** | measured, real data | [real-sensai.md](reports/real-sensai.md) |
| speed on real text | 2.1–3.7M messages/s on one core, cache off | measured, one i9-13900K | [real-chat.html](docs/real-chat.html) §5 |
| speed, production-like mix | 5.78M messages/s per core, 95% CI [5.71M, 5.88M] | measured, one i9-13900K, 10 processes; synthetic traffic | [PERFORMANCE.md](docs/PERFORMANCE.md) |
| share decided without AI | 98.1% on a simulated stream | synthetic; real ratios depend on your chat | [numbers.html](docs/numbers.html) §1 |
| AI cost with CAST in front | $18.91 instead of $1,000 per million messages | **estimate**, at a made-up $1 per 1,000 calls | [numbers.html](docs/numbers.html) §1 |
| memory | at most 237 bytes per tracked user (measured worst case); users capped by `maxTrackedKeys` | measured | [PERFORMANCE.md](docs/PERFORMANCE.md) §5.3 |

Everything re-runs with `npm run eval` and `npm run bench`. Intervals, data gaps and the verdict changelog are in the [transparency card](docs/TRANSPARENCY.md).

## Integrations

Each one is a tested, copy-paste recipe. The tests run against fixtures in each platform's documented payload shape, with no network and no SDK installed.

| Discord | Twitch | YouTube Live | HTTP, any language | Browser and edge |
|---|---|---|---|---|
| `attachDiscord(client, cast)` | `attachTwitch`, `handleTwitchIrcLine`, `handleEventSub` | `pollYouTubeLiveChat(cast, opts)` | `npx cast serve`, then `POST /v1/check` | `import { Cast } from "castmod/web"` |
| [discord-bot.mjs](examples/discord-bot.mjs) | [tmi.js](examples/twitch-bot.mjs) · [raw IRC](examples/twitch-irc.mjs) · [EventSub](examples/twitch-eventsub.mjs) | [youtube-live.mjs](examples/youtube-live.mjs) | [http-sidecar.mjs](examples/http-sidecar.mjs) | [examples/browser/](examples/browser/) |

There are also [Express and Fastify middleware](examples/web-middleware.mjs) and the [AI cascade](examples/ai-cascade.mjs). Permissions and gotchas for each are in [INTEGRATIONS.md](docs/INTEGRATIONS.md).

## Age-tier presets

These are starting points for different audiences, modelled on public guidance. They aren't ratings or certifications ([how to choose](docs/AGE_TIERS.md)).

| preset | audience | in short |
|---|---|---|
| `kids-u9` | under 9 | strictest free-text setting; personal information and links block |
| `kids-u13` | 9 to 12 | mild language logged; personal information blocks before posting |
| `teen` | 13 to 17 | strong language escalates; hate, sexual content and grooming patterns block |
| `general` | 18 and over | adult language allowed; the hard floor stays |
| `floor` | opt-in adult spaces | only grooming patterns, illegal content and known-bad links block |

## Documentation

Grouped by what you need right now: learning, doing, looking something up, or understanding why. All of it is also on the [docs hub](https://jcari-dev.github.io/castmod/docs.html).

| learn | do | look up | understand |
|---|---|---|---|
| [Tutorial: first bot in five minutes](docs/GETTING_STARTED.md) | [Integrations](docs/INTEGRATIONS.md) | [API reference](docs/API.md) | [Design rationale and related work](docs/RATIONALE.md) |
| [Playground](playground/cast-playground.html) | [Examples](examples/README.md) | [Config schema](docs/config.schema.json) | [Known limitations](docs/LIMITATIONS.md) |
| | [Age-tier presets](docs/AGE_TIERS.md) | [llms.txt](llms.txt) · [AGENTS.md](AGENTS.md) | [Transparency card](docs/TRANSPARENCY.md) |
| | [Migrating from a profanity filter](docs/MIGRATING.md) | [Comparison with other filters](docs/COMPARISON.md) | |
| | [Writing rules](docs/RULES.md) · [Operations](docs/OPERATIONS.md) | [All docs in one file](docs/llms-full.txt) | [FAQ](docs/FAQ.md) · [Scope](docs/SCOPE.md) · [Design](docs/DESIGN.md) |

## Develop

```bash
npm ci
```

```bash
npm run check
```

`npm run check` is the one command to run before every push or PR. There is no hosted CI. It builds, runs every test suite, checks that the playground and the package are up to date, runs a quick benchmark and a short soak, and prints the `Checks:` line for your PR. `npm test` alone builds, then runs the suites: unit, property, fuzz, determinism, accuracy gates, every example against its fixtures, every doc code block, the tutorial from an empty folder, API drift, and the claims lint. `npm run eval` and `npm run bench` write the accuracy and speed reports.

<table>
<tr>
<td><b>Contributing</b><br>One change per PR, placeholder terms only, <code>npm test</code> green. <a href="CONTRIBUTING.md">CONTRIBUTING.md</a> · <a href="CODE_OF_CONDUCT.md">Code of conduct</a> · <a href="CHANGELOG.md">Changelog</a></td>
<td><b>Security</b><br>Found a way past CAST, or input that slows it down? Report it privately, not in an issue. <a href="SECURITY.md">SECURITY.md</a></td>
<td><b>License</b><br>MIT, provided as is, without warranty. <a href="LICENSE">LICENSE</a></td>
</tr>
</table>

## Next steps

- New here: the five-minute [tutorial](docs/GETTING_STARTED.md).
- Wiring a platform: [INTEGRATIONS.md](docs/INTEGRATIONS.md).
- Evaluating it for your team: [LIMITATIONS.md](docs/LIMITATIONS.md), then the [transparency card](docs/TRANSPARENCY.md).
