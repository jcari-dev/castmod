import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import type { Socket } from "node:net";
import type { Cast } from "./engine.js";
import type { ChatMessage, Rule, Verdict } from "./types.js";
import { parseTsv, resultJson, tsvResponse, WireError } from "./wire.js";
import { Admission, type AdmissionOptions } from "./admission.js";
import { BATCH_BUCKETS, LATENCY_BUCKETS, Registry } from "./metrics.js";
import { silentLogger, type Logger } from "./log.js";

const MAX_BODY = 1 << 20;
/** Control calls (/v1/raid) bypass admission, so their bodies get a tight cap of their own. */
const MAX_CONTROL_BODY = 4096;
const MAX_BATCH = 10_000;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function readBody(req: IncomingMessage, limit = MAX_BODY): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > limit) return reject(new HttpError(413, `body larger than ${limit} bytes`));
    let size = 0;
    let done = false;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size > limit) {
        done = true;
        chunks.length = 0;
        reject(new HttpError(413, `body larger than ${limit} bytes`));
        req.resume(); // drain and discard the rest so the 413 can still be written
      } else chunks.push(c);
    });
    req.on("end", () => {
      if (!done) resolve(Buffer.concat(chunks));
      done = true;
    });
    req.on("error", (e) => {
      done = true;
      reject(e);
    });
    // A client that disconnects mid-body: settle now so the request leaves the in-flight count.
    req.on("close", () => {
      if (!done && !req.complete) {
        done = true;
        reject(new HttpError(499, "client closed the connection"));
      }
    });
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
  /** Max concurrent connections from one remote address (slowloris guard when exposed). Default 0 = off. */
  maxConnectionsPerIp?: number;
  /** Time allowed to receive request headers, ms. Default 5000. */
  headersTimeoutMs?: number;
  /** Time allowed to receive a whole request, ms. Default 10000. */
  requestTimeoutMs?: number;
  /** Admission control (in-flight cap, lag and heap shedding). */
  admission?: AdmissionOptions;
  /** Structured logger. Default silent (the CLI passes a JSON logger). */
  log?: Logger;
  /** Registry to add this server's metrics to (share one with the stream server). Default: a new one. */
  registry?: Registry;
}

/** The HTTP server plus its lifecycle and observability handles. */
export interface CastHttpServer extends Server {
  readonly admission: Admission;
  readonly metrics: Registry;
  /** Zero-downtime rule swap: validates and compiles first, keeps the old rules on error. */
  reload(rules: Rule[]): { ok: true; fingerprint: string } | { ok: false; error: string };
  /**
   * Graceful drain: fail readiness, stop accepting connections, answer what is in flight (each
   * answer carries Connection: close), close idle keep-alive sockets, and after graceMs force-close
   * whatever is left. Resolves when the server is closed.
   */
  drain(graceMs?: number): Promise<void>;
}

const ROUTES = new Set(["/v1/check", "/v1/batch", "/v1/tsv", "/v1/explain", "/v1/raid", "/healthz", "/readyz", "/metrics"]);

/**
 * Language-agnostic integration: any bot (Python, Go, Rust...) can POST here.
 *   POST /v1/check    {"text": "...", "user_id": "u1", "channel_id": "c1", "message_id": "m1"}
 *   POST /v1/batch    {"messages": [ ...same shape... ]}
 *   POST /v1/tsv      length-prefixed TSV batch, compact response (see wire.ts): the fast path
 *   POST /v1/explain  same body as /v1/check; side-effect free cost-ladder trace
 *   POST /v1/raid     {"channel_id": "c1"}  platform-announced friendly raid (needs the token if set)
 *   GET  /healthz     liveness: the event loop answers (+ engine fingerprint). Never shed.
 *   GET  /readyz      readiness: 503 while draining or overloaded, so a balancer routes elsewhere
 *   GET  /metrics     Prometheus text format
 * Responses are deterministic (no wall-clock fields; add ?timing=1 to /v1/check or /v1/batch to
 * get latency_us for debugging); every POST answer names the rule set in x-cast-fingerprint.
 * Overload is visible: 503 + Retry-After + x-cast-shed: inflight|queue|lag|heap, body {"error":"overloaded"}.
 * Timeouts and connection caps guard against slow / idle clients (docs/OPERATIONS.md).
 */
export function createHttpServer(cast: Cast, opts: HttpOptions = {}): CastHttpServer {
  const log = opts.log ?? silentLogger;
  const verdicts: Record<Verdict, number> = { allow: 0, escalate: 0, block: 0 };
  const started = Date.now();
  const token = opts.token ? Buffer.from(`Bearer ${opts.token}`) : null;
  const authorized = (req: IncomingMessage) => {
    if (token === null) return true;
    const got = Buffer.from(String(req.headers.authorization ?? ""));
    return got.length === token.length && timingSafeEqual(got, token);
  };
  const admission = new Admission(opts.admission);
  admission.onChange = (overloaded, reason) => log(overloaded ? "warn" : "info", overloaded ? "overload" : "overload_cleared", { reason, lag_ms: admission.lagMs, heap_ratio: admission.heapRatio });

  // ---- metrics -------------------------------------------------------------------------------
  const m = opts.registry ?? new Registry();
  m.gauge("cast_info", "Engine fingerprint (version, Unicode tables, config).", () => [[{ fingerprint: cast.fingerprint }, 1]]);
  m.counterFrom("cast_checks_total", "Messages checked by the engine.", () => cast.stats.checks);
  m.counterFrom("cast_cache_hits_total", "Content-cache hits (repeated texts).", () => cast.stats.cacheHits);
  m.counterFrom("cast_content_scans_total", "Full content scans (cache misses).", () => cast.stats.contentScans);
  m.counterFrom("cast_verdicts_total", "Verdicts returned, by verdict.", () => (Object.keys(verdicts) as Verdict[]).map((v) => [{ verdict: v }, verdicts[v]]));
  m.gauge("cast_tracked_users", "Users with behaviour state (bounded by maxTrackedKeys).", () => cast.behavior?.trackedUsers ?? 0);
  m.gauge("cast_tracked_channels", "Channels with behaviour state.", () => cast.behavior?.trackedChannels ?? 0);
  const requests = m.counter("cast_http_requests_total", "HTTP requests by route and status code.");
  m.counterFrom("cast_http_errors_total", "HTTP answers with status >= 400 (shed included).", () => errors);
  m.counterFrom("cast_shed_total", "Requests refused by admission control, by reason.", () => (Object.keys(admission.shed) as (keyof typeof admission.shed)[]).map((r) => [{ reason: r }, admission.shed[r]]));
  const duration = m.histogram("cast_http_request_duration_seconds", "Server time from request start to response end, by route.", LATENCY_BUCKETS);
  const batchSize = m.histogram("cast_batch_messages", "Messages per batch request, by route.", BATCH_BUCKETS);
  const reloads = m.counter("cast_reloads_total", "Rule reloads by result.");
  m.gauge("cast_inflight_requests", "Requests admitted and not yet answered.", () => admission.inFlight);
  m.gauge("cast_open_connections", "Open HTTP connections.", () => openConns);
  m.counterFrom("cast_rejected_connections_total", "Connections refused by the per-address cap.", () => rejectedConns);
  m.gauge("cast_event_loop_lag_seconds", "Latest sampled event-loop lag.", () => admission.lagMs / 1000);
  m.gauge("cast_event_loop_lag_max_seconds", "Worst sampled event-loop lag since the last scrape.", () => {
    const v = admission.lagMaxMs / 1000;
    admission.lagMaxMs = 0;
    return v;
  });
  m.gauge("cast_ready", "1 when /readyz is 200.", () => (admission.ready ? 1 : 0));
  m.gauge("cast_draining", "1 while draining for shutdown.", () => (admission.draining ? 1 : 0));
  m.gauge("cast_heap_bytes", "V8 heap in use.", () => process.memoryUsage().heapUsed);
  m.gauge("cast_heap_ratio", "Heap in use / V8 heap limit (shedding starts at maxHeapRatio).", () => admission.heapRatio);
  m.gauge("cast_rss_bytes", "Resident set size.", () => process.memoryUsage.rss());
  m.counterFrom("process_cpu_seconds_total", "User + system CPU time of this process.", () => {
    const c = process.cpuUsage();
    return (c.user + c.system) / 1e6;
  });
  m.gauge("cast_uptime_seconds", "Seconds since the server was created.", () => Math.round((Date.now() - started) / 1000));
  let errors = 0;
  let openConns = 0;
  let rejectedConns = 0;

  const fpHeader = () => cast.fingerprint;

  const handle = async (req: IncomingMessage, res: ServerResponse, path: string, timing: boolean, t0: bigint): Promise<void> => {
    const send = (code: number, body: string, type = "application/json", extra?: Record<string, string>) => {
      if (res.headersSent || res.destroyed) return;
      if (code >= 400) errors++;
      const h: Record<string, string | number> = { "content-type": type, "content-length": Buffer.byteLength(body), ...extra };
      if (admission.draining) h.connection = "close";
      res.writeHead(code, h);
      res.end(body);
    };
    const json = (code: number, body: unknown, extra?: Record<string, string>) => send(code, JSON.stringify(body), "application/json", extra);

    if (req.method === "GET" && path === "/healthz") return json(200, { ok: true, fingerprint: cast.fingerprint });
    if (req.method === "GET" && path === "/readyz") {
      const why = admission.notReadyReason;
      return why === null ? json(200, { ready: true }) : json(503, { ready: false, reason: why });
    }
    if (req.method === "GET" && path === "/metrics") return send(200, m.render(), "text/plain; version=0.0.4");
    if (req.method !== "POST") return json(405, { error: "method not allowed" });

    // Control calls are tiny and must not be lost to overload.
    const control = path === "/v1/raid";
    if (!control) {
      const why = admission.admit();
      if (why !== null) return json(503, { error: "overloaded", shed: why }, { "retry-after": "1", "x-cast-shed": why });
    }
    try {
      const raw = await readBody(req, control ? MAX_CONTROL_BODY : MAX_BODY);
      const fp = { "x-cast-fingerprint": fpHeader() };
      if (path === "/v1/tsv") {
        const { messages } = parseTsv(raw);
        if (messages.length > MAX_BATCH * 10) throw new HttpError(400, `at most ${MAX_BATCH * 10} messages per request`);
        batchSize.observe(messages.length, { route: path });
        const results = messages.map((msg) => cast.check(msg));
        for (const r of results) verdicts[r.verdict]++;
        return send(200, tsvResponse(results), "text/tab-separated-values; cast=1", fp);
      }

      const body = JSON.parse(raw.toString("utf8")) as unknown;
      const us = () => Number(process.hrtime.bigint() - t0) / 1000;
      switch (path) {
        case "/v1/check": {
          const msg = toMessage(body);
          if (!msg) return json(400, { error: "expected {text: string}" });
          const r = cast.check(msg);
          verdicts[r.verdict]++;
          const out = resultJson(r);
          return send(200, timing ? `${out.slice(0, -1)},"latency_us":${us()}}` : out, "application/json", fp);
        }
        case "/v1/batch": {
          const list = body !== null && typeof body === "object" ? (body as { messages?: unknown }).messages : undefined;
          if (!Array.isArray(list) || list.length > MAX_BATCH) return json(400, { error: `expected {messages: [...]} with <= ${MAX_BATCH} items` });
          batchSize.observe(list.length, { route: path });
          // Convert every item first: an oversized id rejects the whole batch before any item
          // changes behaviour state (never half-applied, like /v1/tsv).
          const msgs = list.map(toMessage);
          const parts = new Array<string>(list.length);
          for (let i = 0; i < list.length; i++) {
            const msg = msgs[i];
            if (!msg) {
              parts[i] = '{"error":"expected {text: string}"}';
              continue;
            }
            const r = cast.check(msg);
            verdicts[r.verdict]++;
            parts[i] = resultJson(r);
          }
          return send(200, `{"results":[${parts.join(",")}]${timing ? `,"latency_us":${us()}` : ""}}`, "application/json", fp);
        }
        case "/v1/explain": {
          const msg = toMessage(body);
          if (!msg) return json(400, { error: "expected {text: string}" });
          return json(200, cast.explain(msg), fp);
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
    } finally {
      if (!control) admission.done();
    }
  };

  const server = createServer({ connectionsCheckingInterval: 1000 }, (req, res) => {
    const t0 = process.hrtime.bigint();
    const url = req.url ?? "";
    const q = url.indexOf("?");
    const path = q === -1 ? url : url.slice(0, q);
    const timing = q !== -1 && new URLSearchParams(url.slice(q + 1)).get("timing") === "1";
    const route = ROUTES.has(path) ? path : "other";
    res.on("finish", () => {
      requests.inc({ route, code: String(res.statusCode) });
      duration.observe(Number(process.hrtime.bigint() - t0) / 1e9, { route });
    });
    handle(req, res, path, timing, t0).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : e instanceof SyntaxError || e instanceof WireError ? 400 : 500;
      if (status === 500) log("error", "internal_error", { route, error: (e as Error)?.stack ?? String(e) });
      if (res.headersSent || res.destroyed) return;
      errors++;
      const body = JSON.stringify({ error: (e as Error)?.message ?? "error", ...(e instanceof WireError ? { wire: true } : {}) });
      res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body), ...(admission.draining ? { connection: "close" } : {}) });
      res.end(body);
    });
  }) as CastHttpServer;

  const headersTimeout = opts.headersTimeoutMs ?? 5_000;
  const perIp = new Map<string, number>();
  const firstRequest = new Map<Socket, ReturnType<typeof setTimeout>>();
  server.on("request", (req: IncomingMessage) => {
    const t = firstRequest.get(req.socket);
    if (t !== undefined) {
      clearTimeout(t);
      firstRequest.delete(req.socket);
    }
  });
  const ipCap = opts.maxConnectionsPerIp ?? 0;
  server.on("connection", (socket: Socket) => {
    const ip = socket.remoteAddress ?? "";
    if (ipCap > 0) {
      const n = (perIp.get(ip) ?? 0) + 1;
      if (n > ipCap) {
        rejectedConns++;
        socket.destroy();
        return;
      }
      perIp.set(ip, n);
    }
    openConns++;
    // Node's headersTimeout only starts at the first byte: a connection that sends nothing would
    // hold a slot forever. Give it the same budget to start a request.
    // (Cleared on the first request: http consumes the socket natively, so "data" never fires.)
    const idle = setTimeout(() => socket.destroy(), headersTimeout);
    idle.unref();
    firstRequest.set(socket, idle);
    socket.once("close", () => {
      clearTimeout(idle);
      firstRequest.delete(socket);
      openConns--;
      if (ipCap > 0) {
        const n = (perIp.get(ip) ?? 1) - 1;
        if (n <= 0) perIp.delete(ip);
        else perIp.set(ip, n);
      }
    });
  });
  // Malformed HTTP (bad request line, header overflow): answer 400 and close; never crash.
  server.on("clientError", (err: NodeJS.ErrnoException, socket: Socket) => {
    errors++;
    if (socket.writable && err.code !== "ECONNRESET") {
      const status = err.code === "ERR_HTTP_REQUEST_TIMEOUT" ? "408 Request Timeout" : err.code === "HPE_HEADER_OVERFLOW" ? "431 Request Header Fields Too Large" : "400 Bad Request";
      socket.end(`HTTP/1.1 ${status}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
      // A peer that never reads or closes must not keep the socket: hard close shortly after.
      setTimeout(() => socket.destroy(), 1000).unref();
    } else socket.destroy();
  });

  server.requestTimeout = opts.requestTimeoutMs ?? 10_000;
  server.headersTimeout = headersTimeout;
  server.keepAliveTimeout = 30_000;
  server.maxConnections = opts.maxConnections ?? 256;
  server.on("listening", () => admission.start());
  server.on("close", () => admission.stop());

  Object.assign(server, {
    admission,
    metrics: m,
    reload(rules: Rule[]) {
      const t = performance.now();
      try {
        cast.reload(rules);
        reloads.inc({ result: "ok" });
        log("info", "reload", { fingerprint: cast.fingerprint, rules: rules.length, compile_ms: +(performance.now() - t).toFixed(2) });
        return { ok: true as const, fingerprint: cast.fingerprint };
      } catch (e) {
        reloads.inc({ result: "error" });
        log("error", "reload_failed", { error: (e as Error).message, kept: cast.fingerprint });
        return { ok: false as const, error: (e as Error).message };
      }
    },
    drain(graceMs = 10_000) {
      admission.draining = true;
      log("info", "drain_start", { grace_ms: graceMs, inflight: admission.inFlight, connections: openConns });
      return new Promise<void>((resolve) => {
        if (!server.listening) return resolve();
        const force = setTimeout(() => {
          log("warn", "drain_forced", { inflight: admission.inFlight, connections: openConns });
          server.closeAllConnections();
        }, graceMs);
        force.unref();
        server.close(() => {
          clearTimeout(force);
          log("info", "drain_done", {});
          resolve();
        });
        server.closeIdleConnections();
        // Connections that never sent a request are idle too (closeIdleConnections skips them).
        for (const sock of firstRequest.keys()) sock.destroy();
      });
    },
  });
  return server;
}
