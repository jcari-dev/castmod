/**
 * Tier-0 gateway: castmod in front of an AI moderator (docs/SCOPE.md).
 *
 *   allow / block   decided by castmod in microseconds; the AI is never called
 *   escalate        risky but ambiguous: handed to the AI, which judges context and intent
 *
 * Cost controls, all deterministic in what they decide:
 *  - micro-batching: escalations are grouped into one AI call (batchSize or batchWaitMs)
 *  - dedupe: answers are cached by normalized text, and identical in-flight requests share one
 *    call, so the same spam wave costs one AI call, not thousands
 *  - per-channel budget: at most budgetPerMinute AI calls per channel (token bucket on message
 *    time); beyond it the overBudget policy applies, so a raid of weird text can't run up a bill
 *  - errors: if the AI call fails, the onError policy applies
 * Resilience (a slow or dead provider must never stall chat or grow memory):
 *  - timeout: every AI call is bounded by timeoutMs (the signal is passed to the moderator so a
 *    fetch can be aborted); a timeout is an error and gets the onError policy (reason ai.timeout)
 *  - bounded concurrency and queue: at most maxConcurrent AI calls in flight and at most maxQueue
 *    escalations waiting; beyond that an escalation is answered at once with the onError policy
 *    (decidedBy "ai-unavailable", reason ai.queue_full)
 *  - circuit breaker (Nygard, Release It!, 2007): after failureThreshold consecutive failed calls
 *    the circuit opens for cooldownMs; escalations then get the onError policy immediately
 *    (reason ai.circuit_open) instead of waiting on a provider that is down. After the cooldown
 *    one probe call is let through (half-open); its outcome closes or re-opens the circuit.
 * No vendor is built in: pass any async function (see openAiModerator / perspectiveModerator).
 */
import type { Cast } from "./engine.js";
import { ClockMap } from "./behavior.js";
import type { ChatMessage, CheckResult, Verdict } from "./types.js";

export interface AiRequest {
  text: string;
  /** castmod's normalized surface (lowercase, folded): useful context for the model. */
  normalized: string;
  /** Why castmod escalated (rule ids / signals). */
  reasons: string[];
}
export interface AiDecision {
  verdict: "allow" | "block";
  reason?: string;
}
/** signal aborts when the call exceeds Tier0Options.timeoutMs: pass it to fetch. */
export type AiModerator = (batch: AiRequest[], signal?: AbortSignal) => Promise<AiDecision[]>;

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
  /** Verdict when the AI call fails or times out, or the AI is unavailable (circuit open, queue full). Default "escalate". */
  onError?: Fallback;
  /** Max time for one AI call, ms. Default 5000. */
  timeoutMs?: number;
  /** AI calls in flight at once. Default 4. */
  maxConcurrent?: number;
  /** Escalations waiting for a call slot. Default 1000. */
  maxQueue?: number;
  /** Consecutive failed calls that open the circuit. Default 5. 0 disables the breaker. */
  failureThreshold?: number;
  /** How long an open circuit fails fast before one probe call, ms. Default 10000. */
  cooldownMs?: number;
  /** Clock for the circuit breaker's cooldown (tests inject a manual one). Default Date.now. */
  now?: () => number;
}

export interface Tier0Result extends CheckResult {
  /** Who decided: castmod alone, the AI, or a fallback policy (over budget / AI error / AI unavailable). */
  decidedBy: "cast" | "ai" | "ai-cached" | "over-budget" | "ai-error" | "ai-unavailable";
  /** castmod's own verdict before the AI (always "escalate" when the AI was involved). */
  castVerdict: Verdict;
  aiReason?: string;
}

interface Pending {
  req: AiRequest;
  key: string;
  resolve: (d: AiDecision) => void;
  reject: (e: unknown) => void;
}

class AiTimeout extends Error {}
class AiUnavailable extends Error {}

/**
 * castmod in front of an AI moderator. Use `moderate(msg)` where you would call `cast.check(msg)`:
 * allow / block come straight from cast, only escalations are sent to `opts.ai`.
 *   const tier0 = new Tier0(cast, { ai: openAiModerator({ apiKey }), budgetPerMinute: 60 });
 *   const r = await tier0.moderate(msg); // r.decidedBy: "cast" | "ai" | "ai-cached" | "over-budget" | "ai-error" | "ai-unavailable"
 */
export class Tier0 {
  /** What the cascade saved: decidedByCast / messages is the share decided without AI. */
  readonly stats = { messages: 0, decidedByCast: 0, sentToAi: 0, aiCalls: 0, aiDeduped: 0, overBudget: 0, aiErrors: 0 };
  /** Resilience state and counters (kept apart from stats so existing dashboards keep their shape). */
  readonly health = { timeouts: 0, queueFull: 0, circuitRejected: 0, circuitOpens: 0, circuit: "closed" as "closed" | "open" | "half-open", queued: 0, inFlightCalls: 0 };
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
  private readonly timeoutMs: number;
  private readonly maxConcurrent: number;
  private readonly maxQueue: number;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private consecutiveFailures = 0;
  private openedAt = 0;
  private probing = false;
  private readonly now: () => number;

  constructor(private readonly cast: Cast, private readonly opts: Tier0Options) {
    this.batchSize = opts.batchSize ?? 32;
    this.batchWaitMs = opts.batchWaitMs ?? 20;
    const d = opts.dedupeSize ?? 10_000;
    this.answers = d > 0 ? new ClockMap(d) : null;
    this.perMinute = opts.budgetPerMinute ?? 60;
    this.overBudget = opts.overBudget ?? "escalate";
    this.onError = opts.onError ?? "escalate";
    this.timeoutMs = opts.timeoutMs ?? 5000;
    this.maxConcurrent = Math.max(1, opts.maxConcurrent ?? 4);
    this.maxQueue = opts.maxQueue ?? 1000;
    this.failureThreshold = opts.failureThreshold ?? 5;
    this.cooldownMs = opts.cooldownMs ?? 10_000;
    this.now = opts.now ?? Date.now;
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
    const unavailable = this.unavailable(key);
    if (unavailable !== null) return { ...r, verdict: this.onError, decidedBy: "ai-unavailable", castVerdict: "escalate", reasons: [...r.reasons, unavailable] };
    if (!this.spend(msg)) {
      this.stats.overBudget++;
      return { ...r, verdict: this.overBudget, decidedBy: "over-budget", castVerdict: "escalate", reasons: [...r.reasons, "ai.over_budget"] };
    }
    try {
      const d = await this.ask({ text: msg.text, normalized, reasons: r.reasons }, key);
      return this.final(r, d, "ai");
    } catch (e) {
      if (e instanceof AiUnavailable) return { ...r, verdict: this.onError, decidedBy: "ai-unavailable", castVerdict: "escalate", reasons: [...r.reasons, "ai.circuit_open"] };
      this.stats.aiErrors++;
      return { ...r, verdict: this.onError, decidedBy: "ai-error", castVerdict: "escalate", reasons: [...r.reasons, e instanceof AiTimeout ? "ai.timeout" : "ai.error"] };
    }
  }

  /** Flush queued escalations now (e.g. on shutdown), as far as free call slots allow. */
  flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.queue.length && this.health.inFlightCalls < this.maxConcurrent) {
      if (this.health.circuit === "half-open") {
        // Half-open: exactly one probe call; the rest wait for its outcome.
        if (this.probing) break;
        this.probing = true;
        void this.send(this.queue.splice(0, this.batchSize), true);
        break;
      }
      void this.send(this.queue.splice(0, this.batchSize), false);
    }
    this.health.queued = this.queue.length;
  }

  /** Fail fast instead of queueing when the AI can't take more work (null = go ahead). */
  private unavailable(key: string): string | null {
    if (this.inflight.has(key)) return null; // joins a call already made: costs nothing
    if (this.failureThreshold > 0 && this.health.circuit === "open") {
      if (this.now() - this.openedAt >= this.cooldownMs) this.health.circuit = "half-open";
      else {
        this.health.circuitRejected++;
        return "ai.circuit_open";
      }
    }
    if (this.queue.length >= this.maxQueue) {
      this.health.queueFull++;
      return "ai.queue_full";
    }
    return null;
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
      this.health.queued = this.queue.length;
      if (this.queue.length >= this.batchSize) this.flush();
      else if (this.timer === null) this.timer = setTimeout(() => this.flush(), this.batchWaitMs);
    });
    this.inflight.set(key, p);
    return p;
  }

  private async send(batch: Pending[], probe: boolean): Promise<void> {
    this.stats.aiCalls++;
    this.stats.sentToAi += batch.length;
    this.health.inFlightCalls++;
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        this.health.timeouts++;
        ac.abort();
        reject(new AiTimeout(`AI call exceeded ${this.timeoutMs} ms`));
      }, this.timeoutMs);
    });
    try {
      const out = await Promise.race([this.opts.ai(batch.map((b) => b.req), ac.signal), timeout]);
      if (!Array.isArray(out) || out.length !== batch.length) throw new Error("AI moderator returned the wrong number of decisions");
      for (const d of out) if (d?.verdict !== "allow" && d?.verdict !== "block") throw new Error("AI moderator returned an invalid verdict");
      this.consecutiveFailures = 0;
      this.health.circuit = "closed";
      batch.forEach((b, i) => {
        const d = out[i];
        this.answers?.set(b.key, d);
        this.inflight.delete(b.key);
        b.resolve(d);
      });
    } catch (e) {
      this.consecutiveFailures++;
      if (this.failureThreshold > 0 && this.health.circuit !== "open" && (probe || this.consecutiveFailures >= this.failureThreshold)) {
        this.health.circuit = "open";
        this.health.circuitOpens++;
        this.openedAt = this.now();
      }
      for (const b of batch) {
        this.inflight.delete(b.key);
        b.reject(e);
      }
    } finally {
      clearTimeout(timer);
      this.health.inFlightCalls--;
      if (probe) this.probing = false;
      // With the circuit open, escalations still waiting fail fast instead of piling up behind a
      // dead provider; otherwise the freed slot takes the next queued batch.
      if (this.health.circuit === "open") this.rejectQueued();
      else if (this.queue.length) this.flush();
    }
  }

  private rejectQueued(): void {
    const q = this.queue.splice(0);
    this.health.queued = 0;
    for (const b of q) {
      this.inflight.delete(b.key);
      this.health.circuitRejected++;
      b.reject(new AiUnavailable("AI circuit open"));
    }
  }
}

/** Prometheus text for a Tier0 gateway (append to your bot's /metrics; see docs/OPERATIONS.md). */
export function tier0Metrics(t: Tier0, prefix = "cast_tier0"): string {
  const c = (n: string, help: string, v: number) => `# HELP ${prefix}_${n} ${help}\n# TYPE ${prefix}_${n} counter\n${prefix}_${n} ${v}\n`;
  const g = (n: string, help: string, v: number) => `# HELP ${prefix}_${n} ${help}\n# TYPE ${prefix}_${n} gauge\n${prefix}_${n} ${v}\n`;
  const s = t.stats;
  const h = t.health;
  return (
    c("messages_total", "Messages moderated.", s.messages) +
    c("decided_by_cast_total", "Messages decided by castmod alone (no AI).", s.decidedByCast) +
    c("ai_calls_total", "AI provider calls (each carries a batch).", s.aiCalls) +
    c("ai_messages_total", "Escalations sent to the AI.", s.sentToAi) +
    c("ai_deduped_total", "Escalations answered from the dedupe cache or a shared in-flight call.", s.aiDeduped) +
    c("over_budget_total", "Escalations over the per-channel AI budget.", s.overBudget) +
    c("ai_errors_total", "Escalations whose AI call failed or timed out.", s.aiErrors) +
    c("ai_timeouts_total", "AI calls that exceeded timeoutMs.", h.timeouts) +
    c("ai_queue_full_total", "Escalations refused because the AI queue was full.", h.queueFull) +
    c("ai_circuit_rejected_total", "Escalations failed fast while the circuit was open.", h.circuitRejected) +
    c("ai_circuit_opens_total", "Times the circuit opened.", h.circuitOpens) +
    g("ai_circuit_open", "1 while the AI circuit is open or half-open.", h.circuit === "closed" ? 0 : 1) +
    g("ai_queue_depth", "Escalations waiting for an AI call slot.", h.queued) +
    g("ai_inflight_calls", "AI calls in flight.", h.inFlightCalls)
  );
}

// ---------------------------------------------------------------------------------------------
// Example AI moderators (no dependencies, plain fetch). Not exercised against the live APIs in
// this repo's tests (no keys); check the providers' current docs before relying on them.

/** OpenAI moderation endpoint (batched input). */
export function openAiModerator(opts: { apiKey: string; model?: string; endpoint?: string }): AiModerator {
  const endpoint = opts.endpoint ?? "https://api.openai.com/v1/moderations";
  return async (batch, signal) => {
    const res = await fetch(endpoint, {
      method: "POST",
      signal,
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
  return (batch, signal) =>
    Promise.all(
      batch.map(async (b) => {
        const res = await fetch(url, {
          method: "POST",
          signal,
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
