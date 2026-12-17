// Twitch chat bot over IRC with tmi.js: blocked messages are deleted, friendly raids are noted.
//
// Run it for real:
//   npm i tmi.js
//   TWITCH_BOT_USER=... TWITCH_OAUTH=oauth:... TWITCH_CHANNEL=... node examples/twitch-bot.mjs
// The bot account must be a moderator in the channel to delete messages.
//
// No tmi.js? twitch-irc.mjs speaks raw IRC over WebSocket; twitch-eventsub.mjs uses EventSub.
// Tested without tmi.js or a network in test/examples.test.ts (fixtures/twitch-irc.log).
import { pathToFileURL } from "node:url";
import { Cast, defaultRules } from "castmod";
import { attachTwitch } from "castmod/adapters/twitch";

// #region moderator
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
// #endregion

// #region main
async function main() {
  const { default: tmi } = await import("tmi.js");
  const client = new tmi.Client({
    identity: { username: process.env.TWITCH_BOT_USER, password: process.env.TWITCH_OAUTH },
    channels: [process.env.TWITCH_CHANNEL],
  });
  createTwitchModerator(client);
  await client.connect();
}
// #endregion

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
