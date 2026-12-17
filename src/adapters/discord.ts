import type { Cast } from "../engine.js";
import type { CheckResult } from "../types.js";

/** Structural subset of a discord.js v14 Message. No discord.js dependency needed. */
export interface DiscordMessageLike {
  id: string;
  content: string;
  channelId: string;
  createdTimestamp?: number;
  author: { id: string; bot: boolean };
  member?: { timeout?(ms: number, reason?: string): Promise<unknown> } | null;
  delete(): Promise<unknown>;
}

export interface DiscordClientLike {
  on(event: "messageCreate", listener: (message: DiscordMessageLike) => void): unknown;
}

export interface DiscordOptions {
  /** Return true for mods / roles that skip behaviour checks. */
  isTrusted?(m: DiscordMessageLike): boolean;
  /** Called for every non-allow verdict (log it, send to a mod queue...). */
  onFlag?(result: CheckResult, m: DiscordMessageLike): void;
  /** Delete blocked messages. Default true. */
  deleteBlocked?: boolean;
  /** Timeout the author on block, in ms. Default off. */
  timeoutMs?: number;
}

/**
 * Moderates every new guild message (client.on("messageCreate")). Bot messages and empty content
 * (embeds, attachments only) are skipped. Needs the MessageContent intent.
 *
 *   import { Client, GatewayIntentBits } from "discord.js";
 *   attachDiscord(client, cast, { timeoutMs: 60_000 });
 *
 * Edits are not re-checked: listen to "messageUpdate" and call cast.check yourself if you need that.
 * Deterministic: Discord's createdTimestamp is the message time.
 */
export function attachDiscord(client: DiscordClientLike, cast: Cast, opts: DiscordOptions = {}): void {
  const del = opts.deleteBlocked ?? true;
  client.on("messageCreate", (m) => {
    if (m.author.bot || m.content.length === 0) return;
    const r = cast.check({
      text: m.content,
      userId: m.author.id,
      channelId: m.channelId,
      messageId: m.id,
      timestamp: m.createdTimestamp,
      trusted: opts.isTrusted?.(m) ?? false,
    });
    if (r.verdict === "allow") return;
    opts.onFlag?.(r, m);
    if (r.verdict === "block") {
      if (del) m.delete().catch(() => {});
      if (opts.timeoutMs && m.member?.timeout) m.member.timeout(opts.timeoutMs, `castmod: ${r.reasons.join(", ")}`).catch(() => {});
    }
  });
}
