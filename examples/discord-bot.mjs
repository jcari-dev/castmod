// npm i discord.js  (castmod has no runtime dependencies; bring your own chat client)
import { Client, GatewayIntentBits, PermissionFlagsBits } from "discord.js";
import { Cast, defaultRules } from "castmod";
import { attachDiscord } from "castmod/adapters/discord";

const cast = new Cast({ rules: defaultRules });
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });

attachDiscord(client, cast, {
  timeoutMs: 60_000,
  isTrusted: (m) => m.member?.permissions?.has(PermissionFlagsBits.ManageMessages) ?? false,
  onFlag: (r, m) => console.log(`[${r.verdict}] ${m.author.id}: ${m.content} (${r.reasons.join(", ")})`),
});
await client.login(process.env.DISCORD_TOKEN);
