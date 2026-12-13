import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { Cast, defaultRules } from "../src/index.js";
import { createHttpServer } from "../src/http.js";

test("HTTP API: check, batch, explain, raid, healthz, metrics, errors", async () => {
  const cast = new Cast({ rules: defaultRules });
  const server = createHttpServer(cast);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: unknown) => {
    const res = await fetch(base + path, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  try {
    const one = await post("/v1/check", { text: "pl4ceholderb4dword", user_id: "u" });
    assert.equal(one.body.verdict, "block");
    assert.equal(one.body.latency_us, undefined); // deterministic responses: no wall-clock fields

    const batch = await post("/v1/batch", { messages: [{ text: "hi" }, { text: "bit.ly/x" }, { nope: 1 }] });
    assert.deepEqual((batch.body.results as { verdict?: string; error?: string }[]).map((r) => r.verdict ?? r.error), ["allow", "escalate", "expected {text: string}"]);
    // An oversized id rejects the whole batch before any item is checked.
    const checks = cast.stats.checks;
    assert.equal((await post("/v1/batch", { messages: [{ text: "hi" }, { text: "x", user_id: "u".repeat(129) }] })).status, 400);
    assert.equal(cast.stats.checks, checks);

    const ex = await post("/v1/explain", { text: "free followers" });
    assert.ok(Array.isArray(ex.body.ladder));
    assert.equal((await post("/v1/raid", { channel_id: "c" })).body.ok, true);

    assert.equal((await post("/v1/check", "not json")).status, 400);
    assert.equal((await post("/v1/nope", {})).status, 404);
    assert.equal((await fetch(base + "/v1/check")).status, 405);

    const health = (await (await fetch(base + "/healthz")).json()) as { fingerprint: string };
    assert.equal(health.fingerprint, cast.fingerprint);
    const metrics = await (await fetch(base + "/metrics")).text();
    assert.match(metrics, /cast_verdicts_total\{verdict="block"\} 1/);
    assert.match(metrics, /cast_checks_total 3/); // explain is not a check
  } finally {
    server.close();
  }
});
