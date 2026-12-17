// Discord bot: castmod checks every message, deletes blocked ones, and hands escalations to you.
//
// Run it for real (castmod has no runtime dependencies, so bring your own client):
//   npm i discord.js
//   DISCORD_TOKEN=... node examples/discord-bot.mjs
// The bot needs the Message Content intent, and Manage Messages + Moderate Members to act.
//
// Tested without discord.js or a network in test/examples.test.ts (fixtures/discord-messages.json).
import { pathToFileURL } from "node:url";
import { Cast, defaultRules } from "castmod";
import { attachDiscord } from "castmod/adapters/discord";

// #region moderator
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
// #endregion

// #region main
async function main() {
  const { Client, GatewayIntentBits, PermissionFlagsBits } = await import("discord.js");
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });
  createDiscordModerator(client, {
    // Mods skip the flood / repeat checks.
    isTrusted: (m) => m.member?.permissions?.has(PermissionFlagsBits.ManageMessages) ?? false,
  });
  await client.login(process.env.DISCORD_TOKEN);
}
// #endregion

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
