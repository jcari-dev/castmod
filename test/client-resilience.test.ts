// CastClient never fails open: bad answers, shedding, timeouts and dead shards all become
// "escalate" (or allow-with-log when configured); big groups are chunked under the body limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Cast, CastClient, createHttpServer, defaultRules } from "../src/index.js";

async function fake(handler: (body: Buffer) => { status: number; body: string; headers?: Record<string, string> } | "hang"): Promise<{ srv: Server; port: number; hits: () => number }> {
  let hits = 0;
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      hits++;
      const r = handler(Buffer.concat(chunks));
      if (r === "hang") return;
      res.writeHead(r.status, r.headers ?? {});
      res.end(r.body);
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  return { srv, port: (srv.address() as AddressInfo).port, hits: () => hits };
}

const three = [{ text: "a" }, { text: "b" }, { text: "c" }];

test("a truncated or garbled shard answer becomes escalate, never undefined", async () => {
  // Regression: "a\n" for three messages used to yield verdict undefined for two of them.
  for (const body of ["a\n", "abz\n", "aaa", "aaa\n7\t1\tx\n"]) {
    const { srv, port } = await fake(() => ({ status: 200, body }));
    try {
      const r = await new CastClient({ port }).check(three);
      assert.deepEqual(r.map((x) => x.verdict), ["escalate", "escalate", "escalate"], `body ${JSON.stringify(body)}`);
      assert.ok(r.every((x) => x.reasons[0] === "shard.unavailable"));
    } finally {
      srv.close();
    }
  }
});

test("shed (503) -> escalate with shard.overloaded, and the shard is not short-circuited", async () => {
  const { srv, port, hits } = await fake(() => ({ status: 503, body: '{"error":"overloaded"}', headers: { "x-cast-shed": "lag" } }));
  try {
    const c = new CastClient({ port });
    const r = await c.check(three);
    assert.ok(r.every((x) => x.verdict === "escalate" && x.reasons[0] === "shard.overloaded"));
    await c.check(three);
    assert.equal(hits(), 2, "overload is transient: keep trying");
    assert.equal(c.stats.overloaded, 2);
  } finally {
    srv.close();
  }
});

test("a rejected request (4xx) escalates its messages but does not mark the shard down", async () => {
  const { srv, port, hits } = await fake(() => ({ status: 400, body: "xrecord 0: bad" }));
  try {
    const c = new CastClient({ port });
    assert.ok((await c.check(three)).every((x) => x.verdict === "escalate"));
    await c.check(three);
    assert.equal(hits(), 2, "the next batch still reaches the shard");
    assert.equal(c.stats.shortCircuited, 0);
  } finally {
    srv.close();
  }
});

test("timeout -> escalate; then the dead shard is short-circuited for cooldownMs (no waiting)", async () => {
  const { srv, port, hits } = await fake(() => "hang");
  try {
    const c = new CastClient({ port, timeoutMs: 150, cooldownMs: 400 });
    const t = Date.now();
    assert.ok((await c.check(three)).every((x) => x.verdict === "escalate"));
    assert.ok(Date.now() - t >= 140, "waited for the timeout");
    // Short-circuited: answered without sending anything to the dead shard.
    assert.ok((await c.check(three)).every((x) => x.verdict === "escalate"));
    assert.equal(hits(), 1);
    assert.equal(c.stats.shortCircuited, 1);
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});

test("allow-with-log mode: verdict allow, reason kept, onFailure called", async () => {
  const failures: string[] = [];
  const c = new CastClient({ port: 1, onUnavailable: "allow", onFailure: (s, why, err, n) => failures.push(`${s}:${why}:${n}`), timeoutMs: 300 });
  const r = await c.check(three);
  assert.ok(r.every((x) => x.verdict === "allow" && x.reasons[0] === "shard.unavailable"));
  assert.deepEqual(failures, ["0:unavailable:3"]);
});

test("large groups are chunked under the server's limits, in order", async () => {
  // Regression: one 40k-message group exceeded the 1 MiB body limit -> 413 -> all escalate.
  const server = createHttpServer(new Cast({ rules: defaultRules }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = (server.address() as AddressInfo).port;
    const msgs = Array.from({ length: 40_000 }, (_, i) => ({ text: i % 9 ? `just chatting about the game number ${i}` : "placeholderbadword", channelId: "c", userId: `u${i}`, timestamp: 1_700_000_000_000 + i * 100 }));
    const c = new CastClient({ port, maxBatch: 20_000 });
    const r = await c.check(msgs);
    assert.equal(r.filter((x) => x.reasons.includes("shard.unavailable")).length, 0);
    const local = new Cast({ rules: defaultRules });
    const want = msgs.map((m) => local.check(m).verdict);
    assert.equal(r.filter((x, i) => x.verdict !== want[i]).length, 0);
    assert.ok(c.stats.requests >= 2, `requests: ${c.stats.requests}`);
  } finally {
    server.close();
  }
});
