/**
 * Small, dependency-free statistics for the evaluation reports (docs/EVALUATION.md).
 *
 * Every rate in a report is a proportion k/n, so it gets a Wilson score interval: unlike the
 * normal approximation it stays inside [0, 1] and behaves at k = 0 and k = n, which is exactly
 * where castmod's headline numbers sit ("0 of 13,000 missed").
 */

export interface Interval {
  k: number;
  n: number;
  /** Point estimate k/n (0 when n = 0). */
  p: number;
  lo: number;
  hi: number;
}

/** z for a two-sided 95% interval. */
export const Z95 = 1.959963984540054;

/** Wilson score interval for k successes in n trials. n = 0 gives the uninformative [0, 1]. */
export function wilson(k: number, n: number, z = Z95): Interval {
  if (n <= 0) return { k, n, p: 0, lo: 0, hi: 1 };
  const p = k / n;
  const z2 = z * z;
  const den = 1 + z2 / n;
  const mid = (p + z2 / (2 * n)) / den;
  const half = (z / den) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  // Clamp float noise and pin the exact edges, so k = 0 reports lo = 0 and k = n reports hi = 1.
  return { k, n, p, lo: k === 0 ? 0 : Math.max(0, mid - half), hi: k === n ? 1 : Math.min(1, mid + half) };
}

/** "98.11% [97.93, 98.28]" with the given number of decimals. */
export function fmtCI(i: Interval, digits = 2): string {
  const f = (x: number) => (x * 100).toFixed(digits);
  return `${f(i.p)}% [${f(i.lo)}, ${f(i.hi)}]`;
}

export interface Summary {
  n: number;
  mean: number;
  sd: number;
  min: number;
  max: number;
}

/** Mean, sample standard deviation, min and max of a list (for seed sweeps). */
export function summarize(xs: number[]): Summary {
  const n = xs.length;
  if (!n) return { n: 0, mean: 0, sd: 0, min: 0, max: 0 };
  let s = 0, min = Infinity, max = -Infinity;
  for (const x of xs) {
    s += x;
    if (x < min) min = x;
    if (x > max) max = x;
  }
  const mean = s / n;
  let v = 0;
  for (const x of xs) v += (x - mean) * (x - mean);
  return { n, mean, sd: n > 1 ? Math.sqrt(v / (n - 1)) : 0, min, max };
}

/**
 * Stratified estimate of a population proportion from per-stratum samples:
 * p = sum(W_h * p_h) with W_h the stratum's population share. The interval is the normal
 * approximation on the stratified variance, widened to cover each stratum's own Wilson bounds
 * when strata are small (a conservative choice for few-hundred-message hand-labelled samples).
 */
export function stratified(strata: { population: number; k: number; n: number }[], z = Z95): { p: number; lo: number; hi: number } {
  const N = strata.reduce((a, s) => a + s.population, 0);
  let p = 0, v = 0, lo = 0, hi = 0;
  for (const s of strata) {
    const W = s.population / N;
    const ph = s.n ? s.k / s.n : 0;
    p += W * ph;
    if (s.n > 1) v += (W * W * ph * (1 - ph)) / (s.n - 1);
    const w = wilson(s.k, s.n, z);
    lo += W * w.lo;
    hi += W * w.hi;
  }
  const half = z * Math.sqrt(v);
  return { p, lo: Math.max(0, Math.min(p - half, lo)), hi: Math.min(1, Math.max(p + half, hi)) };
}

/**
 * Newcombe's hybrid score interval for p1 - p2 (Newcombe 1998, method 10): combines the two
 * Wilson intervals, so it inherits their good behaviour at 0 and 1.
 */
export function diffCI(k1: number, n1: number, k2: number, n2: number, z = Z95): { d: number; lo: number; hi: number } {
  const a = wilson(k1, n1, z), b = wilson(k2, n2, z);
  const d = a.p - b.p;
  return { d, lo: d - Math.sqrt((a.p - a.lo) ** 2 + (b.hi - b.p) ** 2), hi: d + Math.sqrt((a.hi - a.p) ** 2 + (b.p - b.lo) ** 2) };
}

/** Ratio of two rates (k1/n1) / (k2/n2) with the log-scale (Katz) interval; 0.5 is added to every cell when a count is 0. */
export function ratioCI(k1: number, n1: number, k2: number, n2: number, z = Z95): { r: number; lo: number; hi: number } {
  if (k1 === 0 || k2 === 0) (k1 += 0.5, k2 += 0.5, n1 += 0.5, n2 += 0.5);
  const r = k1 / n1 / (k2 / n2);
  const se = Math.sqrt(1 / k1 - 1 / n1 + 1 / k2 - 1 / n2);
  return { r, lo: r * Math.exp(-z * se), hi: r * Math.exp(z * se) };
}

/** Cohen's kappa for two label vectors over the same items (Cohen 1960). */
export function cohenKappa(a: string[], b: string[]): { kappa: number; observed: number; expected: number; n: number } {
  const n = Math.min(a.length, b.length);
  const ca = new Map<string, number>(), cb = new Map<string, number>();
  let agree = 0;
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) agree++;
    ca.set(a[i], (ca.get(a[i]) ?? 0) + 1);
    cb.set(b[i], (cb.get(b[i]) ?? 0) + 1);
  }
  let pe = 0;
  for (const [k, v] of ca) pe += (v / n) * ((cb.get(k) ?? 0) / n);
  const po = n ? agree / n : 0;
  return { kappa: pe < 1 ? (po - pe) / (1 - pe) : 1, observed: po, expected: pe, n };
}

// ---- exact binomial (Clopper-Pearson) bounds, for safety-critical figures and risk bounds ----

function logGamma(x: number): number {
  // Lanczos approximation (g = 7, n = 9); accurate to ~1e-15 for x > 0.
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  x -= 1;
  let a = c[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Regularized incomplete beta I_x(a, b) by its continued fraction. */
export function incBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - incBeta(1 - x, b, a);
  const lnFront = logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);
  // Lentz's continued fraction for the incomplete beta function (modified Lentz evaluation).
  const tiny = 1e-300, qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - (qab * x) / qap;
  d = 1 / (Math.abs(d) < tiny ? tiny : d);
  let h = d;
  for (let m = 1; m <= 1000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    d = 1 / (Math.abs(d) < tiny ? tiny : d);
    c = 1 + aa / c;
    c = Math.abs(c) < tiny ? tiny : c;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    d = 1 / (Math.abs(d) < tiny ? tiny : d);
    c = 1 + aa / c;
    c = Math.abs(c) < tiny ? tiny : c;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return (Math.exp(lnFront) * h) / a;
}

/** P(X <= k) for X ~ Binomial(n, p). */
export function binomCdf(k: number, n: number, p: number): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  return incBeta(1 - p, n - k, k + 1);
}

/**
 * One-sided exact (Clopper-Pearson 1934) bounds at confidence 1 - delta each:
 * hi solves P(X <= k | hi) = delta, lo solves P(X >= k | lo) = delta.
 */
export function clopperPearson(k: number, n: number, delta = 0.025): { lo: number; hi: number } {
  const solve = (f: (p: number) => number) => {
    let a = 0, b = 1;
    for (let i = 0; i < 100; i++) {
      const m = (a + b) / 2;
      if (f(m) > delta) a = m;
      else b = m;
    }
    return (a + b) / 2;
  };
  const hi = k >= n ? 1 : solve((p) => binomCdf(k, n, p));
  const lo = k <= 0 ? 0 : 1 - solve((p) => 1 - binomCdf(k - 1, n, 1 - p));
  return { lo, hi };
}
