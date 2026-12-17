// End-to-end lifecycle of `castmod serve`: file-watch reload (good and bad files), IPC drain with a
// request in flight (the path the supervisor uses; works on Windows), JSON logs on stderr.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { connect } from "node:net";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultRules } from "../src/index.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const port = 24100 + (process.pid % 300) * 3;

test("serve --watch: a new rule file is applied without restart; a broken file keeps the old rules", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cast-sre-"));
  const file = join(dir, "rules.json");
  writeFileSync(file, JSON.stringify({ rules: defaultRules }));
  const child = fork("dist/src/cli.js", ["serve", "--port", String(port), "--config", file, "--watch"], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
  let stderr = "";
  child.stderr!.on("data", (d) => (stderr += d));
  const base = `http://127.0.0.1:${port}`;
  const fp = async () => ((await (await fetch(base + "/healthz")).json()) as { fingerprint: string }).fingerprint;
  const verdict = async (text: string) => ((await (await fetch(base + "/v1/check", { method: "POST", body: JSON.stringify({ text }) })).json()) as { verdict: string }).verdict;
  try {
    for (let i = 0; !(await fetch(base + "/healthz").then((r) => r.ok, () => false)); i++) {
      if (i > 100) throw new Error("did not start");
      await sleep(50);
    }
    const fp0 = await fp();
    assert.equal(await verdict("placeholderwatchword"), "allow");
    writeFileSync(file, JSON.stringify({ rules: [...defaultRules, { id: "test.watch", kind: "phrase", severity: "block", patterns: ["placeholderwatchword"] }] }));
    for (let i = 0; (await fp()) === fp0; i++) {
      if (i > 100) throw new Error("reload not applied");
      await sleep(50);
    }
    const fp1 = await fp();
    assert.equal(await verdict("placeholderwatchword"), "block");
    writeFileSync(file, "{ not json");
    for (let i = 0; !stderr.includes('"reload_failed"'); i++) {
      if (i > 100) throw new Error("bad reload not reported");
      await sleep(50);
    }
    assert.equal(await fp(), fp1, "broken file keeps the previous rules");
    assert.equal(await verdict("placeholderwatchword"), "block");
    // Every log line is one JSON object.
    for (const line of stderr.trim().split("\n")) assert.doesNotThrow(() => JSON.parse(line), line);
    assert.match(stderr, /"event":"reload".*"fingerprint"/);
  } finally {
    child.kill();
  }
});

test("IPC drain: readiness fails, the in-flight request is answered, the process exits 0", async () => {
  const p = port + 1;
  const child = fork("dist/src/cli.js", ["serve", "--port", String(p)], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
  let stderr = "";
  child.stderr!.on("data", (d) => (stderr += d));
  const exit = new Promise<number | null>((r) => child.on("exit", (code) => r(code)));
  try {
    for (let i = 0; !(await fetch(`http://127.0.0.1:${p}/healthz`).then((r) => r.ok, () => false)); i++) {
      if (i > 100) throw new Error("did not start");
      await sleep(50);
    }
    // A request whose body is still arriving when the drain starts.
    const body = JSON.stringify({ messages: [{ text: "hello" }] });
    const answer = new Promise<string>((resolve) => {
      const s = connect(p, "127.0.0.1", () => s.write(`POST /v1/batch HTTP/1.1\r\nhost: x\r\ncontent-length: ${body.length}\r\n\r\n${body.slice(0, 5)}`));
      let got = "";
      s.on("data", (d) => (got += d));
      s.on("close", () => resolve(got));
      setTimeout(() => s.write(body.slice(5)), 300);
    });
    await sleep(100);
    child.send({ op: "drain", graceMs: 3000 });
    const res = await answer;
    assert.match(res, /^HTTP\/1.1 200/);
    assert.match(res, /"verdict":"allow"/);
    assert.equal(await exit, 0);
    assert.match(stderr, /"event":"drain_start"/);
    assert.match(stderr, /"event":"drain_done"/);
  } finally {
    child.kill();
  }
});
