import { test } from "node:test";
import assert from "node:assert/strict";
import { binomHalfCdf, mannWhitneyGreater, median, medianCI, signTestGreater } from "../bench/stats.js";
import { compare } from "../bench/gate.js";
import { Rng } from "../tools/rng.js";

test("stats: median and binomial tail", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(binomHalfCdf(9, 1), 10 / 512);
  assert.equal(binomHalfCdf(3, 3), 1);
});

test("stats: median CI uses order statistics with the right coverage", () => {
  // n = 9: P(Bin <= 1) = 10/512 <= 2.5% and P(Bin <= 2) = 46/512 > 2.5%  ->  [x(1), x(7)], 96.1%
  const ci = medianCI([9, 1, 8, 2, 7, 3, 6, 4, 5]);
  assert.deepEqual([ci.lo, ci.hi], [2, 8]);
  assert.ok(Math.abs(ci.coverage - (1 - 20 / 512)) < 1e-12);
  // n = 5 cannot reach 95%: whole range, coverage 1 - 2/32
  const small = medianCI([5, 4, 3, 2, 1]);
  assert.deepEqual([small.lo, small.hi, small.coverage], [1, 5, 1 - 2 / 32]);
  // Empirical coverage on skewed data is at least the nominal level.
  const r = new Rng(1);
  let covered = 0;
  const trueMedian = Math.LN2; // Exp(1)
  for (let k = 0; k < 2000; k++) {
    const xs = Array.from({ length: 15 }, () => -Math.log(1 - r.next()));
    const c = medianCI(xs);
    if (c.lo <= trueMedian && trueMedian <= c.hi) covered++;
  }
  assert.ok(covered / 2000 >= 0.94, `coverage ${covered / 2000}`);
});

test("stats: exact Mann-Whitney matches hand-computed values", () => {
  // Complete separation, 3 vs 3: 1 arrangement of C(6,3) = 20.
  assert.equal(mannWhitneyGreater([1, 2, 3], [4, 5, 6]).p, 1 / 20);
  assert.equal(mannWhitneyGreater([4, 5, 6], [1, 2, 3]).p, 1);
  // 6 vs 6 separated: 1 / C(12,6) = 1/924.
  assert.ok(Math.abs(mannWhitneyGreater([1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12]).p - 1 / 924) < 1e-12);
  // Same distribution: p is not small.
  const r = new Rng(2);
  const a = Array.from({ length: 20 }, () => r.next());
  const b = Array.from({ length: 20 }, () => r.next());
  assert.ok(mannWhitneyGreater(a, b).p > 0.01);
  // Ties use the normal approximation and stay in [0, 1].
  const p = mannWhitneyGreater([1, 1, 2, 2], [2, 2, 3, 3]).p;
  assert.ok(p > 0 && p < 0.2);
});

test("stats: sign test", () => {
  assert.equal(signTestGreater([1, 1, 1, 1, 1]).p, 1 / 32);
  assert.equal(signTestGreater([1, -1, 0]).n, 2);
});

test("gate: flags a significant slowdown, ignores noise and small shifts", () => {
  const run = (name: string, procMedians: number[]) => ({ date: "x", quick: true, machine: { cpu: "c", cores: 1, os: "o", node: "n" }, results: [{ name, nsPerMsg: median(procMedians), procMedians, trials: procMedians }] });
  const base = run("s", [100, 101, 99, 100, 102, 98]);
  assert.equal(compare(base, run("s", [120, 121, 119, 122, 118, 120]), 0.05, 0.01)[0].status, "REGRESSION");
  assert.equal(compare(base, run("s", [102, 103, 101, 102, 104, 103]), 0.05, 0.01)[0].status, "ok"); // significant but < 5%
  assert.equal(compare(base, run("s", [80, 130, 95, 125, 90, 110]), 0.05, 0.01)[0].status, "ok"); // noisy, not significant
  assert.equal(compare(base, run("s", [80, 81, 79, 80, 82, 78]), 0.05, 0.01)[0].status, "faster");
});

test("stats: Mann-Kendall flags a drift, not noise", async () => {
  const { mannKendall } = await import("../bench/stats.js");
  const r = new Rng(4);
  const noise = Array.from({ length: 9 }, () => 100 + r.next());
  assert.ok(mannKendall(noise).p > 0.01);
  assert.ok(mannKendall([1, 2, 3, 4, 5, 6, 7, 8, 9]).p < 0.01);
  assert.ok(mannKendall([9, 8, 7, 6, 5, 4, 3, 2, 1]).p < 0.01);
});

test("stats: changepoints find JIT-tier plateaus and nothing in a flat series", async () => {
  const { changepoints } = await import("../bench/stats.js");
  const r = new Rng(5);
  const tiers = [...Array(10).fill(500), ...Array(10).fill(220), ...Array(20).fill(180)].map((x) => Math.log(x * (1 + 0.02 * (r.next() - 0.5))));
  assert.deepEqual(changepoints(tiers), [10, 20]);
  const flat = Array.from({ length: 40 }, () => Math.log(180 * (1 + 0.02 * (r.next() - 0.5))));
  assert.deepEqual(changepoints(flat), []);
});
