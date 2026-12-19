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
  /** Also check a message again when its text is edited ("messageUpdate"). Default false. */
  checkEdits?: boolean;
}

/** What "messageUpdate" may hand over: discord.js leaves fields null on a message it has not cached. */
type MaybePartial = Omit<DiscordMessageLike, "content" | "author"> & { content: string | null; author: DiscordMessageLike["author"] | null };

/**
 * Moderates every new guild message (client.on("messageCreate")). Bot messages and empty content
 * (embeds, attachments only) are skipped. Needs the MessageContent intent.
 *
 *   import { Client, GatewayIntentBits } from "discord.js";
 *   attachDiscord(client, cast, { timeoutMs: 60_000 });
 *
 * With checkEdits, an edited message is checked again on its text and links. It is not counted as
 * another message: rate, repeat and raid checks never see it. Updates that leave the text alone
 * (a link preview, a pin) are skipped.
 * Deterministic: Discord's createdTimestamp is the message time.
 */
export function attachDiscord(client: DiscordClientLike, cast: Cast, opts: DiscordOptions = {}): void {
  const del = opts.deleteBlocked ?? true;
  const act = (r: CheckResult, m: DiscordMessageLike) => {
    if (r.verdict === "allow") return;
    opts.onFlag?.(r, m);
    if (r.verdict === "block") {
      if (del) m.delete().catch(() => {});
      if (opts.timeoutMs && m.member?.timeout) m.member.timeout(opts.timeoutMs, `castmod: ${r.reasons.join(", ")}`).catch(() => {});
    }
  };
  client.on("messageCreate", (m) => {
    if (m.author.bot || m.content.length === 0) return;
    act(cast.check({
      text: m.content,
      userId: m.author.id,
      channelId: m.channelId,
      messageId: m.id,
      timestamp: m.createdTimestamp,
      trusted: opts.isTrusted?.(m) ?? false,
    }), m);
  });
  if (!opts.checkEdits) return;
  // DiscordClientLike names only "messageCreate", so a client typed for that alone still compiles.
  const onUpdate = client.on as unknown as (event: "messageUpdate", listener: (before: MaybePartial | null, after: MaybePartial) => void) => unknown;
  onUpdate.call(client, "messageUpdate", (before, after) => {
    if (!after.author || after.author.bot || !after.content || before?.content === after.content) return;
    const m = after as DiscordMessageLike;
    // No user and no channel: the engine then keeps no behaviour state for this check.
    act(cast.check({ text: m.content, messageId: m.id, trusted: opts.isTrusted?.(m) ?? false }), m);
  });
}
