import type { Cast } from "../engine.js";
import type { ChatMessage, CheckResult } from "../types.js";

/*
 * Twitch, three ways in. All of them use the same channel id convention, "#<login>" (what tmi.js
 * and IRC use), so you can mix them and replays line up:
 *   attachTwitch(tmiClient, cast)        tmi.js client (IRC under the hood)
 *   handleTwitchIrcLine(cast, line)      raw IRC lines from your own socket (no tmi.js)
 *   handleEventSub(cast, body)           EventSub channel.chat.message / channel.raid payloads
 * None of them does network I/O except through the client you pass in.
 */

/** Structural subset of tmi.js ChatUserstate. */
export interface TwitchTags {
  id?: string;
  "user-id"?: string;
  username?: string;
  mod?: boolean;
  subscriber?: boolean;
  badges?: Record<string, string | undefined> | null;
  "tmi-sent-ts"?: string;
  /** tmi.js sets this on a chatter's first message in the channel. Passed to castmod as `newUser`. */
  "first-msg"?: boolean;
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
  /** Called for every non-allow verdict (log it, send it to a mod queue or to the AI tier...). */
  onFlag?(result: CheckResult, channel: string, tags: TwitchTags, message: string): void;
  /** Delete blocked messages (the bot must be a moderator). Default true. */
  deleteBlocked?: boolean;
  /** Timeout seconds on block. Default off. */
  timeoutSeconds?: number;
}

const defaultTrusted = (t: TwitchTags) => t.mod === true || t.badges?.broadcaster !== undefined || t.badges?.vip !== undefined;

/**
 * Moderates every chat message a tmi.js client receives, and tells castmod about friendly raids.
 *
 *   import tmi from "tmi.js";
 *   const client = new tmi.Client({ identity, channels: ["mychannel"] });
 *   attachTwitch(client, cast, { timeoutSeconds: 30 });
 *
 * Deterministic: Twitch's own `tmi-sent-ts` is the message time.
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
      newUser: tags["first-msg"] === true ? true : undefined,
    });
    if (r.verdict === "allow") return;
    opts.onFlag?.(r, channel, tags, message);
    if (r.verdict === "block") {
      if (del && tags.id && client.deleteMessage) client.deleteMessage(channel, tags.id).catch(() => {});
      if (opts.timeoutSeconds && tags.username && client.timeout)
        client.timeout(channel, tags.username, opts.timeoutSeconds, `castmod: ${r.reasons.join(", ")}`).catch(() => {});
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Raw IRC (wss://irc-ws.chat.twitch.tv with the twitch.tv/tags capability), no tmi.js needed.

/** One parsed IRC line that matters to moderation. */
export interface TwitchIrcEvent {
  /** "message" for PRIVMSG; "raid" for USERNOTICE msg-id=raid. */
  kind: "message" | "raid";
  /** "#<login>" */
  channel: string;
  /** IRCv3 tags, unescaped. */
  tags: Record<string, string>;
  /** Sender login (message only). */
  login?: string;
  /** Message text with any /me ACTION wrapper removed (message only). */
  text?: string;
}

const TAG_ESCAPES: Record<string, string> = { s: " ", ":": ";", "\\": "\\", r: "\r", n: "\n" };
const unescapeTag = (v: string) => v.replace(/\\(.)?/g, (_, c: string | undefined) => (c === undefined ? "" : TAG_ESCAPES[c] ?? c));

/**
 * Parses one Twitch IRC line. Returns null for anything that is not a chat message or a raid
 * notice (PING, JOIN, ROOMSTATE, other USERNOTICEs...). Pure function.
 */
export function parseTwitchIrcLine(line: string): TwitchIrcEvent | null {
  let rest = line.replace(/\r?\n$/, "");
  const tags: Record<string, string> = {};
  if (rest.startsWith("@")) {
    const sp = rest.indexOf(" ");
    if (sp === -1) return null;
    for (const kv of rest.slice(1, sp).split(";")) {
      const eq = kv.indexOf("=");
      if (eq === -1) tags[kv] = "";
      else tags[kv.slice(0, eq)] = unescapeTag(kv.slice(eq + 1));
    }
    rest = rest.slice(sp + 1);
  }
  let prefix = "";
  if (rest.startsWith(":")) {
    const sp = rest.indexOf(" ");
    if (sp === -1) return null;
    prefix = rest.slice(1, sp);
    rest = rest.slice(sp + 1);
  }
  const m = /^(PRIVMSG|USERNOTICE) (#\S+)(?: :([\s\S]*))?$/.exec(rest);
  if (!m) return null;
  const [, command, channel, trailing] = m;
  if (command === "USERNOTICE") return tags["msg-id"] === "raid" ? { kind: "raid", channel, tags } : null;
  let text = trailing ?? "";
  const action = /^\u0001ACTION ([\s\S]*)\u0001$/.exec(text);
  if (action) text = action[1];
  const bang = prefix.indexOf("!");
  return { kind: "message", channel, tags, login: bang === -1 ? prefix : prefix.slice(0, bang), text };
}

/** Raw-tag trust: moderators, the broadcaster and VIPs. */
export function twitchIrcTrusted(tags: Record<string, string>): boolean {
  return tags.mod === "1" || /(^|,)(broadcaster|vip|moderator)\//.test(tags.badges ?? "");
}

/** Maps a parsed PRIVMSG to a castmod message. Twitch's `tmi-sent-ts` is the timestamp. */
export function twitchIrcToMessage(ev: TwitchIrcEvent, isTrusted: (tags: Record<string, string>) => boolean = twitchIrcTrusted): ChatMessage {
  const ts = Number(ev.tags["tmi-sent-ts"]);
  return {
    text: ev.text ?? "",
    userId: ev.tags["user-id"] || ev.login,
    channelId: ev.channel,
    messageId: ev.tags.id || undefined,
    timestamp: Number.isFinite(ts) && ts > 0 ? ts : undefined,
    trusted: isTrusted(ev.tags),
    newUser: ev.tags["first-msg"] === "1" ? true : undefined,
  };
}

/**
 * Feeds one raw IRC line to castmod. Chat messages are checked; raid notices call `cast.noteRaid`.
 * Returns what happened, or null for lines castmod ignores. Acting on `result` is up to you
 * (e.g. call the Helix moderation API to delete the message).
 */
export function handleTwitchIrcLine(
  cast: Cast,
  line: string,
  isTrusted?: (tags: Record<string, string>) => boolean,
): { event: TwitchIrcEvent; message?: ChatMessage; result?: CheckResult } | null {
  const event = parseTwitchIrcLine(line);
  if (event === null) return null;
  if (event.kind === "raid") {
    const ts = Number(event.tags["tmi-sent-ts"]);
    cast.noteRaid(event.channel, Number.isFinite(ts) && ts > 0 ? ts : undefined);
    return { event };
  }
  const message = twitchIrcToMessage(event, isTrusted);
  return { event, message, result: cast.check(message) };
}

// ---------------------------------------------------------------------------------------------
// EventSub (WebSocket or webhook transport).

/** Subset of the EventSub `channel.chat.message` event. */
export interface EventSubChatMessageEvent {
  broadcaster_user_id: string;
  broadcaster_user_login: string;
  chatter_user_id: string;
  chatter_user_login?: string;
  message_id: string;
  message: { text: string };
  message_type?: string;
  badges?: { set_id: string; id?: string }[];
}

/** Subset of the EventSub `channel.raid` event. */
export interface EventSubRaidEvent {
  to_broadcaster_user_login: string;
  from_broadcaster_user_login?: string;
  viewers?: number;
}

interface WsFrame {
  metadata?: { message_type?: string; message_timestamp?: string };
  payload?: { subscription?: { type: string }; event?: unknown };
}

/**
 * Either transport's body: the webhook body `{subscription, event}` or a WebSocket frame
 * `{metadata, payload: {subscription, event}}`.
 */
export type EventSubBody = { subscription: { type: string }; event: unknown } | WsFrame;

/** Badge trust: the broadcaster, moderators and VIPs. */
export function eventSubTrusted(ev: EventSubChatMessageEvent): boolean {
  return (ev.badges ?? []).some((b) => b.set_id === "broadcaster" || b.set_id === "moderator" || b.set_id === "vip");
}

const toMs = (t: string | number | undefined) => {
  const n = typeof t === "string" ? Date.parse(t) : t;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};

/**
 * Maps a `channel.chat.message` event to a castmod message. The event has no timestamp of its own:
 * pass the WebSocket `metadata.message_timestamp` or the webhook `Twitch-Eventsub-Message-Timestamp`
 * header (ISO string or epoch ms) for deterministic replays.
 */
export function eventSubToMessage(
  ev: EventSubChatMessageEvent,
  timestamp?: string | number,
  isTrusted: (ev: EventSubChatMessageEvent) => boolean = eventSubTrusted,
): ChatMessage {
  return {
    text: ev.message?.text ?? "",
    userId: ev.chatter_user_id,
    channelId: `#${ev.broadcaster_user_login}`,
    messageId: ev.message_id,
    timestamp: toMs(timestamp),
    trusted: isTrusted(ev),
  };
}

/**
 * Feeds one EventSub body to cast: `channel.chat.message` is checked, `channel.raid` calls
 * `noteRaid` on the raided channel. Anything else (session_welcome, keepalive, other
 * subscription types) returns null.
 *
 * `opts.timestamp`: for the webhook transport, the Twitch-Eventsub-Message-Timestamp header.
 * The WebSocket transport carries it in the frame, so omit it there.
 */
export function handleEventSub(
  cast: Cast,
  body: EventSubBody,
  opts: { timestamp?: string | number; isTrusted?: (ev: EventSubChatMessageEvent) => boolean } = {},
): { kind: "message"; message: ChatMessage; result: CheckResult; event: EventSubChatMessageEvent } | { kind: "raid"; channelId: string } | null {
  let sub: { type: string } | undefined;
  let event: unknown;
  let ts = opts.timestamp;
  if ("subscription" in body) {
    sub = body.subscription;
    event = body.event;
  } else {
    if (body.metadata?.message_type !== undefined && body.metadata.message_type !== "notification") return null;
    sub = body.payload?.subscription;
    event = body.payload?.event;
    ts ??= body.metadata?.message_timestamp;
  }
  if (sub === undefined || event === undefined || event === null) return null;
  if (sub.type === "channel.raid") {
    const channelId = `#${(event as EventSubRaidEvent).to_broadcaster_user_login}`;
    cast.noteRaid(channelId, toMs(ts));
    return { kind: "raid", channelId };
  }
  if (sub.type !== "channel.chat.message") return null;
  const ev = event as EventSubChatMessageEvent;
  const message = eventSubToMessage(ev, ts, opts.isTrusted);
  return { kind: "message", message, result: cast.check(message), event: ev };
}
