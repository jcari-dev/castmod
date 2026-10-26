import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Cast } from "./engine.js";
import type { ChatMessage } from "./types.js";

const MAX_BODY = 1 << 20;
const MAX_BATCH = 10_000;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("body too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function toMessage(v: unknown): ChatMessage | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.text !== "string") return null;
  const str = (x: unknown) => (typeof x === "string" ? x : typeof x === "number" ? String(x) : undefined);
  return {
    text: o.text,
    userId: str(o.user_id ?? o.userId),
    channelId: str(o.channel_id ?? o.channelId),
    messageId: str(o.message_id ?? o.messageId),
    timestamp: typeof o.timestamp === "number" ? o.timestamp : undefined,
    trusted: o.trusted === true,
  };
}

/**
 * Language-agnostic integration: any bot (Python, Go, Rust...) can POST here.
 *   POST /v1/check  {"text": "...", "user_id": "u1", "channel_id": "c1", "message_id": "m1"}
 *   POST /v1/batch  {"messages": [ ...same shape... ]}
 *   POST /v1/explain  same body as /v1/check; side-effect free cost-ladder trace
 *   GET  /healthz
 * Batch is the cheap path: HTTP overhead dominates tiny messages.
 */
export function createHttpServer(cast: Cast): Server {
  return createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      const s = JSON.stringify(body);
      res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(s) });
      res.end(s);
    };
    try {
      if (req.method === "GET" && req.url === "/healthz") return send(200, { ok: true, fingerprint: cast.fingerprint });
      if (req.method !== "POST") return send(405, { error: "method not allowed" });
      const body = JSON.parse(await readBody(req)) as unknown;
      const t0 = process.hrtime.bigint();
      if (req.url === "/v1/check") {
        const m = toMessage(body);
        if (!m) return send(400, { error: "expected {text: string}" });
        const r = cast.check(m);
        return send(200, { ...r, latency_us: Number(process.hrtime.bigint() - t0) / 1000 });
      }
      if (req.url === "/v1/explain") {
        const m = toMessage(body);
        if (!m) return send(400, { error: "expected {text: string}" });
        return send(200, cast.explain(m));
      }
      if (req.url === "/v1/batch") {
        const list = (body as { messages?: unknown }).messages;
        if (!Array.isArray(list) || list.length > MAX_BATCH) return send(400, { error: `expected {messages: [...]} with <= ${MAX_BATCH} items` });
        const results = list.map((v) => {
          const m = toMessage(v);
          return m ? cast.check(m) : { error: "expected {text: string}" };
        });
        return send(200, { results, latency_us: Number(process.hrtime.bigint() - t0) / 1000 });
      }
      send(404, { error: "not found" });
    } catch (e) {
      send(400, { error: (e as Error).message });
    }
  });
}
