// Twitch chat over raw IRC (WebSocket), no tmi.js: the smallest possible Twitch bot.
//
// Run it for real (Node 22+, which has a global WebSocket):
//   TWITCH_BOT_USER=... TWITCH_OAUTH=oauth:... TWITCH_CHANNEL=... \
//   TWITCH_CLIENT_ID=... TWITCH_MODERATOR_ID=... node examples/twitch-irc.mjs
// Deleting uses the Helix API (Twitch removed IRC /delete in 2023), so the token needs
// moderator:manage:chat_messages and the bot must be a moderator.
//
// Tested without a network in test/examples.test.ts (fixtures/twitch-irc.log).
import { pathToFileURL } from "node:url";
import { Cast, defaultRules } from "castmod";
import { handleTwitchIrcLine } from "castmod/adapters/twitch";
import { helixDeleteMessage } from "./twitch-eventsub.mjs";

// #region moderator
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
// #endregion

async function main() {
  const env = process.env;
  const ws = new WebSocket("wss://irc-ws.chat.twitch.tv:443");
  const send = (s) => ws.send(s);
  const onLine = createIrcModerator({
    send,
    onBlock: (result, ev) =>
      helixDeleteMessage({ clientId: env.TWITCH_CLIENT_ID, token: env.TWITCH_OAUTH.replace(/^oauth:/, ""), broadcasterId: ev.tags["room-id"], moderatorId: env.TWITCH_MODERATOR_ID, messageId: ev.tags.id })
        .then((r) => console.log(`[block] ${ev.login}: ${ev.text} (${result.reasons}) -> ${r.status}`)),
    onEscalate: (result, ev) => console.log(`[escalate] ${ev.login}: ${ev.text} (${result.reasons})`),
  });
  ws.addEventListener("open", () => {
    send("CAP REQ :twitch.tv/tags twitch.tv/commands");
    send(`PASS ${env.TWITCH_OAUTH}`);
    send(`NICK ${env.TWITCH_BOT_USER}`);
    send(`JOIN #${env.TWITCH_CHANNEL}`);
  });
  ws.addEventListener("message", (e) => String(e.data).split("\r\n").filter(Boolean).forEach(onLine));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
