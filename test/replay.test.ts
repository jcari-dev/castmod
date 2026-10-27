import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultRules } from "../src/index.js";
import { parseLine, redact, replayReport, scriptOf } from "../tools/replay.js";
import { markdownToHtml } from "../tools/mdhtml.js";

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

test("moderator labels: truth, groups, script split, redaction and cost", () => {
  const msgs = [
    `{"text":"hello there","label":"allow","src":"nonflagged"}`,
    `{"text":"こんにちは","label":"allow","src":"nonflagged"}`,
    `{"text":"placeholderbadword","label":"flagged","src":"deleted"}`,
    `{"text":"just chatting","label":"flagged","src":"hidden"}`,
  ].map((l) => parseLine(l)!);
  assert.deepEqual(msgs.map((m) => [m.truth, m.group]), [[false, "nonflagged"], [false, "nonflagged"], [true, "deleted"], [true, "hidden"]]);
  const md = replayReport(msgs, { rules: defaultRules }, 5, { redact: true });
  assert.doesNotMatch(md, /Accuracy on/, "allow in a moderator-labelled file is not an expected verdict");
  assert.match(md, /\| bad \| 1 \| 0 \| 1 \| 50\.000%/);
  assert.match(md, /\| deleted \| bad \| 1 \|/);
  assert.match(md, /\| Japanese \(kana\) \|/);
  assert.match(md, /## AI cost/);
  assert.doesNotMatch(md, /placeholderbadword|just chatting/, "redacted report leaked a message text");
});

test("custom bad labels and group field", () => {
  const m = parseLine(`{"text":"x","label":"Banned","kind":"timeout"}`, { badLabels: new Set(["banned"]), groupField: "kind" })!;
  assert.deepEqual([m.truth, m.group], [true, "timeout"]);
  assert.equal(parseLine(`{"text":"x","label":"other"}`, { badLabels: new Set(["banned"]) })!.truth, false);
  assert.equal(parseLine(`{"text":"x","label":"mystery"}`)!.truth, undefined, "unknown label with default lists stays unlabelled");
});

test("scriptOf and redact", () => {
  assert.equal(scriptOf("草"), "Han");
  assert.equal(scriptOf("www草"), "Han");
  assert.equal(scriptOf("かわいい"), "Japanese (kana)");
  assert.equal(scriptOf("🔥🔥"), "emoji only");
  assert.equal(scriptOf("888"), "digits/symbols only");
  assert.match(redact("secret text"), /^\[11 chars, Latin, #[0-9a-f]{8}\]$/);
});

test("markdown to HTML escapes chat text", () => {
  const html = markdownToHtml("# T\n\n| a | b |\n|---|---|\n| `<script>` | 1 |\n\n- **x** <img>", "t");
  assert.doesNotMatch(html, /<script>|<img>/);
  assert.match(html, /<table>/);
  assert.match(html, /<b>x<\/b>/);
});

// The five-minute how-to (docs/REPLAY.md) promises these exact commands and outputs.
test("docs/REPLAY.md: the sample command works and errors are actionable", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, existsSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const out = mkdtempSync(join(tmpdir(), "cast-replay-"));
  const ok = spawnSync(process.execPath, ["dist/tools/replay.js", "examples/replay-sample.jsonl", "--out", out], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.ok(existsSync(join(out, "replay.html")) && existsSync(join(out, "replay.md")));
  const md = readFileSync(join(out, "replay.md"), "utf8");
  assert.match(md, /40 labelled: 23 bad, 17 good/);
  assert.match(md, /\| good \| 15 \| 2 \| 0 \|/, "a normal message was blocked in the sample");
  assert.match(ok.stderr, /pass --redact before sharing/);
  const redacted = spawnSync(process.execPath, ["dist/tools/replay.js", "examples/replay-sample.jsonl", "--out", out, "--name", "shared", "--redact"], { encoding: "utf8" });
  assert.doesNotMatch(readFileSync(join(out, "shared.md"), "utf8"), /p l a c e|free-nitro\.example\/x|you are a/);
  assert.equal(redacted.status, 0);
  const missing = spawnSync(process.execPath, ["dist/tools/replay.js", "no-such-file.jsonl"], { encoding: "utf8" });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /file not found: no-such-file\.jsonl/);
  assert.match(missing.stderr, /docs\/REPLAY\.md/);
  const badFlag = spawnSync(process.execPath, ["dist/tools/replay.js", "examples/replay-sample.jsonl", "--shwo", "3"], { encoding: "utf8" });
  assert.match(badFlag.stderr, /unknown option --shwo/);
});
