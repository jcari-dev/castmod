/**
 * Client for `cast serve` (one process or --shards N). Speaks the TSV wire format, routes each
 * message to the shard that owns its channel, sends shards in parallel and returns results in the
 * original order. Use it from Node; other languages can follow the same 30 lines (see wire.ts).
 *
 * Ordering: one batch per shard at a time per client, so each channel's messages reach its shard
 * in order. Failure: if a shard is unreachable or errors, its messages come back as "escalate"
 * with reason "shard.unavailable" (fail toward the AI tier, never toward allow).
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
  /** Number of shards started with `cast serve --shards N` (ports port .. port+N-1). Default 1. */
  shards?: number;
  /** Per-request timeout in ms. Default 5000. */
  timeoutMs?: number;
}

const BYTE_VERDICT: Record<string, Verdict> = { a: "allow", e: "escalate", b: "block" };

export class CastClient {
  private readonly host: string;
  private readonly port: number;
  private readonly shards: number;
  private readonly timeoutMs: number;
  private readonly route = new Map<string, number>();

  constructor(o: CastClientOptions = {}) {
    this.host = o.host ?? "127.0.0.1";
    this.port = o.port ?? 8787;
    this.shards = o.shards ?? 1;
    this.timeoutMs = o.timeoutMs ?? 5000;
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
      groups.map(async (idx, shard) => {
        if (idx.length === 0) return;
        const batch = idx.map((i) => messages[i]);
        const ts = batch.find((m) => m.timestamp !== undefined)?.timestamp;
        try {
          const res = await fetch(`http://${this.host}:${this.port + shard}/v1/tsv`, {
            method: "POST",
            body: new Uint8Array(encodeTsv(batch, ts)),
            signal: AbortSignal.timeout(this.timeoutMs),
          });
          if (!res.ok) throw new Error(`shard ${shard}: HTTP ${res.status}`);
          const text = await res.text();
          const nl = text.indexOf("\n");
          for (let k = 0; k < idx.length; k++) out[idx[k]] = { verdict: BYTE_VERDICT[text[k]], score: 0, reasons: [] };
          for (const line of text.slice(nl + 1).split("\n")) {
            if (!line) continue;
            const [i, score, reasons] = line.split("\t");
            const r = out[idx[Number(i)]];
            r.score = Number(score);
            r.reasons = reasons ? reasons.split(",") : [];
          }
        } catch {
          for (const i of idx) out[i] = { verdict: "escalate", score: 0, reasons: ["shard.unavailable"] };
        }
      }),
    );
    return out;
  }
}
