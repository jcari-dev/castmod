import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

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

test("cli stdin: a JSON line without a string text gets an error line, the rest still runs", () => {
  const out = run(["stdin"], '{"a":1}\n{"text":5}\nhello\n').trim().split("\n").map((l) => JSON.parse(l) as { error?: string; verdict?: string });
  assert.deepEqual(out.map((l) => l.verdict ?? "error"), ["error", "error", "allow"]);
});

test("cli serve: flags that can't work with --shards fail once, before any shard starts", () => {
  for (const args of [["--shards", "2", "--stream-port", "18990"], ["--shards", "2", "--max-inflight", "abc"], ["--port", "65535", "--shards", "2"], ["--config", "--watch"]]) {
    const r = spawnSync(process.execPath, ["dist/src/cli.js", "serve", ...args], { encoding: "utf8", timeout: 10_000 });
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, /^castmod: /);
  }
});

test("cli check/explain and usage", () => {
  assert.equal(JSON.parse(run(["check", "placeholderbadword"])).verdict, "block");
  assert.ok(Array.isArray(JSON.parse(run(["explain", "free", "followers"])).ladder));
  assert.match(run([]), /^castmod <command>/);
});

test("the command is castmod, the old name still works, and --version is the package's", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string; bin: Record<string, string> };
  // npx runs the command named like the package; "cast" on npm is somebody else's.
  assert.deepEqual(pkg.bin, { castmod: "dist/src/cli.js", cast: "dist/src/cli.js" });
  for (const flag of ["--version", "-v"]) assert.equal(run([flag]).trim(), pkg.version);
});
