import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { Cast, defaultRules } from "../src/index.js";
import { createHttpServer } from "../src/http.js";
import { encodeTsv, parseTsv, resultJson, tsvResponse, WireError } from "../src/wire.js";
import { generateCorpus } from "../tools/corpus.js";
import { simulateStream } from "../tools/simulate.js";
import { Rng } from "../tools/rng.js";

test("hand serializer is byte-identical to JSON.stringify", () => {
  const c = new Cast({ rules: defaultRules });
  const msgs = [...simulateStream(7, 60_000), ...generateCorpus(1, 0.05).map((s) => ({ text: s.text }))];
  let n = 0;
  for (const m of msgs) {
    const r = c.check({ ...m, messageId: n % 3 === 0 ? `id"\\${n}\u2028` : undefined });
    assert.equal(resultJson(r), JSON.stringify(r));
    n++;
  }
});

test("TSV round trip: tabs, newlines, emoji, CRLF, empty text, flags, timestamps", () => {
  const msgs = [
    { text: "hello\tworld\nnext line\r\n", userId: "u1", channelId: "c1", timestamp: 1000 },
    { text: "😂 naïve 你好", userId: "u2", timestamp: 990, trusted: true, newUser: true },
    { text: "", channelId: "c9" },
    { text: "plain" },
    { text: "ids", userId: "Jos\u00e9\tx", timestamp: 1000.6 }, // non-ASCII ids are percent-encoded; ms rounded
  ];
  const out = parseTsv(encodeTsv(msgs, 1000)).messages;
  assert.deepEqual(out, [
    { text: "hello\tworld\nnext line\r\n", userId: "u1", channelId: "c1", timestamp: 1000 },
    { text: "😂 naïve 你好", userId: "u2", timestamp: 990, trusted: true, newUser: true },
    { text: "", channelId: "c9" },
    { text: "plain" },
    { text: "ids", userId: "Jos%C3%A9%09x", timestamp: 1001 },
  ]);
});

test("TSV parser rejects every malformed body quickly (never hangs, names the record)", () => {
  const good = encodeTsv([{ text: "abc", userId: "u" }, { text: "def" }], 5);
  const r = new Rng(4);
  for (let i = 0; i < 20_000; i++) {
    const b = Buffer.from(good);
    const k = r.int(4);
    let mutated: Buffer;
    if (k === 0) mutated = b.subarray(0, r.int(b.length)); // truncation
    else if (k === 1) {
      b[r.int(b.length)] = r.int(256);
      mutated = b;
    } else if (k === 2) mutated = Buffer.from(Array.from({ length: r.int(64) }, () => r.int(256)));
    else mutated = Buffer.concat([b, Buffer.from("t\tu\tc\t1\t99999\tshort\n")]);
    try {
      parseTsv(mutated);
    } catch (e) {
      assert.ok(e instanceof WireError, String(e));
    }
  }
  assert.throws(() => parseTsv(Buffer.from("-\n\tu\tc\t\t10\tshort\n")), /record 0: text is not 10 bytes/);
  assert.throws(() => parseTsv(Buffer.from("-\n\tu\tc\t5\t1\ta\n")), /no base timestamp/);
  assert.throws(() => parseTsv(Buffer.from("-\nx\tu\tc\t\t1\ta\n")), /flags/);
});

test("compact TSV response", () => {
  const c = new Cast({ rules: defaultRules, rate: false, repeat: false });
  const res = tsvResponse(["hi", "free followers", "placeholderbadword"].map((text) => c.check({ text })));
  assert.equal(res, "aeb\n1\t45\tspam.engagement_bait\n2\t100\tabuse.placeholder_hard\n");
});

test("HTTP: /v1/tsv gives the same verdicts as /v1/batch; no wall-clock fields; 413; token", async () => {
  const msgs = simulateStream(7, 30_000).filter((m) => !m.event).slice(0, 2000).map(({ actor, ...m }) => m);
  const start = async (token?: string) => {
    const server = createHttpServer(new Cast({ rules: defaultRules }), { token });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  };
  const a = await start();
  const b = await start("s3cret");
  try {
    const json = (await (await fetch(a.base + "/v1/batch", { method: "POST", body: JSON.stringify({ messages: msgs.map((m) => ({ text: m.text, user_id: m.userId, channel_id: m.channelId, timestamp: m.timestamp })) }) })).json()) as { results: { verdict: string }[]; latency_us?: number };
    assert.equal(json.latency_us, undefined);
    const tsv = await (await fetch(b.base + "/v1/tsv", { method: "POST", body: new Uint8Array(encodeTsv(msgs, msgs[0].timestamp)) })).text();
    const bytes = tsv.slice(0, tsv.indexOf("\n"));
    assert.equal(bytes, json.results.map((r) => r.verdict[0]).join(""));
    assert.equal((await fetch(a.base + "/v1/check", { method: "POST", body: "x".repeat(2 << 20) })).status, 413);
    assert.equal((await fetch(b.base + "/v1/raid", { method: "POST", body: '{"channel_id":"c"}' })).status, 401);
    assert.equal((await fetch(b.base + "/v1/raid", { method: "POST", body: '{"channel_id":"c"}', headers: { authorization: "Bearer s3cret" } })).status, 200);
    assert.equal((await fetch(b.base + "/v1/tsv", { method: "POST", body: "-\nbroken" })).status, 400);
  } finally {
    a.server.close();
    b.server.close();
  }
});

test("fingerprint includes maxTrackedKeys and anomaly settings", () => {
  const f = (cfg: object) => new Cast({ rules: [], ...cfg }).fingerprint;
  assert.notEqual(f({ maxTrackedKeys: 10 }), f({ maxTrackedKeys: 20 }));
  assert.notEqual(f({}), f({ anomaly: { styled: "log" } }));
  assert.equal(f({ cacheSize: 1 }), f({ cacheSize: 2 }));
});

test("keys sliced from a big body don't pin it in memory", { skip: typeof globalThis.gc !== "function" ? "run with --expose-gc" : false }, () => {
  const c = new Cast({ rules: [] });
  globalThis.gc!();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 200; i++) {
    const body = `user${i}\t` + "x".repeat(1 << 20);
    c.verdictOf({ text: "hi", userId: body.slice(0, body.indexOf("\t")), timestamp: i });
  }
  globalThis.gc!();
  assert.ok(process.memoryUsage().heapUsed - before < 20 << 20);
});
