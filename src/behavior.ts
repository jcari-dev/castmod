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
 *
 * Slots are also exposed (slotOf / claim) so a caller can keep its per-key state in typed
 * arrays indexed by slot instead of in one heap object per key (see Behavior's user rows).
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
  get capacity(): number {
    return this.cap;
  }
  /** Slot of k, marking it referenced; -1 if absent. Slots are dense: 0 <= slot < capacity. */
  slotOf(k: K): number {
    // (A one-entry last-key memo in front of the Map was tried: no measurable difference in an
    // A/B run, B/A 1.019 [0.993, 1.046], so it was dropped. docs/PERFORMANCE.md, "Rejected".)
    const slot = this.index.get(k);
    if (slot === undefined) return -1;
    this.ref[slot] = 1;
    return slot;
  }
  get(k: K): V | undefined {
    const slot = this.slotOf(k);
    return slot === -1 ? undefined : this.vals[slot];
  }
  /** get() without marking the entry as used. */
  peek(k: K): V | undefined {
    const slot = this.index.get(k);
    return slot === undefined ? undefined : this.vals[slot];
  }
  /**
   * Takes a slot for a key that is NOT present (evicting by CLOCK when full) and returns it. The
   * slot's previous value, if any, is still in place until the caller overwrites it.
   */
  claim(k: K): number {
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
    }
    this.keys[slot] = k;
    this.ref[slot] = 0;
    this.index.set(k, slot);
    return slot;
  }
  /** Inserts or updates; returns the evicted value (if any) so callers can recycle it. */
  set(k: K, v: V): V | undefined {
    const existing = this.index.get(k);
    if (existing !== undefined) {
      this.vals[existing] = v;
      return undefined;
    }
    const slot = this.claim(k);
    const evicted = this.vals[slot];
    this.vals[slot] = v;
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

/**
 * Per-user behaviour state: one row of 16 doubles (128 bytes, two cache lines) per tracked user
 * in a single Float64Array, indexed by the user's ClockMap slot.
 *
 * Why not one object per user (as before): with pointer compression V8 stores a double-valued
 * field as a pointer to a separate HeapNumber box, so reading `last` or `t0` was two dependent
 * loads into scattered memory, and every user cost ~160 bytes of object + boxes. A row keeps the
 * whole state of a user contiguous, needs no allocation on eviction, and is invisible to the GC.
 * Every field is a float64, exactly as the JS numbers it replaces, so arithmetic is bit-identical
 * (pinned by test/perf-equivalence.test.ts).
 */
const U_TOKENS = 0;
const U_LAST = 1;
const U_PENALTY = 2;
const U_TOTAL = 3;
/** Ring of the last 4 distinct message hashes: hash (-1 = empty), copies, last seen. */
const U_HASH = 4;
const U_COUNT = 8;
const U_SEEN = 12;
const U_STRIDE = 16;

/**
 * Per-channel raid state: a Space-Saving heavy-hitter table (Metwally, Agrawal, El Abbadi,
 * ICDT 2005) with forward exponential decay (Cormode, Shkapenyuk, Srivastava, Xu, ICDE 2009).
 *
 * K slots hold the heaviest message hashes. A miss replaces the lightest slot and records its
 * count as the error bound; a raid is flagged on the LOWER bound (count - err), so table churn
 * can only under-count, never invent a raid. Forward decay: an arrival at time t adds weight
 * 2^((t - landmark) / halfLife) instead of decaying every counter, so updates are O(1) and
 * ratios (share of traffic) need no rescaling; weights are renormalized by exactly 2^-40 (exact
 * in floating point) before they can overflow. Memory is fixed per channel: about 3 KB at the
 * default K (measured by bench/worst.ts --mem channels).
 * This replaces a per-channel Map that grew to 20k entries and was then cleared (a cliff an
 * attacker could trigger to erase a raid in progress).
 */
class ChannelState {
  /**
   * Every per-message double lives in this one Float64Array: created, landmark, last, total,
   * graceUntil, w, wAt, the 16 script weights, then count[k] and err[k]. Object fields holding
   * doubles are boxed HeapNumbers under pointer compression; a store into a field whose
   * representation has gone generic allocates a new box, and passing a double into a call that
   * isn't inlined boxes it too. Measured on the production mix: 16 B/msg allocated here before.
   */
  readonly f: Float64Array;
  /** Message hash held by each Space-Saving slot (-1 = free). */
  readonly hash: Int32Array;
  /**
   * hash -> slot index: open addressing with linear probing over IDX_SIZE(k) entries holding
   * slot + 1 (0 = empty); the key itself is read back from hash[]. Load factor <= 1/2. Deletion by
   * backward shift (Knuth, TAOCP vol. 3, 6.4, Algorithm R), so there are no tombstones and lookups
   * stay short. Replaces a Map<number, number> whose rehashing allocated on the hot path.
   */
  readonly idx: Uint8Array;
  private readonly mask: number;
  private readonly bits: number;
  used = 0;
  /** Doorkeeper: a line enters the table only on its second sighting (direct-mapped hashes). */
  readonly door = new Int32Array(DOOR_SIZE).fill(-1);
  constructor(now: number, readonly k: number) {
    this.f = new Float64Array(F_COUNT + 2 * k);
    this.hash = new Int32Array(k).fill(-1);
    let size = 4;
    while (size < 2 * k) size *= 2;
    this.idx = new Uint8Array(size);
    this.mask = size - 1;
    this.bits = 32 - Math.log2(size);
    this.init(now);
  }
  private init(now: number): void {
    const f = this.f;
    f[F_CREATED] = f[F_LANDMARK] = f[F_LAST] = f[F_WAT] = now;
    f[F_W] = 1;
  }
  /**
   * Reuse an evicted channel's tables instead of allocating ~3 KB per new channel: under channel
   * churn (many small channels, few slots) allocation and GC dominated (soak: 447k msgs/s).
   */
  reset(now: number): this {
    this.f.fill(0);
    this.init(now);
    this.used = 0;
    this.hash.fill(-1);
    this.door.fill(-1);
    this.idx.fill(0);
    return this;
  }
  private home(h: number): number {
    return Math.imul(h, 0x9e3779b1) >>> this.bits; // Fibonacci hashing (Knuth, TAOCP vol. 3, 6.4)
  }
  /** Slot holding hash h, or -1. */
  find(h: number): number {
    const idx = this.idx, mask = this.mask;
    for (let i = this.home(h); ; i = (i + 1) & mask) {
      const v = idx[i];
      if (v === 0) return -1;
      if (this.hash[v - 1] === h) return v - 1;
    }
  }
  /** Map h -> slot (h not present; hash[slot] must already be h). */
  insert(h: number, slot: number): void {
    const idx = this.idx, mask = this.mask;
    let i = this.home(h);
    while (idx[i] !== 0) i = (i + 1) & mask;
    idx[i] = slot + 1;
  }
  /** Remove h's entry (call while hash[slot] still holds h). */
  remove(h: number): void {
    const idx = this.idx, mask = this.mask;
    let i = this.home(h);
    while (idx[i] !== 0 && this.hash[idx[i] - 1] !== h) i = (i + 1) & mask;
    if (idx[i] === 0) return;
    // Backward shift: pull later entries of the probe run into the hole if their home position
    // allows it, so every remaining key stays reachable from its home without tombstones.
    for (let j = (i + 1) & mask; idx[j] !== 0; j = (j + 1) & mask) {
      const hj = this.home(this.hash[idx[j] - 1]);
      // Entry j may move to i unless its home lies cyclically in (i, j].
      const between = i <= j ? hj > i && hj <= j : hj > i || hj <= j;
      if (!between) {
        idx[i] = idx[j];
        i = j;
      }
    }
    idx[i] = 0;
  }
}

// ChannelState.f layout.
const F_CREATED = 0;
const F_LANDMARK = 1;
const F_LAST = 2;
/** Forward-decayed total weight of all messages. */
const F_TOTAL = 3;
/** Raid signals suppressed until this time (friendly raid announced by the platform). */
const F_GRACE = 4;
/** Cached forward weight and the time it was computed for (reused within WEIGHT_TICK_MS). */
const F_W = 5;
const F_WAT = 6;
/** Forward-decayed weight of messages containing each script bucket (channel script profile): 16 entries. */
const F_SCRIPT = 7;
const F_COUNT = 23; // then count[k] at F_COUNT, err[k] at F_COUNT + k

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
  /**
   * The current message's time. The engine writes it here before observe() / observeVolume()
   * instead of passing it as an argument: a timestamp (~1.7e12) is not a small integer, so passing
   * it into a call that isn't inlined boxes it in a fresh 16-byte HeapNumber on every message
   * (measured: 16 B/msg, the largest allocation on the production hot path).
   */
  readonly clock = new Float64Array(1);
  private readonly users: ClockMap<string, never>;
  /** User rows (see U_STRIDE), grown by doubling up to maxKeys rows as users appear. */
  private u = new Float64Array(0);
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
  // The last evicted channel state, recycled for the next new channel (no allocation churn).
  private spareChannel: ChannelState | undefined;

  constructor(rate: RateConfig | null, repeat: RepeatConfig | null, maxKeys: number, unusual: { share: number; minLetters: number } | null = null) {
    this.users = new ClockMap(maxKeys);
    this.u = new Float64Array(Math.min(maxKeys, 1024) * U_STRIDE);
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
    userId: string | undefined, channelId: string | undefined, hash: number, normLen: number,
    newUser: boolean | undefined, command: boolean, scripts: number, foreignScript: number, foreignLetters: number,
  ): number {
    const now = this.clock[0];
    let sig = 0;
    let total = 0;
    if (userId !== undefined) {
      let slot = this.users.slotOf(userId);
      if (slot === -1) slot = this.newUser(this.users.claim(flat(userId)));
      const u = this.u;
      const b = slot * U_STRIDE;
      total = u[b + U_TOTAL] += 1;
      // The helpers read the time from this.clock and the row, never as a double argument: if the
      // JIT declines to inline one of them, an argument would be boxed (measured with
      // --no-turbo-inlining: 28 B/msg).
      if (this.rateOn && !this.take(u, b)) sig |= SIG_RATE;
      if (this.repeatOn && normLen >= this.minLen && this.repeat(u, b, hash) > this.userMax) sig |= SIG_REPEAT;
    }
    if (this.channelsOn && channelId !== undefined) {
      const r = this.raid(channelId, hash, command ? 0 : normLen, scripts, foreignScript, foreignLetters);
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
  observeVolume(channelId: string | undefined, scripts: number): void {
    if (this.channelsOn && channelId !== undefined) this.raid(channelId, 0, 0, scripts, 0, 0);
  }

  /** True when at least CJK_SHARE of this channel's recent messages contain han / kana / hangul.
   *  Read-only (no reference bit, no channel created), so explain() can ask it too. */
  cjkChannel(channelId: string | undefined): boolean {
    if (!this.channelsOn || channelId === undefined) return false;
    const c = this.channels.peek(channelId);
    const f = c === undefined ? undefined : c.f;
    if (f === undefined || f[F_TOTAL] <= 0) return false;
    return (f[F_SCRIPT + 9] + f[F_SCRIPT + 10] + f[F_SCRIPT + 11]) / f[F_TOTAL] >= CJK_SHARE;
  }

  /** A platform-announced raid (e.g. Twitch USERNOTICE msg-id=raid): no raid signals in this
   *  channel for graceMs. Record it in replays so they stay deterministic. */
  noteRaid(channelId: string, now: number, graceMs: number): void {
    this.clock[0] = now;
    const f = this.channel(channelId).f;
    f[F_GRACE] = Math.max(f[F_GRACE], now + graceMs);
  }

  /** Initialise the row of a newly claimed (possibly recycled) user slot; grows the table if needed. */
  private newUser(slot: number): number {
    const now = this.clock[0];
    const b = slot * U_STRIDE;
    if (b >= this.u.length) {
      // Slots are handed out densely (0, 1, 2, ...), so doubling keeps growth amortised O(1)
      // and a small deployment never pays for maxTrackedKeys rows up front.
      const rows = Math.min(this.users.capacity, Math.max(slot + 1, (this.u.length / U_STRIDE) * 2));
      const next = new Float64Array(rows * U_STRIDE);
      next.set(this.u);
      this.u = next;
    }
    const u = this.u;
    u[b + U_TOKENS] = this.burst;
    u[b + U_LAST] = now;
    u[b + U_PENALTY] = 0;
    u[b + U_TOTAL] = 0;
    for (let j = 0; j < 4; j++) {
      u[b + U_HASH + j] = -1;
      u[b + U_COUNT + j] = 0;
      u[b + U_SEEN + j] = 0;
    }
    return slot;
  }

  private take(u: Float64Array, b: number): boolean {
    // Monotonic per user: platform events can arrive out of order; never let time run backwards
    // (an earlier timestamp would otherwise refill the bucket a second time). take() advances
    // U_LAST to this value, so repeat() computes the same one after it. Computed in place, not by a
    // helper: a helper returning a double boxes it when the JIT doesn't inline it.
    const now = this.clock[0] > u[b + U_LAST] ? this.clock[0] : u[b + U_LAST];
    const refill = (now - u[b + U_LAST]) * this.perMs;
    if (refill > 0) u[b + U_TOKENS] = Math.min(this.burst, u[b + U_TOKENS] + refill);
    u[b + U_LAST] = now;
    if (u[b + U_TOKENS] >= 1) {
      u[b + U_TOKENS] -= 1;
      if (now < u[b + U_PENALTY]) {
        u[b + U_PENALTY] = now + this.cooldown;
        return false;
      }
      return true;
    }
    u[b + U_PENALTY] = now + this.cooldown;
    return false;
  }

  /** Copies of this message from the user, counting while each gap < windowMs. */
  private repeat(u: Float64Array, b: number, h: number): number {
    // Monotonic per user: platform events can arrive out of order; never let time run backwards
    // (an earlier timestamp would otherwise refill the bucket a second time). take() advances
    // U_LAST to this value, so repeat() computes the same one after it. Computed in place, not by a
    // helper: a helper returning a double boxes it when the JIT doesn't inline it.
    const now = this.clock[0] > u[b + U_LAST] ? this.clock[0] : u[b + U_LAST];
    const w = this.windowMs;
    for (let j = 0; j < 4; j++) {
      if (u[b + U_HASH + j] === h) {
        const n = now - u[b + U_SEEN + j] > w ? 1 : u[b + U_COUNT + j] + 1;
        u[b + U_COUNT + j] = n;
        u[b + U_SEEN + j] = now;
        return n;
      }
    }
    // Miss: replace the least-recently-seen slot (ties -> lowest index; empty slots have t = 0).
    let s = 0;
    let t = u[b + U_SEEN];
    for (let j = 1; j < 4; j++) {
      if (u[b + U_SEEN + j] < t) {
        s = j;
        t = u[b + U_SEEN + j];
      }
    }
    u[b + U_HASH + s] = h;
    u[b + U_COUNT + s] = 1;
    u[b + U_SEEN + s] = now;
    return 1;
  }

  private channel(channelId: string): ChannelState {
    let c = this.channels.get(channelId);
    if (c === undefined) {
      const now = this.clock[0];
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
  private raid(channelId: string, h: number, normLen: number, scripts: number, fb: number, fl: number): number {
    let now = this.clock[0];
    const c = this.channel(channelId);
    const f = c.f;
    if (now < f[F_LAST]) now = f[F_LAST]; // monotonic per channel
    f[F_LAST] = now;
    let w = f[F_W];
    if (now - f[F_WAT] >= WEIGHT_TICK_MS) {
      w = f[F_W] = Math.exp((now - f[F_LANDMARK]) * this.ln2PerMs);
      f[F_WAT] = now;
    }
    const k = c.k;
    if (w > RESCALE_AT) {
      // Renormalize: move the landmark forward a whole number of half-lives, all the way to now,
      // and scale every weight by exactly 2^-shift (exact in floating point; old weights may
      // underflow to 0, which is their true decayed value). Moving only a fixed 40 half-lives was
      // not enough after a long idle gap: exp() overflowed to Infinity and raids were never seen
      // again in that channel (found in a code review).
      const shift = Math.floor((now - f[F_LANDMARK]) / this.halfLife);
      const m = 2 ** -shift;
      f[F_TOTAL] *= m;
      for (let i = 0; i < c.used; i++) {
        f[F_COUNT + i] *= m;
        f[F_COUNT + k + i] *= m;
      }
      for (let b = 0; b < 16; b++) f[F_SCRIPT + b] *= m;
      f[F_LANDMARK] += shift * this.halfLife;
      w = f[F_W] = Math.exp((now - f[F_LANDMARK]) * this.ln2PerMs);
      f[F_WAT] = now;
    }
    let out = 0;
    const warm = now - f[F_CREATED] >= this.windowMs && now >= f[F_GRACE];
    if (this.unusualOn && fb !== 0 && fl >= this.minForeign && warm && f[F_TOTAL] > 0 && f[F_SCRIPT + fb] / f[F_TOTAL] < this.unusualShare) out = 2;
    f[F_TOTAL] += w;
    if (scripts !== 0) {
      if (scripts === 2) f[F_SCRIPT + 1] += w; // ASCII / Latin only: the common case
      else for (let b = 1; b < 15; b++) if ((scripts >> b) & 1) f[F_SCRIPT + b] += w;
    }
    if (!this.repeatOn || normLen < RAID_MIN_LEN) return out;

    let slot = c.find(h);
    if (slot === -1) {
      // Doorkeeper (as in TinyLFU): most long lines are one-offs; only a line seen twice may take
      // a table slot, so one-offs never pay the min-scan. Costs at most one sighting of a raid.
      const d = h & (DOOR_SIZE - 1);
      if (c.door[d] !== h) {
        c.door[d] = h;
        return out;
      }
      if (c.used < k) slot = c.used++;
      else {
        // Space-Saving: take over the lightest slot; its count becomes our error bound.
        slot = 0;
        let min = f[F_COUNT];
        for (let i = 1; i < c.used; i++) if (f[F_COUNT + i] < min) (min = f[F_COUNT + i]), (slot = i);
        c.remove(c.hash[slot]);
        f[F_COUNT + k + slot] = min;
      }
      c.hash[slot] = h;
      c.insert(h, slot);
    }
    f[F_COUNT + slot] += w;
    if (!warm) return out;
    const lower = f[F_COUNT + slot] - f[F_COUNT + k + slot];
    // Decayed count at `now` = forward weight / w (both thresholds use the lower bound).
    return lower / w > this.channelMax && lower / f[F_TOTAL] > this.raidShare ? out | 1 : out;
  }

  /**
   * Read-only view of a channel's raid table, for tests and debugging: per tracked line its
   * forward-decayed count and Space-Saving error bound, plus the decayed total. Weights are in
   * forward-decay units (divide by the current weight for "messages at now").
   */
  raidTable(channelId: string): { hashes: number[]; counts: number[]; errs: number[]; total: number } | undefined {
    const c = this.channels.peek(channelId);
    if (c === undefined) return undefined;
    const k = c.k;
    const hashes: number[] = [], counts: number[] = [], errs: number[] = [];
    for (let i = 0; i < c.used; i++) {
      hashes.push(c.hash[i]);
      counts.push(c.f[F_COUNT + i]);
      errs.push(c.f[F_COUNT + k + i]);
    }
    return { hashes, counts, errs, total: c.f[F_TOTAL] };
  }

  /** For tests / metrics. */
  get trackedUsers(): number {
    return this.users.size;
  }
  get trackedChannels(): number {
    return this.channels.size;
  }
}
