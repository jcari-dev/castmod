// npm i tmi.js  (castmod has no runtime dependencies; bring your own chat client)
import tmi from "tmi.js";
import { Cast, defaultRules } from "castmod";
import { attachTwitch } from "castmod/adapters/twitch";

const cast = new Cast({ rules: defaultRules });
const client = new tmi.Client({
  identity: { username: process.env.TWITCH_BOT_USER, password: process.env.TWITCH_OAUTH }, // bot must be a mod to delete
  channels: [process.env.TWITCH_CHANNEL],
});

attachTwitch(client, cast, {
  timeoutSeconds: 30,
  onFlag: (r, channel, tags, text) => console.log(`[${r.verdict}] ${tags.username}: ${text} (${r.reasons.join(", ")})`),
});
await client.connect();
