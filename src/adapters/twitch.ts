import type { Cast } from "../engine.js";
import type { CheckResult } from "../types.js";

/** Structural subset of tmi.js ChatUserstate. */
export interface TwitchTags {
  id?: string;
  "user-id"?: string;
  username?: string;
  mod?: boolean;
  subscriber?: boolean;
  badges?: Record<string, string | undefined> | null;
  "tmi-sent-ts"?: string;
}

/** Structural subset of a tmi.js Client. */
export interface TwitchClientLike {
  on(event: "message", listener: (channel: string, tags: TwitchTags, message: string, self: boolean) => void): unknown;
  on(event: "raided", listener: (channel: string, username: string, viewers: number) => void): unknown;
  deleteMessage?(channel: string, messageId: string): Promise<unknown>;
  timeout?(channel: string, username: string, seconds: number, reason?: string): Promise<unknown>;
}

export interface TwitchOptions {
  /** Default: mods, broadcaster and VIPs are trusted. */
  isTrusted?(tags: TwitchTags): boolean;
  onFlag?(result: CheckResult, channel: string, tags: TwitchTags, message: string): void;
  deleteBlocked?: boolean;
  /** Timeout seconds on block. Default off. */
  timeoutSeconds?: number;
}

const defaultTrusted = (t: TwitchTags) => t.mod === true || t.badges?.broadcaster !== undefined || t.badges?.vip !== undefined;

/**
 *   import tmi from "tmi.js";
 *   const client = new tmi.Client({ identity, channels: ["mychannel"] });
 *   attachTwitch(client, cast, { timeoutSeconds: 30 });
 */
export function attachTwitch(client: TwitchClientLike, cast: Cast, opts: TwitchOptions = {}): void {
  const trusted = opts.isTrusted ?? defaultTrusted;
  const del = opts.deleteBlocked ?? true;
  // Friendly raid: the incoming streamer's viewers greet together; don't treat it as a bot raid.
  client.on("raided", (channel) => cast.noteRaid(channel));
  client.on("message", (channel, tags, message, self) => {
    if (self) return;
    const ts = tags["tmi-sent-ts"];
    const r = cast.check({
      text: message,
      userId: tags["user-id"] ?? tags.username,
      channelId: channel,
      messageId: tags.id,
      timestamp: ts ? Number(ts) : undefined,
      trusted: trusted(tags),
    });
    if (r.verdict === "allow") return;
    opts.onFlag?.(r, channel, tags, message);
    if (r.verdict === "block") {
      if (del && tags.id && client.deleteMessage) client.deleteMessage(channel, tags.id).catch(() => {});
      if (opts.timeoutSeconds && tags.username && client.timeout)
        client.timeout(channel, tags.username, opts.timeoutSeconds, `cast: ${r.reasons.join(", ")}`).catch(() => {});
    }
  });
}
