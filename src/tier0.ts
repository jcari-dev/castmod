/**
 * Tier-0 gateway: cast in front of an AI moderator (docs/SCOPE.md).
 *
 *   allow / block   decided by cast in microseconds; the AI is never called
 *   escalate        risky but ambiguous: handed to the AI, which judges context and intent
 *
 * Cost controls, all deterministic in what they decide:
 *  - micro-batching: escalations are grouped into one AI call (batchSize or batchWaitMs)
 *  - dedupe: answers are cached by normalized text, and identical in-flight requests share one
 *    call, so the same spam wave costs one AI call, not thousands
 *  - per-channel budget: at most budgetPerMinute AI calls per channel (token bucket on message
 *    time); beyond it the overBudget policy applies, so a raid of weird text can't run up a bill
 *  - errors: if the AI call fails, the onError policy applies
 * No vendor is built in: pass any async function (see openAiModerator / perspectiveModerator).
 */
import type { Cast } from "./engine.js";
import { ClockMap } from "./behavior.js";
import type { ChatMessage, CheckResult, Verdict } from "./types.js";

export interface AiRequest {
  text: string;
  /** cast's normalized surface (lowercase, folded): useful context for the model. */
  normalized: string;
  /** Why cast escalated (rule ids / signals). */
  reasons: string[];
}
export interface AiDecision {
  verdict: "allow" | "block";
  reason?: string;
}
export type AiModerator = (batch: AiRequest[]) => Promise<AiDecision[]>;

export type Fallback = "escalate" | "allow" | "block";

export interface Tier0Options {
  ai: AiModerator;
  /** Max escalations per AI call. Default 32. */
  batchSize?: number;
  /** Max time an escalation waits for its batch to fill, in ms. Default 20. */
  batchWaitMs?: number;
  /** AI answers remembered by normalized text. Default 10_000. 0 disables dedupe. */
  dedupeSize?: number;
  /** AI calls allowed per channel per minute. Default 60. */
  budgetPerMinute?: number;
  /** Verdict when a channel is over budget. Default "escalate" (unresolved: let a human or a queue decide). */
  overBudget?: Fallback;
  /** Verdict when the AI call throws. Default "escalate". */
  onError?: Fallback;
}

export interface Tier0Result extends CheckResult {
  /** Who decided: cast alone, the AI, or a fallback policy (over budget / AI error). */
  decidedBy: "cast" | "ai" | "ai-cached" | "over-budget" | "ai-error";
  /** cast's own verdict before the AI (always "escalate" when the AI was involved). */
  castVerdict: Verdict;
  aiReason?: string;
}

interface Pending {
  req: AiRequest;
  key: string;
  resolve: (d: AiDecision) => void;
  reject: (e: unknown) => void;
}

export class Tier0 {
  readonly stats = { messages: 0, decidedByCast: 0, sentToAi: 0, aiCalls: 0, aiDeduped: 0, overBudget: 0, aiErrors: 0 };
  private readonly answers: ClockMap<string, AiDecision> | null;
  private readonly inflight = new Map<string, Promise<AiDecision>>();
  private readonly budgets = new ClockMap<string, Float64Array>(100_000); // channel -> [tokens, lastMs]
  private queue: Pending[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly batchSize: number;
  private readonly batchWaitMs: number;
  private readonly perMinute: number;
  private readonly overBudget: Fallback;
  private readonly onError: Fallback;

  constructor(private readonly cast: Cast, private readonly opts: Tier0Options) {
    this.batchSize = opts.batchSize ?? 32;
    this.batchWaitMs = opts.batchWaitMs ?? 20;
    const d = opts.dedupeSize ?? 10_000;
    this.answers = d > 0 ? new ClockMap(d) : null;
    this.perMinute = opts.budgetPerMinute ?? 60;
    this.overBudget = opts.overBudget ?? "escalate";
    this.onError = opts.onError ?? "escalate";
  }

  /** Moderates one message: synchronous fast path for allow/block, AI for escalations. */
  async moderate(msg: ChatMessage): Promise<Tier0Result> {
    this.stats.messages++;
    const r = this.cast.check(msg);
    if (r.verdict !== "escalate") {
      this.stats.decidedByCast++;
      return { ...r, decidedBy: "cast", castVerdict: r.verdict };
    }
    const normalized = this.cast.surface(msg.text);
    const key = normalized;
    const cached = this.answers?.get(key);
    if (cached !== undefined) {
      this.stats.aiDeduped++;
      return this.final(r, cached, "ai-cached");
    }
    if (!this.spend(msg)) {
      this.stats.overBudget++;
      return { ...r, verdict: this.overBudget, decidedBy: "over-budget", castVerdict: "escalate", reasons: [...r.reasons, "ai.over_budget"] };
    }
    try {
      const d = await this.ask({ text: msg.text, normalized, reasons: r.reasons }, key);
      return this.final(r, d, "ai");
    } catch {
      this.stats.aiErrors++;
      return { ...r, verdict: this.onError, decidedBy: "ai-error", castVerdict: "escalate", reasons: [...r.reasons, "ai.error"] };
    }
  }

  /** Flush any queued escalations now (e.g. on shutdown). */
  flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.queue.length) void this.send(this.queue.splice(0));
  }

  private final(r: CheckResult, d: AiDecision, by: "ai" | "ai-cached"): Tier0Result {
    const out: Tier0Result = { ...r, verdict: d.verdict, decidedBy: by, castVerdict: "escalate", reasons: [...r.reasons, `ai.${d.verdict}`] };
    if (d.reason !== undefined) out.aiReason = d.reason;
    return out;
  }

  /** Per-channel token bucket on message time (deterministic given timestamps). */
  private spend(msg: ChatMessage): boolean {
    const ch = msg.channelId ?? "";
    const now = typeof msg.timestamp === "number" && Number.isFinite(msg.timestamp) ? msg.timestamp : Date.now();
    let b = this.budgets.get(ch);
    if (b === undefined) {
      b = Float64Array.of(this.perMinute, now);
      this.budgets.set(ch, b);
    }
    if (now > b[1]) {
      b[0] = Math.min(this.perMinute, b[0] + ((now - b[1]) * this.perMinute) / 60_000);
      b[1] = now;
    }
    if (b[0] < 1) return false;
    b[0] -= 1;
    return true;
  }

  private ask(req: AiRequest, key: string): Promise<AiDecision> {
    const existing = this.inflight.get(key);
    if (existing !== undefined) {
      this.stats.aiDeduped++; // shares the in-flight call
      return existing;
    }
    const p = new Promise<AiDecision>((resolve, reject) => {
      this.queue.push({ req, key, resolve, reject });
      if (this.queue.length >= this.batchSize) this.flush();
      else if (this.timer === null) this.timer = setTimeout(() => this.flush(), this.batchWaitMs);
    });
    this.inflight.set(key, p);
    return p;
  }

  private async send(batch: Pending[]): Promise<void> {
    this.stats.aiCalls++;
    this.stats.sentToAi += batch.length;
    try {
      const out = await this.opts.ai(batch.map((b) => b.req));
      if (!Array.isArray(out) || out.length !== batch.length) throw new Error("AI moderator returned the wrong number of decisions");
      batch.forEach((b, i) => {
        const d = out[i];
        this.answers?.set(b.key, d);
        this.inflight.delete(b.key);
        b.resolve(d);
      });
    } catch (e) {
      for (const b of batch) {
        this.inflight.delete(b.key);
        b.reject(e);
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Example AI moderators (no dependencies, plain fetch). Not exercised against the live APIs in
// this repo's tests (no keys); check the providers' current docs before relying on them.

/** OpenAI moderation endpoint (batched input). */
export function openAiModerator(opts: { apiKey: string; model?: string; endpoint?: string }): AiModerator {
  const endpoint = opts.endpoint ?? "https://api.openai.com/v1/moderations";
  return async (batch) => {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${opts.apiKey}` },
      body: JSON.stringify({ model: opts.model ?? "omni-moderation-latest", input: batch.map((b) => b.text) }),
    });
    if (!res.ok) throw new Error(`moderation API ${res.status}`);
    const body = (await res.json()) as { results: { flagged: boolean; categories?: Record<string, boolean> }[] };
    return body.results.map((r) => ({
      verdict: r.flagged ? "block" : "allow",
      reason: r.flagged ? Object.entries(r.categories ?? {}).filter(([, v]) => v).map(([k]) => k).join(",") : undefined,
    }));
  };
}

/** Google Perspective API (one request per message; it has no batch endpoint). */
export function perspectiveModerator(opts: { apiKey: string; threshold?: number }): AiModerator {
  const url = `https://commentanalyzer.googleapis.com/v1alpha1/comments:analyze?key=${encodeURIComponent(opts.apiKey)}`;
  const threshold = opts.threshold ?? 0.85;
  return (batch) =>
    Promise.all(
      batch.map(async (b) => {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ comment: { text: b.text }, requestedAttributes: { TOXICITY: {} }, doNotStore: true }),
        });
        if (!res.ok) throw new Error(`perspective API ${res.status}`);
        const body = (await res.json()) as { attributeScores: { TOXICITY: { summaryScore: { value: number } } } };
        const score = body.attributeScores.TOXICITY.summaryScore.value;
        return { verdict: score >= threshold ? "block" : "allow", reason: `toxicity ${score.toFixed(2)}` } as AiDecision;
      }),
    );
}
