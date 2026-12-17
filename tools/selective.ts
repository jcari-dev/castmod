/**
 * Cast as a selective classifier (Chow 1970; El-Yaniv & Wiener 2010; Geifman & El-Yaniv 2017):
 * "decided" (allow or block) is coverage, "escalate" is the reject option. Coverage means little
 * without the error rate on what was decided, so this module reports both, reweighted to a
 * natural base rate pi, plus a 95% upper confidence bound on the risk (docs/PREREGISTRATION.md H10, H11).
 */
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { CastConfig, Verdict } from "../src/types.js";
import type { ClassRates } from "./costmodel.js";
import type { ReplayMessage } from "./replay.js";
import { clopperPearson } from "./stats.js";

export interface ClassCounts {
  bad: Record<Verdict, number>;
  good: Record<Verdict, number>;
}

/** Content-only verdict counts per moderator class (truth must be set). */
export function classCounts(config: CastConfig, msgs: ReplayMessage[], channel?: string): ClassCounts {
  const cast = new Cast({ ...config, rate: false, repeat: false });
  const c: ClassCounts = { bad: { allow: 0, escalate: 0, block: 0 }, good: { allow: 0, escalate: 0, block: 0 } };
  let t = Date.UTC(2026, 0, 1);
  for (const m of msgs) {
    if (m.truth === undefined) continue;
    c[m.truth ? "bad" : "good"][cast.verdictOf({ text: m.text, channelId: m.channelId ?? channel, timestamp: (t += 100) })]++;
  }
  return c;
}

const total = (r: Record<Verdict, number>) => r.allow + r.escalate + r.block;

export function toRates(c: ClassCounts): ClassRates {
  const nb = total(c.bad), ng = total(c.good);
  return {
    bad: { allow: c.bad.allow / nb, escalate: c.bad.escalate / nb, block: c.bad.block / nb },
    good: { allow: c.good.allow / ng, escalate: c.good.escalate / ng, block: c.good.block / ng },
  };
}

/** Precision of a castmod flag (escalate or block) at base rate pi: TPR·pi / (TPR·pi + FPR·(1 - pi)). */
export function precisionAt(c: ClassCounts, pi: number): number {
  const tpr = (c.bad.escalate + c.bad.block) / total(c.bad);
  const fpr = (c.good.escalate + c.good.block) / total(c.good);
  const den = tpr * pi + fpr * (1 - pi);
  return den > 0 ? (tpr * pi) / den : 0;
}

export interface RiskPoint {
  threshold: number;
  pi: number;
  coverage: number;
  risk: number;
  /** 95% upper confidence bound on risk (union of four one-sided Clopper-Pearson bounds at delta / (4k)). */
  riskBound: number;
  /** Risk of "allow everything" at the same pi (coverage 1). */
  allowAllRisk: number;
}

/**
 * Selective risk at base rate pi. Errors are bad-allowed and good-blocked; escalations are
 * abstentions. k is the number of thresholds tried, for the union bound.
 */
export function riskAt(c: ClassCounts, pi: number, threshold: number, k: number, delta = 0.05): RiskPoint {
  const nb = total(c.bad), ng = total(c.good);
  const db = c.bad.allow + c.bad.block, dg = c.good.allow + c.good.block;
  const coverage = (pi * db) / nb + ((1 - pi) * dg) / ng;
  const num = (pi * c.bad.allow) / nb + ((1 - pi) * c.good.block) / ng;
  const d = delta / (4 * k);
  const uAb = clopperPearson(c.bad.allow, nb, d).hi, uBg = clopperPearson(c.good.block, ng, d).hi;
  const lDb = clopperPearson(db, nb, d).lo, lDg = clopperPearson(dg, ng, d).lo;
  const covLo = pi * lDb + (1 - pi) * lDg;
  return { threshold, pi, coverage, risk: coverage > 0 ? num / coverage : 0, riskBound: covLo > 0 ? Math.min(1, (pi * uAb + (1 - pi) * uBg) / covLo) : 1, allowAllRisk: pi };
}

// escalate must stay below block (80): src/validate.ts. 79 is the highest legal value.
export const THRESHOLDS = [10, 20, 30, 40, 60, 79];
export const PIS = [0.001, 0.005, 0.01, 0.02, 0.05];

/** Sweeps the escalate threshold (block threshold fixed at the default 80). */
export function riskCoverage(msgs: ReplayMessage[], pis = PIS, thresholds = THRESHOLDS, base: CastConfig = { rules: defaultRules }): { counts: Map<number, ClassCounts>; points: RiskPoint[] } {
  const counts = new Map<number, ClassCounts>();
  for (const t of thresholds) counts.set(t, classCounts({ ...base, thresholds: { escalate: t, block: 80 } }, msgs));
  const points: RiskPoint[] = [];
  for (const pi of pis) for (const t of thresholds) points.push(riskAt(counts.get(t)!, pi, t, thresholds.length));
  return { counts, points };
}
