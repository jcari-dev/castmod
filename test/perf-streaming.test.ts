/**
 * Space-Saving error bounds for the raid table (Metwally, Agrawal & El Abbadi, ICDT 2005,
 * https://doi.org/10.1007/978-3-540-30570-5_27), as implemented in src/behavior.ts with a
 * doorkeeper in front (a line takes a slot only on its second sighting).
 *
 * With all messages at one timestamp every forward-decay weight is exactly 1, so the table's
 * counts are plain integers and can be compared with true frequencies f. For every tracked line:
 *  (1) count - err <= f   the lower bound never overestimates (so a raid is never invented;
 *                         this is the property the raid signal relies on)
 *  (2) count - f   <= err the overestimate is at most the recorded error (Metwally Lemma 3.4)
 *  (3) err <= N / k       an error is at most the minimum counter, which is <= N/k (Lemma 3.3)
 * and (4) every line with f > 2N/k + 2 is tracked (Space-Saving keeps items above the minimum;
 * the doorkeeper costs a line at most one uncounted sighting per (re-)entry).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Behavior } from "../src/behavior.js";
import { Rng } from "../tools/rng.js";

const T = 1_700_000_000_000;
const K = 80; // raidShare 0.05 -> k = min(128, max(32, ceil(4 / 0.05)))

function run(stream: number[]): { b: Behavior; f: Map<number, number>; n: number } {
  const b = new Behavior(null, { userMax: 3, channelMax: 20, raidShare: 0.05, windowMs: 30_000, score: 45 }, 1000, null);
  b.clock[0] = T;
  const f = new Map<number, number>();
  for (const h of stream) {
    b.observe(undefined, "c", h, 20, undefined, false, 2, 0, 0);
    f.set(h, (f.get(h) ?? 0) + 1);
  }
  return { b, f, n: stream.length };
}

function check(name: string, stream: number[]): void {
  const { b, f, n } = run(stream);
  const t = b.raidTable("c")!;
  assert.equal(t.total, n, `${name}: total weight`);
  for (let i = 0; i < t.hashes.length; i++) {
    const fi = f.get(t.hashes[i]) ?? 0;
    assert.ok(t.counts[i] - t.errs[i] <= fi, `${name}: lower bound ${t.counts[i] - t.errs[i]} > f ${fi}`);
    assert.ok(t.counts[i] - fi <= t.errs[i], `${name}: overestimate ${t.counts[i] - fi} > err ${t.errs[i]}`);
    assert.ok(t.errs[i] <= n / K, `${name}: err ${t.errs[i]} > N/k ${n / K}`);
  }
  const tracked = new Set(t.hashes);
  for (const [h, fh] of f) if (fh > (2 * n) / K + 2) assert.ok(tracked.has(h), `${name}: heavy line ${h} (f=${fh}) not tracked`);
}

test("Space-Saving bounds hold on Zipf, uniform and adversarial streams", () => {
  for (const seed of [1, 2, 3]) {
    const r = new Rng(seed);
    // Zipf(1.1) over 5000 lines, 60k messages.
    const w = Array.from({ length: 5000 }, (_, i) => 1 / Math.pow(i + 1, 1.1));
    const cum: number[] = [];
    w.reduce((s, x, i) => (cum[i] = s + x), 0);
    const zipf = Array.from({ length: 60_000 }, () => {
      const u = r.next() * cum[cum.length - 1];
      let lo = 0, hi = cum.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] < u) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    });
    check(`zipf seed ${seed}`, zipf);
    check(`uniform seed ${seed}`, Array.from({ length: 60_000 }, () => r.int(1000)));
    // Adversarial: a real copypasta (1 in 10) under a flood of fresh lines, each sent twice so it
    // passes the doorkeeper and competes for a slot (the "evict the raid" attack).
    const adv: number[] = [];
    for (let i = 0; adv.length < 60_000; i++) {
      if (i % 10 === 0) adv.push(1);
      else adv.push(100_000 + i, 100_000 + i);
    }
    check(`fresh-key flood seed ${seed}`, adv);
    const { b } = run(adv);
    assert.ok(b.raidTable("c")!.hashes.includes(1), "the copypasta survives the flood");
  }
});

test("Space-Saving lower bound also holds with decay (weights != 1) and renormalization", () => {
  const windowMs = 30_000;
  const b = new Behavior(null, { userMax: 3, channelMax: 20, raidShare: 0.05, windowMs, score: 45 }, 1000, null);
  const r = new Rng(9);
  // Reproduce the weights exactly: w = 2^((tw - landmark) / halfLife), recomputed only when 16 ms
  // have passed since the last recompute (WEIGHT_TICK_MS). halfLife = windowMs / 2 * ln 2, so the
  // exponent is (tw - landmark) * 2 / windowMs. Shares are landmark-free, so renormalizations
  // (every ~40 half-lives here) don't matter; logs avoid overflow.
  const hl = (windowMs / 2) * Math.LN2;
  const logW: number[] = [];
  const keys: number[] = [];
  let t = T, wAt = T, landmark = T;
  let renorms = 0;
  for (let i = 0; i < 200_000; i++) {
    t += i === 0 ? 0 : r.int(50); // ~1.4 hours: hundreds of half-lives
    b.clock[0] = t;
    if (t - wAt >= 16) wAt = t;
    if ((wAt - landmark) / hl > 40) {
      // Renormalization (exact scaling by 2^-shift) also restarts the weight tick at t.
      landmark += Math.floor((t - landmark) / hl) * hl;
      wAt = t;
      renorms++;
    }
    const h = r.chance(0.2) ? r.int(5) : 10 + r.int(3000);
    b.observe(undefined, "c", h, 20, undefined, false, 2, 0, 0);
    logW.push(((wAt - T) / hl) * Math.LN2);
    keys.push(h);
  }
  assert.ok(renorms >= 3, `${renorms} renormalizations`);
  const top = logW.reduce((a, x) => (x > a ? x : a), -Infinity);
  const share = new Map<number, number>();
  let total = 0;
  for (let i = 0; i < keys.length; i++) {
    const w = Math.exp(logW[i] - top);
    total += w;
    share.set(keys[i], (share.get(keys[i]) ?? 0) + w);
  }
  const tab = b.raidTable("c")!;
  for (const x of [...tab.counts, ...tab.errs, tab.total]) assert.ok(Number.isFinite(x) && x >= 0);
  // Lower bound as a share of traffic never exceeds the true decayed share (relative slack 1e-9
  // for floating-point summation order).
  for (let i = 0; i < tab.hashes.length; i++) {
    const lower = (tab.counts[i] - tab.errs[i]) / tab.total;
    const truth = (share.get(tab.hashes[i]) ?? 0) / total;
    assert.ok(lower <= truth * (1 + 1e-9) + 1e-12, `line ${tab.hashes[i]}: lower share ${lower} > true share ${truth}`);
  }
  // And the heavy lines (5 of them, 20% of traffic) are tracked.
  for (let h = 0; h < 5; h++) assert.ok(tab.hashes.includes(h));
});
