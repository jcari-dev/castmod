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
