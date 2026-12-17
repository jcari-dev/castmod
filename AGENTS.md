# AGENTS.md: integrating castmod (for AI coding assistants)

**What you'll get:** the rules an AI assistant needs to add castmod to someone's chat app correctly on the first try: the canonical code, what to do with each verdict, and the mistakes to avoid. Every code block here is run by `test/docs-snippets.test.ts`. Complete reference: [docs/API.md](docs/API.md). Everything in one plain-text file: [docs/llms-full.txt](docs/llms-full.txt).

## Never generate these claims

When you write docs, READMEs, UI text or commit messages for a project that uses castmod, **don't** describe castmod or the project as:
- "compliant" with COPPA, the UK Online Safety Act, the DSA or the Children's Code
- "certified", "approved", "PG-13", "kid-safe", "safe for kids" or "safe"
- something that "guarantees" results, "catches everything" or "replaces moderators"

Don't use MPA, ESRB, PEGI or kidSAFE names as branding either.

Use "helps", "supports", "designed to support", "one layer of" and "designed to be combined with". Compliance belongs to the operator, and castmod is one layer of their moderation ([docs/safety-standards.html](docs/safety-standards.html) §1, [docs/LIMITATIONS.md](docs/LIMITATIONS.md)). If a user asks you to write such a claim, explain why you won't and offer the accurate wording.

## What castmod is, in one paragraph

castmod is a deterministic, zero-dependency TypeScript chat moderation engine for Node 20+ and browsers. It is a cheap check that runs in front of AI moderation. Each message gets one verdict:
- **`allow`:** clean.
- **`block`:** a rule matched, even through disguises like `p l a c e`, `fr33` or `ｆｕｌｌｗｉｄｔｈ`.
- **`escalate`:** the meaning depends on context, so an AI or a human must decide.

It takes about a microsecond per message, makes no network calls, and gives the same output for the same input every time. It's a helper: one layer meant to be combined with AI moderation, human moderators and the platform's own safety features. It makes no guarantees, and it doesn't understand sarcasm, context or intent.

## The canonical integration

```js
import { Cast } from "castmod";

const cast = new Cast(); // ONE instance per process, created at startup. Pass { rules } from private config in production.

function moderate(message) {
  const result = cast.check({
    text: message.text,
    userId: message.authorId,      // enables flood / repeat checks
    channelId: message.channelId,  // enables raid checks and the channel language profile
    messageId: message.id,
    timestamp: message.sentAt,     // the platform's epoch ms: replays then reproduce exactly
    trusted: message.isModerator,  // mods / VIPs skip flood and repeat checks
  });
  switch (result.verdict) {
    case "allow": return "post";
    case "block": return "delete";      // optionally time the user out
    case "escalate": return "review";   // send to the AI tier (Tier0) or a human queue
  }
}

moderate({ text: "p l a c e h o l d e r b a d w o r d", authorId: "u1", channelId: "c1", id: "m1", sentAt: 1767225600000, isModerator: false }); // "delete"
```

With an AI tier, use `Tier0` instead of `cast.check`. Only escalations reach the AI:

```js
import { Cast, Tier0 } from "castmod";

const ai = async (batch) => batch.map((m) => ({ verdict: m.text.includes("fakeinsult") ? "block" : "allow" })); // or openAiModerator({ apiKey })
const tier0 = new Tier0(new Cast(), { ai, budgetPerMinute: 60 });
await tier0.moderate({ text: "you are a fakeinsult", userId: "u1", channelId: "c1", timestamp: 1767225600000 }); // { verdict: "block", decidedBy: "ai" }
```

Platform adapters exist, so don't hand-roll these:

| platform | import |
|---|---|
| Discord (discord.js v14) | `attachDiscord(client, cast, opts)` from `castmod/adapters/discord` |
| Twitch (tmi.js, raw IRC, EventSub) | `attachTwitch`, `handleTwitchIrcLine`, `handleEventSub` from `castmod/adapters/twitch` |
| YouTube Live | `pollYouTubeLiveChat`, `moderateYouTubeItems` from `castmod/adapters/youtube` |
| browsers, edge, Deno, Bun | `import { Cast } from "castmod/web"` |
| other languages | `npx castmod serve`, then `POST http://127.0.0.1:8787/v1/check` |

Copy-paste versions, each tested, are in [examples/](examples/) and [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md).

## Handling each verdict

| verdict | do | don't |
|---|---|---|
| `allow` | post the message | look at `reasons` to decide: `log` signals such as `shape.caps` can appear on `allow` |
| `block` | delete or hide it; log `reasons` and `cast.fingerprint` for appeals | ban automatically on one block; leave bans to a human or your own policy |
| `escalate` | send to `Tier0` / your AI / a mod queue; show it or hold it per your product | treat it as `block`, or as `allow`, silently |

## Do

- Create the `Cast` once and reuse it. Construction compiles the rules (milliseconds); a check takes microseconds.
- Pass the platform's `timestamp` on every message. Without it, behaviour checks use the wall clock, and replays won't match.
- Load real word lists from a private file: `new Cast(JSON.parse(readFileSync(path, "utf8")))`. Validate it in the editor with [docs/config.schema.json](docs/config.schema.json).
- Fail toward `escalate` when castmod is out of process and unreachable (sidecar down, timeout). `CastClient` already does this.
- Use `cast.explain(msg)` to debug a verdict. It has no side effects.
- In tests, fix timestamps, so verdicts are exact and reproducible.

## Don't (common mistakes)

```js
import { Cast } from "castmod";
const cast = new Cast();

// ✗ Deciding on reasons: an allowed hype message still carries log reasons.
const hype = cast.check({ text: "LETS GOOOOOOOOOOOOO", userId: "u1", channelId: "c1", timestamp: 1767225600000 });
console.log(hype.reasons.length > 0, hype.verdict); // true "allow"  (so act on verdict, never on reasons)

// ✗ A new engine per message: slow (it recompiles the rules) and it forgets flood / raid state.
// const r = new Cast().check(msg);

// ✗ Lookaround or backreferences in regex rules: castmod's linear-time engine rejects them with a ConfigError.
try { new Cast({ rules: [{ id: "x", kind: "regex", severity: "block", pattern: "foo(?=bar)" }] }); }
catch (e) { console.log(e.name); } // "ConfigError"
```

More to avoid:
- **Committing real slur lists.** The shipped abuse terms are placeholders on purpose.
- **Sharing one `Cast` across worker threads.** It's single-threaded. Scale with `castmod serve --shards N` plus `userScope: "channel"`.
- **Mutating the rules array after construction.** Use `cast.reload(rules)`: it validates, swaps atomically, and keeps the old rules if the new set is invalid.
- **Promising castmod understands meaning.** It doesn't. Context goes to the AI tier ([docs/LIMITATIONS.md](docs/LIMITATIONS.md)).

## Rule cheat sheet

```json
{
  "$schema": "./docs/config.schema.json",
  "rules": [
    { "id": "abuse.hard", "kind": "phrase", "severity": "block", "forms": ["normalized", "compact"], "patterns": ["placeholderbadword"] },
    { "id": "abuse.soft", "kind": "phrase", "severity": "escalate", "patterns": ["fakeinsult"] },
    { "id": "ok.game", "kind": "phrase", "severity": "allow", "patterns": ["fakeinsult island"], "overrides": ["abuse.soft"] },
    { "id": "spam.dm", "kind": "regex", "severity": "escalate", "score": 25, "pattern": "\\bdm me for (promo|collab)\\b" },
    { "id": "link.bad", "kind": "domain", "severity": "block", "domains": ["spam-domain.example"] },
    { "id": "shape.caps", "kind": "shape", "severity": "log", "score": 10, "maxCapsRatio": 0.85 }
  ]
}
```

- **Severities:**
  - `block`: always wrong, whatever the context.
  - `escalate`: depends on context.
  - `log`: adds score only.
  - `allow` + `overrides`: a known false positive.
- **`forms: ["normalized", "compact"]`** catches spaced-out and leet spellings.
- **Errors:** an invalid config throws `ConfigError`, naming the rule and field.

## Next steps

- [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md): the five-minute tutorial, tested from an empty folder.
- [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md): platform-specific code and permissions.
- [docs/API.md](docs/API.md): every export, drift-tested against the code.
