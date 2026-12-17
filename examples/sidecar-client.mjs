// A bot talking to `castmod serve` (the sidecar shape): micro-batch messages for 3 ms, send them in
// one request, and treat anything castmod can't answer as "escalate" (CastClient does that for you).
//
//   npx castmod serve                       # terminal 1 (prints how to call it)
//   node examples/sidecar-client.mjs     # terminal 2
//
// Set CASTMOD_PORT if castmod listens elsewhere. With no castmod running, every verdict is "escalate".
import { CastClient } from "castmod";

// #region batcher
const cast = new CastClient({
  port: Number(process.env.CASTMOD_PORT ?? 8787),
  timeoutMs: 1000, // a hung castmod costs at most 1 s, then escalate
  onFailure: (shard, why, err, n) => console.error(`castmod ${why} (shard ${shard}, ${n} messages): ${err}`),
});

let pending = [];
let timer = null;

/** Resolves with this message's verdict; messages are sent in batches of up to 128 or every 3 ms. */
export function check(message) {
  return new Promise((resolve) => {
    pending.push({ message, resolve });
    if (pending.length >= 128) void flush();
    else timer ??= setTimeout(flush, 3);
  });
}

async function flush() {
  clearTimeout(timer);
  timer = null;
  const batch = pending;
  pending = [];
  const results = await cast.check(batch.map((p) => p.message));
  batch.forEach((p, i) => p.resolve(results[i]));
}
// #endregion

// #region use
const chat = [
  { text: "hello chat", userId: "u1", channelId: "c1" },
  { text: "free followers at my channel", userId: "u2", channelId: "c1" },
  { text: "placeholderbadword", userId: "u3", channelId: "c1" },
];
for (const r of await Promise.all(chat.map(check))) {
  // allow: show it. block: delete it. escalate: send it to your AI tier or a human moderator.
  console.log(r.verdict, r.reasons.join(",") || "-");
}
// #endregion
