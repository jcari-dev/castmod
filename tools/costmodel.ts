/**
 * Cascade cost model: cast (tier 0) in front of an AI moderator, against sending everything to the AI.
 *
 *   AI items, all-to-AI   = M * (1 - hBase)
 *   AI items, cascade     = M * e * (1 - hEsc)
 *   savings               = (1 - hBase) / (e * (1 - hEsc))
 *
 *   M      messages in the period
 *   e      share of messages castmod escalates (everything else is decided by castmod and never seen by the AI)
 *   hEsc   share of escalations answered without a new AI judgement: Tier0's answer cache plus
 *          identical in-flight requests, both keyed by castmod's normalized text (src/tier0.ts)
 *   hBase  the same cache in front of an all-to-AI pipeline. 0 is the naive baseline; a fair
 *          baseline also caches, because a cache is not something only castmod can have.
 *
 * Price is per message judged. Micro-batching (32 per call) changes request count, not items,
 * and most providers bill per token or per item, so it is not a cost lever here. The per-channel
 * budget caps spend further but turns the excess into unresolved "over-budget" verdicts; it is
 * not modelled. Cast's own CPU is reported separately and is negligible at any realistic price.
 *
 * The model says nothing about quality: anything castmod allows is never seen by the AI, so the
 * cascade's recall is bounded by castmod's flag rate on bad traffic (see docs/EVALUATION.md).
 */

export interface CostInputs {
  messages: number;
  escalationRate: number;
  /** USD per 1,000 messages judged by the AI. */
  aiPricePer1k: number;
  dedupeHitRate?: number;
  baselineDedupeHitRate?: number;
  /** Cast CPU cost: seconds of one core per 1,000 messages, and USD per core-hour. */
  castCpuSecondsPer1k?: number;
  cpuPricePerHour?: number;
}

export interface CostResult {
  aiItemsAllAi: number;
  aiItemsCascade: number;
  costAllAi: number;
  costCascade: number;
  castCpuCost: number;
  /** All-to-AI cost divided by cascade cost (AI spend plus cast CPU). Infinity when the cascade costs nothing. */
  savingsX: number;
}

/** Defaults: 0.0002 CPU-s per 1k messages is ~5M msgs/s on one core (reports/bench-latest.md); $0.05 per core-hour. */
export function cascadeCost(i: CostInputs): CostResult {
  const hEsc = i.dedupeHitRate ?? 0;
  const hBase = i.baselineDedupeHitRate ?? 0;
  const aiItemsAllAi = i.messages * (1 - hBase);
  const aiItemsCascade = i.messages * i.escalationRate * (1 - hEsc);
  const castCpuCost = ((i.messages / 1000) * (i.castCpuSecondsPer1k ?? 0.0002) * (i.cpuPricePerHour ?? 0.05)) / 3600;
  const costAllAi = (aiItemsAllAi / 1000) * i.aiPricePer1k;
  const costCascade = (aiItemsCascade / 1000) * i.aiPricePer1k + castCpuCost;
  return { aiItemsAllAi, aiItemsCascade, costAllAi, costCascade, castCpuCost, savingsX: costCascade > 0 ? costAllAi / costCascade : Infinity };
}

/** A traffic segment: its share of all messages and the share of it castmod escalates. */
export interface Segment {
  name: string;
  share: number;
  escalate: number;
}

/** Overall escalation rate of a traffic mix (shares are normalized, so they need not sum to 1). */
export function mixEscalation(segments: Segment[]): number {
  const total = segments.reduce((a, s) => a + s.share, 0);
  return total > 0 ? segments.reduce((a, s) => a + s.share * s.escalate, 0) / total : 0;
}

/**
 * Exact answer-cache simulation over a sequence of keys: the share of lookups that hit, with a
 * bounded cache evicting the least recently used key (Tier0 uses a CLOCK cache, an LRU
 * approximation, of 10,000 entries by default). capacity = Infinity gives the unbounded rate.
 */
export function cacheHitRate(keys: Iterable<string>, capacity = 10_000): { lookups: number; hits: number; rate: number } {
  const lru = new Map<string, true>();
  let lookups = 0, hits = 0;
  for (const k of keys) {
    lookups++;
    if (lru.has(k)) {
      hits++;
      lru.delete(k);
    } else if (lru.size >= capacity) {
      lru.delete(lru.keys().next().value as string);
    }
    lru.set(k, true);
  }
  return { lookups, hits, rate: lookups ? hits / lookups : 0 };
}

export interface SensitivityRow {
  label: string;
  escalationRate: number;
  dedupeHitRate: number;
  baselineDedupeHitRate: number;
  costAllAi: number;
  costCascade: number;
  savingsX: number;
}

/** Cartesian sensitivity grid at one price; savings do not depend on price except through cast CPU. */
export function sensitivity(
  escalations: { label: string; rate: number }[],
  dedupe: number[],
  baseline: number[],
  aiPricePer1k: number,
  messages = 1_000_000,
): SensitivityRow[] {
  const rows: SensitivityRow[] = [];
  for (const e of escalations)
    for (const h of dedupe)
      for (const hb of baseline) {
        const c = cascadeCost({ messages, escalationRate: e.rate, aiPricePer1k, dedupeHitRate: h, baselineDedupeHitRate: hb });
        rows.push({ label: e.label, escalationRate: e.rate, dedupeHitRate: h, baselineDedupeHitRate: hb, costAllAi: c.costAllAi, costCascade: c.costCascade, savingsX: c.savingsX });
      }
  return rows;
}

/**
 * Explicit cost matrix (Elkan 2001): what each outcome costs, in one unit (e.g. USD or "harm points").
 * The AI's own quality enters as its recall and false-positive rate on what it is shown.
 */
export interface CostMatrix {
  /** A removal-worthy message left up. */
  falseAllow: number;
  /** A fine message blocked (the harm castmod promises to avoid). */
  falseBlock: number;
  /** One AI judgement. */
  aiCall: number;
  /** AI recall and false-positive rate on escalated messages. */
  aiRecall: number;
  aiFalsePositive: number;
}

/** Per-class verdict shares: rows bad / good, columns allow / escalate / block (each row sums to 1). */
export interface ClassRates {
  bad: { allow: number; escalate: number; block: number };
  good: { allow: number; escalate: number; block: number };
}

/**
 * Expected cost per message at base rate pi for three policies: the cascade, everything to the AI,
 * and allowing everything. Derivation in docs/EVALUATION.md (formal arguments).
 */
export function expectedCost(r: ClassRates, pi: number, m: CostMatrix): { cascade: number; allAi: number; allowAll: number } {
  const cascadeBad = r.bad.allow * m.falseAllow + r.bad.escalate * ((1 - m.aiRecall) * m.falseAllow + m.aiCall);
  const cascadeGood = r.good.block * m.falseBlock + r.good.escalate * (m.aiFalsePositive * m.falseBlock + m.aiCall);
  const aiBad = (1 - m.aiRecall) * m.falseAllow + m.aiCall;
  const aiGood = m.aiFalsePositive * m.falseBlock + m.aiCall;
  return { cascade: pi * cascadeBad + (1 - pi) * cascadeGood, allAi: pi * aiBad + (1 - pi) * aiGood, allowAll: pi * m.falseAllow };
}
