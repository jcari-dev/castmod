import { test } from "node:test";
import assert from "node:assert/strict";
import { datasetsMarkdown, dotaMessages, h19Verdicts, runChat, runLabelled } from "../tools/datasets-eval.js";

test("datasets-eval: labelled runner counts verdicts and rule ids per class, report shows no text", () => {
  const r = runLabelled([
    { text: "free nitro claim your nitro now", positive: true },
    { text: "see you tomorrow at practice", positive: false },
  ]);
  assert.equal(r.pos.n, 1);
  assert.ok(r.pos.verdicts.escalate + r.pos.verdicts.block === 1 && r.pos.rules["scam.crypto_phrase"] === 1);
  assert.equal(r.neg.verdicts.allow, 1);
  const md = datasetsMarkdown({ labelled: [{ name: "Discord scams", licence: "MIT", positive: "scam", ...r }], hatecheck: [], skipped: ["dota2-chat"] });
  assert.doesNotMatch(md, /tomorrow|claim your/);
  assert.match(md, /H19a Discord scams/);
  assert.equal(h19Verdicts({ labelled: [], hatecheck: [], skipped: [] }).every((v) => v.verdict === "not testable"), true);
});

test("datasets-eval: Dota rows become per-player chat in time order; a flooder is throttled", () => {
  const rows = [
    ...Array.from({ length: 30 }, (_, i) => ({ match_id: "2", key: `go go ${i}`, slot: "0", time: String(i * 0.1), unit: "x" })),
    { match_id: "1", key: "glhf", slot: "3", time: "-30", unit: "y" },
  ];
  const msgs = dotaMessages(rows);
  assert.equal(msgs[0].channelId, "1", "matches laid end to end, earliest first");
  assert.ok(msgs.every((m, i) => i === 0 || m.timestamp! >= msgs[i - 1].timestamp!));
  const c = runChat(msgs);
  assert.equal(c.channels, 2);
  assert.equal(c.users, 2);
  assert.ok(c.verdicts.block > 0 && (c.rules["behavior.rate"] ?? 0) > 0);
  assert.equal(c.usersFlagged, 1);
});
