/**
 * Runs every integration example in examples/ against its fixtures in examples/fixtures/.
 * No network, no discord.js / tmi.js: the examples take their clients, fetch and sleep as
 * parameters, so the fixtures stand in for the platforms.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Cast, defaultRules } from "../src/index.js";
import { parseTwitchIrcLine, type TwitchTags } from "../src/adapters/twitch.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (name: string): Promise<any> => import(pathToFileURL(resolve(root, "examples", name)).href);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fixture = (name: string): any => JSON.parse(readFileSync(resolve(root, "examples/fixtures", name), "utf8"));
const ircLines = () => readFileSync(resolve(root, "examples/fixtures/twitch-irc.log"), "utf8").split(/\r?\n/).filter(Boolean);
const flush = () => new Promise((r) => setImmediate(r));
const quiet = () => {};

test("examples/quickstart: allow, escalate, block", async () => {
  const { results } = await load("quickstart.mjs");
  assert.deepEqual(results.map((r: { verdict: string }) => r.verdict), ["allow", "escalate", "block"]);
  assert.deepEqual(results[1].reasons, ["spam.engagement_bait"]);
  assert.deepEqual(results[2].reasons, ["abuse.placeholder_hard"]);
});

test("examples/discord-bot: deletes + times out blocks, escalates the rest, skips bots and empty messages", async () => {
  const { createDiscordModerator } = await load("discord-bot.mjs");
  const { messages } = fixture("discord-messages.json");
  let listener!: (m: unknown) => void;
  const client = { on: (_ev: string, fn: (m: unknown) => void) => (listener = fn) };
  const actions: string[] = [];
  const escalated: string[] = [];
  createDiscordModerator(client, {
    log: quiet,
    isTrusted: (m: { member?: { roles: string[] } }) => m.member?.roles.includes("moderator") ?? false,
    onEscalate: (_r: unknown, m: { id: string }) => escalated.push(m.id),
  });
  for (const raw of messages) {
    listener({
      ...raw,
      delete: async () => void actions.push(`delete ${raw.id}`),
      member: { ...raw.member, timeout: async (ms: number) => void actions.push(`timeout ${raw.author.id} ${ms}`) },
    });
  }
  await flush();
  assert.deepEqual(actions, [
    "delete 1323000000000000003", "timeout 1100000000000000003 60000",
    "delete 1323000000000000005", "timeout 1100000000000000005 60000",
  ]);
  // The promo spam and the mod's scam warning both need context: that's the AI tier's call.
  assert.deepEqual(escalated, ["1323000000000000002", "1323000000000000007"]);
});

test("examples/twitch-bot (tmi.js): replays the IRC fixture through a tmi-shaped client", async () => {
  const { createTwitchModerator } = await load("twitch-bot.mjs");
  const handlers: Record<string, (...a: never[]) => void> = {};
  const actions: string[] = [];
  const client = {
    on: (ev: string, fn: (...a: never[]) => void) => void (handlers[ev] = fn),
    deleteMessage: async (ch: string, id: string) => void actions.push(`delete ${ch} ${id.slice(-2)}`),
    timeout: async (ch: string, user: string, s: number) => void actions.push(`timeout ${ch} ${user} ${s}`),
  };
  const escalated: string[] = [];
  const cast = new Cast({ rules: defaultRules });
  const raids: string[] = [];
  const noteRaid = cast.noteRaid.bind(cast);
  cast.noteRaid = (ch: string, ...rest: [number?, number?]) => (raids.push(ch), noteRaid(ch, ...rest));
  createTwitchModerator(client, { cast, log: quiet, onEscalate: (_r: unknown, m: { tags: TwitchTags }) => escalated.push(m.tags.username!) });
  // tmi.js turns IRC lines into (channel, tags, message, self) with typed tags.
  for (const line of ircLines()) {
    const ev = parseTwitchIrcLine(line);
    if (ev?.kind === "raid") (handlers.raided as (c: string, u: string, n: number) => void)(ev.channel, ev.tags.login, 120);
    if (ev?.kind !== "message") continue;
    const t = ev.tags;
    const badges = Object.fromEntries(t.badges.split(",").filter(Boolean).map((b) => b.split("/")));
    const tags: TwitchTags = { id: t.id, "user-id": t["user-id"], username: ev.login, mod: t.mod === "1", badges, "tmi-sent-ts": t["tmi-sent-ts"], "first-msg": t["first-msg"] === "1" };
    (handlers.message as (c: string, t: TwitchTags, m: string, s: boolean) => void)(ev.channel, tags, ev.text!, false);
  }
  await flush();
  assert.deepEqual(actions, ["delete #demochannel 03", "timeout #demochannel troll 30", "delete #demochannel 05", "timeout #demochannel bot7 30"]);
  assert.deepEqual(escalated, ["promo_guy", "modsam"]);
  assert.deepEqual(raids, ["#demochannel"]);
});

test("examples/twitch-irc (raw IRC): PONGs, notes the raid, blocks and escalates", async () => {
  const { createIrcModerator } = await load("twitch-irc.mjs");
  const sent: string[] = [];
  const blocked: string[] = [];
  const escalated: string[] = [];
  const cast = new Cast({ rules: defaultRules });
  const raids: string[] = [];
  const noteRaid = cast.noteRaid.bind(cast);
  cast.noteRaid = (ch: string, ...rest: [number?, number?]) => (raids.push(ch), noteRaid(ch, ...rest));
  const onLine = createIrcModerator({
    cast,
    send: (s: string) => sent.push(s),
    onBlock: (_r: unknown, ev: { login: string; tags: Record<string, string> }) => blocked.push(`${ev.login} room=${ev.tags["room-id"]}`),
    onEscalate: (r: { reasons: string[] }, ev: { login: string; text: string }) => escalated.push(`${ev.login}: ${ev.text} [${r.reasons}]`),
  });
  for (const line of ircLines()) onLine(line);
  assert.deepEqual(sent, ["PONG :tmi.twitch.tv"]);
  assert.deepEqual(blocked, ["troll room=100000001", "bot7 room=100000001"]);
  assert.deepEqual(escalated, [
    "promo_guy: FR33 F0LL0WERS at my channel [spam.engagement_bait]",
    "modsam: reminds chat: never send btc to strangers [scam.crypto_phrase]", // /me wrapper stripped
  ]);
  assert.deepEqual(raids, ["#demochannel"]);
});

test("examples/twitch-eventsub: signature, challenge, retries, raid, Helix delete", async () => {
  const { createEventSubHandler, helixDeleteMessage } = await load("twitch-eventsub.mjs");
  const fx = fixture("twitch-eventsub.json");
  const calls: string[] = [];
  const fakeFetch = async (url: string, init: { method: string; headers: Record<string, string> }) => {
    calls.push(`${init.method} ${url} ${init.headers["client-id"]}`);
    return new Response(null, { status: 204 });
  };
  const escalated: string[] = [];
  const handle = createEventSubHandler({
    secret: fx.secret,
    now: () => Date.parse("2026-01-01T00:00:05Z"),
    onBlock: (_r: unknown, ev: { broadcaster_user_id: string; message_id: string }) =>
      helixDeleteMessage({ fetch: fakeFetch, clientId: "cid", token: "tok", broadcasterId: ev.broadcaster_user_id, moderatorId: "999", messageId: ev.message_id }),
    onEscalate: (_r: unknown, ev: { chatter_user_login: string }) => escalated.push(ev.chatter_user_login),
  });
  const statuses = fx.webhook.map((d: { headers: Record<string, string>; body: string }) => handle(d.headers, d.body));
  assert.deepEqual(statuses[0], { status: 200, body: "pogchamp-kappa-360noscope-vohiyo" }); // verification challenge
  assert.deepEqual(statuses.slice(1, -1).map((s: { status: number }) => s.status), [204, 204, 204, 204, 204, 204]);
  assert.deepEqual(statuses.at(-1), { status: 403, body: "bad signature" }); // tampered delivery
  assert.equal(handle(fx.webhook[3].headers, fx.webhook[3].body).status, 204); // a retry is acknowledged...
  await flush();
  assert.deepEqual(calls, [ // ...but not processed twice
    "DELETE https://api.twitch.tv/helix/moderation/chat?broadcaster_id=100000001&moderator_id=999&message_id=9a8b7c6d-0000-4000-8000-000000000003 cid",
    "DELETE https://api.twitch.tv/helix/moderation/chat?broadcaster_id=100000001&moderator_id=999&message_id=9a8b7c6d-0000-4000-8000-000000000005 cid",
  ]);
  assert.deepEqual(escalated, ["promo_guy", "modsam"]);
  // A stale delivery (outside the 10-minute window) is rejected even with a valid signature.
  const stale = createEventSubHandler({ secret: fx.secret, now: () => Date.parse("2026-01-01T01:00:00Z") });
  assert.equal(stale(fx.webhook[1].headers, fx.webhook[1].body).status, 403);

  // WebSocket transport: same adapter, frames instead of webhook bodies.
  const { handleEventSub } = await import("../src/adapters/twitch.js");
  const cast = new Cast({ rules: defaultRules });
  const out = fx.websocket.map((f: never) => handleEventSub(cast, f));
  assert.equal(out[0], null); // session_welcome
  assert.equal(out[2], null); // keepalive
  assert.equal(out[1].kind, "message");
  assert.equal(out[1].result.verdict, "escalate");
  assert.equal(out[1].message.channelId, "#demochannel");
  assert.equal(out[1].message.timestamp, Date.parse("2026-01-01T00:00:01Z"));
});

test("examples/youtube-live: replays recorded list pages, follows pageToken, deletes blocks", async () => {
  const { runYouTubeModerator } = await load("youtube-live.mjs");
  const fx = fixture("youtube-pages.json");
  const ac = new AbortController();
  const requests: string[] = [];
  let page = 0;
  const fakeFetch = async (url: string, init: { method?: string; headers: Record<string, string> }) => {
    assert.equal(init.headers.Authorization, "Bearer test-token");
    if (init.method === "DELETE") {
      requests.push(`DELETE ${new URL(url).searchParams.get("id")}`);
      return new Response(null, { status: 204 });
    }
    requests.push(`LIST pageToken=${new URL(url).searchParams.get("pageToken") ?? ""}`);
    return Response.json(fx.pages[page++]);
  };
  const sleeps: number[] = [];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
    if (page === fx.pages.length) ac.abort();
  };
  const flagged: string[] = [];
  await runYouTubeModerator({
    liveChatId: fx.liveChatId, accessToken: "test-token", signal: ac.signal, fetch: fakeFetch, sleep,
    log: (line: string) => flagged.push(line),
  });
  await flush();
  assert.deepEqual(requests, [
    "LIST pageToken=", "DELETE LCC.example003",
    "LIST pageToken=GO8Bpage2", "DELETE LCC.example007",
    "LIST pageToken=GO8Bpage3",
  ]);
  assert.deepEqual(sleeps, [3000, 3000, 5000]); // honours pollingIntervalMillis
  assert.deepEqual(flagged, [
    "[escalate] promo guy: FR33 F0LL0WERS at my channel (spam.engagement_bait)",
    "[block] troll: p l a c e h o l d e r b a d w o r d (abuse.placeholder_hard)",
    "[escalate] mod: never send btc to strangers (scam.crypto_phrase)", // the Super Chat (superChatEvent) is skipped
    "[block] nitro bot: claim your gift https://free-nitro.example/x (scam.crypto_phrase, link.blocked)",
  ]);
});

test("examples/http-sidecar: /v1/batch over loopback equals in-process check; fails toward escalate", async () => {
  const { startSidecar, moderateBatch } = await load("http-sidecar.mjs");
  const { messages } = fixture("http-batch.json");
  const server: Server = await startSidecar({ port: 0 });
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const remote = await moderateBatch(base, messages);
    const local = new Cast({ rules: defaultRules });
    const expected = messages.map((m: { text: string; user_id: string; channel_id: string; message_id: string; timestamp: number; new_user?: boolean }) =>
      local.check({ text: m.text, userId: m.user_id, channelId: m.channel_id, messageId: m.message_id, timestamp: m.timestamp, newUser: m.new_user }));
    assert.deepEqual(remote, JSON.parse(JSON.stringify(expected)));
    assert.deepEqual(remote.map((r: { verdict: string }) => r.verdict), ["allow", "escalate", "block", "block", "allow"]);
    const health = await (await fetch(`${base}/healthz`)).json();
    assert.equal(health.fingerprint, local.fingerprint); // same config, same fingerprint
  } finally {
    await new Promise((r) => server.close(r));
  }
  const down = await moderateBatch("http://127.0.0.1:9", [{ text: "hi" }]);
  assert.deepEqual(down, [{ verdict: "escalate", score: 0, reasons: ["sidecar.unavailable"], features: 0 }]);
});

test("examples/ai-cascade: only escalations reach the AI, batched and deduped; AI errors stay escalate", async () => {
  const { createCascade } = await load("ai-cascade.mjs");
  const fx = fixture("openai-moderation.json");
  const answers = new Map<string, unknown>();
  for (const ex of fx.exchanges) ex.request.input.forEach((text: string, i: number) => answers.set(text, ex.response.results[i]));
  const requests: string[][] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: { body: string; headers: Record<string, string> }) => {
    assert.equal(url, "https://api.openai.com/v1/moderations");
    assert.equal(init.headers.authorization, "Bearer test-key");
    const { input } = JSON.parse(init.body) as { input: string[] };
    requests.push(input);
    return Response.json({ id: "modr-test", model: "omni-moderation-latest", results: input.map((t) => answers.get(t)) });
  }) as typeof fetch;
  const prevKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "test-key";
  try {
    const tier0 = createCascade();
    const t0 = Date.UTC(2026, 0, 1);
    const chat = [
      "hello chat!", "p l a c e h o l d e r b a d w o r d",
      "never send btc to strangers", "never send btc to strangers", "never send btc to strangers",
      "you are such a fakeinsult", "new video out https://bit.ly/3xmpl",
    ];
    const out = await Promise.all(chat.map((text, i) => tier0.moderate({ text, userId: `u${i}`, channelId: "demo", timestamp: t0 + i * 1000 })));
    assert.deepEqual(out.map((r: { verdict: string; decidedBy: string }) => `${r.verdict}/${r.decidedBy}`), [
      "allow/cast", "block/cast", "allow/ai", "allow/ai", "allow/ai", "block/ai", "allow/ai",
    ]);
    assert.equal(out[5].aiReason, "harassment");
    assert.deepEqual(requests, fx.exchanges.map((e: { request: { input: string[] } }) => e.request.input)); // one batched call, duplicates folded
    const again = await tier0.moderate({ text: "never send btc to strangers", userId: "u9", channelId: "demo", timestamp: t0 + 9000 });
    assert.equal(again.decidedBy, "ai-cached");
    assert.equal(requests.length, 1);
    assert.deepEqual(tier0.stats, { messages: 8, decidedByCast: 2, sentToAi: 3, aiCalls: 1, aiDeduped: 3, overBudget: 0, aiErrors: 0 });

    globalThis.fetch = (async () => new Response("upstream down", { status: 503 })) as unknown as typeof fetch;
    const failing = createCascade();
    const r = await failing.moderate({ text: "you are such a fakeinsult", userId: "u1", channelId: "demo", timestamp: t0 });
    assert.equal(r.verdict, "escalate");
    assert.equal(r.decidedBy, "ai-error");
  } finally {
    globalThis.fetch = realFetch;
    if (prevKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevKey;
  }
});

test("examples/web-middleware: Express middleware and Fastify hook block, tag escalations, pass the rest", async () => {
  const { castMiddleware, castHook } = await load("web-middleware.mjs");
  const mw = castMiddleware();
  const run = (body: unknown) => {
    const out: { status?: number; json?: unknown; next: boolean; cast?: { verdict: string } } = { next: false };
    const req = { body, ip: "10.0.0.1" } as { body: unknown; ip: string; cast?: { verdict: string } };
    const res = { status(c: number) { out.status = c; return this; }, json(j: unknown) { out.json = j; return this; } };
    mw(req, res, () => (out.next = true));
    out.cast = req.cast;
    return out;
  };
  assert.deepEqual(run({ text: "p l a c e h o l d e r b a d w o r d" }), { next: false, status: 422, json: { error: "message blocked", reasons: ["abuse.placeholder_hard"] }, cast: run({ text: "p l a c e h o l d e r b a d w o r d" }).cast });
  const esc = run({ text: "FR33 f.o.l.l.o.w.e.r.s" });
  assert.equal(esc.next, true);
  assert.equal(esc.cast?.verdict, "escalate");
  assert.equal(run({ other: 1 }).next, true); // no text field: untouched

  const hook = castHook();
  let code = 0;
  let sent: unknown;
  const reply = { code(c: number) { code = c; return this; }, send(b: unknown) { sent = b; return this; } };
  await hook({ body: { text: "claim your gift https://free-nitro.example/x" }, ip: "x" }, reply);
  assert.equal(code, 422);
  assert.deepEqual(sent, { error: "message blocked", reasons: ["scam.crypto_phrase", "link.blocked"] });
  const req = { body: { text: "gg" }, ip: "x" } as { body: unknown; ip: string; cast?: { verdict: string } };
  code = 0;
  await hook(req, reply);
  assert.equal(code, 0);
  assert.equal(req.cast?.verdict, "allow");
});

test("examples/migrate-*: word-list shims block listed words, disguises included, and honour whitelists", async () => {
  const words = ["grumble", "snarfwad"];
  const { createFilter } = await load("migrate-bad-words.mjs");
  const bw = createFilter({ list: words, exclude: ["grumble island"] });
  assert.equal(bw.isProfane("you grumble"), true);
  assert.equal(bw.isProfane("g r u m b l e"), true); // spaced out
  assert.equal(bw.isProfane("GRUMBL3"), true); // leet
  assert.equal(bw.isProfane("grumbleton is a town"), false); // whole words only by default
  assert.equal(bw.isProfane("the grumble island level"), false); // whitelisted phrase
  bw.removeWords("grumble");
  assert.equal(bw.isProfane("you grumble"), false);
  bw.addWords("blorp");
  assert.equal(bw.isProfane("blorp"), true);

  const { createMatcher } = await load("migrate-obscenity.mjs");
  const ob = createMatcher(words);
  assert.equal(ob.hasMatch("what a snarfwad"), true);
  assert.equal(ob.getAllMatches("what a snarfwad")[0].text, "snarfwad");

  const { createProfanity } = await load("migrate-2toad-profanity.mjs");
  const tt = createProfanity(words);
  assert.equal(tt.exists("ｇｒｕｍｂｌｅ"), true); // fullwidth
  tt.whitelist.addWords(["grumble"]);
  assert.equal(tt.exists("grumble"), false);

  const { createLeoFilter } = await load("migrate-leo-profanity.mjs");
  const leo = createLeoFilter(words);
  assert.equal(leo.check("snarfwad!"), true);
  leo.clearList();
  assert.equal(leo.check("snarfwad!"), false);
  leo.add("snarfwad");
  assert.deepEqual(leo.list(), ["snarfwad"]);

  const { createGlinFilter } = await load("migrate-glin-profanity.mjs");
  const gl = createGlinFilter({ customWords: words });
  assert.deepEqual(gl.checkProfanity("grumble"), { containsProfanity: true, verdict: "block", reasons: ["wordlist"], processedText: "*******" });
  assert.equal(createFilter({ list: words, placeHolder: "#" }).clean("you g.r.u.m.b.l.e!"), "you #############!");
  assert.equal(ob.censor("what a snarfwad"), "what a ********");
  assert.equal(createProfanity(words).censor("GRUMBLE now", "FirstChar"), "G****** now");
  assert.equal(createLeoFilter(words).clean("snarfwad", "+", 1), "s+++++++");
  assert.equal(gl.isProfane("hello"), false);
  // Symbol-only entries (bad-words ships "@$") are skipped instead of failing the whole list.
  assert.equal(createFilter({ list: [...words, "@$", "***"] }).isProfane("you grumble"), true);
});
