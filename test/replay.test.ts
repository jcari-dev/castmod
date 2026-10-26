import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultRules } from "../src/index.js";
import { parseLine, replayReport } from "../tools/replay.js";

test("parses JSONL with common field names", () => {
  const m = parseLine(`{"message":"hi","username":"bob","room":"#c","ts":1700000000,"label":"allow"}`)!;
  assert.deepEqual([m.text, m.userId, m.channelId, m.timestamp, m.label], ["hi", "bob", "#c", 1_700_000_000_000, "allow"]);
});

test("parses Twitch IRC lines with tags", () => {
  const m = parseLine("@badges=moderator/1;mod=1;user-id=42;tmi-sent-ts=1700000000123;id=abc;first-msg=1 :nick!nick@nick.tmi.twitch.tv PRIVMSG #chan :hello :) world")!;
  assert.deepEqual([m.text, m.userId, m.channelId, m.timestamp, m.trusted, m.messageId, m.newUser], ["hello :) world", "42", "#chan", 1700000000123, true, "abc", true]);
  const plain = parseLine(":nick!nick@nick.tmi.twitch.tv PRIVMSG #chan :yo")!;
  assert.deepEqual([plain.text, plain.userId], ["yo", "nick"]);
});

test("plain text lines and blanks", () => {
  assert.deepEqual(parseLine("just a line"), { text: "just a line" });
  assert.equal(parseLine("   "), null);
  assert.deepEqual(parseLine("{not json"), { text: "{not json" });
});

test("report includes accuracy and diff sections", () => {
  const msgs = [
    { text: "hello", label: "allow" as const },
    { text: "free followers", label: "escalate" as const },
    { text: "placeholderbadword", label: "block" as const },
  ];
  const md = replayReport(msgs, { rules: defaultRules }, 5, { rules: [] });
  assert.match(md, /precision \| 100\.00%/);
  assert.match(md, /2 of 3 verdicts changed/);
});
