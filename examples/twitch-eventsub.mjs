// Twitch EventSub webhook: Twitch POSTs channel.chat.message and channel.raid events to you,
// castmod checks them, and blocked messages are deleted through the Helix API. Zero dependencies.
//
// Run it for real (behind HTTPS; Twitch only calls https:// callbacks on port 443):
//   EVENTSUB_SECRET=... TWITCH_CLIENT_ID=... TWITCH_TOKEN=... TWITCH_MODERATOR_ID=... \
//     node examples/twitch-eventsub.mjs
// then create channel.chat.message and channel.raid subscriptions pointing at it. TWITCH_TOKEN is
// a user token for the moderator account with moderator:manage:chat_messages.
//
// The WebSocket transport works the same: pass each frame to handleEventSub(cast, frame).
// Tested without a network in test/examples.test.ts (fixtures/twitch-eventsub.json).
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { Cast, defaultRules } from "castmod";
import { handleEventSub } from "castmod/adapters/twitch";

// #region verify
/**
 * Checks Twitch's signature: HMAC-SHA256(secret, message id + timestamp + raw body).
 * Also rejects deliveries older than 10 minutes (replay protection, as Twitch recommends).
 */
export function verifyEventSub(headers, rawBody, secret, now = Date.now()) {
  const id = headers["twitch-eventsub-message-id"];
  const ts = headers["twitch-eventsub-message-timestamp"];
  const sig = headers["twitch-eventsub-message-signature"];
  if (!id || !ts || !sig) return false;
  if (Math.abs(now - Date.parse(ts)) > 10 * 60_000) return false;
  const want = Buffer.from(`sha256=${createHmac("sha256", secret).update(id + ts + rawBody).digest("hex")}`);
  const got = Buffer.from(String(sig));
  return got.length === want.length && timingSafeEqual(got, want);
}
// #endregion

// #region helix
/** Deletes one chat message: DELETE /helix/moderation/chat. */
export function helixDeleteMessage({ fetch: http = fetch, clientId, token, broadcasterId, moderatorId, messageId }) {
  const q = new URLSearchParams({ broadcaster_id: broadcasterId, moderator_id: moderatorId, message_id: messageId });
  return http(`https://api.twitch.tv/helix/moderation/chat?${q}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}`, "client-id": clientId },
  });
}
// #endregion

// #region handler
/**
 * Returns `(headers, rawBody) => { status, body }`: the whole webhook, minus the HTTP server.
 * Handles the verification challenge, signature checks, Twitch's retries (same message id twice),
 * chat messages and raids.
 */
export function createEventSubHandler({ cast = new Cast({ rules: defaultRules }), secret, onBlock = () => {}, onEscalate = () => {}, now = () => Date.now() }) {
  const seen = new Set(); // Twitch may deliver the same notification more than once
  return (headers, rawBody) => {
    if (!verifyEventSub(headers, rawBody, secret, now())) return { status: 403, body: "bad signature" };
    const id = headers["twitch-eventsub-message-id"];
    const type = headers["twitch-eventsub-message-type"];
    const body = JSON.parse(rawBody);
    if (type === "webhook_callback_verification") return { status: 200, body: body.challenge };
    if (type !== "notification") return { status: 204, body: "" }; // e.g. revocation
    if (seen.has(id)) return { status: 204, body: "" };
    seen.add(id);
    if (seen.size > 10_000) seen.delete(seen.values().next().value);

    const out = handleEventSub(cast, body, { timestamp: headers["twitch-eventsub-message-timestamp"] });
    if (out?.kind === "message") {
      if (out.result.verdict === "block") onBlock(out.result, out.event);
      else if (out.result.verdict === "escalate") onEscalate(out.result, out.event);
    }
    return { status: 204, body: "" };
  };
}
// #endregion

async function main() {
  const env = process.env;
  const handle = createEventSubHandler({
    secret: env.EVENTSUB_SECRET,
    onBlock: (result, event) =>
      helixDeleteMessage({ clientId: env.TWITCH_CLIENT_ID, token: env.TWITCH_TOKEN, broadcasterId: event.broadcaster_user_id, moderatorId: env.TWITCH_MODERATOR_ID, messageId: event.message_id })
        .then((r) => console.log(`[block] ${event.chatter_user_login}: ${event.message.text} (${result.reasons}) -> ${r.status}`)),
    onEscalate: (result, event) => console.log(`[escalate] ${event.chatter_user_login}: ${event.message.text} (${result.reasons})`),
  });
  createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const { status, body } = handle(req.headers, Buffer.concat(chunks).toString("utf8"));
      res.writeHead(status, { "content-type": "text/plain" }).end(body);
    });
  }).listen(Number(env.PORT ?? 8080));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
