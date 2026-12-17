// The sidecar example in docs/OPERATIONS.md runs as written: against a live server, and with no
// server at all (every verdict falls back to escalate, never allow).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import type { AddressInfo } from "node:net";
import { Cast, createHttpServer, defaultRules } from "../src/index.js";

const run = (port: number) =>
  new Promise<{ out: string; err: string }>((resolve, reject) =>
    execFile(process.execPath, ["examples/sidecar-client.mjs"], { env: { ...process.env, CASTMOD_PORT: String(port) }, timeout: 20_000 }, (e, out, err) => (e ? reject(e) : resolve({ out, err }))),
  );

test("examples/sidecar-client.mjs: verdicts from a live castmod serve", async () => {
  const server = createHttpServer(new Cast({ rules: defaultRules }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { out } = await run((server.address() as AddressInfo).port);
    assert.deepEqual(out.trim().split("\n"), ["allow -", "escalate spam.engagement_bait", "block abuse.placeholder_hard"]);
  } finally {
    server.close();
  }
});

test("examples/sidecar-client.mjs: no server -> escalate with a logged reason", async () => {
  const { out, err } = await run(1);
  assert.deepEqual(out.trim().split("\n"), ["escalate shard.unavailable", "escalate shard.unavailable", "escalate shard.unavailable"]);
  assert.match(err, /^castmod unavailable \(shard 0, 3 messages\)/);
});

test("examples/tier0-gateway.mjs: castmod decides the obvious, the AI the rest", async () => {
  const out = await new Promise<string>((resolve, reject) => execFile(process.execPath, ["examples/tier0-gateway.mjs"], { timeout: 20_000 }, (e, o) => (e ? reject(e) : resolve(o))));
  assert.deepEqual(out.trim().split("\n"), ["allow cast", "block cast", "allow ai", "block ai", "cast_tier0_ai_calls_total 2"]);
});
