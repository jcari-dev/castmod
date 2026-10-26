import type { RateConfig, RepeatConfig } from "./types.js";

/** See engine.ts flat(): copy before storing so a key never pins a request body. */
const flat = (s: string): string => (s.length < 13 ? s : (" " + s).slice(1));

/**
 * Bounded map with CLOCK / second-chance eviction (SIEVE-style insertion: new entries start
 * unreferenced; Zhang et al., NSDI 2024). O(1) per operation, at most 8 probes per eviction.
 *
 * Why not plain FIFO: a wave of 100k bot accounts would push every regular out of a FIFO; the
 * regular would come back "new" (raid false positives) and a flooder's penalty would be wiped.
 * With CLOCK, entries touched since the hand last passed get a second chance, so the working
 * set survives a one-shot flood. Why not true LRU: it reorders on every hit (two extra Map
 * operations per message); CLOCK sets one byte.
 *
 * Why not `map.keys().next()` for eviction: V8's ordered hash table leaves deleted entries as
 * holes and a fresh iterator must skip them, so under churn eviction degrades towards O(cap)
 * (the soak test measured a fall to ~40k msgs/s). Slots here are addressed directly.
 */
export class ClockMap<K, V> {
  private readonly index = new Map<K, number>();
  private readonly keys: (K | undefined)[];
  private readonly vals: (V | undefined)[];
  private readonly ref: Uint8Array;
  private hand = 0;
  private used = 0;
  constructor(private readonly cap: number) {
    this.keys = new Array<K | undefined>(cap).fill(undefined);
    this.vals = new Array<V | undefined>(cap).fill(undefined);
    this.ref = new Uint8Array(cap);
  }
  get size(): number {
    return this.index.size;
  }
  get(k: K): V | undefined {
    const slot = this.index.get(k);
    if (slot === undefined) return undefined;
    this.ref[slot] = 1;
    return this.vals[slot];
  }
  /** get() without marking the entry as used. */
  peek(k: K): V | undefined {
    const slot = this.index.get(k);
    return slot === undefined ? undefined : this.vals[slot];
  }
  /** Inserts or updates; returns the evicted value (if any) so callers can recycle it. */
  set(k: K, v: V): V | undefined {
    const existing = this.index.get(k);
    if (existing !== undefined) {
      this.vals[existing] = v;
      return undefined;
    }
    let evicted: V | undefined;
    let slot: number;
    if (this.used < this.cap) slot = this.used++;
    else {
      // Second chance: clear reference bits until an unreferenced slot is under the hand
      // (bounded at 8 probes so eviction is O(1) even when everything is hot).
      for (let probes = 0; probes < 8 && this.ref[this.hand] === 1; probes++) {
        this.ref[this.hand] = 0;
        this.hand = this.hand + 1 === this.cap ? 0 : this.hand + 1;
      }
      slot = this.hand;
      this.hand = this.hand + 1 === this.cap ? 0 : this.hand + 1;
      this.index.delete(this.keys[slot]!);
      evicted = this.vals[slot];
    }
    this.keys[slot] = k;
    this.vals[slot] = v;
    this.ref[slot] = 0;
    this.index.set(k, slot);
    return evicted;
  }
  clear(): void {
    this.index.clear();
    this.keys.fill(undefined);
    this.vals.fill(undefined);
    this.ref.fill(0);
    this.hand = 0;
    this.used = 0;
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
  constructor(tokens: number, now: number) {
    this.tokens = tokens;
    this.last = now;
  }
  /** Reuse an evicted object instead of allocating (churn of one-shot accounts is the common case). */
  reset(tokens: number, now: number): this {
    this.tokens = tokens;
    this.last = now;
    this.penaltyUntil = 0;
    this.total = 0;
    this.h0 = this.h1 = this.h2 = this.h3 = -1;
    this.n0 = this.n1 = this.n2 = this.n3 = 0;
    this.t0 = this.t1 = this.t2 = this.t3 = 0;
    return this;
  }
}

/**
 * Per-channel raid state: a Space-Saving heavy-hitter table (Metwally, Agrawal, El Abbadi,
 * ICDT 2005) with forward exponential decay (Cormode, Shkapenyuk, Srivastava, Xu, ICDE 2009).
 *
 * K slots hold the heaviest message hashes. A miss replaces the lightest slot and records its
 * count as the error bound; a raid is flagged on the LOWER bound (count - err), so table churn
 * can only under-count, never invent a raid. Forward decay: an arrival at time t adds weight
 * 2^((t - landmark) / halfLife) instead of decaying every counter, so updates are O(1) and
 * ratios (share of traffic) need no rescaling; weights are renormalized by exactly 2^-40 (exact
 * in floating point) before they can overflow. Memory is fixed: K * 20 bytes per channel.
 * This replaces a per-channel Map that grew to 20k entries and was then cleared (a cliff an
 * attacker could trigger to erase a raid in progress).
 */
class ChannelState {
  created: number;
  landmark: number;
  last: number;
  /** Forward-decayed total weight of all messages. */
  total = 0;
  readonly hash: Int32Array;
  readonly count: Float64Array;
  readonly err: Float64Array;
  readonly slotOf = new Map<number, number>();
  used = 0;
  /** Raid signals suppressed until this time (friendly raid announced by the platform). */
  graceUntil = 0;
  /** Doorkeeper: a line enters the table only on its second sighting (direct-mapped hashes). */
  readonly door = new Int32Array(DOOR_SIZE).fill(-1);
  /** Cached forward weight and the time it was computed for (reused within WEIGHT_TICK_MS). */
  w = 1;
  wAt: number;
  /** Forward-decayed weight of messages containing each script bucket (channel script profile). */
  readonly scriptW = new Float64Array(16);
  constructor(now: number, k: number) {
    this.created = now;
    this.landmark = now;
    this.last = now;
    this.wAt = now;
    this.hash = new Int32Array(k).fill(-1);
    this.count = new Float64Array(k);
    this.err = new Float64Array(k);
  }
  /**
   * Reuse an evicted channel's tables instead of allocating ~3 KB per new channel: under channel
   * churn (many small channels, few slots) allocation and GC dominated (soak: 447k msgs/s).
   */
  reset(now: number): this {
    this.created = this.landmark = this.last = this.wAt = now;
    this.total = 0;
    this.w = 1;
    this.used = 0;
    this.graceUntil = 0;
    this.hash.fill(-1);
    this.count.fill(0);
    this.err.fill(0);
    this.door.fill(-1);
    this.scriptW.fill(0);
    this.slotOf.clear();
    return this;
  }
}

/** Share of a channel's recent messages with CJK text above which fullwidth ASCII counts as normal
 *  typing. A quarter: a bilingual JP/EN stream clears it, an English stream with the odd
 *  Japanese line does not. */
const CJK_SHARE = 0.25;

export const SIG_RATE = 1;
export const SIG_REPEAT = 2;
export const SIG_RAID = 4;
/** The message's main script is rare in this channel (e.g. a Cyrillic-heavy line in an English stream). */
export const SIG_UNUSUAL_SCRIPT = 8;

/** Minimum normalized length for channel-wide raid detection ("W", "gg", "LUL" floods are normal chat). */
const RAID_MIN_LEN = 12;
const RESCALE_AT = 2 ** 40;
const DOOR_SIZE = 256;
/**
 * The forward weight 2^(dt/halfLife) is recomputed at most every 16 ms per channel: busy channels
 * see many messages per tick, and the relative error is at most 2^(16/halfLife) - 1 (0.1% at the
 * default halfLife of ~10.4 s). It depends only on message timestamps, so it stays deterministic.
 */
const WEIGHT_TICK_MS = 16;

/**
 * Behaviour signals: flood rate, per-user repeats, channel raids.
 *
 *  rate:   token bucket with a cooldown. Once a user runs dry, every message stays flagged until
 *          cooldownMs after their last over-limit one, so a flooder can't slip one through per refill.
 *  repeat: ring of the last 4 distinct message hashes (least-recently-seen slot evicted, so
 *          "SPAM a b c SPAM" interleaving can't flush the spam line). A repeat counts while the
 *          gap since the previous copy stays under windowMs. Lines shorter than minLen are not
 *          tracked: repeating "LUL" between other lines is normal chat.
 *  raid:   Space-Saving + forward decay (see ChannelState). Raid-like only if frequent
 *          (> channelMax) AND a large share of channel traffic (> raidShare) AND from a new
 *          account; never during a channel's first windowMs (cold start: every share is huge),
 *          during a platform-announced raid's grace period, or for "!command" lines (giveaways).
 */
export class Behavior {
  private readonly users: ClockMap<string, UserState>;
  private readonly channels: ClockMap<string, ChannelState>;
  private readonly burst: number;
  private readonly perMs: number;
  private readonly cooldown: number;
  private readonly rateOn: boolean;
  private readonly repeatOn: boolean;
  private readonly userMax: number;
  private readonly minLen: number;
  private readonly channelMax: number;
  private readonly raidShare: number;
  private readonly newUserMessages: number;
  private readonly windowMs: number;
  private readonly halfLife: number;
  private readonly ln2PerMs: number;
  private readonly k: number;
  private readonly channelsOn: boolean;
  private readonly unusualOn: boolean;
  private readonly unusualShare: number;
  private readonly minForeign: number;
  // The last evicted state objects, recycled for the next new user / channel (no allocation churn).
  private spareUser: UserState | undefined;
  private spareChannel: ChannelState | undefined;

  constructor(rate: RateConfig | null, repeat: RepeatConfig | null, maxKeys: number, unusual: { share: number; minLetters: number } | null = null) {
    this.users = new ClockMap(maxKeys);
    this.channels = new ClockMap(Math.max(1024, maxKeys >> 4));
    this.rateOn = rate !== null;
    this.burst = rate?.burst ?? 0;
    this.perMs = (rate?.perSecond ?? 0) / 1000;
    this.cooldown = rate?.cooldownMs ?? 10_000;
    this.repeatOn = repeat !== null;
    this.userMax = repeat?.userMax ?? 0;
    this.minLen = repeat?.minLen ?? 6;
    this.channelMax = repeat?.channelMax ?? 0;
    this.raidShare = repeat?.raidShare ?? 0.05;
    this.newUserMessages = repeat?.newUserMessages ?? 3;
    this.windowMs = repeat?.windowMs ?? 30_000;
    // Same decay as before (e-folding time windowMs / 2), expressed as a half-life.
    this.halfLife = (this.windowMs / 2) * Math.LN2;
    // 2^(dt / halfLife) == exp(dt * ln2 / halfLife); V8's Math.exp is several times cheaper than a
    // fractional Math.pow (measured: production mix 176 -> 155 ns/msg). Deterministic either way.
    this.ln2PerMs = Math.LN2 / this.halfLife;
    // Enough slots that any line above raidShare must be in the table (Space-Saving guarantee:
    // every item with frequency > total / K is tracked); 4x headroom, clamped to [32, 128].
    this.k = Math.min(128, Math.max(32, Math.ceil(4 / this.raidShare)));
    this.unusualOn = unusual !== null;
    this.unusualShare = unusual?.share ?? 0.02;
    this.minForeign = unusual?.minLetters ?? 3;
    this.channelsOn = this.repeatOn || this.unusualOn;
  }

  /**
   * Records one message and returns a SIG_* bitmask. `hash` must be a small non-negative int.
   * `command`: the raw text starts with "!" (bot command) -> never counted toward a raid.
   */
  observe(
    userId: string | undefined, channelId: string | undefined, hash: number, normLen: number, now: number,
    newUser: boolean | undefined, command: boolean, scripts: number, foreignScript: number, foreignLetters: number,
  ): number {
    let sig = 0;
    let total = 0;
    if (userId !== undefined) {
      let u = this.users.get(userId);
      if (u === undefined) {
        u = this.spareUser !== undefined ? this.spareUser.reset(this.burst, now) : new UserState(this.burst, now);
        this.spareUser = this.users.set(flat(userId), u);
      }
      // Monotonic per user: platform events can arrive out of order; never let time run
      // backwards (an earlier timestamp would otherwise refill the bucket a second time).
      const t = now > u.last ? now : u.last;
      total = ++u.total;
      if (this.rateOn && !this.take(u, t)) sig |= SIG_RATE;
      if (this.repeatOn && normLen >= this.minLen && this.repeat(u, hash, t) > this.userMax) sig |= SIG_REPEAT;
    }
    if (this.channelsOn && channelId !== undefined) {
      const r = this.raid(channelId, hash, command ? 0 : normLen, now, scripts, foreignScript, foreignLetters);
      if (r & 1) {
        const isNew = newUser ?? (userId === undefined || total <= this.newUserMessages);
        if (isNew) sig |= SIG_RAID;
      }
      if (r & 2) sig |= SIG_UNUSUAL_SCRIPT;
    }
    return sig;
  }

  /** Trusted senders skip behaviour checks but still count toward channel volume, so their
   *  messages dilute the share of a hostile copypasta instead of being invisible. */
  observeVolume(channelId: string | undefined, now: number, scripts: number): void {
    if (this.channelsOn && channelId !== undefined) this.raid(channelId, 0, 0, now, scripts, 0, 0);
  }

  /** True when at least CJK_SHARE of this channel's recent messages contain han / kana / hangul.
   *  Read-only (no reference bit, no channel created), so explain() can ask it too. */
  cjkChannel(channelId: string | undefined): boolean {
    if (!this.channelsOn || channelId === undefined) return false;
    const c = this.channels.peek(channelId);
    if (c === undefined || c.total <= 0) return false;
    const w = c.scriptW;
    return (w[9] + w[10] + w[11]) / c.total >= CJK_SHARE;
  }

  /** A platform-announced raid (e.g. Twitch USERNOTICE msg-id=raid): no raid signals in this
   *  channel for graceMs. Record it in replays so they stay deterministic. */
  noteRaid(channelId: string, now: number, graceMs: number): void {
    const c = this.channel(channelId, now);
    c.graceUntil = Math.max(c.graceUntil, now + graceMs);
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
    // Miss: replace the least-recently-seen slot (ties -> lowest index; empty slots have t = 0).
    let s = 0;
    let t = u.t0;
    if (u.t1 < t) (s = 1), (t = u.t1);
    if (u.t2 < t) (s = 2), (t = u.t2);
    if (u.t3 < t) s = 3;
    switch (s) {
      case 0: u.h0 = h; u.n0 = 1; u.t0 = now; break;
      case 1: u.h1 = h; u.n1 = 1; u.t1 = now; break;
      case 2: u.h2 = h; u.n2 = 1; u.t2 = now; break;
      default: u.h3 = h; u.n3 = 1; u.t3 = now;
    }
    return 1;
  }

  private channel(channelId: string, now: number): ChannelState {
    let c = this.channels.get(channelId);
    if (c === undefined) {
      c = this.spareChannel !== undefined ? this.spareChannel.reset(now) : new ChannelState(now, this.k);
      this.spareChannel = this.channels.set(flat(channelId), c);
    }
    return c;
  }

  /**
   * Channel bookkeeping for one message. Returns bits: 1 = raid-like (caller applies the new-account
   * gate), 2 = the message's main script is unusual for this channel. The script profile is the
   * same forward-decayed weighting as the raid table: share of recent messages containing each
   * script bucket. Unusual = main non-Latin script with >= minLetters letters and a share below
   * unusualShare, after the channel's cold start and outside a friendly-raid grace period. A
   * bilingual channel learns its second script within a few messages and stops escalating it.
   */
  private raid(channelId: string, h: number, normLen: number, now: number, scripts: number, fb: number, fl: number): number {
    const c = this.channel(channelId, now);
    if (now < c.last) now = c.last; // monotonic per channel
    c.last = now;
    let w = c.w;
    if (now - c.wAt >= WEIGHT_TICK_MS) {
      w = c.w = Math.exp((now - c.landmark) * this.ln2PerMs);
      c.wAt = now;
    }
    if (w > RESCALE_AT) {
      // Renormalize: move the landmark forward a whole number of half-lives, all the way to now,
      // and scale every weight by exactly 2^-shift (exact in floating point; old weights may
      // underflow to 0, which is their true decayed value). Moving only a fixed 40 half-lives was
      // not enough after a long idle gap: exp() overflowed to Infinity and raids were never seen
      // again in that channel (found in a code review).
      const shift = Math.floor((now - c.landmark) / this.halfLife);
      const f = 2 ** -shift;
      c.total *= f;
      for (let i = 0; i < c.used; i++) {
        c.count[i] *= f;
        c.err[i] *= f;
      }
      for (let b = 0; b < 16; b++) c.scriptW[b] *= f;
      c.landmark += shift * this.halfLife;
      w = c.w = Math.exp((now - c.landmark) * this.ln2PerMs);
      c.wAt = now;
    }
    let out = 0;
    const warm = now - c.created >= this.windowMs && now >= c.graceUntil;
    if (this.unusualOn && fb !== 0 && fl >= this.minForeign && warm && c.total > 0 && c.scriptW[fb] / c.total < this.unusualShare) out = 2;
    c.total += w;
    if (scripts !== 0) {
      if (scripts === 2) c.scriptW[1] += w; // ASCII / Latin only: the common case
      else for (let b = 1; b < 15; b++) if ((scripts >> b) & 1) c.scriptW[b] += w;
    }
    if (!this.repeatOn || normLen < RAID_MIN_LEN) return out;

    let slot = c.slotOf.get(h);
    if (slot === undefined) {
      // Doorkeeper (as in TinyLFU): most long lines are one-offs; only a line seen twice may take
      // a table slot, so one-offs never pay the min-scan. Costs at most one sighting of a raid.
      const d = h & (DOOR_SIZE - 1);
      if (c.door[d] !== h) {
        c.door[d] = h;
        return out;
      }
      if (c.used < c.hash.length) slot = c.used++;
      else {
        // Space-Saving: take over the lightest slot; its count becomes our error bound.
        slot = 0;
        let min = c.count[0];
        for (let i = 1; i < c.used; i++) if (c.count[i] < min) (min = c.count[i]), (slot = i);
        c.slotOf.delete(c.hash[slot]);
        c.err[slot] = min;
      }
      c.hash[slot] = h;
      c.slotOf.set(h, slot);
    }
    c.count[slot] += w;
    if (!warm) return out;
    const lower = c.count[slot] - c.err[slot];
    // Decayed count at `now` = forward weight / w (both thresholds use the lower bound).
    return lower / w > this.channelMax && lower / c.total > this.raidShare ? out | 1 : out;
  }

  /** For tests / metrics. */
  get trackedUsers(): number {
    return this.users.size;
  }
  get trackedChannels(): number {
    return this.channels.size;
  }
}
