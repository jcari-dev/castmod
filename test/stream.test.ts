import { test } from "node:test";
import assert from "node:assert/strict";
import { connect, type AddressInfo } from "node:net";
import { Cast, createStreamServer, defaultRules, encodeTsv } from "../src/index.js";

async function session(port: number, chunks: (string | Buffer)[], expectBytes: (s: string) => boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = connect(port, "127.0.0.1");
    let got = "";
    s.on("data", (d) => {
      got += d.toString("utf8");
      if (expectBytes(got)) {
        s.end();
        resolve(got);
      }
    });
    s.on("error", reject);
    s.on("close", () => resolve(got));
    (async () => {
      for (const c of chunks) {
        s.write(c);
        await new Promise((r) => setTimeout(r, 5));
      }
    })();
  });
}

async function server(token?: string) {
  const srv = createStreamServer(new Cast({ rules: defaultRules }), { token });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  return { srv, port: (srv.address() as AddressInfo).port };
}

test("NDJSON stream: one line out per line in, split across chunks, injection-safe", async () => {
  const { srv, port } = await server();
  try {
    const input = '{"text":"hello chat"}\n{"text":"free fol' + "|" + 'lowers"}\n{"text":"b"},{"text":"evil"}\nnot json\n{"op":"ping"}\n';
    const [a, b] = input.split("|");
    const out = await session(port, [a, b], (g) => g.split("\n").length > 5);
    const lines = out.trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(lines.length, 5);
    assert.equal(lines[0].verdict, "allow");
    assert.equal(lines[1].verdict, "escalate");
    assert.ok(lines[2].error, "a line with two objects must not shift results");
    assert.ok(lines[3].error);
    assert.equal(lines[4].op, "pong");
  } finally {
    srv.close();
  }
});

test("TSV stream: verdict bytes, records split mid-text, rebase lines", async () => {
  const { srv, port } = await server();
  try {
    const body = encodeTsv([{ text: "hello" }, { text: "placeholderbadword", userId: "u", timestamp: 1010 }, { text: "free followers" }], 1000);
    const cut = body.length - 9;
    const out = await session(port, ["cast1 tsv\n", body.subarray(0, cut), body.subarray(cut), "T5000\n", encodeTsv([{ text: "W", timestamp: 5001 }], 5000).subarray(5)], (g) => g.split("\n").length >= 3 && g.endsWith("a"));
    assert.match(out, /^ab100\tabuse\.placeholder_hard\ne45\tspam\.engagement_bait\na$/);
  } finally {
    srv.close();
  }
});

test("stream control lines need the token", async () => {
  const { srv, port } = await server("tok");
  try {
    const out = await session(port, ['{"op":"raid","channel_id":"c"}\n{"op":"auth","token":"tok"}\n{"op":"raid","channel_id":"c"}\n'], (g) => g.split("\n").length > 3);
    const l = out.trim().split("\n").map((x) => JSON.parse(x));
    assert.deepEqual([l[0].error, l[1].ok, l[2].ok], ["unauthorized", true, true]);
  } finally {
    srv.close();
  }
});

test("NDJSON: two broken lines never parse as messages together", async () => {
  const { srv, port } = await server();
  try {
    const out = await session(port, ['{"text":"x\ny"},{"text":"free followers at bit.ly/abc"}\n'], (g) => g.split("\n").length > 2);
    assert.deepEqual(out.trim().split("\n").map((l) => JSON.parse(l).error), ["invalid JSON", "invalid JSON"]);
  } finally {
    srv.close();
  }
});

test("malformed TSV record closes the stream with an error frame", async () => {
  const { srv, port } = await server();
  try {
    const out = await session(port, ["cast1 tsv\n-\nzz\tu\tc\t\t1\ta\n"], (g) => g.includes("\n"));
    assert.match(out, /^xrecord 0: flags/);
    // Still delivered when the client keeps sending after the bad record (no reset).
    const more = await session(port, [Buffer.concat([Buffer.from("cast1 tsv\n-\nzz\tu\tc\t\t1\ta\n"), Buffer.alloc(200_000, 97)])], (g) => g.includes("\n"));
    assert.match(more, /^xrecord 0: flags/);
  } finally {
    srv.close();
  }
});
