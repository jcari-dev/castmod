import type { Cast } from "../engine.js";
import type { CheckResult } from "../types.js";

/** Subset of a YouTube Data API v3 liveChatMessage resource. */
export interface YouTubeChatItem {
  id: string;
  snippet: {
    type: string;
    liveChatId: string;
    publishedAt?: string;
    displayMessage?: string;
    textMessageDetails?: { messageText: string };
  };
  authorDetails: {
    channelId: string;
    isChatModerator?: boolean;
    isChatOwner?: boolean;
    isChatSponsor?: boolean;
  };
}

/**
 * Moderates one page of items from liveChatMessages.list and returns only the flagged ones
 * (escalate or block). Pure: no network calls. Only `textMessageEvent` items are checked
 * (Super Chats, memberships and system events are skipped). Moderators and the owner are trusted.
 * The channel id is the `liveChatId`; `publishedAt` is the timestamp, so replays are deterministic.
 */
export function moderateYouTubeItems(cast: Cast, items: YouTubeChatItem[]): { item: YouTubeChatItem; result: CheckResult }[] {
  const flagged: { item: YouTubeChatItem; result: CheckResult }[] = [];
  for (const item of items) {
    const s = item.snippet;
    if (s.type !== "textMessageEvent") continue;
    const text = s.textMessageDetails?.messageText ?? s.displayMessage ?? "";
    const a = item.authorDetails;
    const result = cast.check({
      text,
      userId: a.channelId,
      channelId: s.liveChatId,
      messageId: item.id,
      timestamp: s.publishedAt ? Date.parse(s.publishedAt) : undefined,
      trusted: a.isChatModerator === true || a.isChatOwner === true,
    });
    if (result.verdict !== "allow") flagged.push({ item, result });
  }
  return flagged;
}

export interface YouTubePollOptions {
  liveChatId: string;
  /** OAuth access token with the youtube.force-ssl scope (needed to delete). */
  accessToken: string;
  /** Called for every flagged message (escalate or block). */
  onFlag?(result: CheckResult, item: YouTubeChatItem): void;
  /** Delete blocked messages. Default true. */
  deleteBlocked?: boolean;
  /** Stops the loop. */
  signal?: AbortSignal;
  /** fetch implementation. Default: global fetch. Inject one for tests or proxies. */
  fetch?: typeof fetch;
  /** Wait between polls. Default: setTimeout. Inject one for tests. */
  sleep?(ms: number): Promise<void>;
}

const API = "https://www.googleapis.com/youtube/v3/liveChat/messages";

/**
 * Polls a live chat until the signal aborts, honouring the API's `pollingIntervalMillis`
 * (at least 1 s between polls). Throws on an HTTP error, e.g. when the chat has ended.
 */
export async function pollYouTubeLiveChat(cast: Cast, opts: YouTubePollOptions): Promise<void> {
  const http = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const headers = { Authorization: `Bearer ${opts.accessToken}` };
  const del = opts.deleteBlocked ?? true;
  let pageToken = "";
  while (!opts.signal?.aborted) {
    const url = `${API}?part=snippet,authorDetails&maxResults=2000&liveChatId=${encodeURIComponent(opts.liveChatId)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const res = await http(url, { headers, signal: opts.signal });
    if (!res.ok) throw new Error(`youtube liveChat list failed: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { items?: YouTubeChatItem[]; nextPageToken?: string; pollingIntervalMillis?: number };
    for (const { item, result } of moderateYouTubeItems(cast, body.items ?? [])) {
      opts.onFlag?.(result, item);
      if (del && result.verdict === "block") {
        http(`${API}?id=${encodeURIComponent(item.id)}`, { method: "DELETE", headers }).catch(() => {});
      }
    }
    pageToken = body.nextPageToken ?? pageToken;
    if (opts.signal?.aborted) break;
    await sleep(Math.max(1000, body.pollingIntervalMillis ?? 5000));
  }
}
