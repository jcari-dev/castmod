// Runs the resilience regressions against any build: node tools/regress-old.mjs <dist dir>
// Used to show each resilience test fails on an earlier build, before the fixes (see docs/RESILIENCE.md).
// Prints one line per scenario: PASS (safe behaviour) or FAIL (the old bug) with the observation.
import { connect } from "node:net";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const dist = resolve(process.argv[2] ?? "dist");
const lib = await import(pathToFileURL(resolve(dist, "src/index.js")).href);
const { createHttpServer } = await import(pathToFileURL(resolve(dist, "src/http.js")).href);
const { Cast, CastClient, Tier0, createStreamServer, defaultRules } = lib;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (srv) => new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
const report = (name, ok, note) => console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${note}`);

// 1. Client: truncated answer ("a\n" for 3 messages).
{
  const srv = createServer((req, res) => req.on("data", () => {}).on("end", () => res.end("a\n")));
  const port = await listen(srv);
  const r = await new CastClient({ port }).check([{ text: "a" }, { text: "b" }, { text: "c" }]);
  const v = r.map((x) => String(x.verdict));
  report("client truncated answer", v.every((x) => x === "escalate"), `verdicts ${v.join(",")}`);
  srv.close();
}

// 2. Client: one shard group larger than the server's 1 MiB body limit.
{
  const srv = createHttpServer(new Cast({ rules: defaultRules }));
  const port = await listen(srv);
  const msgs = Array.from({ length: 40_000 }, (_, i) => ({ text: `just chatting about the game number ${i}`, channelId: "c", userId: `u${i}`, timestamp: 1_700_000_000_000 + i * 100 }));
  const r = await new CastClient({ port }).check(msgs);
  const unavailable = r.filter((x) => x.reasons.includes("shard.unavailable")).length;
  report("client 40k-message group", unavailable === 0, `${unavailable} of 40000 answered shard.unavailable`);
  srv.close();
}

// 3. Tier0: provider that never answers.
{
  const t = new Tier0(new Cast({ rules: defaultRules }), { batchWaitMs: 1, timeoutMs: 500, ai: () => new Promise(() => {}) });
  const t0 = Date.now();
  const r = await Promise.race([t.moderate({ text: "cheap viewers deal", timestamp: 1 }), sleep(3000).then(() => null)]);
  report("tier0 hung provider", r !== null, r === null ? "moderate() still pending after 3 s" : `${r.verdict} via ${r.decidedBy} after ${Date.now() - t0} ms`);
}

// 4. HTTP: a connection that never sends a byte (default timeouts).
{
  const srv = createHttpServer(new Cast({ rules: defaultRules }));
  const port = await listen(srv);
  const s = connect(port, "127.0.0.1");
  let closedAt = 0;
  const t0 = Date.now();
  s.on("close", () => (closedAt = Date.now() - t0));
  s.on("error", () => {});
  await sleep(7000);
  report("http silent connection", closedAt > 0, closedAt ? `closed after ${closedAt} ms` : "still open after 7 s");
  s.destroy();
  srv.close();
}

// 5. Stream: a partial line dripped one byte every 500 ms (default 10 s partial-line budget).
{
  const srv = createStreamServer(new Cast({ rules: defaultRules }));
  const port = await listen(srv);
  const s = connect(port, "127.0.0.1");
  s.on("error", () => {});
  s.resume();
  let closedAt = 0;
  const t0 = Date.now();
  s.on("close", () => (closedAt = Date.now() - t0));
  const drip = setInterval(() => !s.destroyed && s.write("a"), 500);
  await sleep(13_000);
  clearInterval(drip);
  report("stream drip-fed line", closedAt > 0 && closedAt < 12_000, closedAt ? `closed after ${closedAt} ms` : "still open after 13 s");
  s.destroy();
  srv.close();
}
process.exit(0);
