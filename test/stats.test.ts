import { test } from "node:test";
import assert from "node:assert/strict";
import { cacheHitRate, cascadeCost, mixEscalation } from "../tools/costmodel.js";
import { clopperPearson, cohenKappa, diffCI, ratioCI, stratified, summarize, wilson } from "../tools/stats.js";

const near = (a: number, b: number, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("wilson matches textbook values and pins the edges", () => {
  const a = wilson(5, 10);
  near(a.lo, 0.2366);
  near(a.hi, 0.7634);
  const z = wilson(0, 10);
  assert.equal(z.lo, 0);
  near(z.hi, 0.2775); // z^2 / (n + z^2)
  const f = wilson(10, 10);
  assert.equal(f.hi, 1);
  near(f.lo, 0.7225);
  assert.deepEqual([wilson(0, 0).lo, wilson(0, 0).hi], [0, 1]);
});

test("summarize uses the sample standard deviation", () => {
  const s = summarize([1, 2, 3, 4]);
  assert.deepEqual([s.mean, s.min, s.max], [2.5, 1, 4]);
  near(s.sd, 1.2910);
});

test("stratified estimate weights strata by population", () => {
  const s = stratified([
    { population: 900, k: 10, n: 100 },
    { population: 100, k: 50, n: 100 },
  ]);
  near(s.p, 0.9 * 0.1 + 0.1 * 0.5);
  assert.ok(s.lo < s.p && s.p < s.hi);
});

test("cascade cost model", () => {
  const c = cascadeCost({ messages: 1_000_000, escalationRate: 0.02, aiPricePer1k: 1, castCpuSecondsPer1k: 0 });
  near(c.costAllAi, 1000);
  near(c.costCascade, 20);
  near(c.savingsX, 50);
  // A fair baseline caches too: savings = (1 - hBase) / (e (1 - hEsc)).
  const f = cascadeCost({ messages: 1_000_000, escalationRate: 0.02, aiPricePer1k: 1, dedupeHitRate: 0.5, baselineDedupeHitRate: 0.5, castCpuSecondsPer1k: 0 });
  near(f.savingsX, 50);
  near(mixEscalation([{ name: "clean", share: 97, escalate: 0.001 }, { name: "bad", share: 3, escalate: 0.4 }]), 0.97 * 0.001 + 0.03 * 0.4);
});

test("cache hit rate is an exact LRU simulation", () => {
  assert.deepEqual(cacheHitRate(["a", "b", "a", "c", "a"], Infinity), { lookups: 5, hits: 2, rate: 0.4 });
  // Capacity 1: only an immediate repeat hits.
  assert.equal(cacheHitRate(["a", "b", "a", "a"], 1).hits, 1);
});

test("difference, ratio and kappa", () => {
  // Newcombe 1998 table II example: 56/70 vs 48/80 -> 0.2000 [0.0524, 0.3339].
  const d = diffCI(56, 70, 48, 80);
  near(d.d, 0.2);
  near(d.lo, 0.0524, 1e-3);
  near(d.hi, 0.3339, 1e-3);
  const r = ratioCI(20, 100, 10, 100);
  near(r.r, 2);
  near(r.lo, 2 * Math.exp(-1.959964 * Math.sqrt(0.13)), 1e-4); // Katz: se = sqrt(1/20 - 1/100 + 1/10 - 1/100)
  assert.ok(ratioCI(40, 200, 20, 200).lo > 1);
  const k = cohenKappa(["a", "a", "b", "b"], ["a", "a", "b", "a"]);
  near(k.observed, 0.75);
  near(k.kappa, 0.5);
});

test("Clopper-Pearson matches exact values", () => {
  // k = 0: hi = 1 - delta^(1/n) exactly.
  near(clopperPearson(0, 100, 0.05).hi, 1 - Math.pow(0.05, 1 / 100), 1e-6);
  // k = n: lo = delta^(1/n).
  near(clopperPearson(10, 10, 0.025).lo, Math.pow(0.025, 1 / 10), 1e-6);
  // Two-sided 95% for 5/10 is [0.1871, 0.8129] (textbook).
  const c = clopperPearson(5, 10, 0.025);
  near(c.lo, 0.1871, 1e-3);
  near(c.hi, 0.8129, 1e-3);
  // Large n stays stable.
  const big = clopperPearson(588, 402578, 0.025);
  assert.ok(big.lo < 588 / 402578 && big.hi > 588 / 402578 && big.hi < 0.002);
});

test("selective risk, base-rate precision and the cost matrix", async () => {
  const { precisionAt, riskAt } = await import("../tools/selective.js");
  const { expectedCost } = await import("../tools/costmodel.js");
  const c = { bad: { allow: 90, escalate: 10, block: 0 }, good: { allow: 99, escalate: 1, block: 0 } };
  // TPR 0.1, FPR 0.01: at pi = 0.5 precision = 0.1 / 0.11; at pi = 0.01 far lower.
  near(precisionAt(c, 0.5), 0.1 / 0.11);
  near(precisionAt(c, 0.01), 0.001 / (0.001 + 0.0099));
  const r = riskAt(c, 0.5, 30, 1);
  near(r.coverage, 0.5 * 0.9 + 0.5 * 0.99);
  near(r.risk, (0.5 * 0.9) / r.coverage);
  assert.ok(r.riskBound >= r.risk);
  const m = { falseAllow: 1, falseBlock: 10, aiCall: 0.01, aiRecall: 1, aiFalsePositive: 0 };
  const rates = { bad: { allow: 0, escalate: 1, block: 0 }, good: { allow: 1, escalate: 0, block: 0 } };
  const e = expectedCost(rates, 0.1, m);
  near(e.cascade, 0.1 * 0.01); // only the bad escalate, and the AI catches them all
  near(e.allAi, 0.01);
  near(e.allowAll, 0.1);
});
