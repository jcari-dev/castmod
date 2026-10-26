import { createServer, type IncomingMessage, type Server } from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { Cast } from "./engine.js";
import type { ChatMessage, Verdict } from "./types.js";
import { parseTsv, resultJson, tsvResponse, WireError } from "./wire.js";

const MAX_BODY = 1 << 20;
const MAX_BATCH = 10_000;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > MAX_BODY) return reject(new HttpError(413, `body larger than ${MAX_BODY} bytes`));
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, `body larger than ${MAX_BODY} bytes`));
        req.resume(); // drain and discard the rest so the 413 can still be written
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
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
    if (s !== undefined && s.length > 128) throw new HttpError(400, "ids are limited to 128 characters");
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

export interface HttpOptions {
  /** Shared secret required (Authorization: Bearer <token>) for state-changing control calls (/v1/raid). */
  token?: string;
  /** Max concurrent connections. Default 256. */
  maxConnections?: number;
}

/**
 * Language-agnostic integration: any bot (Python, Go, Rust...) can POST here.
 *   POST /v1/check    {"text": "...", "user_id": "u1", "channel_id": "c1", "message_id": "m1"}
 *   POST /v1/batch    {"messages": [ ...same shape... ]}
 *   POST /v1/tsv      length-prefixed TSV batch, compact response (see wire.ts): the fast path
 *   POST /v1/explain  same body as /v1/check; side-effect free cost-ladder trace
 *   POST /v1/raid     {"channel_id": "c1"}  platform-announced friendly raid (needs the token if set)
 *   GET  /healthz     liveness + engine fingerprint
 *   GET  /metrics     Prometheus text format
 * Responses are deterministic (no wall-clock fields; add ?timing=1 to /v1/check or /v1/batch to
 * get latency_us for debugging). Timeouts and a connection cap guard against slow / idle clients.
 */
export function createHttpServer(cast: Cast, opts: HttpOptions = {}): Server {
  const verdicts: Record<Verdict, number> = { allow: 0, escalate: 0, block: 0 };
  let requests = 0;
  let errors = 0;
  const started = Date.now();
  const token = opts.token ? Buffer.from(`Bearer ${opts.token}`) : null;
  const authorized = (req: IncomingMessage) => {
    if (token === null) return true;
    const got = Buffer.from(String(req.headers.authorization ?? ""));
    return got.length === token.length && timingSafeEqual(got, token);
  };

  const server = createServer(async (req, res) => {
    requests++;
    const send = (code: number, body: string, type = "application/json") => {
      if (code >= 400) errors++;
      res.writeHead(code, { "content-type": type, "content-length": Buffer.byteLength(body) });
      res.end(body);
    };
    const json = (code: number, body: unknown) => send(code, JSON.stringify(body));
    try {
      const url = req.url ?? "";
      const q = url.indexOf("?");
      const path = q === -1 ? url : url.slice(0, q);
      const timing = q !== -1 && url.includes("timing=1", q);
      if (req.method === "GET" && path === "/healthz") return json(200, { ok: true, fingerprint: cast.fingerprint });
      if (req.method === "GET" && path === "/metrics") {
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
      if (req.method !== "POST") return json(405, { error: "method not allowed" });
      const raw = await readBody(req);
      const t0 = timing ? process.hrtime.bigint() : 0n;
      const us = () => Number(process.hrtime.bigint() - t0) / 1000;

      if (path === "/v1/tsv") {
        const { messages } = parseTsv(raw);
        if (messages.length > MAX_BATCH * 10) throw new HttpError(400, `at most ${MAX_BATCH * 10} messages per request`);
        const results = messages.map((m) => cast.check(m));
        for (const r of results) verdicts[r.verdict]++;
        return send(200, tsvResponse(results), "text/tab-separated-values; cast=1");
      }

      const body = JSON.parse(raw.toString("utf8")) as unknown;
      switch (path) {
        case "/v1/check": {
          const m = toMessage(body);
          if (!m) return json(400, { error: "expected {text: string}" });
          const r = cast.check(m);
          verdicts[r.verdict]++;
          const out = resultJson(r);
          return send(200, timing ? `${out.slice(0, -1)},"latency_us":${us()}}` : out);
        }
        case "/v1/batch": {
          const list = (body as { messages?: unknown }).messages;
          if (!Array.isArray(list) || list.length > MAX_BATCH) return json(400, { error: `expected {messages: [...]} with <= ${MAX_BATCH} items` });
          const parts = new Array<string>(list.length);
          for (let i = 0; i < list.length; i++) {
            const m = toMessage(list[i]);
            if (!m) {
              parts[i] = '{"error":"expected {text: string}"}';
              continue;
            }
            const r = cast.check(m);
            verdicts[r.verdict]++;
            parts[i] = resultJson(r);
          }
          return send(200, `{"results":[${parts.join(",")}]${timing ? `,"latency_us":${us()}` : ""}}`);
        }
        case "/v1/explain": {
          const m = toMessage(body);
          if (!m) return json(400, { error: "expected {text: string}" });
          return json(200, cast.explain(m));
        }
        case "/v1/raid": {
          if (!authorized(req)) return json(401, { error: "unauthorized" });
          const o = body as Record<string, unknown>;
          const ch = o?.channel_id ?? o?.channelId;
          if (typeof ch !== "string") return json(400, { error: "expected {channel_id: string}" });
          cast.noteRaid(ch, typeof o.timestamp === "number" ? o.timestamp : undefined, typeof o.grace_ms === "number" ? o.grace_ms : undefined);
          return json(200, { ok: true });
        }
        default:
          return json(404, { error: "not found" });
      }
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      json(400, { error: (e as Error).message, ...(e instanceof WireError ? { wire: true } : {}) });
    }
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  server.keepAliveTimeout = 30_000;
  server.maxConnections = opts.maxConnections ?? 256;
  return server;
}
