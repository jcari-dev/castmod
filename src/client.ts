/**
 * Client for `castmod serve` (one process or --shards N). Speaks the TSV wire format, routes each
 * message to the shard that owns its channel, sends shards in parallel and returns results in the
 * original order. Use it from Node; other languages can follow the same 30 lines (see wire.ts).
 *
 * Ordering: one batch per shard at a time per client, so each channel's messages reach its shard
 * in order. Failure: if a shard is unreachable, times out, sheds (503) or answers something that
 * does not parse, its messages come back as "escalate" with reason "shard.unavailable" or
 * "shard.overloaded" (fail toward the AI tier, never silently toward allow). After a failure the
 * shard is skipped for cooldownMs (short-circuit), so a dead shard costs no waiting.
 * Requests are not retried: a batch the shard may have half-seen would double-count rate and
 * repeat state.
 */
import { encodeTsv } from "./wire.js";
import { shardFor } from "./shard.js";
import type { ChatMessage, Verdict } from "./types.js";

export interface ClientResult {
  verdict: Verdict;
  score: number;
  reasons: string[];
}

export interface CastClientOptions {
  host?: string;
  port?: number;
  /** Number of shards started with `castmod serve --shards N` (ports port .. port+N-1). Default 1. */
  shards?: number;
  /** Per-request timeout in ms. Default 5000. */
  timeoutMs?: number;
  /** After a failure, answer that shard's messages without trying it for this long, ms. Default 1000. */
  cooldownMs?: number;
  /**
   * Verdict for messages castmod could not check. Default "escalate" (send to the AI tier).
   * "allow" is allow-with-log for operators who prefer chat to flow when castmod is down: the
   * result still carries the shard.* reason and onFailure is called.
   */
  onUnavailable?: "escalate" | "allow";
  /**
   * Messages per request. Default 5000. A shard's group is sent as consecutive requests of at most
   * this many messages (and at most 1 MiB, the server's body limit), one after another so its
   * channels stay in order.
   */
  maxBatch?: number;
  /** Called once per failed shard request (log it). */
  onFailure?: (shard: number, reason: "unavailable" | "overloaded", error: string, messages: number) => void;
}

const MAX_BODY = 1 << 20;
const BYTE_VERDICT: Record<string, Verdict> = { a: "allow", e: "escalate", b: "block" };

class Overloaded extends Error {}
/** A 4xx answer: this request was bad, the shard is fine (no cooldown). */
class Rejected extends Error {}

export class CastClient {
  private readonly host: string;
  private readonly port: number;
  private readonly shards: number;
  private readonly timeoutMs: number;
  private readonly cooldownMs: number;
  private readonly fallback: Verdict;
  private readonly onFailure: CastClientOptions["onFailure"];
  private readonly maxBatch: number;
  private readonly route = new Map<string, number>();
  private readonly downUntil: number[];
  readonly stats = { requests: 0, failures: 0, overloaded: 0, shortCircuited: 0 };

  constructor(o: CastClientOptions = {}) {
    this.host = o.host ?? "127.0.0.1";
    this.port = o.port ?? 8787;
    this.shards = o.shards ?? 1;
    this.timeoutMs = o.timeoutMs ?? 5000;
    this.cooldownMs = o.cooldownMs ?? 1000;
    this.fallback = o.onUnavailable ?? "escalate";
    this.onFailure = o.onFailure;
    this.maxBatch = Math.max(1, o.maxBatch ?? 5000);
    this.downUntil = new Array<number>(this.shards).fill(0);
  }

  private shardOf(ch: string | undefined): number {
    if (this.shards <= 1 || ch === undefined) return 0;
    let s = this.route.get(ch);
    if (s === undefined) {
      s = shardFor(ch, this.shards);
      if (this.route.size < 100_000) this.route.set(ch, s);
    }
    return s;
  }

  async check(messages: ChatMessage[]): Promise<ClientResult[]> {
    const groups: number[][] = Array.from({ length: this.shards }, () => []);
    messages.forEach((m, i) => groups[this.shardOf(m.channelId)].push(i));
    const out = new Array<ClientResult>(messages.length);
    await Promise.all(
      groups.map(async (all, shard) => {
        for (let from = 0; from < all.length; from += this.maxBatch) await this.send(messages, all.slice(from, from + this.maxBatch), shard, out);
      }),
    );
    return out;
  }

  private async send(messages: ChatMessage[], idx: number[], shard: number, out: ClientResult[]): Promise<void> {
    if (idx.length === 0) return;
    const failed = (reason: "unavailable" | "overloaded", err: string) => {
      for (const i of idx) out[i] = { verdict: this.fallback, score: 0, reasons: [`shard.${reason}`] };
      this.onFailure?.(shard, reason, err, idx.length);
    };
    if (Date.now() < this.downUntil[shard]) {
      this.stats.shortCircuited++;
      return failed("unavailable", "short-circuited after a recent failure");
    }
    const batch = idx.map((i) => messages[i]);
    const ts = batch.find((m) => m.timestamp !== undefined)?.timestamp;
    const body = encodeTsv(batch, ts);
    if (body.length > MAX_BODY && idx.length > 1) {
      // Over the server's body limit: split in two, in order.
      const half = idx.length >> 1;
      await this.send(messages, idx.slice(0, half), shard, out);
      await this.send(messages, idx.slice(half), shard, out);
      return;
    }
    this.stats.requests++;
    try {
      const res = await fetch(`http://${this.host}:${this.port + shard}/v1/tsv`, {
        method: "POST",
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (res.status === 503) throw new Overloaded(`shard ${shard}: shed (${res.headers.get("x-cast-shed") ?? "503"})`);
      if (res.status >= 400 && res.status < 500) throw new Rejected(`shard ${shard}: HTTP ${res.status}: ${await res.text()}`);
      if (!res.ok) throw new Error(`shard ${shard}: HTTP ${res.status}`);
      const text = await res.text();
      // Validate the whole response before using any of it: a truncated or garbled answer
      // must not turn into undefined verdicts (which a caller could treat as "not blocked").
      const nl = text.indexOf("\n");
      if (nl !== idx.length) throw new Error(`shard ${shard}: ${nl} verdicts for ${idx.length} messages`);
      const part = new Array<ClientResult>(idx.length);
      for (let k = 0; k < idx.length; k++) {
        const v = BYTE_VERDICT[text[k]];
        if (v === undefined) throw new Error(`shard ${shard}: bad verdict byte`);
        part[k] = { verdict: v, score: 0, reasons: [] };
      }
      for (const line of text.slice(nl + 1).split("\n")) {
        if (!line) continue;
        const [i, score, reasons] = line.split("\t");
        const r = part[Number(i)];
        if (r === undefined) throw new Error(`shard ${shard}: detail line for unknown index`);
        r.score = Number(score);
        r.reasons = reasons ? reasons.split(",") : [];
      }
      for (let k = 0; k < idx.length; k++) out[idx[k]] = part[k];
    } catch (e) {
      const overloaded = e instanceof Overloaded;
      if (overloaded) this.stats.overloaded++;
      else {
        this.stats.failures++;
        if (!(e instanceof Rejected)) this.downUntil[shard] = Date.now() + this.cooldownMs;
      }
      failed(overloaded ? "overloaded" : "unavailable", (e as Error).message);
    }
  }
}
