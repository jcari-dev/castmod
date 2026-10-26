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

/** Moderates one page of items from liveChatMessages.list. Pure; does no network calls. */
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
  /** OAuth access token with youtube.force-ssl scope (needed to delete). */
  accessToken: string;
  onFlag?(result: CheckResult, item: YouTubeChatItem): void;
  deleteBlocked?: boolean;
  signal?: AbortSignal;
}

const API = "https://www.googleapis.com/youtube/v3/liveChat/messages";

/** Polls a live chat, honouring the API's pollingIntervalMillis, until the signal aborts. */
export async function pollYouTubeLiveChat(cast: Cast, opts: YouTubePollOptions): Promise<void> {
  const headers = { Authorization: `Bearer ${opts.accessToken}` };
  const del = opts.deleteBlocked ?? true;
  let pageToken = "";
  while (!opts.signal?.aborted) {
    const url = `${API}?part=snippet,authorDetails&maxResults=2000&liveChatId=${encodeURIComponent(opts.liveChatId)}${pageToken ? `&pageToken=${pageToken}` : ""}`;
    const res = await fetch(url, { headers, signal: opts.signal });
    if (!res.ok) throw new Error(`youtube liveChat list failed: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { items: YouTubeChatItem[]; nextPageToken: string; pollingIntervalMillis: number };
    for (const { item, result } of moderateYouTubeItems(cast, body.items)) {
      opts.onFlag?.(result, item);
      if (del && result.verdict === "block") {
        fetch(`${API}?id=${encodeURIComponent(item.id)}`, { method: "DELETE", headers }).catch(() => {});
      }
    }
    pageToken = body.nextPageToken;
    await new Promise((r) => setTimeout(r, Math.max(1000, body.pollingIntervalMillis)));
  }
}
