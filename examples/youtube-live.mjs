// YouTube Live chat: poll liveChatMessages.list, check each message, delete blocked ones.
// Zero dependencies (uses fetch).
//
// Run it for real:
//   YT_LIVE_CHAT_ID=... YT_ACCESS_TOKEN=... node examples/youtube-live.mjs
// The token needs the youtube.force-ssl scope to delete. Find the liveChatId in
// videos.list?part=liveStreamingDetails (activeLiveChatId).
// Quota: each list call costs API units, so the adapter honours pollingIntervalMillis.
//
// Tested without a network in test/examples.test.ts (fixtures/youtube-pages.json).
import { pathToFileURL } from "node:url";
import { Cast, defaultRules } from "castmod";
import { pollYouTubeLiveChat } from "castmod/adapters/youtube";

// #region moderator
/**
 * Runs the poll loop until `signal` aborts. `fetch` and `sleep` are injectable so the loop can be
 * replayed from recorded API pages.
 */
export function runYouTubeModerator({ cast = new Cast({ rules: defaultRules }), liveChatId, accessToken, signal, fetch, sleep, onEscalate = () => {}, log = console.log }) {
  return pollYouTubeLiveChat(cast, {
    liveChatId,
    accessToken,
    signal,
    fetch,
    sleep,
    onFlag: (result, item) => {
      log(`[${result.verdict}] ${item.authorDetails.displayName ?? item.authorDetails.channelId}: ${item.snippet.displayMessage} (${result.reasons.join(", ")})`);
      if (result.verdict === "escalate") onEscalate(result, item);
    },
  });
}
// #endregion

async function main() {
  const ac = new AbortController();
  process.on("SIGINT", () => ac.abort());
  await runYouTubeModerator({ liveChatId: process.env.YT_LIVE_CHAT_ID, accessToken: process.env.YT_ACCESS_TOKEN, signal: ac.signal }).catch((e) => {
    if (!ac.signal.aborted) throw e;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
