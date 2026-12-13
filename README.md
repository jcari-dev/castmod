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

<h3 align="center">The cheap check before your AI and your moderators.</h3>

<p align="center">CAST settles the obvious chat messages in about a microsecond and passes only the hard cases to your AI, your moderators or your reviewers. It doesn't replace any of them: it doesn't understand context or sarcasm, and it isn't meant to.</p>

<p align="center">
  <img alt="The CAST demo: chat streams in, CAST removes scams and listed words, sends a few messages to the AI, and posts the rest." src=".github/assets/demo.gif" width="800">
</p>

<p align="center">
  <a href="https://jcari-dev.github.io/castmod/"><b>Try the live demo</b></a> ·
  <a href="docs/GETTING_STARTED.md">Tutorial (5 min)</a> ·
  <a href="docs/INTEGRATIONS.md">Discord, Twitch, YouTube</a> ·
  <a href="docs/API.md">API</a> ·
  <a href="docs/LIMITATIONS.md">Limitations</a>
</p>

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/flow-dark.svg">
    <img alt="Every message gets one answer, in about a microsecond. allow: post it, most chat ends here. escalate: your AI or your moderators decide, it needs context. block: remove it, a word or link on your list, even disguised." src=".github/assets/flow-light.svg" width="800">
  </picture>
</p>

You pay for AI, or spend a moderator's time, only on the escalated ones. Links: trusted sites (YouTube, Twitch, Discord, GitHub, Wikipedia) pass, known-bad domains are blocked, and any other link from a regular user escalates. Set `blockLinks: true` to remove every link instead.

```ts
import { Cast } from "castmod";
const cast = new Cast();
cast.check({ text: "FR33 f.o.l.l.o.w.e.r.s" }).verdict; // "escalate"
cast.mask("f.r.e.e f.o.l.l.o.w.e.r.s here"); // "******* ***************** here"
```

> **What CAST is and isn't**
>
> - **Is:** a very cheap first check. It settles the obvious messages, so your AI and your moderators see fewer of them. It's one layer, designed to be combined with AI moderation, human moderators and your platform's own safety features.
> - **Isn't:** a complete moderation system. It doesn't understand sarcasm, context, intent or who is being addressed. It reads only text, and it ships with placeholder word lists.
>
> **Not a guarantee.** CAST will miss harmful messages and will sometimes flag harmless ones. You, the operator, remain responsible for moderation decisions and legal compliance; get your own legal review. Provided "as is", without warranty ([LICENSE](LICENSE)). Details: [known limitations](docs/LIMITATIONS.md).

## The numbers, good and bad

"Measured" means timed on real hardware, "synthetic" means generated test data, "real" means real chat logs, and "estimate" means a calculation. Every row says how to check it yourself.

| claim | number | kind | check it | evidence |
|---|---|---|---|---|
| sees through disguised words | 74 of 87 tricks (60 matched, 14 escalated); **8 known misses** | synthetic | `npm run build && node dist/tools/evasion.js` | [EVASION.md](docs/EVASION.md) |
| against popular npm filters | flags 49 of 57 disguise tricks, against 28 for the next best of five; **the plain filters flag less normal chat**: 0.20 to 0.22%, against CAST's 0.29% | measured, same word list for all | `node tools/bakeoff.mjs` | [COMPARISON.md](docs/COMPARISON.md) |
| doesn't block normal chat | 0 of 402,578 real YouTube messages blocked (95% upper bound 0.0010%) | real | `npm run reproduce -- --data <dir>` | [EVALUATION.md](docs/EVALUATION.md), [real-chat.html](docs/real-chat.html) |
| normal chat sent to the AI | 82 of 402,578 (0.020%) with a channel profile; 180 (0.045%) without | real | `npm run reproduce -- --data <dir>` | [real-sensai.md](reports/real-sensai.md) |
| **removed messages it catches** | **1.3%** of what real moderators removed (0.16% without the shape signals), because the shipped lists are placeholders: **no real catch rate yet** | real | `npm run reproduce -- --data <dir>` | [real-sensai.md](reports/real-sensai.md), [TRANSPARENCY.md](docs/TRANSPARENCY.md) |
| flood check on real users | 0 flags on 1,997,014 real messages from 52 YouTube streams, but it also caught **none** of the 2,735 banned (user, channel) pairs | real, with user ids | `npm run reproduce -- --vtuber <dir>` | [report](reports/behavior-vtuber.md) |
| speed | 5.78 million messages a second on one core (95% CI 5.71 to 5.88 million), repeats served from cache; 2.1 to 3.7 million on real text with the cache off | measured, one desktop CPU | `npm run build && node --expose-gc dist/bench/bench.js --procs 10 --only production` | [PERFORMANCE.md](docs/PERFORMANCE.md) |
| fewer AI calls | 53× fewer than sending everything (95% range 48× to 58×); 98.1% decided without AI | synthetic stream | `npm run eval` | [cost report](reports/cost.md) |
| AI cost with CAST in front | $18.91 instead of $1,000 per million messages | estimate, at a made-up $1 per 1,000 calls | `npm run eval` | [numbers.html](docs/numbers.html) |
| memory | at most 237 bytes per tracked user; users capped by `maxTrackedKeys` | measured | `node --expose-gc dist/bench/worst.js --mem users` | [PERFORMANCE.md](docs/PERFORMANCE.md) |
| try it on your own chat | a report of what CAST would do to your log | your data, stays on your machine | `node dist/tools/replay.js your-chat.jsonl` | [REPLAY.md](docs/REPLAY.md) |

The honest gap: with the placeholder lists, most of that 1.3% comes from shape signals such as styled or mixed-script text; without them it drops to 0.16%. Real catch rates need your real lists. Intervals, data gaps and the verdict changelog are in the [transparency card](docs/TRANSPARENCY.md).

## Quickstart

Not on npm yet, so build the package first: run `npm ci && npm run build && npm pack` here, then `npm install ./castmod-0.1.0.tgz` in your app ([tutorial](docs/GETTING_STARTED.md)).

```ts
import { Cast } from "castmod";

const cast = new Cast(); // works with no options; the built-in bad words are placeholders

cast.check({ text: "hello chat!", userId: "u1", channelId: "demo", timestamp: Date.now() });
// { verdict: "allow", score: 0, reasons: [], features: 0 }

cast.check({ text: "FR33 f.o.l.l.o.w.e.r.s", userId: "u2", channelId: "demo", timestamp: Date.now() });
// { verdict: "escalate", score: 45, reasons: ["spam.engagement_bait"], ... }   -> ask your AI
```

`explain()` says why a message got its answer, step by step. It changes nothing, so it's safe to call from a mod tool or an appeal page:

```ts
import { Cast } from "castmod";
const cast = new Cast();

const e = cast.explain({ text: "FR33 f.o.l.l.o.w.e.r.s" });
e.surfaces.compact;      // "frefolowers"
e.matches[0].rule;       // "spam.engagement_bait"
e.verdict;               // "escalate"
```

## Add your AI

Only escalated messages reach it. `Tier0` batches them into one call, folds identical texts together (a 500-bot spam wave costs one call), caps spend per channel, and if the AI is down or over budget, messages stay `escalate`, never silently allowed.

```ts
import { Cast, Tier0, openAiModerator } from "castmod";

const tier0 = new Tier0(new Cast(), {
  ai: openAiModerator({ apiKey: process.env.OPENAI_API_KEY! }), // or any async (batch) => decisions
  budgetPerMinute: 60,                                           // per channel
});
await tier0.moderate({ text: "never send btc to strangers", channelId: "demo", timestamp: Date.now() }); // { verdict: "allow", decidedBy: "ai", castVerdict: "escalate", ... }
```

## Where it fits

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

## Integrations and presets

Each integration is a tested, copy-paste recipe, run against fixtures in the platform's documented payload shape (no network, no SDK installed).

| Discord | Twitch | YouTube Live | HTTP, any language | Browser and edge |
|---|---|---|---|---|
| `attachDiscord(client, cast)` | `attachTwitch`, `handleTwitchIrcLine`, `handleEventSub` | `pollYouTubeLiveChat(cast, opts)` | `npx cast serve`, then `POST /v1/check` | `import { Cast } from "castmod/web"` |
| [discord-bot.mjs](examples/discord-bot.mjs) | [tmi.js](examples/twitch-bot.mjs) · [raw IRC](examples/twitch-irc.mjs) · [EventSub](examples/twitch-eventsub.mjs) | [youtube-live.mjs](examples/youtube-live.mjs) | [http-sidecar.mjs](examples/http-sidecar.mjs) | [examples/browser/](examples/browser/) |

Also: [Express and Fastify middleware](examples/web-middleware.mjs) and the [AI cascade](examples/ai-cascade.mjs). Permissions and gotchas: [INTEGRATIONS.md](docs/INTEGRATIONS.md).

**Age-tier presets** are starting points modelled on public guidance, not ratings or certifications ([how to choose](docs/AGE_TIERS.md)): `kids-u9` (strictest; personal information and links block), `kids-u13` (personal information blocks before posting), `teen` (strong language escalates; hate, sexual content and grooming patterns block), `general` (adult language allowed; the hard floor stays) and `floor` (opt-in adult spaces: only grooming patterns, illegal content and known-bad links block).

## Documentation

All of it is also on the [docs hub](https://jcari-dev.github.io/castmod/docs.html).

| learn | do | look up | understand |
|---|---|---|---|
| [Tutorial: first bot in five minutes](docs/GETTING_STARTED.md) | [Integrations](docs/INTEGRATIONS.md) | [API reference](docs/API.md) | [Design rationale and related work](docs/RATIONALE.md) |
| [Playground](playground/cast-playground.html) (one file, works offline) | [Examples](examples/README.md) | [Config schema](docs/config.schema.json) | [Known limitations](docs/LIMITATIONS.md) |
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

`npm run check` is the one command to run before every push or PR (there is no hosted CI). It builds, runs every test suite (unit, property, fuzz, determinism, accuracy gates, every example and doc code block, the tutorial from an empty folder, API drift and the claims lint), checks that the playground and the package are up to date, and runs a quick benchmark and a short soak.

<table>
<tr>
<td><b>Contributing</b><br>One change per PR, placeholder terms only, <code>npm test</code> green. <a href="CONTRIBUTING.md">CONTRIBUTING.md</a> · <a href="CODE_OF_CONDUCT.md">Code of conduct</a> · <a href="CHANGELOG.md">Changelog</a></td>
<td><b>Security</b><br>Found a way past CAST, or input that slows it down? Report it privately, not in an issue. <a href="SECURITY.md">SECURITY.md</a></td>
<td><b>License</b><br>MIT, provided as is, without warranty. <a href="LICENSE">LICENSE</a></td>
</tr>
</table>
