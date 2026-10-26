import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const run = (args: string[], input?: string) => execFileSync(process.execPath, ["dist/src/cli.js", ...args], { input, encoding: "utf8" });

test("cli stdin is deterministic: same log in, same verdicts out (logical clock)", () => {
  const log = [
    JSON.stringify({ text: "hello", user_id: "u", timestamp: 1000 }),
    ...Array.from({ length: 12 }, () => JSON.stringify({ text: "buy my stuff now please", user_id: "u" })),
    "plain line free followers",
  ].join("\n");
  const a = run(["stdin"], log);
  const b = run(["stdin"], log);
  assert.equal(a, b);
  const lines = a.trim().split("\n").map((l) => JSON.parse(l) as { verdict: string });
  assert.equal(lines.length, 14);
  assert.ok(lines.some((l) => l.verdict === "escalate"));
});

test("cli check/explain and usage", () => {
  assert.equal(JSON.parse(run(["check", "placeholderbadword"])).verdict, "block");
  assert.ok(Array.isArray(JSON.parse(run(["explain", "free", "followers"])).ladder));
  assert.match(run([]), /cast <command>/);
});
