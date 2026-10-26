import type { RateConfig, RepeatConfig } from "./types.js";

/**
 * Map with a hard size cap that evicts the oldest-inserted key (FIFO). O(1) per operation.
 *
 * Why not `map.keys().next()` to find the oldest: V8's ordered hash table leaves deleted
 * entries as holes until it rehashes, and a fresh iterator must skip all of them, so under
 * constant churn eviction degrades towards O(cap). The soak test measured throughput falling
 * from millions to ~40k msgs/s. A ring of insertion-ordered keys makes eviction O(1).
 *
 * Why FIFO and not true LRU: LRU needs a reorder on every hit (two extra Map operations per
 * message). Entries here are cheap to rebuild, and admission control (the doorkeeper in the
 * engine) already keeps one-off keys out, so FIFO gives nearly the same hit rate for less work.
 */
export class FifoMap<K, V> {
  private readonly m = new Map<K, V>();
  private readonly ring: (K | undefined)[];
  private head = 0;
  constructor(private readonly cap: number) {
    this.ring = new Array<K | undefined>(cap).fill(undefined);
  }
  get size(): number {
    return this.m.size;
  }
  get(k: K): V | undefined {
    return this.m.get(k);
  }
  set(k: K, v: V): void {
    if (this.m.has(k)) {
      this.m.set(k, v);
      return;
    }
    const old = this.ring[this.head];
    if (old !== undefined) this.m.delete(old);
    this.ring[this.head] = k;
    this.head = this.head + 1 === this.cap ? 0 : this.head + 1;
    this.m.set(k, v);
  }
  clear(): void {
    this.m.clear();
    this.ring.fill(undefined);
    this.head = 0;
  }
}

/** All per-user behaviour state in one flat object: one Map lookup per message. */
class UserState {
  // token bucket
  tokens: number;
  last: number;
  penaltyUntil = 0;
  // messages seen (raid "new account" gate)
  total = 0;
  // ring of the last 4 distinct message hashes: hash, copies, last seen
  h0 = -1; h1 = -1; h2 = -1; h3 = -1;
  n0 = 0; n1 = 0; n2 = 0; n3 = 0;
  t0 = 0; t1 = 0; t2 = 0; t3 = 0;
  slot = 0;
  constructor(tokens: number, now: number) {
    this.tokens = tokens;
    this.last = now;
  }
}

class ChannelState {
  last: number;
  /** Exponentially decayed message count for the whole channel. */
  total = 0;
  /** hash -> index into the parallel arrays below */
  readonly index = new Map<number, number>();
  count: number[] = [];
  seen: number[] = [];
  constructor(now: number) {
    this.last = now;
  }
}

export const SIG_RATE = 1;
export const SIG_REPEAT = 2;
export const SIG_RAID = 4;

/** Minimum normalized length for channel-wide raid detection ("W", "gg", "LUL" floods are normal chat). */
const RAID_MIN_LEN = 12;
const MAX_TRACKED_HASHES = 20_000;

/**
 * Behaviour signals: flood rate, per-user repeats, channel raids.
 *
 *  rate:   token bucket with a cooldown. Once a user runs dry, every message stays flagged until
 *          cooldownMs after their last over-limit one, so a flooder can't slip one through per refill.
 *  repeat: ring of the last 4 distinct message hashes. A repeat counts while the gap since the
 *          previous copy stays under windowMs, so slow-but-steady repeaters are still caught.
 *  raid:   per-hash counts with exponential decay (no window edges for a raid to straddle).
 *          Raid-like only if frequent (> channelMax) AND a large share of channel traffic
 *          (> raidShare) AND from a new account: popular lines in a busy chat stay a small share,
 *          and a hype wave from regulars is not a raid.
 */
export class Behavior {
  private readonly users: FifoMap<string, UserState>;
  private readonly channels: FifoMap<string, ChannelState>;
  private readonly burst: number;
  private readonly perMs: number;
  private readonly cooldown: number;
  private readonly rateOn: boolean;
  private readonly repeatOn: boolean;
  private readonly userMax: number;
  private readonly channelMax: number;
  private readonly raidShare: number;
  private readonly newUserMessages: number;
  private readonly windowMs: number;
  private readonly tau: number;

  constructor(rate: RateConfig | null, repeat: RepeatConfig | null, maxKeys: number) {
    this.users = new FifoMap(maxKeys);
    this.channels = new FifoMap(Math.max(1024, maxKeys >> 4));
    this.rateOn = rate !== null;
    this.burst = rate?.burst ?? 0;
    this.perMs = (rate?.perSecond ?? 0) / 1000;
    this.cooldown = rate?.cooldownMs ?? 10_000;
    this.repeatOn = repeat !== null;
    this.userMax = repeat?.userMax ?? 0;
    this.channelMax = repeat?.channelMax ?? 0;
    this.raidShare = repeat?.raidShare ?? 0.05;
    this.newUserMessages = repeat?.newUserMessages ?? 3;
    this.windowMs = repeat?.windowMs ?? 30_000;
    this.tau = this.windowMs / 2;
  }

  /** Records one message and returns a SIG_* bitmask. `hash` must be a small non-negative int. */
  observe(userId: string | undefined, channelId: string | undefined, hash: number, normLen: number, now: number, newUser: boolean | undefined): number {
    let sig = 0;
    let total = 0;
    if (userId !== undefined) {
      let u = this.users.get(userId);
      if (u === undefined) {
        u = new UserState(this.burst, now);
        this.users.set(userId, u);
      }
      // Monotonic per user: platform events can arrive out of order; never let time run
      // backwards (an earlier timestamp would otherwise refill the bucket a second time).
      const t = now > u.last ? now : u.last;
      total = ++u.total;
      if (this.rateOn && !this.take(u, t)) sig |= SIG_RATE;
      if (this.repeatOn && normLen > 0 && this.repeat(u, hash, t) > this.userMax) sig |= SIG_REPEAT;
    }
    if (this.repeatOn && channelId !== undefined && this.raid(channelId, hash, normLen, now)) {
      const isNew = newUser ?? (userId === undefined || total <= this.newUserMessages);
      if (isNew) sig |= SIG_RAID;
    }
    return sig;
  }

  private take(u: UserState, now: number): boolean {
    const refill = (now - u.last) * this.perMs;
    if (refill > 0) u.tokens = Math.min(this.burst, u.tokens + refill);
    u.last = now;
    if (u.tokens >= 1) {
      u.tokens -= 1;
      if (now < u.penaltyUntil) {
        u.penaltyUntil = now + this.cooldown;
        return false;
      }
      return true;
    }
    u.penaltyUntil = now + this.cooldown;
    return false;
  }

  /** Copies of this message from the user, counting while each gap < windowMs. */
  private repeat(u: UserState, h: number, now: number): number {
    const w = this.windowMs;
    if (u.h0 === h) return (u.n0 = now - u.t0 > w ? 1 : u.n0 + 1), (u.t0 = now), u.n0;
    if (u.h1 === h) return (u.n1 = now - u.t1 > w ? 1 : u.n1 + 1), (u.t1 = now), u.n1;
    if (u.h2 === h) return (u.n2 = now - u.t2 > w ? 1 : u.n2 + 1), (u.t2 = now), u.n2;
    if (u.h3 === h) return (u.n3 = now - u.t3 > w ? 1 : u.n3 + 1), (u.t3 = now), u.n3;
    switch (u.slot) {
      case 0: u.h0 = h; u.n0 = 1; u.t0 = now; break;
      case 1: u.h1 = h; u.n1 = 1; u.t1 = now; break;
      case 2: u.h2 = h; u.n2 = 1; u.t2 = now; break;
      default: u.h3 = h; u.n3 = 1; u.t3 = now;
    }
    u.slot = (u.slot + 1) & 3;
    return 1;
  }

  private raid(channelId: string, h: number, normLen: number, now: number): boolean {
    let c = this.channels.get(channelId);
    if (c === undefined) {
      c = new ChannelState(now);
      this.channels.set(channelId, c);
    }
    const tau = this.tau;
    if (now < c.last) now = c.last; // monotonic per channel
    c.total = c.total * Math.exp(-(now - c.last) / tau) + 1;
    c.last = now;
    if (normLen < RAID_MIN_LEN) return false;

    let i = c.index.get(h);
    if (i === undefined) {
      if (c.count.length >= MAX_TRACKED_HASHES) {
        c.index.clear();
        c.count = [];
        c.seen = [];
      }
      i = c.count.length;
      c.index.set(h, i);
      c.count.push(0);
      c.seen.push(now);
    }
    const n = c.count[i] * Math.exp(-Math.max(0, now - c.seen[i]) / tau) + 1;
    c.count[i] = n;
    c.seen[i] = now;
    return n > this.channelMax && n / c.total > this.raidShare;
  }

  /** For tests / metrics. */
  get trackedUsers(): number {
    return this.users.size;
  }
  get trackedChannels(): number {
    return this.channels.size;
  }
}
