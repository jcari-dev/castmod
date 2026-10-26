import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Cast } from "./engine.js";
import type { ChatMessage, Verdict } from "./types.js";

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
  const id = (x: unknown) => {
    const s = str(x);
    if (s !== undefined && s.length > 128) throw new Error("ids are limited to 128 characters");
    return s;
  };
  return {
    text: o.text,
    userId: id(o.user_id ?? o.userId),
    channelId: id(o.channel_id ?? o.channelId),
    messageId: id(o.message_id ?? o.messageId),
    timestamp: typeof o.timestamp === "number" && Number.isFinite(o.timestamp) ? o.timestamp : undefined,
    trusted: o.trusted === true,
    newUser: o.new_user === true || o.newUser === true ? true : undefined,
  };
}

/**
 * Language-agnostic integration: any bot (Python, Go, Rust...) can POST here.
 *   POST /v1/check    {"text": "...", "user_id": "u1", "channel_id": "c1", "message_id": "m1"}
 *   POST /v1/batch    {"messages": [ ...same shape... ]}   (the cheap path: HTTP overhead dominates tiny messages)
 *   POST /v1/explain  same body as /v1/check; side-effect free cost-ladder trace
 *   POST /v1/raid     {"channel_id": "c1"}  platform-announced friendly raid (suppresses raid signals)
 *   GET  /healthz     liveness + engine fingerprint
 *   GET  /metrics     Prometheus text format
 * Timeouts are set so a slow or idle client can't hold a socket forever (slowloris).
 */
export function createHttpServer(cast: Cast): Server {
  const verdicts: Record<Verdict, number> = { allow: 0, escalate: 0, block: 0 };
  let requests = 0;
  let errors = 0;
  const started = Date.now();

  const server = createServer(async (req, res) => {
    requests++;
    const send = (code: number, body: unknown, type = "application/json") => {
      if (code >= 400) errors++;
      const s = typeof body === "string" ? body : JSON.stringify(body);
      res.writeHead(code, { "content-type": type, "content-length": Buffer.byteLength(s) });
      res.end(s);
    };
    try {
      if (req.method === "GET" && req.url === "/healthz") return send(200, { ok: true, fingerprint: cast.fingerprint });
      if (req.method === "GET" && req.url === "/metrics") {
        const s = cast.stats;
        const lines = [
          "# HELP cast_info Engine fingerprint (version, Unicode tables, config).",
          "# TYPE cast_info gauge",
          `cast_info{fingerprint="${cast.fingerprint}"} 1`,
          "# TYPE cast_checks_total counter",
          `cast_checks_total ${s.checks}`,
          "# TYPE cast_cache_hits_total counter",
          `cast_cache_hits_total ${s.cacheHits}`,
          "# TYPE cast_content_scans_total counter",
          `cast_content_scans_total ${s.contentScans}`,
          "# TYPE cast_verdicts_total counter",
          ...Object.entries(verdicts).map(([v, n]) => `cast_verdicts_total{verdict="${v}"} ${n}`),
          "# TYPE cast_tracked_users gauge",
          `cast_tracked_users ${cast.behavior?.trackedUsers ?? 0}`,
          "# TYPE cast_tracked_channels gauge",
          `cast_tracked_channels ${cast.behavior?.trackedChannels ?? 0}`,
          "# TYPE cast_http_requests_total counter",
          `cast_http_requests_total ${requests}`,
          "# TYPE cast_http_errors_total counter",
          `cast_http_errors_total ${errors}`,
          "# TYPE cast_uptime_seconds gauge",
          `cast_uptime_seconds ${Math.round((Date.now() - started) / 1000)}`,
          "# TYPE cast_heap_bytes gauge",
          `cast_heap_bytes ${process.memoryUsage().heapUsed}`,
        ];
        return send(200, lines.join("\n") + "\n", "text/plain; version=0.0.4");
      }
      if (req.method !== "POST") return send(405, { error: "method not allowed" });
      const body = JSON.parse(await readBody(req)) as unknown;
      const t0 = process.hrtime.bigint();
      switch (req.url) {
        case "/v1/check": {
          const m = toMessage(body);
          if (!m) return send(400, { error: "expected {text: string}" });
          const r = cast.check(m);
          verdicts[r.verdict]++;
          return send(200, { ...r, latency_us: Number(process.hrtime.bigint() - t0) / 1000 });
        }
        case "/v1/batch": {
          const list = (body as { messages?: unknown }).messages;
          if (!Array.isArray(list) || list.length > MAX_BATCH) return send(400, { error: `expected {messages: [...]} with <= ${MAX_BATCH} items` });
          const results = list.map((v) => {
            const m = toMessage(v);
            if (!m) return { error: "expected {text: string}" };
            const r = cast.check(m);
            verdicts[r.verdict]++;
            return r;
          });
          return send(200, { results, latency_us: Number(process.hrtime.bigint() - t0) / 1000 });
        }
        case "/v1/explain": {
          const m = toMessage(body);
          if (!m) return send(400, { error: "expected {text: string}" });
          return send(200, cast.explain(m));
        }
        case "/v1/raid": {
          const o = body as Record<string, unknown>;
          const ch = o?.channel_id ?? o?.channelId;
          if (typeof ch !== "string") return send(400, { error: "expected {channel_id: string}" });
          cast.noteRaid(ch, typeof o.timestamp === "number" ? o.timestamp : undefined, typeof o.grace_ms === "number" ? o.grace_ms : undefined);
          return send(200, { ok: true });
        }
        default:
          return send(404, { error: "not found" });
      }
    } catch (e) {
      send(400, { error: (e as Error).message });
    }
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  server.keepAliveTimeout = 30_000;
  return server;
}
