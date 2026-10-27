/**
 * Persistent stream server (TCP or a local socket / named pipe): one connection carries a
 * firehose of chat with no per-request overhead.
 *
 * Framing (chosen by the first line):
 *   NDJSON (default): one JSON object per line in, exactly one JSON line out per input line, in
 *     order (a malformed line gets {"error": ...}). Control lines: {"op":"raid","channel_id":...},
 *     {"op":"ping"}, {"op":"auth","token":...}.
 *   TSV: first line "cast1 tsv". Then a header "<base_ms>|-" and length-prefixed records as in
 *     wire.ts; "T<base_ms>\n" rebases timestamps. Out: one verdict byte per record; a non-allow
 *     byte is followed by "score\treasons\n". Errors: "x<message>\n", then the socket closes.
 *
 * Robustness (measured without backpressure: 602 MB RSS in 4 s against a slow reader; 61 MB with):
 *   backpressure (stop reading while the socket can't drain), max line / record 64 KiB,
 *   a partial line must complete within 10 s, idle timeout 30 s, connection cap, TCP keep-alive.
 * NDJSON chunks are parsed with one JSON.parse per chunk when safe; the element count is checked
 * against the line count so a line like {"text":"a"},{"text":"b"} can't shift results.
 */
import { createServer, type Server, type Socket } from "node:net";
import { timingSafeEqual } from "node:crypto";
import type { Cast } from "./engine.js";
import type { ChatMessage } from "./types.js";
import { parseBase, parseRecords, resultJson, WireError } from "./wire.js";
import { Registry } from "./metrics.js";
import { silentLogger, type Logger } from "./log.js";

const MAX_LINE = 64 * 1024;

export interface StreamOptions {
  token?: string;
  maxConnections?: number;
  /** A partial line / record must complete within this many ms of its first byte. Default 10000. */
  partialMs?: number;
  /** Close a connection idle this long, ms. Default 30000. */
  idleMs?: number;
  /** Registry to add stream metrics to (share the HTTP server's). */
  registry?: Registry;
  log?: Logger;
  /** Timer for the partial-line deadline (tests inject a manual clock). Default: setTimeout. */
  setTimer?: (fn: () => void, ms: number) => { cancel(): void };
}

/** The stream server plus its lifecycle handles. */
export interface CastStreamServer extends Server {
  readonly streamStats: { connections: number; opened: number; records: number; malformed: number; pauses: number; failed: number; bytes: number };
  /**
   * Graceful drain: stop accepting; every complete line already received has been answered
   * (processing is synchronous per chunk), so open sockets are ended now and force-destroyed
   * after graceMs if the peer does not close. A partial line in flight gets no answer; the
   * client treats unanswered lines as escalate (docs/OPERATIONS.md).
   */
  drain(graceMs?: number): Promise<void>;
}

function toMessage(o: Record<string, unknown>): ChatMessage | null {
  if (typeof o.text !== "string") return null;
  const str = (x: unknown) => (typeof x === "string" ? x : typeof x === "number" ? String(x) : undefined);
  const id = (x: unknown) => {
    const s = str(x);
    return s !== undefined && s.length > 128 ? null : s;
  };
  const userId = id(o.user_id ?? o.userId);
  const channelId = id(o.channel_id ?? o.channelId);
  const messageId = id(o.message_id ?? o.messageId);
  if (userId === null || channelId === null || messageId === null) return null;
  return {
    text: o.text,
    userId,
    channelId,
    messageId,
    timestamp: typeof o.timestamp === "number" && Number.isFinite(o.timestamp) ? o.timestamp : undefined,
    trusted: o.trusted === true,
    newUser: o.new_user === true || o.newUser === true ? true : undefined,
  };
}

const BYTE = { allow: "a", escalate: "e", block: "b" } as const;

export function createStreamServer(cast: Cast, opts: StreamOptions = {}): CastStreamServer {
  const partialMs = opts.partialMs ?? 10_000;
  const idleMs = opts.idleMs ?? 30_000;
  const log = opts.log ?? silentLogger;
  const stats = { connections: 0, opened: 0, records: 0, malformed: 0, pauses: 0, failed: 0, bytes: 0 };
  const setTimer =
    opts.setTimer ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms);
      return { cancel: () => clearTimeout(t) };
    });
  const sockets = new Set<Socket>();
  if (opts.registry) {
    const r = opts.registry;
    r.gauge("cast_stream_connections", "Open stream connections.", () => stats.connections);
    r.counterFrom("cast_stream_connections_total", "Stream connections accepted.", () => stats.opened);
    r.counterFrom("cast_stream_records_total", "Lines / records answered on streams.", () => stats.records);
    r.counterFrom("cast_stream_bytes_total", "Bytes received on streams.", () => stats.bytes);
    r.counterFrom("cast_stream_malformed_total", "Malformed NDJSON lines (answered with an error line).", () => stats.malformed);
    r.counterFrom("cast_stream_backpressure_pauses_total", "Times a stream stopped reading because the client was not draining.", () => stats.pauses);
    r.counterFrom("cast_stream_failed_total", "Streams closed by a protocol error, oversize line or partial-line timeout.", () => stats.failed);
  }
  const token = opts.token ? Buffer.from(opts.token) : null;
  const tokenOk = (t: unknown) => {
    if (token === null) return true;
    if (typeof t !== "string") return false;
    const got = Buffer.from(t);
    return got.length === token.length && timingSafeEqual(got, token);
  };

  const server = createServer((socket: Socket) => {
    stats.connections++;
    stats.opened++;
    sockets.add(socket);
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 30_000);
    socket.setTimeout(idleMs, () => socket.destroy());
    let mode: "unknown" | "ndjson" | "tsv" = "unknown";
    let authed = token === null;
    let pending: Buffer = Buffer.alloc(0);
    let base: number | undefined;
    let haveHeader = false;
    let rec = 0;
    let partialTimer: { cancel(): void } | null = null;

    const write = (out: string) => {
      if (out.length === 0 || socket.destroyed) return; // client already gone: drop silently
      // Backpressure: stop reading until the client drains what we wrote.
      if (!socket.write(out)) {
        stats.pauses++;
        socket.pause();
        socket.once("drain", () => socket.resume());
      }
    };
    const fail = (msg: string) => {
      stats.failed++;
      if (partialTimer !== null) partialTimer.cancel();
      partialTimer = null;
      if (socket.destroyed) return;
      socket.end(mode === "tsv" ? `x${msg.replace(/\n/g, " ")}\n` : JSON.stringify({ error: msg }) + "\n");
      socket.destroy();
    };
    const control = (o: Record<string, unknown>): string => {
      if (o.op === "ping") return '{"op":"pong"}';
      if (o.op === "auth") {
        authed = tokenOk(o.token);
        return authed ? '{"op":"auth","ok":true}' : '{"error":"bad token"}';
      }
      if (o.op === "raid") {
        if (!authed) return '{"error":"unauthorized"}';
        if (typeof o.channel_id !== "string") return '{"error":"expected channel_id"}';
        cast.noteRaid(o.channel_id, typeof o.timestamp === "number" ? o.timestamp : undefined);
        return '{"op":"raid","ok":true}';
      }
      return '{"error":"unknown op"}';
    };
    const lineOut = (v: unknown): string => {
      if (typeof v !== "object" || v === null || Array.isArray(v)) return '{"error":"expected an object"}';
      const o = v as Record<string, unknown>;
      if (o.op !== undefined) return control(o);
      const m = toMessage(o);
      return m === null ? '{"error":"expected {text: string} (ids <= 128 chars)"}' : resultJson(cast.check(m));
    };

    const ndjson = (chunk: Buffer, upTo: number) => {
      const s = chunk.toString("utf8", 0, upTo);
      const lines = s.split("\n");
      // One parse for the whole chunk when it is safe; checked against the line count.
      let parsed: unknown[] | null = null;
      try {
        const a = JSON.parse("[" + lines.join(",") + "]") as unknown;
        if (Array.isArray(a) && a.length === lines.length) parsed = a;
      } catch {
        parsed = null;
      }
      let out = "";
      for (let i = 0; i < lines.length; i++) {
        let v: unknown;
        if (parsed !== null) v = parsed[i];
        else {
          try {
            v = JSON.parse(lines[i]);
          } catch {
            stats.malformed++;
            out += '{"error":"invalid JSON"}\n';
            continue;
          }
        }
        out += lineOut(v) + "\n";
      }
      stats.records += lines.length;
      write(out);
    };

    const tsv = (buf: Buffer): number => {
      let pos = 0;
      let out = "";
      while (pos < buf.length) {
        if (!haveHeader || buf[pos] === 84 /* T: rebase */) {
          const nl = buf.indexOf(10, pos);
          if (nl === -1) break;
          base = parseBase(buf, buf[pos] === 84 ? pos + 1 : pos, nl);
          haveHeader = true;
          pos = nl + 1;
          continue;
        }
        // Parse records up to the next rebase line or the end; leave a partial record pending.
        const { messages, next } = parseRecords(buf, pos, base, false, rec, 84 /* stop at T */);
        rec += messages.length;
        stats.records += messages.length;
        for (const m of messages) {
          const r = cast.check(m);
          out += r.verdict === "allow" ? "a" : `${BYTE[r.verdict]}${r.score}\t${r.reasons.join(",")}\n`;
        }
        if (next === pos && buf[pos] !== 84) break; // incomplete record
        pos = next;
      }
      write(out);
      return pos;
    };

    socket.on("data", (chunk: Buffer) => {
      if (socket.destroyed) return;
      stats.bytes += chunk.length;
      let buf = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      try {
        if (mode === "unknown") {
          const nl = buf.indexOf(10);
          if (nl === -1) {
            if (buf.length > MAX_LINE) return fail("first line too long");
            pending = buf;
            if (partialTimer === null) partialTimer = setTimer(() => fail("partial line timed out"), partialMs);
            return;
          }
          if (buf.toString("latin1", 0, nl).trim() === "cast1 tsv") {
            mode = "tsv";
            buf = buf.subarray(nl + 1);
          } else mode = "ndjson";
        }
        let used: number;
        if (mode === "ndjson") {
          const last = buf.lastIndexOf(10);
          if (last === -1) used = 0;
          else {
            ndjson(buf, last);
            used = last + 1;
          }
        } else used = tsv(buf);
        pending = used >= buf.length ? Buffer.alloc(0) : Buffer.from(buf.subarray(used));
        if (pending.length > MAX_LINE + 1024) return fail(`line or record longer than ${MAX_LINE} bytes`);
        // A partial line must complete within partialMs of its FIRST byte (slow-loris protection).
        // The deadline restarts only when a line completed (used > 0): a client dripping one byte
        // at a time into the same line cannot keep extending it.
        if (pending.length === 0 || used > 0) {
          if (partialTimer !== null) partialTimer.cancel();
          partialTimer = null;
        }
        if (pending.length > 0 && partialTimer === null) partialTimer = setTimer(() => fail("partial line timed out"), partialMs);
      } catch (e) {
        fail(e instanceof WireError ? e.message : (e as Error).message);
      }
    });
    socket.on("close", () => {
      stats.connections--;
      sockets.delete(socket);
      if (partialTimer !== null) partialTimer.cancel();
    });
    socket.on("error", () => socket.destroy());
  }) as CastStreamServer;
  server.maxConnections = opts.maxConnections ?? 256;
  Object.assign(server, {
    streamStats: stats,
    drain(graceMs = 10_000) {
      log("info", "stream_drain_start", { connections: stats.connections });
      return new Promise<void>((resolve) => {
        if (!server.listening) return resolve();
        const force = setTimeout(() => {
          for (const s of sockets) s.destroy();
        }, graceMs);
        force.unref();
        server.close(() => {
          clearTimeout(force);
          resolve();
        });
        for (const s of sockets) s.end();
      });
    },
  });
  return server;
}
