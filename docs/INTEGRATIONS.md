# Integrations

**What you'll get:** working code to put castmod in front of Discord, Twitch, YouTube Live, any HTTP-speaking language, a web framework, a browser, and an AI moderator. For each one: the permissions you need and the mistakes to avoid. These are how-to guides (Diátaxis). They assume you've done the [tutorial](GETTING_STARTED.md), or at least know what a verdict is.

**How the code is kept honest:** every code block on this page is either run by `test/docs-snippets.test.ts`, or is an exact excerpt (marked with its source) of a file in [examples/](../examples/). [test/examples.test.ts](../test/examples.test.ts) runs each of those files against fixtures written in the platform's documented payload shape, with no network and no SDK installed. The fixtures aren't captures of live traffic: no platform credentials were used.

| platform | entry point | full example | needs |
|---|---|---|---|
| [Any source](#the-pattern-for-any-chat-source) | `cast.check` | below | nothing |
| [Discord](#discord) | `attachDiscord` | [discord-bot.mjs](../examples/discord-bot.mjs) | discord.js v14, Message Content intent |
| [Twitch, tmi.js](#twitch-with-tmijs) | `attachTwitch` | [twitch-bot.mjs](../examples/twitch-bot.mjs) | tmi.js, the bot is a moderator |
| [Twitch, raw IRC](#twitch-over-raw-irc) | `handleTwitchIrcLine` | [twitch-irc.mjs](../examples/twitch-irc.mjs) | Node 22+ (global WebSocket) |
| [Twitch, EventSub](#twitch-eventsub) | `handleEventSub` | [twitch-eventsub.mjs](../examples/twitch-eventsub.mjs) | an HTTPS endpoint, or a WebSocket session |
| [YouTube Live](#youtube-live) | `pollYouTubeLiveChat` | [youtube-live.mjs](../examples/youtube-live.mjs) | an OAuth token, API quota |
| [Any language (HTTP)](#http-sidecar-any-language) | `castmod serve` | [http-sidecar.mjs](../examples/http-sidecar.mjs) | nothing |
| [Express / Fastify](#express-and-fastify) | middleware | [web-middleware.mjs](../examples/web-middleware.mjs) | nothing |
| [Browser](#browser) | `castmod/web` | [examples/browser/](../examples/browser/) | a bundler or an import map |
| [AI cascade](#ai-cascade) | `Tier0` | [ai-cascade.mjs](../examples/ai-cascade.mjs) | any AI you like |

## The pattern for any chat source

Every adapter does the same three things:
1. Map the platform's message to `{ text, userId, channelId, messageId, timestamp, trusted }`. Use the platform's own timestamp, so replays give the same verdicts.
2. Call `cast.check`.
3. Act on the verdict.

```js
import { Cast } from "castmod";

const cast = new Cast(); // pass { rules } from your private config in production
const reviewQueue = [];
const deleteMessage = (id) => console.log("delete", id);

function onChatMessage(m) {
  const r = cast.check({ text: m.text, userId: m.user, channelId: m.room, messageId: m.id, timestamp: m.sentAt, trusted: m.isMod });
  if (r.verdict === "block") deleteMessage(m.id);
  else if (r.verdict === "escalate") reviewQueue.push({ id: m.id, text: m.text, reasons: r.reasons });
}

onChatMessage({ id: "1", text: "p l a c e h o l d e r b a d w o r d", user: "u1", room: "c1", sentAt: 1767225600000, isMod: false });
onChatMessage({ id: "2", text: "FR33 f.o.l.l.o.w.e.r.s", user: "u2", room: "c1", sentAt: 1767225601000, isMod: false });
console.log(reviewQueue.length); // "1" is printed: one message waits for review
```

`trusted: true` (for moderators and VIPs) skips the flood and repeat checks. Content rules still apply.

## Discord

<!-- from: examples/discord-bot.mjs#moderator -->
```js
/**
 * Wires castmod into any discord.js-like client (anything with `on("messageCreate", fn)`).
 * - block:    the message is deleted and the author timed out for a minute
 * - escalate: `onEscalate` gets it; send it to a mod queue or your AI tier (see ai-cascade.mjs)
 * - allow:    nothing happens
 */
export function createDiscordModerator(client, { cast = new Cast({ rules: defaultRules }), isTrusted, onEscalate = () => {}, log = console.log } = {}) {
  attachDiscord(client, cast, {
    timeoutMs: 60_000,
    isTrusted,
    onFlag: (result, message) => {
      log(`[${result.verdict}] ${message.author.id}: ${message.content} (${result.reasons.join(", ")})`);
      if (result.verdict === "escalate") onEscalate(result, message);
    },
  });
  return cast;
}
```

<!-- from: examples/discord-bot.mjs#main -->
```js
async function main() {
  const { Client, GatewayIntentBits, PermissionFlagsBits } = await import("discord.js");
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
  createDiscordModerator(client, {
    // Mods skip the flood / repeat checks.
    isTrusted: (m) => m.member?.permissions?.has(PermissionFlagsBits.ManageMessages) ?? false,
  });
  await client.login(process.env.DISCORD_TOKEN);
}
```

- **Intents:** turn on the **Message Content** privileged intent in the Developer Portal. Without it, `content` arrives empty and nothing gets checked.
- **Permissions:** Manage Messages (to delete) and Moderate Members (to time out). The bot's role must sit above the roles it moderates.
- **Skipped messages:** bot messages and empty content (attachments only).
- **Edits:** pass `checkEdits: true` to `attachDiscord` to check a message again when its text is edited, so nobody can post something clean and edit spam in. It's off by default. discord.js reports edits only for messages it still holds in memory, so an edit to an old message, or to one from before the bot started, can be missed.
- **Channel id:** it's Discord's `channelId`. To scope behaviour checks per server instead, call `cast.check` yourself with `channelId: message.guildId`.

## Twitch with tmi.js

<!-- from: examples/twitch-bot.mjs#moderator -->
```js
/** Wires castmod into any tmi.js-like client. Mods, VIPs and the broadcaster are trusted by default. */
export function createTwitchModerator(client, { cast = new Cast({ rules: defaultRules }), onEscalate = () => {}, log = console.log } = {}) {
  attachTwitch(client, cast, {
    timeoutSeconds: 30,
    onFlag: (result, channel, tags, text) => {
      log(`[${result.verdict}] ${channel} ${tags.username}: ${text} (${result.reasons.join(", ")})`);
      if (result.verdict === "escalate") onEscalate(result, { channel, tags, text });
    },
  });
  return cast;
}
```

<!-- from: examples/twitch-bot.mjs#main -->
```js
async function main() {
  const { default: tmi } = await import("tmi.js");
  const client = new tmi.Client({
    identity: { username: process.env.TWITCH_BOT_USER, password: process.env.TWITCH_OAUTH },
    channels: [process.env.TWITCH_CHANNEL],
  });
  createTwitchModerator(client);
  await client.connect();
}
```

The bot account must be a **moderator** in the channel to delete messages or time users out. The adapter:
- trusts moderators, VIPs and the broadcaster
- turns tmi's `first-msg` into `newUser`
- calls `cast.noteRaid` on a `raided` event, so a friendly raid's greetings aren't flagged

All three Twitch routes use the same channel id, `#<login>`, so you can switch between them without changing replays or metrics.

## Twitch over raw IRC

No tmi.js: feed every line from `wss://irc-ws.chat.twitch.tv` to this function.

<!-- from: examples/twitch-irc.mjs#moderator -->
```js
/** Returns `onLine(line)`. Feed it every line the socket receives; it answers PINGs via `send`. */
export function createIrcModerator({ cast = new Cast({ rules: defaultRules }), send = () => {}, onBlock = () => {}, onEscalate = () => {} } = {}) {
  return (line) => {
    if (line.startsWith("PING")) return send(`PONG${line.slice(4)}`);
    const out = handleTwitchIrcLine(cast, line); // raid notices call cast.noteRaid() for you
    if (!out?.result) return;
    if (out.result.verdict === "block") onBlock(out.result, out.event);
    else if (out.result.verdict === "escalate") onEscalate(out.result, out.event);
  };
}
```

- **Tags:** request them with `CAP REQ :twitch.tv/tags twitch.tv/commands`. Without tags there are no user ids, timestamps or mod badges.
- **Deleting:** Twitch removed the IRC `/delete` and `/timeout` commands in 2023. Delete through the Helix API with `helixDeleteMessage` (below), using a user token with `moderator:manage:chat_messages`.

## Twitch EventSub

Twitch POSTs `channel.chat.message` and `channel.raid` events to your HTTPS endpoint. Verify the signature, then hand the body to castmod.

<!-- from: examples/twitch-eventsub.mjs#verify -->
```js
/**
 * Checks Twitch's signature: HMAC-SHA256(secret, message id + timestamp + raw body).
 * Also rejects deliveries older than 10 minutes (replay protection, as Twitch recommends).
 */
export function verifyEventSub(headers, rawBody, secret, now = Date.now()) {
  const id = headers["twitch-eventsub-message-id"];
  const ts = headers["twitch-eventsub-message-timestamp"];
  const sig = headers["twitch-eventsub-message-signature"];
  if (!id || !ts || !sig) return false;
  if (Math.abs(now - Date.parse(ts)) > 10 * 60_000) return false;
  const want = Buffer.from(`sha256=${createHmac("sha256", secret).update(id + ts + rawBody).digest("hex")}`);
  const got = Buffer.from(String(sig));
  return got.length === want.length && timingSafeEqual(got, want);
}
```

<!-- from: examples/twitch-eventsub.mjs#handler -->
```js
/**
 * Returns `(headers, rawBody) => { status, body }`: the whole webhook, minus the HTTP server.
 * Handles the verification challenge, signature checks, Twitch's retries (same message id twice),
 * chat messages and raids.
 */
export function createEventSubHandler({ cast = new Cast({ rules: defaultRules }), secret, onBlock = () => {}, onEscalate = () => {}, now = () => Date.now() }) {
  const seen = new Set(); // Twitch may deliver the same notification more than once
  return (headers, rawBody) => {
    if (!verifyEventSub(headers, rawBody, secret, now())) return { status: 403, body: "bad signature" };
    const id = headers["twitch-eventsub-message-id"];
    const type = headers["twitch-eventsub-message-type"];
    const body = JSON.parse(rawBody);
    if (type === "webhook_callback_verification") return { status: 200, body: body.challenge };
    if (type !== "notification") return { status: 204, body: "" }; // e.g. revocation
    if (seen.has(id)) return { status: 204, body: "" };
    seen.add(id);
    if (seen.size > 10_000) seen.delete(seen.values().next().value);

    const out = handleEventSub(cast, body, { timestamp: headers["twitch-eventsub-message-timestamp"] });
    if (out?.kind === "message") {
      if (out.result.verdict === "block") onBlock(out.result, out.event);
      else if (out.result.verdict === "escalate") onEscalate(out.result, out.event);
    }
    return { status: 204, body: "" };
  };
}
```

<!-- from: examples/twitch-eventsub.mjs#helix -->
```js
/** Deletes one chat message: DELETE /helix/moderation/chat. */
export function helixDeleteMessage({ fetch: http = fetch, clientId, token, broadcasterId, moderatorId, messageId }) {
  const q = new URLSearchParams({ broadcaster_id: broadcasterId, moderator_id: moderatorId, message_id: messageId });
  return http(`https://api.twitch.tv/helix/moderation/chat?${q}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}`, "client-id": clientId },
  });
}
```

- **Subscriptions:** subscribe to `channel.chat.message` (it needs `user:read:chat`, plus `user:bot` or `channel:bot`) and to `channel.raid` with `to_broadcaster_user_id` = your channel.
- **WebSocket transport:** pass each frame to `handleEventSub(cast, frame)`. Frames carry their own timestamp.
- **Timestamps:** EventSub events have no timestamp field. Pass the delivery timestamp (the handler does), or replays won't be deterministic.

## YouTube Live

<!-- from: examples/youtube-live.mjs#moderator -->
```js
/**
 * Runs the poll loop until `signal` aborts. `fetch` and `sleep` are injectable so the loop can be
 * replayed from recorded API pages.
 */
export function runYouTubeModerator({ cast = new Cast({ rules: defaultRules }), liveChatId, accessToken, signal, fetch, sleep, onEscalate = () => {}, log = console.log }) {
  return pollYouTubeLiveChat(cast, {
    liveChatId,
    accessToken,
    signal,
    fetch,
    sleep,
    onFlag: (result, item) => {
      log(`[${result.verdict}] ${item.authorDetails.displayName ?? item.authorDetails.channelId}: ${item.snippet.displayMessage} (${result.reasons.join(", ")})`);
      if (result.verdict === "escalate") onEscalate(result, item);
    },
  });
}
```

- **Finding the chat:** get `liveChatId` from `videos.list?part=liveStreamingDetails` (`activeLiveChatId`). Deleting needs an OAuth token with the `youtube.force-ssl` scope.
- **Quota:** every list call costs Data API quota. The poller honours `pollingIntervalMillis` and waits at least 1 s between polls.
- **What's checked:** only `textMessageEvent` items. Super Chats and memberships are skipped, so check `superChatDetails.userComment` yourself if you need to.
- **Errors:** the loop throws on HTTP errors, for example when the chat has ended. Catch it and stop.
- **Custom fetching:** if you fetch pages yourself, call `moderateYouTubeItems(cast, items)`, which makes no network calls.

## HTTP sidecar (any language)

Run castmod next to your bot and call it over loopback. The CLI is the quickest way:

```bash
npx castmod serve --config rules.json --watch
```

```bash
curl -s localhost:8787/v1/check -d '{"text":"FR33 f0ll0wers","user_id":"u1","channel_id":"c1","timestamp":1767225600000}'
```

The response:

```json
{"verdict":"escalate","score":45,"reasons":["spam.engagement_bait"],"features":1538}
```

The same server embedded in Node, and a batch client that fails toward escalate:

<!-- from: examples/http-sidecar.mjs#sidecar -->
```js
/** Starts the castmod HTTP API. Binds 127.0.0.1 unless you pass another host. Resolves to the server. */
export function startSidecar({ port = 8787, host = "127.0.0.1", config = { rules: defaultRules }, token } = {}) {
  const cast = new Cast(config);
  const server = createHttpServer(cast, { token });
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}
```

<!-- from: examples/http-sidecar.mjs#client -->
```js
/**
 * Client: moderate many messages in one round trip with POST /v1/batch.
 * Results come back in the same order. If the sidecar is down, fail toward escalate, never allow.
 */
export async function moderateBatch(baseUrl, messages, { fetch: http = fetch } = {}) {
  try {
    const res = await http(`${baseUrl}/v1/batch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages }),
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) throw new Error(`castmod sidecar: HTTP ${res.status}`);
    return (await res.json()).results;
  } catch {
    return messages.map(() => ({ verdict: "escalate", score: 0, reasons: ["sidecar.unavailable"], features: 0 }));
  }
}
```

Python, standard library only. The test runs this block when Python is installed; with no server running, it prints the escalate fallback:

```python
import json, urllib.request

def moderate(messages):
    req = urllib.request.Request("http://127.0.0.1:8787/v1/batch",
                                 data=json.dumps({"messages": messages}).encode(),
                                 headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=2) as res:
            return json.load(res)["results"]
    except OSError:  # sidecar down: fail toward review, never toward allow
        return [{"verdict": "escalate", "reasons": ["sidecar.unavailable"]} for _ in messages]

print(moderate([{"text": "hello chat!", "user_id": "u1", "channel_id": "c1"}]))
```

| endpoint | use it for |
|---|---|
| `POST /v1/check` | one message |
| `POST /v1/batch` | up to 10,000 messages per round trip, results in order |
| `POST /v1/tsv` | the fast path (see `encodeTsv` in [API.md](API.md#encodetsv)) |
| `POST /v1/explain` | debugging; side-effect free |
| `POST /v1/raid` | announce a friendly raid (protect it with `--token`) |
| `GET /healthz` · `GET /metrics` | liveness plus fingerprint · Prometheus |

The server binds 127.0.0.1 by default. To use more cores, run `--shards N` with `userScope: "channel"`. Production setup: [OPERATIONS.md](OPERATIONS.md).

## Express and Fastify

For user-submitted text on your own site: chat posts, comments, usernames.

<!-- from: examples/web-middleware.mjs#express -->
```js
/**
 * Express / Connect middleware. Reads req.body[field] (use express.json() first).
 * block -> 422 with the reasons; escalate -> continues, with req.cast set so the handler can
 * queue it for review; allow -> continues.
 */
export function castMiddleware({ cast = new Cast(), field = "text" } = {}) {
  return (req, res, next) => {
    const text = req.body?.[field];
    if (typeof text !== "string") return next();
    const result = cast.check({ text, userId: req.user?.id ?? req.ip, channelId: req.body.channelId, timestamp: Date.now() });
    req.cast = result;
    if (result.verdict === "block") return res.status(422).json({ error: "message blocked", reasons: result.reasons });
    next();
  };
}
```

<!-- from: examples/web-middleware.mjs#fastify -->
```js
/** Fastify preHandler hook: fastify.addHook("preHandler", castHook()). Same verdict handling. */
export function castHook({ cast = new Cast(), field = "text" } = {}) {
  return async (request, reply) => {
    const text = request.body?.[field];
    if (typeof text !== "string") return;
    const result = cast.check({ text, userId: request.user?.id ?? request.ip, channelId: request.body.channelId, timestamp: Date.now() });
    request.cast = result;
    if (result.verdict === "block") return reply.code(422).send({ error: "message blocked", reasons: result.reasons });
  };
}
```

## Browser

`castmod/web` is the engine with no Node-only imports, so it runs in browsers, Deno, Bun and edge workers. A test checks that verdicts there are byte-identical to Node's.

<!-- from: examples/browser/app.mjs#filter -->
```js
/** Returns check(text) -> { verdict, reasons, hint } for a chat input. */
export function createChatFilter({ cast = new Cast(), channelId = "web" } = {}) {
  const hints = {
    allow: "",
    escalate: "This message will be reviewed before it appears.",
    block: "This message can't be sent.",
  };
  return (text, userId = "me") => {
    const { verdict, reasons } = cast.check({ text, userId, channelId, timestamp: Date.now() });
    return { verdict, reasons, hint: hints[verdict] };
  };
}
```

[examples/browser/index.html](../examples/browser/index.html) wires this to a form. A bundler resolves `castmod/web` from `node_modules`; without one, use an import map.

## AI cascade

<!-- from: examples/ai-cascade.mjs#cascade -->
```js
/** Builds the cascade. `ai` is any AiModerator; the default calls OpenAI's moderation endpoint. */
export function createCascade({ cast = new Cast({ rules: defaultRules }), ai = openAiModerator({ apiKey: process.env.OPENAI_API_KEY ?? "" }) } = {}) {
  return new Tier0(cast, {
    ai,
    budgetPerMinute: 60, // per channel; beyond it the overBudget policy applies
    overBudget: "escalate", // unresolved: leave it for a human / queue rather than guess
    onError: "escalate", // AI down? never silently allow
  });
}
```

Call `tier0.moderate(msg)` wherever you would call `cast.check(msg)`. It answers `allow` and `block` straight from castmod, and only waits for the AI on escalations. Any model fits the `AiModerator` shape:

```js
import { Cast, Tier0 } from "castmod";

// Stand-in for your model client: returns "harmful" for one placeholder word.
const myLlm = { classify: async (items) => items.map((x) => ({ harmful: x.text.includes("fakeinsult"), label: "insult" })) };

const ai = async (batch) => {
  const res = await myLlm.classify(batch.map((r) => ({ text: r.text, hint: r.reasons.join(",") })));
  return res.map((x) => ({ verdict: x.harmful ? "block" : "allow", reason: x.label }));
};
const tier0 = new Tier0(new Cast(), { ai });
await tier0.moderate({ text: "you are a fakeinsult", channelId: "c1", timestamp: 1767225600000 }); // { verdict: "block", decidedBy: "ai" }
```

What each request carries:
- `text`: the original
- `normalized`: castmod's folded form
- `reasons`: why castmod escalated

Decisions come back one per request, in order.

What it does:
- **Dedupe:** identical normalized texts share one AI answer.
- **Budget:** each channel has a token bucket, so a raid can't run up the bill.
- **Never silently allows:** on an AI error or an exhausted budget, the verdict stays `escalate` by default.

## Next steps

- Look up any option used above: [API.md](API.md).
- Running it in production (sharding, monitoring, reloads): [OPERATIONS.md](OPERATIONS.md).
- For AI coding assistants, the same integration rules in one file: [AGENTS.md](../AGENTS.md).
- Why the cascade is built this way, and its limits: [RATIONALE.md](RATIONALE.md), [LIMITATIONS.md](LIMITATIONS.md).
