// Failure modes of the stream server: slow-drip partial lines, slow readers, disconnects, drain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { connect, type AddressInfo } from "node:net";
import { Cast, createStreamServer, defaultRules } from "../src/index.js";
import type { StreamOptions } from "../src/stream.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 3000, what = "condition") {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(10);
  }
}
async function start(opts: StreamOptions = {}) {
  const srv = createStreamServer(new Cast({ rules: defaultRules }), opts);
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  return { srv, port: (srv.address() as AddressInfo).port };
}

test("slowloris on a stream: a partial line dripped byte by byte is cut at partialMs from its first byte", async () => {
  // Regression: the deadline used to restart on every chunk, so one byte per 9 s kept a line open forever.
  const { srv, port } = await start({ partialMs: 300 });
  try {
    const t0 = Date.now();
    const out = await new Promise<{ got: string; ms: number }>((resolve) => {
      const s = connect(port, "127.0.0.1", () => {
        s.write('{"text":"ok"}\n'); // a first complete line, then a line that never completes
        const drip = setInterval(() => !s.destroyed && s.write("a"), 40);
        let got = "";
        s.on("data", (d) => (got += d));
        s.on("close", () => {
          clearInterval(drip);
          resolve({ got, ms: Date.now() - t0 });
        });
      });
      s.on("error", () => {});
      setTimeout(() => s.destroy(), 3000);
    });
    assert.ok(out.ms < 1000, `dripping connection lived ${out.ms} ms`);
    assert.match(out.got, /"verdict":"allow"/);
    assert.match(out.got, /partial line timed out/);
    assert.equal(srv.streamStats.failed, 1);
  } finally {
    srv.close();
  }
});

test("a line completed in time is never cut, even on a long-lived stream", async () => {
  const { srv, port } = await start({ partialMs: 200 });
  try {
    const got = await new Promise<string>((resolve) => {
      const s = connect(port, "127.0.0.1");
      let out = "";
      s.on("data", (d) => (out += d));
      (async () => {
        for (let i = 0; i < 6; i++) {
          s.write('{"text":"hel'); // each line takes ~100 ms, the stream lives ~600 ms
          await sleep(100);
          s.write('lo"}\n');
        }
        await sleep(50);
        s.end();
      })();
      s.on("close", () => resolve(out));
    });
    assert.equal(got.trim().split("\n").length, 6);
    assert.equal(srv.streamStats.failed, 0);
  } finally {
    srv.close();
  }
});

test("slow reader: backpressure pauses reading instead of buffering without bound", async () => {
  const { srv, port } = await start();
  try {
    const s = connect(port, "127.0.0.1");
    s.pause(); // never read the answers
    const line = JSON.stringify({ text: "x".repeat(200) }) + "\n";
    const chunk = line.repeat(300);
    let written = 0;
    // Keep writing (respecting our own backpressure) until the server stops reading.
    const deadline = Date.now() + 8000;
    while (srv.streamStats.pauses === 0 && Date.now() < deadline) {
      written += chunk.length;
      if (!s.write(chunk)) await Promise.race([new Promise((r) => s.once("drain", r)), sleep(100)]);
    }
    await until(() => srv.streamStats.pauses > 0, 5000, "server to pause");
    const before = srv.streamStats.records;
    await sleep(300);
    // Paused: the server is not reading (records stops growing) while the client is not draining.
    assert.equal(srv.streamStats.records, before);
    assert.ok(written > 0);
    s.destroy();
    await until(() => srv.streamStats.connections === 0, 3000, "socket cleanup");
  } finally {
    srv.close();
  }
});

test("client disconnecting mid-stream: no crash, no leak, server keeps serving", async () => {
  const { srv, port } = await start();
  try {
    for (let i = 0; i < 20; i++) {
      const s = connect(port, "127.0.0.1");
      s.on("error", () => {});
      s.write('{"text":"hi"}\n'.repeat(5000) + '{"text":"half');
      if (i % 2) s.destroy();
      else setTimeout(() => s.destroy(), 1);
    }
    await until(() => srv.streamStats.connections === 0, 3000, "all sockets closed");
    const got = await new Promise<string>((resolve) => {
      const s = connect(port, "127.0.0.1", () => s.end('{"op":"ping"}\n'));
      let out = "";
      s.on("data", (d) => (out += d));
      s.on("close", () => resolve(out));
    });
    assert.equal(got, '{"op":"pong"}\n');
  } finally {
    srv.close();
  }
});

test("oversized line closes the stream with an error; malformed lines get one error line each", async () => {
  const { srv, port } = await start();
  try {
    const got = await new Promise<string>((resolve) => {
      const s = connect(port, "127.0.0.1", () => {
        s.write('{"text":"a"}\nnot json\n[1]\n{"text":5}\n');
        s.write('{"text":"' + "x".repeat(80 * 1024));
      });
      let out = "";
      s.on("data", (d) => (out += d));
      s.on("close", () => resolve(out));
      s.on("error", () => {});
    });
    const lines = got.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(lines[0].verdict, "allow");
    assert.ok(lines[1].error && lines[2].error && lines[3].error);
    assert.match(lines[4].error, /longer than/);
    assert.equal(srv.streamStats.malformed, 1);
  } finally {
    srv.close();
  }
});

test("stream drain: complete lines are answered, sockets end, server closes", async () => {
  const { srv, port } = await start();
  const got = new Promise<string>((resolve) => {
    const s = connect(port, "127.0.0.1", () => s.write('{"text":"one"}\n{"text":"two"}\n'));
    let out = "";
    s.on("data", (d) => (out += d));
    s.on("end", () => s.end());
    s.on("close", () => resolve(out));
  });
  await until(() => srv.streamStats.records === 2);
  await srv.drain(2000);
  assert.equal((await got).trim().split("\n").length, 2);
  assert.equal(srv.listening, false);
});
