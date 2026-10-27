/**
 * Small, dependency-free statistics for benchmark trials. Everything here is distribution-free
 * (no normality assumption): benchmark timings are skewed and heavy-tailed (Chen & Revels,
 * "Robust benchmarking in noisy environments", HPEC 2016), so we summarise with the median and
 * test with ranks, never with mean +- stddev.
 */

export function sorted(xs: readonly number[]): number[] {
  return [...xs].sort((a, b) => a - b);
}

export function median(xs: readonly number[]): number {
  const s = sorted(xs);
  const n = s.length;
  if (n === 0) return NaN;
  return n & 1 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/** Median absolute deviation (raw, not scaled to sigma). */
export function mad(xs: readonly number[]): number {
  const m = median(xs);
  return median(xs.map((x) => Math.abs(x - m)));
}

/** P(X <= k) for X ~ Binomial(n, 1/2). Exact in doubles for the n used here (trial counts). */
export function binomHalfCdf(n: number, k: number): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  if (n > 1000) return normalCdf((k + 0.5 - n / 2) / Math.sqrt(n / 4));
  // C(n, i) built incrementally (exact integers while < 2^53, i.e. n <= ~55), scaled by 2^-n once.
  let c = 1;
  let s = 1;
  for (let i = 1; i <= k; i++) {
    c = (c * (n - i + 1)) / i;
    s += c;
  }
  return Math.min(1, s / 2 ** n);
}

/**
 * Distribution-free confidence interval for the median from order statistics (Le Boudec,
 * "Performance Evaluation of Computer and Communication Systems", EPFL Press 2010, Thm 2.1):
 * [x(j), x(k)] with j the largest index such that P(Bin(n,1/2) < j) <= (1-conf)/2.
 * Returns the actual coverage too: with few trials it is >= conf, or the whole range if
 * n is too small to reach conf (n = 5 gives at most 93.75%).
 */
export function medianCI(xs: readonly number[], conf = 0.95): { lo: number; hi: number; coverage: number } {
  const s = sorted(xs);
  const n = s.length;
  if (n === 0) return { lo: NaN, hi: NaN, coverage: 0 };
  // P(true median < x(j)) (0-based) = P(at most j samples fall below it) = P(Bin(n,1/2) <= j),
  // so [x(j), x(n-1-j)] covers it with probability 1 - 2 P(Bin <= j). Take the narrowest that
  // still reaches conf; with too few trials fall back to [min, max] and report its coverage.
  const tail = (1 - conf) / 2;
  let j = 0;
  while (j + 1 <= n - 2 - j && binomHalfCdf(n, j + 1) <= tail) j++;
  return { lo: s[j], hi: s[n - 1 - j], coverage: 1 - 2 * binomHalfCdf(n, j) };
}

/**
 * One-sided Mann-Whitney U test: p-value for H1 "values in b tend to be larger than in a".
 * Exact null distribution (dynamic programming over rank sums) when there are no ties and
 * both samples are <= 50, else the normal approximation with tie correction and continuity
 * correction (Mann & Whitney 1947; Hollander & Wolfe, Nonparametric Statistical Methods).
 */
export function mannWhitneyGreater(a: readonly number[], b: readonly number[]): { u: number; p: number } {
  const n1 = a.length, n2 = b.length;
  // U = number of pairs (x in a, y in b) with y > x, ties count 1/2.
  let u = 0;
  for (const x of a) for (const y of b) u += y > x ? 1 : y === x ? 0.5 : 0;
  const all = sorted([...a, ...b]);
  let ties = false;
  for (let i = 1; i < all.length; i++) if (all[i] === all[i - 1]) ties = true;
  if (!ties && n1 <= 50 && n2 <= 50) {
    // count[k] = number of arrangements with U = k (Mann-Whitney recursion over (n1, n2)).
    const max = n1 * n2;
    let prev: Float64Array[] = [];
    for (let j = 0; j <= n2; j++) {
      const row = new Float64Array(max + 1);
      row[0] = 1;
      prev.push(row);
    }
    // f(i, j)[k] = f(i-1, j)[k - j] + f(i, j-1)[k]
    for (let i = 1; i <= n1; i++) {
      const cur: Float64Array[] = [];
      for (let j = 0; j <= n2; j++) {
        const row = new Float64Array(max + 1);
        for (let k = 0; k <= max; k++) {
          let v = j > 0 ? cur[j - 1][k] : 0;
          if (k - j >= 0) v += prev[j][k - j];
          row[k] = v;
        }
        cur.push(row);
      }
      prev = cur;
    }
    const dist = prev[n2];
    let total = 0, tail = 0;
    for (let k = 0; k <= max; k++) {
      total += dist[k];
      if (k >= u) tail += dist[k];
    }
    return { u, p: tail / total };
  }
  const n = n1 + n2;
  let tieSum = 0;
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j < all.length && all[j] === all[i]) j++;
    const t = j - i;
    tieSum += t * t * t - t;
    i = j;
  }
  const mu = (n1 * n2) / 2;
  const sigma = Math.sqrt(((n1 * n2) / 12) * (n + 1 - tieSum / (n * (n - 1))));
  if (sigma === 0) return { u, p: 1 };
  const z = (u - mu - 0.5) / sigma;
  return { u, p: 1 - normalCdf(z) };
}

/** Standard normal CDF (Abramowitz & Stegun 26.2.17, |error| < 7.5e-8). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

/**
 * Exact one-sided sign test on paired differences: P(at least `wins` of n pairs favour B | no
 * effect). Used by the interleaved A/B runner, where adjacent A and B trials share the same
 * machine state, so slow drift (thermal, turbo, other tenants) cancels within each pair.
 */
export function signTestGreater(diffs: readonly number[]): { wins: number; n: number; p: number } {
  const nz = diffs.filter((d) => d !== 0);
  const wins = nz.filter((d) => d > 0).length;
  return { wins, n: nz.length, p: 1 - binomHalfCdf(nz.length, wins - 1) };
}

export interface Summary {
  n: number;
  median: number;
  min: number;
  max: number;
  /** MAD / median: relative spread of the trials. */
  rsd: number;
  ciLo: number;
  ciHi: number;
  ciCoverage: number;
}

export function summarize(xs: readonly number[], conf = 0.95): Summary {
  const s = sorted(xs);
  const m = median(s);
  const ci = medianCI(s, conf);
  return { n: s.length, median: m, min: s[0], max: s[s.length - 1], rsd: m ? mad(s) / m : 0, ciLo: ci.lo, ciHi: ci.hi, ciCoverage: ci.coverage };
}

/**
 * Mann-Kendall trend test (Mann 1945; Kendall 1975): is the series monotonically drifting?
 * S = sum over i<j of sign(x_j - x_i); under H0 (no trend) S is ~normal with variance
 * n(n-1)(2n+5)/18 (tie correction applied). Returns S and the two-sided p-value.
 * Used to flag timed trials that never reached a steady state (still warming up, or slowing down).
 */
export function mannKendall(xs: readonly number[]): { s: number; p: number } {
  const n = xs.length;
  let s = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) s += Math.sign(xs[j] - xs[i]);
  const counts = new Map<number, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  let ties = 0;
  for (const t of counts.values()) ties += t * (t - 1) * (2 * t + 5);
  const v = (n * (n - 1) * (2 * n + 5) - ties) / 18;
  if (v <= 0) return { s, p: 1 };
  const z = s > 0 ? (s - 1) / Math.sqrt(v) : s < 0 ? (s + 1) / Math.sqrt(v) : 0;
  return { s, p: 2 * (1 - normalCdf(Math.abs(z))) };
}

/**
 * Changepoints in the mean of a series by binary segmentation with a BIC-style penalty
 * 2 sigma^2 ln n, sigma estimated robustly from first differences (MAD).
 * Used for warm-up: V8 has several JIT tiers, so a benchmark's per-batch time is piecewise
 * constant before it settles, and "steady state starts after the last changepoint" replaces a
 * fixed warm-up count (Barrett et al., OOPSLA 2017, https://doi.org/10.1145/3133876).
 */
export function changepoints(xs: readonly number[], minSeg = 3): number[] {
  const n = xs.length;
  if (n < 2 * minSeg) return [];
  const d: number[] = [];
  for (let i = 1; i < n; i++) d.push(Math.abs(xs[i] - xs[i - 1]));
  const sigma = median(d) / 0.6745 / Math.SQRT2 || 1e-12;
  const penalty = 2 * sigma * sigma * Math.log(n);
  const pre = [0], pre2 = [0];
  for (const x of xs) {
    pre.push(pre[pre.length - 1] + x);
    pre2.push(pre2[pre2.length - 1] + x * x);
  }
  const cost = (a: number, b: number) => {
    const m = b - a, s = pre[b] - pre[a];
    return pre2[b] - pre2[a] - (s * s) / m;
  };
  const out: number[] = [];
  const split = (a: number, b: number) => {
    if (b - a < 2 * minSeg) return;
    const whole = cost(a, b);
    let best = -1, gain = 0;
    for (let k = a + minSeg; k <= b - minSeg; k++) {
      const g = whole - cost(a, k) - cost(k, b);
      if (g > gain) {
        gain = g;
        best = k;
      }
    }
    if (best === -1 || gain <= penalty) return;
    out.push(best);
    split(a, best);
    split(best, b);
  };
  split(0, n);
  return out.sort((x, y) => x - y);
}
