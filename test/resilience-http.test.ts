// Failure modes of the HTTP server (docs/OPERATIONS.md, "Failure modes"): overload shedding,
// heap pressure, client disconnects, malformed and oversized input, slowloris, drain, reload.
import { test } from "node:test";
import assert from "node:assert/strict";
import { connect, type AddressInfo, type Socket } from "node:net";
import { Cast, defaultRules } from "../src/index.js";
import { createHttpServer, type CastHttpServer, type HttpOptions } from "../src/http.js";
import { encodeTsv } from "../src/wire.js";
import type { Rule } from "../src/types.js";

async function start(opts: HttpOptions = {}, cast = new Cast({ rules: defaultRules })) {
  const server = createHttpServer(cast, opts);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return { server, cast, port, base: `http://127.0.0.1:${port}` };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 3000, what = "condition") {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(10);
  }
}

/** Raw socket that sent headers and part of a body: holds one in-flight request open. */
function partialRequest(port: number, path = "/v1/batch", total = 200): Promise<{ s: Socket; finish: () => Promise<string> }> {
  return new Promise((resolve) => {
    const s = connect(port, "127.0.0.1", () => {
      const body = JSON.stringify({ messages: [{ text: "hello" }] }).padEnd(total, " ");
      s.write(`POST ${path} HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\n\r\n${body.slice(0, 10)}`);
      let got = "";
      s.on("data", (d) => (got += d.toString()));
      resolve({
        s,
        finish: () =>
          new Promise((r) => {
            s.write(body.slice(10));
            const check = () => (/\r\n\r\n[\s\S]*\}$/.test(got) ? r(got) : setTimeout(check, 5));
            check();
          }),
      });
    });
  });
}

test("in-flight cap: excess requests are shed with a visible 503, admitted ones complete", async () => {
  const { server, base, port } = await start({ admission: { maxInFlight: 2, lagTargetMs: 0 } });
  try {
    const a = await partialRequest(port);
    const b = await partialRequest(port);
    await until(() => server.admission.inFlight === 2, 3000, "2 in flight");
    const shed = await fetch(base + "/v1/check", { method: "POST", body: JSON.stringify({ text: "hi" }) });
    assert.equal(shed.status, 503);
    assert.equal(shed.headers.get("x-cast-shed"), "inflight");
    assert.equal(shed.headers.get("retry-after"), "1");
    assert.deepEqual(await shed.json(), { error: "overloaded", shed: "inflight" });
    // Liveness, readiness and metrics are never shed by the in-flight cap.
    assert.equal((await fetch(base + "/healthz")).status, 200);
    assert.equal((await fetch(base + "/readyz")).status, 200);
    assert.match(await (await fetch(base + "/metrics")).text(), /cast_shed_total\{reason="inflight"\} 1/);
    // Control calls bypass admission.
    assert.equal((await fetch(base + "/v1/raid", { method: "POST", body: '{"channel_id":"c"}' })).status, 200);
    assert.match(await a.finish(), /^HTTP\/1.1 200/);
    assert.match(await b.finish(), /^HTTP\/1.1 200/);
    a.s.destroy();
    b.s.destroy();
    await until(() => server.admission.inFlight === 0);
    assert.equal((await fetch(base + "/v1/check", { method: "POST", body: JSON.stringify({ text: "hi" }) })).status, 200);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("sustained event-loop lag sheds a share (PIE) and readiness fails; a single burst does not", async () => {
  // The controller is driven with synthetic lag samples (the real sampler is stopped), so the
  // result depends only on the sample sequence, not on how busy the machine is. The sampler itself
  // is checked separately below with a one-sided bound.
  const { server, base } = await start({ admission: { lagTargetMs: 30, lagIntervalMs: 100, sampleMs: 10, queueTargetMs: 0, maxHeapRatio: 0 } });
  server.admission.stop();
  const a = server.admission;
  let t = 1_000_000;
  const feed = (lagMs: number, n: number) => {
    for (let i = 0; i < n; i++) a.noteLag(lagMs, (t += 10));
  };
  const check = async () => {
    const r = await fetch(base + "/v1/check", { method: "POST", body: JSON.stringify({ text: "hi" }) });
    await r.arrayBuffer();
    return { status: r.status, shed: r.headers.get("x-cast-shed") };
  };
  try {
    // One 70 ms burst: above target once, not for a whole interval -> no shedding.
    feed(5, 5);
    feed(70, 1);
    feed(5, 5);
    for (let i = 0; i < 20; i++) assert.equal((await check()).status, 200);
    assert.equal(a.shed.lag, 0);
    assert.equal((await fetch(base + "/readyz")).status, 200);

    // Sustained overload: 300 ms at more than 3x target.
    feed(100, 30);
    assert.ok(a.shedP > 0 && a.shedP < 1, `p = ${a.shedP}`);
    const codes: { status: number; shed: string | null }[] = [];
    for (let i = 0; i < 40; i++) codes.push(await check());
    const shed = codes.filter((c) => c.status === 503);
    assert.ok(shed.length > 0, "expected some shedding");
    assert.ok(shed.every((c) => c.shed === "lag"), "shed requests say why (x-cast-shed: lag)");
    assert.ok(codes.some((c) => c.status === 200), "PIE sheds a share, not everything");
    // Error diffusion refuses floor or ceil of n*p.
    assert.ok(Math.abs(shed.length - 40 * a.shedP) <= 1, `${shed.length} shed of 40 at p = ${a.shedP}`);
    assert.deepEqual(await (await fetch(base + "/readyz")).json(), { ready: false, reason: "lag" });
    assert.equal((await fetch(base + "/healthz")).status, 200, "liveness stays 200 under overload");

    // Recovery: lag back under target, p decays to 0, readiness returns, nothing is shed.
    for (let i = 0; i < 10_000 && !a.ready; i++) feed(2, 1);
    assert.equal(a.ready, true);
    for (let i = 0; i < 20; i++) assert.equal((await check()).status, 200);
  } finally {
    server.close();
  }
});

test("the lag sampler sees a blocked event loop", async () => {
  // One-sided bound: a loaded machine can only make the measured lag larger, never smaller.
  const { server } = await start({ admission: { lagTargetMs: 30, sampleMs: 10, queueTargetMs: 0, maxHeapRatio: 0 } });
  try {
    await sleep(30);
    const t0 = Date.now();
    while (Date.now() - t0 < 300); // block the loop for 300 ms
    await until(() => server.admission.lagMaxMs >= 250, 20_000, "sampler to record the stall");
  } finally {
    server.close();
  }
});

test("memory pressure: heap above the limit sheds with x-cast-shed: heap, then recovers", async () => {
  let used = 10;
  const { server, base } = await start({ admission: { lagTargetMs: 0, maxHeapRatio: 0.85, heap: () => ({ used, limit: 100 }) } });
  try {
    used = 90;
    server.admission.refresh();
    const r = await fetch(base + "/v1/batch", { method: "POST", body: JSON.stringify({ messages: [{ text: "x" }] }) });
    assert.equal(r.status, 503);
    assert.equal(r.headers.get("x-cast-shed"), "heap");
    assert.deepEqual(await (await fetch(base + "/readyz")).json(), { ready: false, reason: "heap" });
    used = 40;
    server.admission.refresh();
    assert.equal((await fetch(base + "/v1/batch", { method: "POST", body: JSON.stringify({ messages: [{ text: "x" }] }) })).status, 200);
  } finally {
    server.close();
  }
});

test("client disconnecting mid-body releases its in-flight slot; server keeps serving", async () => {
  const { server, base, port } = await start({ admission: { maxInFlight: 4, lagTargetMs: 0 } });
  try {
    for (let i = 0; i < 4; i++) {
      const p = await partialRequest(port, "/v1/batch", 5000);
      await until(() => server.admission.inFlight >= 1);
      p.s.destroy();
    }
    await until(() => server.admission.inFlight === 0, 3000, "in-flight back to 0");
    const r = await fetch(base + "/v1/check", { method: "POST", body: JSON.stringify({ text: "hi" }) });
    assert.equal(r.status, 200);

  } finally {
    server.close();
  }
});

test("malformed and oversized input: always a 4xx answer, never a crash or hang", async () => {
  const { server, base, port } = await start();
  try {
    const post = (path: string, body: string | Uint8Array, headers: Record<string, string> = {}) => fetch(base + path, { method: "POST", body: typeof body === "string" ? body : new Uint8Array(body), headers } as RequestInit);
    // Oversized: declared and streamed (chunked, no content-length).
    const big = "x".repeat((1 << 20) + 10);
    assert.equal((await post("/v1/batch", big)).status, 413);
    const chunked = new ReadableStream({
      start(c) {
        for (let i = 0; i < 20; i++) c.enqueue(new TextEncoder().encode("y".repeat(64 * 1024)));
        c.close();
      },
    });
    assert.equal((await fetch(base + "/v1/batch", { method: "POST", body: chunked, duplex: "half" } as RequestInit)).status, 413);
    // Control calls bypass admission, so they get a tight body cap (4 KiB) instead of 1 MiB.
    assert.equal((await post("/v1/raid", JSON.stringify({ channel_id: "c", pad: "x".repeat(5000) }))).status, 413);
    // Too many messages.
    assert.equal((await post("/v1/batch", JSON.stringify({ messages: Array.from({ length: 10_001 }, () => ({ text: "a" })) }))).status, 400);
    // Deeply nested JSON (stack-depth attack on the parser).
    assert.equal((await post("/v1/batch", "[".repeat(500_000))).status, 400);
    assert.equal((await post("/v1/batch", "null")).status, 400);
    assert.equal((await post("/v1/check", JSON.stringify({ text: "a", user_id: "u".repeat(200) }))).status, 400);
    // Truncated TSV: 400 naming the record, not a hang (the NaN !== 9 loop).
    const tsv = encodeTsv([{ text: "hello there" }, { text: "second" }], 1000);
    const t = await post("/v1/tsv", tsv.subarray(0, tsv.length - 4));
    assert.equal(t.status, 400);
    assert.match(((await t.json()) as { error: string }).error, /record 1/);
    // Garbage on the wire: a non-HTTP request line gets 400 and a close.
    const raw = await new Promise<string>((resolve) => {
      const s = connect(port, "127.0.0.1", () => s.write("\x16\x03\x01 not http at all\r\n\r\n"));
      let got = "";
      s.on("data", (d) => (got += d));
      s.on("close", () => resolve(got));
    });
    assert.match(raw, /^HTTP\/1.1 400/);
    // Seeded fuzz over every route: never 5xx.
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const routes = ["/v1/check", "/v1/batch", "/v1/tsv", "/v1/explain", "/v1/raid"];
    for (let i = 0; i < 300; i++) {
      const len = Math.floor(rnd() * 300);
      const bytes = new Uint8Array(len);
      for (let k = 0; k < len; k++) bytes[k] = rnd() < 0.5 ? "{}[]\":,\t\n0123456789-|tnaxe".charCodeAt(Math.floor(rnd() * 27)) : Math.floor(rnd() * 256);
      const r = await post(routes[i % routes.length], bytes);
      await r.arrayBuffer();
      assert.ok(r.status < 500, `route ${routes[i % routes.length]} body #${i} -> ${r.status}`);
    }
    assert.equal((await fetch(base + "/healthz")).status, 200);
  } finally {
    server.close();
  }
});

test("slowloris: drip-fed headers are cut at headersTimeout; per-address cap refuses the excess", async () => {
  const { server, base, port } = await start({ headersTimeoutMs: 300, maxConnectionsPerIp: 3 });
  try {
    const opened = Date.now();
    const closedAt = await new Promise<number>((resolve) => {
      const s = connect(port, "127.0.0.1", () => {
        s.write("POST /v1/check HTTP/1.1\r\n");
        const drip = setInterval(() => !s.destroyed && s.write("x-a: b\r\n"), 50);
        s.on("close", () => {
          clearInterval(drip);
          resolve(Date.now());
        });
      });
      s.on("error", () => {});
    });
    // headersTimeout (300 ms) is enforced on a 1 s checking interval: closed in about 1.3 s.
    // Node's default interval is 30 s; the 10 s margin absorbs a loaded machine.
    assert.ok(closedAt - opened < 10_000, `slowloris socket lived ${closedAt - opened} ms`);

    // A connection that never sends a byte is closed after the same budget (Node alone keeps it).
    const silentLived = await new Promise<number>((resolve) => {
      const t0 = Date.now();
      const s = connect(port, "127.0.0.1");
      s.on("error", () => {});
      s.on("close", () => resolve(Date.now() - t0));
    });
    assert.ok(silentLived < 10_000, `silent connection lived ${silentLived} ms (without the guard: forever)`);
    // A keep-alive connection that made a request is NOT cut by that budget.
    await (await fetch(base + "/healthz")).arrayBuffer();
    await sleep(400);
    assert.equal((await fetch(base + "/healthz")).status, 200);

    const socks: Socket[] = [];
    let destroyed = 0;
    for (let i = 0; i < 5; i++) {
      const s = connect(port, "127.0.0.1");
      s.on("error", () => {});
      s.on("close", () => destroyed++);
      socks.push(s);
    }
    await until(() => destroyed >= 2, 3000, "excess connections refused");
    assert.match(server.metrics.render(), /cast_rejected_connections_total [2-9]/); // fetch keeps its own keep-alive slot open
    for (const s of socks) s.destroy();
    await sleep(50);
    assert.equal((await fetch(base + "/healthz")).status, 200);
  } finally {
    server.close();
  }
});

test("graceful drain: readiness fails, in-flight requests finish with Connection: close, idle sockets close", async () => {
  const { server, port } = await start();
  try {
    const inflight = await partialRequest(port);
    const idle = connect(port, "127.0.0.1");
    let idleClosed = false;
    idle.on("close", () => (idleClosed = true));
    await until(() => server.admission.inFlight === 1);
    const drained = server.drain(5000);
    assert.equal(server.admission.ready, false);
    assert.equal(server.admission.notReadyReason, "draining");
    await until(() => idleClosed, 3000, "idle socket closed");
    const res = await inflight.finish();
    assert.match(res, /^HTTP\/1.1 200/);
    assert.match(res, /connection: close/i);
    await drained;
    assert.equal(server.listening, false);
  } finally {
    server.closeAllConnections();
  }
});

test("rule reload under load: every response is decided by exactly one rule set; bad reloads keep the old one", async () => {
  const cfg = { rules: defaultRules, rate: false as const, repeat: false as const };
  const A: Rule[] = defaultRules;
  const B: Rule[] = [...defaultRules, { id: "test.reload_term", kind: "phrase", severity: "block", patterns: ["placeholderreloadword"] }];
  const fpA = new Cast({ ...cfg, rules: A }).fingerprint;
  const fpB = new Cast({ ...cfg, rules: B }).fingerprint;
  const { server, base } = await start({ admission: { lagTargetMs: 0, queueTargetMs: 0, maxInFlight: 1000 } }, new Cast(cfg));
  try {
    const messages = Array.from({ length: 400 }, (_, i) => ({ text: i % 50 === 0 ? "placeholderreloadword" : `hello chat ${i}` }));
    let stop = false;
    let batches = 0;
    const seen = new Set<string>();
    const worker = async () => {
      while (!stop) {
        const r = await fetch(base + "/v1/batch", { method: "POST", body: JSON.stringify({ messages }) });
        assert.equal(r.status, 200);
        const fp = r.headers.get("x-cast-fingerprint")!;
        const verdicts = ((await r.json()) as { results: { verdict: string }[] }).results.filter((_, i) => i % 50 === 0).map((x) => x.verdict);
        const want = fp === fpB ? "block" : fp === fpA ? "allow" : "?";
        assert.ok(verdicts.every((v) => v === want), `batch mixed rule sets or wrong fingerprint: ${fp} ${verdicts}`);
        seen.add(fp);
        batches++;
      }
    };
    const workers = [worker(), worker(), worker(), worker()];
    for (let i = 0; i < 40; i++) {
      assert.equal(server.reload(i % 2 ? A : B).ok, true);
      if (i === 20) assert.equal(server.reload([{ id: "bad", kind: "regex", severity: "escalate", pattern: "(" }]).ok, false);
      await sleep(5);
    }
    stop = true;
    await Promise.all(workers);
    assert.ok(batches > 10, `only ${batches} batches ran`);
    assert.deepEqual([...seen].sort(), [fpA, fpB].sort());
    const metrics = server.metrics.render();
    assert.match(metrics, /cast_reloads_total\{result="ok"\} 40/);
    assert.match(metrics, /cast_reloads_total\{result="error"\} 1/);
  } finally {
    server.close();
  }
});

test("metrics: valid Prometheus text with latency histograms and batch sizes", async () => {
  const { server, base } = await start();
  try {
    await fetch(base + "/v1/batch", { method: "POST", body: JSON.stringify({ messages: [{ text: "a" }, { text: "pl4ceholderb4dword" }] }) });
    await fetch(base + "/v1/tsv", { method: "POST", body: new Uint8Array(encodeTsv([{ text: "a" }], 0)) });
    const text = await (await fetch(base + "/metrics")).text();
    for (const line of text.trim().split("\n")) {
      assert.match(line, /^(# (HELP|TYPE) [a-z_]+ .+|[a-z_]+(\{[a-z_]+="[^"]*"(,[a-z_]+="[^"]*")*\})? -?[0-9.e+-]+|[a-z_]+(\{.*\})? (NaN|\+Inf))$/, line);
    }
    assert.match(text, /cast_http_request_duration_seconds_bucket\{route="\/v1\/batch",le="\+Inf"\} 1/);
    assert.match(text, /cast_batch_messages_bucket\{route="\/v1\/batch",le="10"\} 1/);
    assert.match(text, /cast_http_requests_total\{route="\/v1\/tsv",code="200"\} 1/);
    assert.match(text, /# TYPE cast_verdicts_total counter/);
    assert.match(text, /cast_event_loop_lag_seconds /);
  } finally {
    server.close();
  }
});

export type { CastHttpServer };
