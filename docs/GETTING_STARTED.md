# Getting started

**What you'll get:** in about five minutes, a working chat moderator and a Discord bot. You'll also send unclear messages to an AI step, and use your own word list.

Every step on this page is tested. A test follows it from an empty folder on every `npm test`, and checks that each output matches what's shown here ([timing](#measured)).

> **What castmod is and isn't**
>
> - **Is:** a very cheap first check. It decides obvious chat messages in about a microsecond, so your AI tier and your moderators see fewer of them. It's one layer, designed to be combined with AI moderation, human moderators and your platform's own safety features.
> - **Isn't:** a complete moderation system. It doesn't understand sarcasm, context, intent or who is being addressed. It reads only text, and it ships with placeholder word lists.
>
> **Not a guarantee.** castmod will miss harmful messages and will sometimes flag harmless ones. You, the operator, remain responsible for moderation decisions and legal compliance; get your own legal review. Provided "as is", without warranty ([LICENSE](../LICENSE)). Details: [known limitations](LIMITATIONS.md).

You need Node 20 or newer, and a copy of the castmod repository in a folder named `castmod`.

## Step 1: Build the package

In your own app you would run `npm install castmod`. This tutorial builds the package from the repository instead, so you can follow it offline and change the code. In the `castmod` folder:

```bash cwd=castmod
npm ci
```

```bash cwd=castmod
npm run build
```

```bash cwd=castmod
npm pack
```

This creates `castmod-0.2.0.tgz`. castmod has no runtime dependencies, so that file is everything your app needs.

## Step 2: Create an app

Make a folder next to `castmod` and install the package into it:

```bash cwd=my-bot
npm init -y
```

```bash cwd=my-bot
npm pkg set type=module
```

```bash cwd=my-bot
npm install ../castmod/castmod-0.2.0.tgz
```

## Step 3: Check your first messages

Create `moderate.mjs`:

```js file=moderate.mjs
import { Cast } from "castmod";

const cast = new Cast(); // built-in starter rules; the abuse words in them are placeholders

for (const text of ["hello chat!", "FR33 f.o.l.l.o.w.e.r.s", "p l a c e h o l d e r b a d w o r d"]) {
  const result = cast.check({ text, userId: "viewer1", channelId: "my-channel", timestamp: Date.now() });
  console.log(result.verdict.padEnd(8), text, result.reasons.join(","));
}
```

Run it:

```bash cwd=my-bot
node moderate.mjs
```

```text output
allow    hello chat!
escalate FR33 f.o.l.l.o.w.e.r.s spam.engagement_bait
block    p l a c e h o l d e r b a d w o r d abuse.placeholder_hard
```

Every message gets one **verdict**:
- `allow` means it's clean.
- `block` means a rule fired. Here the banned word was spaced out to dodge filters, and castmod undid that.
- `escalate` means the message needs context ("free followers" could be spam or a joke), so a smarter step should decide.

`reasons` names the rule that fired.

## Step 4: Connect a Discord bot

Create `bot.mjs`. Without a token it replays three sample messages through a stand-in client, so you can see it work right away. With `DISCORD_TOKEN` set (and `npm install discord.js`), it moderates your server for real.

```js file=bot.mjs
import { Cast } from "castmod";
import { attachDiscord } from "castmod/adapters/discord";

const cast = new Cast();

async function realClient() {
  const { Client, GatewayIntentBits } = await import("discord.js");
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
  await client.login(process.env.DISCORD_TOKEN);
  return client;
}

function dryRunClient() {
  const listeners = [];
  setTimeout(() => {
    for (const content of ["gg everyone", "FR33 f.o.l.l.o.w.e.r.s", "p l a c e h o l d e r b a d w o r d"]) {
      const message = { id: content, content, channelId: "demo", createdTimestamp: Date.now(), author: { id: "viewer", bot: false },
        member: null, delete: async () => console.log("  (deleted)") };
      listeners.forEach((fn) => fn(message));
    }
  });
  return { on: (_event, fn) => listeners.push(fn) };
}

const client = process.env.DISCORD_TOKEN ? await realClient() : dryRunClient();
attachDiscord(client, cast, {
  onFlag: (result, message) => console.log(`${result.verdict}: ${message.content}`),
});
```

```bash cwd=my-bot
node bot.mjs
```

```text output
escalate: FR33 f.o.l.l.o.w.e.r.s
block: p l a c e h o l d e r b a d w o r d
  (deleted)
```

What happened:
- `attachDiscord` listened for new messages.
- The clean one passed silently.
- `onFlag` logged the other two.
- The blocked one was deleted.

For a real server, turn on the **Message Content** intent for your bot in the Discord Developer Portal, and give it the Manage Messages permission. Twitch and YouTube work the same way ([INTEGRATIONS.md](INTEGRATIONS.md)).

## Step 5: Send the unclear ones to an AI

castmod decides the obvious messages itself. `Tier0` passes only the escalations to an AI, in batches. Create `cascade.mjs`. It uses a stand-in AI so it runs without an API key:

```js file=cascade.mjs
import { Cast, Tier0 } from "castmod";

// Any async function works: it gets a batch of escalated messages and returns one decision each.
const ai = async (batch) => batch.map((m) => ({ verdict: m.text.includes("fakeinsult") ? "block" : "allow" }));
const tier0 = new Tier0(new Cast(), { ai });

for (const text of ["hello chat!", "never send btc to strangers", "you are a fakeinsult"]) {
  const r = await tier0.moderate({ text, userId: "viewer1", channelId: "my-channel", timestamp: Date.now() });
  console.log(r.verdict.padEnd(6), "decided by", r.decidedBy.padEnd(5), text);
}
```

```bash cwd=my-bot
node cascade.mjs
```

```text output
allow  decided by cast  hello chat!
allow  decided by ai    never send btc to strangers
block  decided by ai    you are a fakeinsult
```

Only two of the three messages cost an AI call. In real chat, castmod decides almost everything itself: 82 of 402,578 normal YouTube messages were escalated ([real-sensai.md](../reports/real-sensai.md)).

To use a real model, replace `ai` with `openAiModerator({ apiKey: process.env.OPENAI_API_KEY })`, imported from `castmod`, or with your own function.

## Step 6: Use your own rules

The starter rules use placeholder words. Real moderation needs your own list. Keep it in a private file that isn't committed to a public repository. Create `rules.json`:

```json file=rules.json
{
  "$schema": "../castmod/docs/config.schema.json",
  "rules": [
    { "id": "banned", "kind": "phrase", "severity": "block", "forms": ["normalized", "compact"], "patterns": ["grumble"] },
    { "id": "review", "kind": "phrase", "severity": "escalate", "patterns": ["free followers"] }
  ]
}
```

Then `my-rules.mjs`:

```js file=my-rules.mjs
import { readFileSync } from "node:fs";
import { Cast } from "castmod";

const cast = new Cast(JSON.parse(readFileSync("rules.json", "utf8")));
for (const text of ["g r u m b l e", "GRUMBL3", "free followers here", "nice play"]) {
  console.log(cast.check({ text, userId: "viewer1", channelId: "my-channel", timestamp: Date.now() }).verdict.padEnd(8), text);
}
```

```bash cwd=my-bot
node my-rules.mjs
```

```text output
block    g r u m b l e
block    GRUMBL3
escalate free followers here
allow    nice play
```

`forms: ["normalized", "compact"]` is what catches the disguised spellings. Two more things to know:
- **Validation:** the `$schema` line lets your editor check the file as you type.
- **Errors:** a mistake in the rules stops `new Cast(...)` with a `ConfigError` that names the rule and field.

Rule kinds and severities are covered in [API.md](API.md#rule) and [RULES.md](RULES.md).

## Measured

`test/fresh-adopter.test.ts` runs steps 1 to 6 from an empty folder on every `npm test`. It doesn't re-run `npm ci` or `npm run build`, because `npm test` has just done both, and it writes `dist/fresh-adopter.json`. Once, the whole page was also run from a fresh `git clone`. Both runs were on one machine: i9-13900K, Windows 11, Node 22, warm npm cache, `--offline`, Oct 26, 2026.

| run | what you do | machine time |
|---|---|---|
| the full page from a fresh clone | 11 commands (including `git clone`), 5 files to paste | **9.5 s** total: clone 1.0 s, `npm ci` 1.5 s, build 2.4 s, pack 1.2 s, app setup 2.9 s, four programs 0.5 s |
| steps 1–6 in the test (package already built) | 4 commands, 5 files, 4 programs | **4.2 s** |

The "five minutes" is therefore almost all reading and pasting: 16 copy-paste actions. Reading time wasn't measured with real people. A cold npm cache adds however long your network takes to download TypeScript (the only build-time dependency).

## Next steps

- Connect Twitch or YouTube, or call castmod from another language over HTTP: [INTEGRATIONS.md](INTEGRATIONS.md).
- Look up any function or option: [API.md](API.md).
- Before deleting messages for real, replay your own chat logs and read what castmod would do: [FAQ.md](FAQ.md#it-flagged-something-it-shouldnt-have-how-do-i-fix-that).
- Understand what castmod deliberately doesn't do: [LIMITATIONS.md](LIMITATIONS.md).
