// HTTP sidecar: run castmod as a local service and call it from any language.
//
// Easiest: the CLI does this already (same server, same endpoints):
//   npx castmod serve --config examples/config.json          # http://127.0.0.1:8787
// This file shows the same thing embedded in your own Node process, plus a tiny client.
//
//   node examples/http-sidecar.mjs
//   curl -s localhost:8787/v1/check -d '{"text":"FR33 f0ll0wers","user_id":"u1","channel_id":"c1"}'
//
// Tested on a loopback port in test/examples.test.ts (fixtures/http-batch.json).
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Cast, createHttpServer, defaultRules } from "castmod";

// #region sidecar
/** Starts the castmod HTTP API. Binds 127.0.0.1 unless you pass another host. Resolves to the server. */
export function startSidecar({ port = 8787, host = "127.0.0.1", config = { rules: defaultRules }, token } = {}) {
  const cast = new Cast(config);
  const server = createHttpServer(cast, { token });
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}
// #endregion

// #region client
/**
 * Client: moderate many messages in one round trip with POST /v1/batch.
 * Results come back in the same order. If the sidecar is down, fail toward escalate, never allow.
 */
export async function moderateBatch(baseUrl, messages, { fetch: http = fetch } = {}) {
  try {
    const res = await http(`${baseUrl}/v1/batch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages }),
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) throw new Error(`castmod sidecar: HTTP ${res.status}`);
    return (await res.json()).results;
  } catch {
    return messages.map(() => ({ verdict: "escalate", score: 0, reasons: ["sidecar.unavailable"], features: 0 }));
  }
}
// #endregion

async function main() {
  const configPath = process.argv[2];
  const config = configPath ? JSON.parse(readFileSync(configPath, "utf8")) : undefined;
  const server = await startSidecar({ port: Number(process.env.PORT ?? 8787), config });
  const { port } = server.address();
  console.log(`castmod sidecar on http://127.0.0.1:${port}  (POST /v1/check, /v1/batch, /v1/explain; GET /healthz, /metrics)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
