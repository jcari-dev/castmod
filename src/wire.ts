/**
 * Wire formats for the network layer. The engine costs ~0.15 µs per
 * message; JSON decode + encode cost 3-4x that (measured), so the network path is where time goes.
 *
 * 1. JSON (default): same shapes as always, but results are serialized by hand. Byte-identical to
 *    JSON.stringify (golden-tested), ~10x cheaper because clean results (most of chat) are a
 *    constant string.
 * 2. Length-prefixed TSV ("text/tab-separated-values; cast=1"), opt-in fast path:
 *      request:  <base_ms or ->\n  then per message:  flags \t user \t channel \t dt \t len \t <len bytes UTF-8 text>\n
 *                flags = "", "t" (trusted), "n" (new user) or "tn"; user / channel ASCII, <= 128 bytes, empty = none;
 *                dt = signed ms offset from base (empty = no timestamp); len = UTF-8 byte length of the text.
 *                The text is length-prefixed, never escaped: tabs, newlines, backslashes stay exact.
 *      response: one verdict byte per message (a = allow, e = escalate, b = block), "\n", then one
 *                line per non-allow message: index \t score \t reason,reason\n
 *    Measured: decode 454 -> 54-97 ns/msg, encode 144 -> 8 ns/msg, response 80 -> 2.5 bytes/msg.
 */
import { isAscii } from "node:buffer";
import type { CheckResult, ChatMessage, Verdict } from "./types.js";

// ---------------- JSON, by hand ----------------

const CLEAN = '{"verdict":"allow","score":0,"reasons":[],"features":0}';
const CLEAN_PREFIX = '{"verdict":"allow","score":0,"reasons":[],"features":0,"messageId":';

/** Exactly JSON.stringify(r) for a CheckResult (key order: verdict, score, reasons, features, messageId). */
export function resultJson(r: CheckResult): string {
  if (r.verdict === "allow" && r.score === 0 && r.features === 0 && r.reasons.length === 0) {
    return r.messageId === undefined ? CLEAN : CLEAN_PREFIX + JSON.stringify(r.messageId) + "}";
  }
  const mid = r.messageId === undefined ? "" : `,"messageId":${JSON.stringify(r.messageId)}`;
  return `{"verdict":"${r.verdict}","score":${r.score},"reasons":${JSON.stringify(r.reasons)},"features":${r.features}${mid}}`;
}

// ---------------- length-prefixed TSV ----------------

export class WireError extends Error {}

const MAX_ID = 128;

export interface TsvBatch {
  messages: ChatMessage[];
}

/** Reads a non-negative decimal integer at [i, end); returns -1 on any non-digit or overflow. */
function digits(b: Uint8Array, i: number, end: number): number {
  if (i === end || end - i > 15) return -1;
  let v = 0;
  for (; i < end; i++) {
    const c = b[i] - 48;
    if (c < 0 || c > 9) return -1;
    v = v * 10 + c;
  }
  return v;
}

/** Index of the next tab at or after i, bounded by limit; -1 if none. Never runs past the buffer. */
function tab(b: Uint8Array, i: number, limit: number): number {
  for (; i < limit; i++) if (b[i] === 9) return i;
  return -1;
}

/**
 * Parses TSV records from buf[pos..n). Returns the messages and where parsing stopped. With
 * final = true (HTTP bodies) a trailing partial record is an error; with final = false (streams)
 * it is left for the next chunk. Every scan is bounded; any malformed record throws WireError.
 */
export function parseRecords(buf: Buffer, pos: number, base: number | undefined, final: boolean, firstRecord = 0, stopByte = -1): { messages: ChatMessage[]; next: number } {
  const n = buf.length;
  // Decode once: ASCII bodies are one latin1 string (byte offsets = char offsets). Bodies with
  // UTF-8 also use latin1 for the framing; only texts that contain bytes >= 0x80 are re-decoded.
  const ascii = isAscii(buf);
  const s = buf.toString("latin1");
  const messages: ChatMessage[] = [];
  let rec = firstRecord;
  while (pos < n) {
    if (buf[pos] === stopByte) break; // stream control line (e.g. "T<base>" rebase)
    const where = () => `record ${rec}`;
    // A partial record in a stream: fields not complete yet. (Bounded lookahead keeps this O(1).)
    const incomplete = () => {
      if (final) throw new WireError(`${where()}: truncated record`);
      return true;
    };
    const t1 = tab(buf, pos, Math.min(n, pos + 3));
    if (t1 === -1) {
      if (n - pos < 3 && incomplete()) break;
      throw new WireError(`${where()}: bad flags field`);
    }
    let trusted = false;
    let newUser = false;
    for (let i = pos; i < t1; i++) {
      if (buf[i] === 116 /* t */) trusted = true;
      else if (buf[i] === 110 /* n */) newUser = true;
      else throw new WireError(`${where()}: flags may only contain t and n`);
    }
    const t2 = tab(buf, t1 + 1, Math.min(n, t1 + 2 + MAX_ID));
    if (t2 === -1) {
      if (n - t1 - 1 <= MAX_ID && incomplete()) break;
      throw new WireError(`${where()}: user id missing or longer than ${MAX_ID} bytes`);
    }
    const t3 = tab(buf, t2 + 1, Math.min(n, t2 + 2 + MAX_ID));
    if (t3 === -1) {
      if (n - t2 - 1 <= MAX_ID && incomplete()) break;
      throw new WireError(`${where()}: channel id missing or longer than ${MAX_ID} bytes`);
    }
    const t4 = tab(buf, t3 + 1, Math.min(n, t3 + 18));
    if (t4 === -1) {
      if (n - t3 - 1 < 18 && incomplete()) break;
      throw new WireError(`${where()}: bad dt field`);
    }
    const t5 = tab(buf, t4 + 1, Math.min(n, t4 + 17));
    if (t5 === -1) {
      if (n - t4 - 1 < 17 && incomplete()) break;
      throw new WireError(`${where()}: bad len field`);
    }
    for (let i = t1 + 1; i < t3; i++) if (buf[i] >= 128) throw new WireError(`${where()}: ids must be ASCII`);
    let ts: number | undefined;
    if (t4 > t3 + 1) {
      const neg = buf[t3 + 1] === 45;
      const v = digits(buf, neg ? t3 + 2 : t3 + 1, t4);
      if (v < 0) throw new WireError(`${where()}: dt must be an integer`);
      if (base === undefined) throw new WireError(`${where()}: dt given but the header has no base timestamp`);
      ts = base + (neg ? -v : v);
    }
    const len = digits(buf, t4 + 1, t5);
    if (len < 0) throw new WireError(`${where()}: len must be a non-negative integer`);
    const start = t5 + 1;
    const end = start + len;
    if (end > n - 1) {
      if (!final) break; // text not fully arrived yet
      throw new WireError(`${where()}: text is not ${len} bytes followed by \\n`);
    }
    if (buf[end] !== 10) throw new WireError(`${where()}: text is not ${len} bytes followed by \\n`);
    // Text: ASCII bodies slice the latin1 string; otherwise only texts with high bytes are decoded as UTF-8.
    let text: string;
    if (ascii) text = s.slice(start, end);
    else {
      let hi = 0;
      for (let i = start; i < end; i++) hi |= buf[i];
      text = hi >= 128 ? buf.toString("utf8", start, end) : s.slice(start, end);
    }
    const msg: ChatMessage = { text };
    if (t2 > t1 + 1) msg.userId = s.slice(t1 + 1, t2);
    if (t3 > t2 + 1) msg.channelId = s.slice(t2 + 1, t3);
    if (ts !== undefined) msg.timestamp = ts;
    if (trusted) msg.trusted = true;
    if (newUser) msg.newUser = true;
    messages.push(msg);
    pos = end + 1;
    rec++;
  }
  return { messages, next: pos };
}

/** Parses the header line ("<base_ms>" or "-") ending at nl. */
export function parseBase(buf: Buffer, from: number, nl: number): number | undefined {
  if (nl === from + 1 && buf[from] === 45 /* - */) return undefined;
  const base = digits(buf, from, nl);
  if (base < 0) throw new WireError("header must be a base timestamp in ms or -");
  return base;
}

/**
 * Parses and validates a whole TSV body BEFORE any message is moderated, so a malformed request
 * never half-applies behaviour state.
 */
export function parseTsv(buf: Buffer): TsvBatch {
  const nl = buf.indexOf(10);
  if (nl === -1) throw new WireError("missing header line (<base_ms> or -)");
  return { messages: parseRecords(buf, nl + 1, parseBase(buf, 0, nl), true).messages };
}

const VERDICT_BYTE: Record<Verdict, number> = { allow: 97, escalate: 101, block: 98 };

/** Compact response: one verdict byte per message, then index/score/reasons for non-allow ones. */
export function tsvResponse(results: CheckResult[]): string {
  const bytes = Buffer.allocUnsafe(results.length);
  let tail = "";
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    bytes[i] = VERDICT_BYTE[r.verdict];
    if (r.verdict !== "allow") tail += `${i}\t${r.score}\t${r.reasons.join(",")}\n`;
  }
  return bytes.toString("latin1") + "\n" + tail;
}

/** Ids go on the wire as printable ASCII: anything else is percent-encoded (a stable key per id). */
const wireId = (s: string | undefined) => (s === undefined ? "" : /^[\x20-\x7e]*$/.test(s) ? s : encodeURIComponent(s));

/**
 * Client-side encoder (reference implementation; byte lengths are UTF-8, not UTF-16). The format
 * carries whole milliseconds, so timestamps are rounded.
 */
export function encodeTsv(messages: ChatMessage[], baseMs?: number): Buffer {
  const base = baseMs === undefined ? undefined : Math.round(baseMs);
  const parts: Buffer[] = [Buffer.from(base === undefined ? "-\n" : `${base}\n`)];
  for (const m of messages) {
    const text = Buffer.from(m.text, "utf8");
    const flags = (m.trusted ? "t" : "") + (m.newUser ? "n" : "");
    const dt = m.timestamp === undefined || base === undefined ? "" : String(Math.round(m.timestamp) - base);
    parts.push(Buffer.from(`${flags}\t${wireId(m.userId)}\t${wireId(m.channelId)}\t${dt}\t${text.length}\t`, "latin1"), text, Buffer.from("\n"));
  }
  return Buffer.concat(parts);
}
