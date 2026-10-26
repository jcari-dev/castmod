// No extra deps: uses fetch. Needs an OAuth token with the youtube.force-ssl scope to delete messages.
import { Cast, defaultRules } from "castmod";
import { pollYouTubeLiveChat } from "castmod/adapters/youtube";

const cast = new Cast({ rules: defaultRules });
const ac = new AbortController();
process.on("SIGINT", () => ac.abort());

await pollYouTubeLiveChat(cast, {
  liveChatId: process.env.YT_LIVE_CHAT_ID,
  accessToken: process.env.YT_ACCESS_TOKEN,
  signal: ac.signal,
  onFlag: (r, item) => console.log(`[${r.verdict}] ${item.authorDetails.channelId}: ${item.snippet.displayMessage} (${r.reasons.join(", ")})`),
});
