import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules } from "../src/index.js";
import { attachDiscord, type DiscordMessageLike } from "../src/adapters/discord.js";
import { attachTwitch, type TwitchTags } from "../src/adapters/twitch.js";
import { moderateYouTubeItems } from "../src/adapters/youtube.js";

const flush = () => new Promise((r) => setImmediate(r));

test("discord: deletes and times out on block, ignores bots", async () => {
  let listener!: (m: DiscordMessageLike) => void;
  const client = { on: (_: "messageCreate", fn: (m: DiscordMessageLike) => void) => (listener = fn) };
  const flagged: string[] = [];
  attachDiscord(client, new Cast({ rules: defaultRules }), { timeoutMs: 1000, onFlag: (r) => flagged.push(r.verdict) });
  const log: string[] = [];
  const msg = (content: string, bot = false): DiscordMessageLike => ({
    id: "1", content, channelId: "c", author: { id: "u", bot },
    member: { timeout: async (ms) => void log.push(`timeout ${ms}`) },
    delete: async () => void log.push(`delete ${content}`),
  });
  listener(msg("hello"));
  listener(msg("placeholderbadword"));
  listener(msg("placeholderbadword", true));
  await flush();
  assert.deepEqual(log, ["delete placeholderbadword", "timeout 1000"]);
  assert.deepEqual(flagged, ["block"]);
});

test("twitch: mods are trusted, blocked messages deleted", async () => {
  let listener!: (channel: string, tags: TwitchTags, message: string, self: boolean) => void;
  const log: string[] = [];
  const client = {
    on: (ev: string, fn: (...a: never[]) => void) => {
      if (ev === "message") listener = fn as unknown as typeof listener;
    },
    deleteMessage: async (ch: string, id: string) => void log.push(`delete ${ch} ${id}`),
  };
  attachTwitch(client, new Cast({ rules: defaultRules }));
  listener("#c", { id: "a", "user-id": "1", username: "x" }, "spam-domain.example", false);
  listener("#c", { id: "b", "user-id": "2", username: "m", mod: true }, "visit randomsite.xyz", false);
  listener("#c", { id: "c", "user-id": "3" }, "placeholderbadword", true); // self
  await flush();
  assert.deepEqual(log, ["delete #c a"]);
});

test("youtube: moderates text messages only, maps authors", () => {
  const cast = new Cast({ rules: defaultRules });
  const item = (id: string, text: string, type = "textMessageEvent") => ({
    id,
    snippet: { type, liveChatId: "L", publishedAt: "2026-01-01T00:00:00Z", textMessageDetails: { messageText: text } },
    authorDetails: { channelId: "UC1" },
  });
  const flagged = moderateYouTubeItems(cast, [item("1", "hi"), item("2", "free followers"), item("3", "placeholderbadword", "superChatEvent")]);
  assert.deepEqual(flagged.map((f) => [f.item.id, f.result.verdict]), [["2", "escalate"]]);
});

test("twitch raw IRC: tag unescaping, ignored commands, ACTION, first-msg -> newUser", async () => {
  const { parseTwitchIrcLine, twitchIrcToMessage } = await import("../src/adapters/twitch.js");
  assert.equal(parseTwitchIrcLine("PING :tmi.twitch.tv"), null);
  assert.equal(parseTwitchIrcLine(":tmi.twitch.tv 001 bot :Welcome"), null);
  assert.equal(parseTwitchIrcLine("@msg-id=sub :tmi.twitch.tv USERNOTICE #c :hi"), null);
  const ev = parseTwitchIrcLine("@badges=vip/1;first-msg=1;id=x;system-msg=a\\sb\\:c\\\\d;tmi-sent-ts=5;user-id=7 :u!u@u PRIVMSG #c :\u0001ACTION waves\u0001\r\n")!;
  assert.equal(ev.tags["system-msg"], "a b;c\\d");
  assert.equal(ev.text, "waves");
  assert.deepEqual(twitchIrcToMessage(ev), { text: "waves", userId: "7", channelId: "#c", messageId: "x", timestamp: 5, trusted: true, newUser: true });
  assert.equal(parseTwitchIrcLine(":u!u@u PRIVMSG #c :a :colon: inside")!.text, "a :colon: inside");
});

test("twitch EventSub: webhook body, unknown types ignored, raid notes the raided channel", async () => {
  const { handleEventSub } = await import("../src/adapters/twitch.js");
  const cast = new Cast({ rules: defaultRules });
  const ev = { broadcaster_user_id: "1", broadcaster_user_login: "chan", chatter_user_id: "2", message_id: "m", message: { text: "placeholderbadword" }, badges: [] };
  const r = handleEventSub(cast, { subscription: { type: "channel.chat.message" }, event: ev }, { timestamp: "2026-01-01T00:00:00Z" });
  assert.equal(r?.kind === "message" && r.result.verdict, "block");
  assert.equal(handleEventSub(cast, { subscription: { type: "channel.follow" }, event: {} }), null);
  assert.deepEqual(handleEventSub(cast, { subscription: { type: "channel.raid" }, event: { to_broadcaster_user_login: "chan" } }), { kind: "raid", channelId: "#chan" });
  const mod = handleEventSub(cast, { subscription: { type: "channel.chat.message" }, event: { ...ev, badges: [{ set_id: "moderator" }] } });
  assert.equal(mod?.kind === "message" && mod.message.trusted, true);
});
