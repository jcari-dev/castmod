/**
 * Admission control for the servers: decide, before any work is done, whether a request is
 * admitted or shed with an explicit, visible answer (HTTP 503 + Retry-After + x-cast-shed).
 *
 * cast's check() is synchronous, so a cast process has exactly two queues: requests whose bodies
 * are being read (bounded here by maxInFlight; each body is at most 1 MiB, so buffered input is at
 * most maxInFlight MiB) and work waiting for the event loop (kernel socket buffers, not heap).
 * The second queue is invisible to the process except as event-loop lag, so it is controlled the
 * way CoDel controls a router queue (Nichols & Jacobson, "Controlling Queue Delay", ACM Queue 2012):
 * measure the queueing delay itself and shed only when it has stayed above a target for a whole
 * interval. One long GC pause or one huge batch is a burst, not overload, and is not shed;
 * sustained lag is. Heap pressure is a third, independent trigger.
 *
 * Shedding never changes a verdict: a shed request is never seen by the engine, and the client
 * turns it into "escalate" (CastClient) or retries elsewhere. Verdicts of admitted messages stay
 * deterministic.
 */
import { getHeapStatistics } from "node:v8";

/**
 * Measured CPU cost of refusing one request (HTTP framing + discarding its body): 95-170 µs on the
 * dev machine (reports/sre/final). Each turn's admission budget grows by this much per refusal it
 * has already paid, so admitted work keeps pace with refusal work: without it, a turn full of
 * refusals left little time for real work, the backlog grew, and the server fell into a
 * low-goodput mode (receive livelock) in 2 of 6 runs at 1.0x load.
 */
const SHED_COST_MS = 0.2;

export type ShedReason = "inflight" | "queue" | "lag" | "heap";

export interface AdmissionOptions {
  /** Requests admitted and not yet answered. Default 64. */
  maxInFlight?: number;
  /** Event-loop lag target in ms (CoDel "target"). Default 20. 0 disables lag shedding. */
  lagTargetMs?: number;
  /** How long lag must stay above target before shedding (CoDel "interval"), ms. Default 200. */
  lagIntervalMs?: number;
  /** Lag sampling period, ms. Default 10. */
  sampleMs?: number;
  /** Shed when used heap exceeds this share of the V8 heap limit. Default 0.85. 0 disables. */
  maxHeapRatio?: number;
  /**
   * Shed a request that has already waited this long inside the current event-loop turn, ms
   * (per-request queueing delay, as DAGOR does per request). Default 1. 0 disables.
   */
  queueTargetMs?: number;
  /** Heap reader (tests inject pressure). Default v8.getHeapStatistics(). */
  heap?: () => { used: number; limit: number };
}

export class Admission {
  inFlight = 0;
  /** Set by drain(): readiness fails so balancers stop routing here; admitted work still finishes. */
  draining = false;
  /** Latest measured event-loop lag (ms) and the worst since the last scrape. */
  lagMs = 0;
  lagMaxMs = 0;
  heapRatio = 0;
  readonly shed: Record<ShedReason, number> = { inflight: 0, queue: 0, lag: 0, heap: 0 };
  private readonly maxInFlight: number;
  private readonly target: number;
  private readonly interval: number;
  private readonly sampleMs: number;
  private readonly maxHeap: number;
  private readonly heap: () => { used: number; limit: number };
  private aboveSince = 0;
  private lastSampleAt = 0;
  private readonly queueTarget: number;
  private turnStart = -1;
  private shedInTurn = 0;
  private readonly endTurn = () => {
    this.turnStart = -1;
    this.shedInTurn = 0;
  };
  private heapReadAt = 0;
  /** PIE shed probability and its inputs (RFC 8033). */
  shedP = 0;
  private prevLagS = 0;
  private acc = 0;
  private lagOverloaded = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private expected = 0;
  /** Called when the overload state flips (for one log line per transition, not per request). */
  onChange: ((overloaded: boolean, reason: ShedReason | null) => void) | null = null;
  private lastState: ShedReason | null = null;

  constructor(o: AdmissionOptions = {}) {
    this.maxInFlight = o.maxInFlight ?? 64;
    this.target = o.lagTargetMs ?? 20;
    this.interval = o.lagIntervalMs ?? 200;
    this.sampleMs = o.sampleMs ?? 10;
    this.queueTarget = o.queueTargetMs ?? 1;
    this.maxHeap = o.maxHeapRatio ?? 0.85;
    this.heap =
      o.heap ??
      (() => {
        const h = getHeapStatistics();
        return { used: h.used_heap_size, limit: h.heap_size_limit };
      });
  }

  start(): void {
    if (this.timer !== null) return;
    this.expected = performance.now() + this.sampleMs;
    this.timer = setInterval(() => this.sample(), this.sampleMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /** One lag sample: how late this timer fired is how long ready work waited in the loop. */
  private sample(): void {
    const now = performance.now();
    const lag = Math.max(0, now - this.expected);
    this.expected = now + this.sampleMs;
    this.lastSampleAt = now;
    this.noteLag(lag, now);
    if (this.maxHeap > 0) {
      const h = this.heap();
      this.heapRatio = h.limit > 0 ? h.used / h.limit : 0;
    }
    this.publish();
  }

  /**
   * Two controllers on the same measured delay:
   *  - when to shed (CoDel's idea): only once lag has stayed above target for a whole interval
   *    (RFC 8033 calls this the burst allowance), so a single GC pause or huge batch sheds nothing;
   *  - how much to shed (PIE, RFC 8033): a shed probability p driven by a PI controller,
   *    p += a*(lag - target) + b*(lag - previous lag), with RFC 8033's a = 0.125, b = 1.25 (seconds).
   *    It converges on the share of requests that must go for lag to return to target, instead of
   *    refusing everything: a refused request still costs its HTTP framing (measured ~165 µs).
   * The overloaded state ends when p has decayed back to 0, which is the hysteresis.
   */
  noteLag(lag: number, now: number): void {
    this.lagMs = lag;
    if (lag > this.lagMaxMs) this.lagMaxMs = lag;
    if (this.target <= 0) return;
    const lagS = lag / 1000;
    this.shedP = Math.min(0.99, Math.max(0, this.shedP + 0.125 * (lagS - this.target / 1000) + 1.25 * (lagS - this.prevLagS)));
    this.prevLagS = lagS;
    if (lag <= this.target) this.aboveSince = 0;
    else {
      // A late sample means the loop was busy since the previous expected time.
      if (this.aboveSince === 0) this.aboveSince = now - lag;
      if (now - this.aboveSince >= this.interval) this.lagOverloaded = true;
    }
    if (this.shedP === 0) this.lagOverloaded = false;
  }

  private publish(): void {
    const s = this.state();
    if (s !== this.lastState) this.onChange?.(s !== null, s);
    this.lastState = s;
  }

  /** Current overload state (for readiness), ignoring the in-flight count. */
  private state(): ShedReason | null {
    if (this.maxHeap > 0 && this.heapRatio > this.maxHeap) return "heap";
    if (this.lagOverloaded) return "lag";
    return null;
  }

  /** Admit one request (returns null and counts it in flight) or say why it is shed. */
  admit(): ShedReason | null {
    // Heap is re-read at most once per ms here (about 1 µs per read) so a burst of big requests
    // can't outrun the 10 ms sampler.
    if (this.maxHeap > 0) {
      const now = performance.now();
      if (now - this.heapReadAt >= 1) {
        this.heapReadAt = now;
        const h = this.heap();
        this.heapRatio = h.limit > 0 ? h.used / h.limit : 0;
      }
    }
    let r: ShedReason | null = this.maxHeap > 0 && this.heapRatio > this.maxHeap ? "heap" : null;
    if (r === null && this.lagOverloaded) {
      // Shed a share p of requests, spread evenly (error diffusion, no randomness).
      this.acc += this.shedP;
      if (this.acc >= 1) {
        this.acc -= 1;
        r = "lag";
      }
    }
    // Per-request queueing delay. Node handles every socket that became readable in one poll
    // phase back to back; a request reached here only after everything before it in this turn
    // ran, so (now - first admission of this turn) is a lower bound on how long it queued. No
    // timer is involved, so it is precise even where timers tick at 15.6 ms (Windows).
    if (this.queueTarget > 0) {
      const now = performance.now();
      if (this.turnStart < 0) {
        this.turnStart = now;
        setImmediate(this.endTurn); // check phase: this poll turn is over
      } else if (r === null && now - this.turnStart > this.queueTarget + this.shedInTurn * SHED_COST_MS) r = "queue";
      // (Measured and rejected: gating this on "the previous turn also exceeded the target", as
      // CoDel gates on a whole interval, made turns alternate long/short and shed 11.7% at 83%
      // load instead of 1.5%. Turn granularity already absorbs single bursts.)
    }
    if (r === null && this.inFlight >= this.maxInFlight) r = "inflight";
    if (r !== null) {
      this.shed[r]++;
      this.shedInTurn++;
      return r;
    }
    this.inFlight++;
    return null;
  }

  done(): void {
    this.inFlight--;
  }

  /** Ready = should receive new traffic (not draining, not overloaded by lag or heap). */
  get ready(): boolean {
    return !this.draining && this.state() === null;
  }

  /** Why not ready, for /readyz. */
  get notReadyReason(): string | null {
    return this.draining ? "draining" : this.state();
  }

  /** Test hook / operator override: recompute heap pressure now instead of at the next sample. */
  refresh(): void {
    if (this.maxHeap > 0) {
      const h = this.heap();
      this.heapRatio = h.limit > 0 ? h.used / h.limit : 0;
    }
    this.publish();
  }
}
