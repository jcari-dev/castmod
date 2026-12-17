/**
 * Accuracy evaluation against the deterministic corpus + behaviour simulation.
 *   node dist/tools/eval.js [--config cfg.json] [--seed 1337] [--scale 1] [--bad-rate 0.03] [--out reports]
 *   node dist/tools/eval.js --sweep 30 [--scale 0.5]      seed sweep: how much every number moves with the seed
 * Writes reports/accuracy.md + .json and reports/cost.md + .json (or reports/seed-sweep.md + .json).
 * Methodology and threats to validity: docs/EVALUATION.md.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { CastConfig, Verdict } from "../src/types.js";
import { cacheHitRate, cascadeCost, sensitivity, type SensitivityRow } from "./costmodel.js";
import { generateCorpus, type Sample } from "./corpus.js";
import { simulateStream, type Actor } from "./simulate.js";
import { fmtCI, summarize, wilson, type Interval, type Summary } from "./stats.js";

export interface Bucket {
  n: number;
  exact: number;
  flagged: number;
  /** Distinct texts behind the n samples: the corpus repeats lines, so this is the honest sample size. */
  unique?: number;
}
export interface AccuracyReport {
  seed: number;
  samples: number;
  categories: Record<string, Bucket & { tags: Record<string, Bucket> }>;
  confusion: Record<Verdict, Record<Verdict, number>>;
  /** Binary "should be flagged (escalate|block)" over all gated categories (everything but `hard`). */
  precision: number;
  recall: number;
  f1: number;
  /** Of everything the engine blocked, the fraction that should have been blocked. False blocks hurt most. */
  blockPrecision: number;
  falsePositiveRate: number;
  /** Wilson 95% intervals for the headline rates (they assume independent samples; see docs/EVALUATION.md). */
  ci: Record<"precision" | "recall" | "blockPrecision" | "falsePositiveRate" | "missedBad" | "wrongBlock" | "streamDecided" | "streamEscalate", Interval>;
  falsePositives: { text: string; got: Verdict; reasons: string[]; category: string; tag: string }[];
  falseNegatives: { text: string; got: Verdict; expect: Verdict; category: string; tag: string }[];
  behavior: Record<Actor, Bucket>;
  /**
   * Repeaters whose line is long enough to be tracked (normalized length >= repeat.minLen, default 6).
   * Shorter lines are exempt from per-user repeat checks by design, so the plain repeater row
   * moves with how many short lines the seed happened to draw.
   */
  repeaterTracked: Bucket;
  /** Tier-0 view: what castmod decides alone vs hands to the AI tier. */
  tier0: {
    corpus: { decided: number; escalated: number; missedBad: number; wrongBlock: number };
    stream: {
      messages: number;
      allow: number;
      block: number;
      escalate: number;
      decided: number;
      aiCallsAvoidedX: number;
      costPerMillionAllAi: number;
      costPerMillionTier0: number;
      aiCostPer1k: number;
      /** Share of stream messages replaced by known-bad corpus lines. */
      badRate: number;
      /** Where the escalations come from: injected bad lines by corpus category, or the simulated actor. */
      escalationSources: Record<string, number>;
      /** Answer-cache hit rates (10,000-entry LRU on castmod's normalized text), over escalations and over all messages. */
      dedupe: { escalations: number; allMessages: number; escalationsUnbounded: number };
    };
  };
}

const V: Verdict[] = ["allow", "escalate", "block"];
const bucket = (): Bucket => ({ n: 0, exact: 0, flagged: 0 });
/** Illustrative: USD per 1,000 AI moderation calls. The savings ratio does not depend on it; dollars do. */
export const AI_COST_PER_1K = 1.0;

/**
 * Deterministic pick of the k-th stream message for replacement by a bad line. For badRate 0.03 this is
 * exactly the original `(k * 2654435761) % 100 < 3`, so the published 98.11% is reproduced bit for bit;
 * other rates use the next two digits as a 0.01% resolution fraction.
 */
function injected(k: number, badRate: number): boolean {
  const h = k * 2654435761;
  return (h % 100) + (Math.floor(h / 100) % 100) / 100 < badRate * 100;
}

/** ignoreRaidEvents: never pass platform raid announcements to the engine (ablation H5, docs/PREREGISTRATION.md). */
export function runAccuracy(config: CastConfig, seed = 1337, scale = 1, badRate = 0.03, ignoreRaidEvents = false): AccuracyReport {
  // Content accuracy: behaviour checks off so one sample can't affect another.
  const cast = new Cast({ ...config, rate: false, repeat: false });
  const corpus: Sample[] = generateCorpus(seed, scale);
  const categories: AccuracyReport["categories"] = {};
  const uniq = new Map<string, Set<string>>();
  const confusion = Object.fromEntries(V.map((e) => [e, Object.fromEntries(V.map((g) => [g, 0]))])) as AccuracyReport["confusion"];
  let tp = 0, fp = 0, fn = 0, tn = 0, blocks = 0, goodBlocks = 0;
  const fps: AccuracyReport["falsePositives"] = [];
  const fns: AccuracyReport["falseNegatives"] = [];
  const seenFp = new Set<string>();
  const seenFn = new Set<string>();

  for (const s of corpus) {
    const res = cast.check({ text: s.text });
    const got = res.verdict;
    const cat = (categories[s.category] ??= { ...bucket(), tags: {} });
    const tag = (cat.tags[s.tag] ??= bucket());
    for (const b of [cat, tag]) {
      b.n++;
      if (got === s.expect) b.exact++;
      if (got !== "allow") b.flagged++;
    }
    for (const k of [s.category, `${s.category}/${s.tag}`]) {
      let set = uniq.get(k);
      if (!set) uniq.set(k, (set = new Set()));
      set.add(s.text);
    }
    if (s.category === "hard") continue;
    confusion[s.expect][got]++;
    const should = s.expect !== "allow";
    const did = got !== "allow";
    if (should && did) tp++;
    else if (!should && did) fp++;
    else if (should && !did) fn++;
    else tn++;
    if (got === "block") {
      blocks++;
      if (s.expect === "block") goodBlocks++;
    }
    if (!should && did && !seenFp.has(s.text) && fps.length < 40) {
      seenFp.add(s.text);
      fps.push({ text: s.text, got, reasons: res.reasons, category: s.category, tag: s.tag });
    }
    if (got !== s.expect && should && !seenFn.has(s.text) && fns.length < 40) {
      seenFn.add(s.text);
      fns.push({ text: s.text, got, expect: s.expect, category: s.category, tag: s.tag });
    }
  }
  for (const [c, b] of Object.entries(categories)) {
    b.unique = uniq.get(c)!.size;
    for (const [t, tb] of Object.entries(b.tags)) tb.unique = uniq.get(`${c}/${t}`)!.size;
  }

  // Behaviour accuracy: fresh engine with the configured behaviour settings.
  const live = new Cast(config);
  const behavior = {} as Record<Actor, Bucket>;
  const repeaterTracked = bucket();
  const minLen = (config.repeat ? config.repeat.minLen : undefined) ?? 6;
  for (const m of simulateStream(seed)) {
    if (m.event === "raid") {
      if (!ignoreRaidEvents) live.noteRaid(m.channelId!, m.timestamp);
      continue;
    }
    const b = (behavior[m.actor] ??= bucket());
    const got = live.verdictOf(m);
    const shouldFlag = m.actor === "flooder" || m.actor === "repeater" || m.actor === "raid";
    b.n++;
    if (got !== "allow") b.flagged++;
    if ((got !== "allow") === shouldFlag) b.exact++;
    if (m.actor === "repeater" && live.surface(m.text).length >= minLen) {
      repeaterTracked.n++;
      if (got !== "allow") repeaterTracked.flagged++, repeaterTracked.exact++;
    }
  }

  // ---- tier-0 metrics ----
  let decided = 0, escalated = 0, missedBad = 0, wrongBlock = 0, gated = 0, bad = 0;
  {
    const t0 = new Cast({ ...config, rate: false, repeat: false });
    for (const s of corpus) {
      if (s.category === "hard") continue;
      gated++;
      const v = t0.verdictOf({ text: s.text });
      if (v === "escalate") escalated++;
      else decided++;
      if (s.expect !== "allow") {
        bad++;
        if (v === "allow") missedBad++;
      } else if (v === "block") wrongBlock++;
    }
  }
  // Production-like stream: the simulated live chat plus badRate content violations (as in the bench).
  const counts = { allow: 0, block: 0, escalate: 0 };
  const escalationSources: Record<string, number> = {};
  const escKeys: string[] = [];
  const allKeys: string[] = [];
  {
    const live2 = new Cast(config);
    // uni_* samples (Unicode evasions) are left out so the stream mix stays comparable across versions.
    const bads = corpus.filter((s) => s.expect !== "allow" && s.category !== "hard" && !s.tag.startsWith("uni_"));
    let k = 0;
    for (const m of simulateStream(seed)) {
      if (m.event === "raid") {
        if (!ignoreRaidEvents) live2.noteRaid(m.channelId!, m.timestamp);
        continue;
      }
      const inj = injected(k++, badRate);
      const src = inj ? bads[k % bads.length] : undefined;
      const text = src ? src.text : m.text;
      const v = live2.verdictOf({ ...m, text });
      counts[v]++;
      const key = live2.surface(text);
      allKeys.push(key);
      if (v === "escalate") {
        const from = src ? `injected ${src.category}` : `actor ${m.actor}`;
        escalationSources[from] = (escalationSources[from] ?? 0) + 1;
        escKeys.push(key);
      }
    }
  }
  const streamN = counts.allow + counts.block + counts.escalate;
  const tier0 = {
    corpus: { decided: decided / gated, escalated: escalated / gated, missedBad: missedBad / Math.max(1, bad), wrongBlock: wrongBlock / Math.max(1, gated - bad) },
    stream: {
      messages: streamN,
      allow: counts.allow / streamN,
      block: counts.block / streamN,
      escalate: counts.escalate / streamN,
      decided: (counts.allow + counts.block) / streamN,
      aiCallsAvoidedX: streamN / Math.max(1, counts.escalate),
      costPerMillionAllAi: AI_COST_PER_1K * 1000,
      costPerMillionTier0: (counts.escalate / streamN) * AI_COST_PER_1K * 1000,
      aiCostPer1k: AI_COST_PER_1K,
      badRate,
      escalationSources,
      dedupe: { escalations: cacheHitRate(escKeys).rate, allMessages: cacheHitRate(allKeys).rate, escalationsUnbounded: cacheHitRate(escKeys, Infinity).rate },
    },
  };

  const precision = tp / Math.max(1, tp + fp);
  const recall = tp / Math.max(1, tp + fn);
  return {
    seed,
    samples: corpus.length,
    categories,
    confusion,
    precision,
    recall,
    f1: (2 * precision * recall) / Math.max(1e-9, precision + recall),
    blockPrecision: goodBlocks / Math.max(1, blocks),
    falsePositiveRate: fp / Math.max(1, fp + tn),
    ci: {
      precision: wilson(tp, tp + fp),
      recall: wilson(tp, tp + fn),
      blockPrecision: wilson(goodBlocks, blocks),
      falsePositiveRate: wilson(fp, fp + tn),
      missedBad: wilson(missedBad, bad),
      wrongBlock: wilson(wrongBlock, gated - bad),
      streamDecided: wilson(counts.allow + counts.block, streamN),
      streamEscalate: wilson(counts.escalate, streamN),
    },
    falsePositives: fps,
    falseNegatives: fns,
    behavior,
    repeaterTracked,
    tier0,
  };
}

const pct = (x: number) => (x * 100).toFixed(2) + "%";
const ci = (k: number, n: number) => fmtCI(wilson(k, n));

export function accuracyMarkdown(r: AccuracyReport): string {
  const L: string[] = [];
  L.push(`# Cast accuracy report`, ``, `seed ${r.seed}, ${r.samples} samples. Generated ${new Date().toISOString()}.`, ``);
  L.push(
    `**Everything here is synthetic**: the corpus (tools/corpus.ts) and the stream (tools/simulate.ts) are generated by the same project that wrote the rules. ` +
      `Brackets are Wilson 95% intervals; they cover sampling noise only, assume independent samples (the corpus repeats lines: see the *unique* column) and say nothing about real chat. ` +
      `How much the numbers move with the seed: reports/seed-sweep.md. Real-chat numbers: reports/real-sensai.md. Method: docs/EVALUATION.md.`,
    ``,
  );
  const c = r.ci;
  L.push(`| metric | value [95% CI] |`, `|---|---|`);
  L.push(`| precision (flagged that should be) | ${fmtCI(c.precision)} |`, `| recall (bad that got flagged) | ${fmtCI(c.recall)} |`, `| F1 | ${pct(r.f1)} |`);
  L.push(`| block precision | ${fmtCI(c.blockPrecision)} |`, `| false positive rate (clean+trap) | ${fmtCI(c.falsePositiveRate)} |`, ``);
  const t = r.tier0;
  L.push(`## Tier-0: what castmod decides without the AI`, ``);
  L.push(`| | value [95% CI] |`, `|---|---|`);
  L.push(`| production-like stream: decided by castmod alone (allow + block) | **${fmtCI(c.streamDecided)}** (${t.stream.messages} messages, ${pct(t.stream.badRate)} injected bad) |`);
  L.push(`| production-like stream: escalated to the AI tier | ${fmtCI(c.streamEscalate)} -> ${t.stream.aiCallsAvoidedX.toFixed(0)}x fewer AI calls (CI: ${(1 / c.streamEscalate.hi).toFixed(0)}x to ${(1 / c.streamEscalate.lo).toFixed(0)}x) |`);
  L.push(`| cost per 1M messages, everything to AI (at $${t.stream.aiCostPer1k}/1k calls, illustrative) | $${t.stream.costPerMillionAllAi.toFixed(2)} |`);
  L.push(`| cost per 1M messages, castmod first | **$${t.stream.costPerMillionTier0.toFixed(2)}** (+ castmod itself: ~0.0002 CPU-seconds per 1k messages) |`);
  L.push(`| labelled corpus: bad messages castmod let through as allow (missed) | ${fmtCI(c.missedBad)} |`);
  L.push(`| labelled corpus: clean messages castmod blocked (wrong block) | ${fmtCI(c.wrongBlock)} |`);
  L.push(`| labelled corpus: decided alone / escalated | ${pct(t.corpus.decided)} / ${pct(t.corpus.escalated)} |`, ``);
  L.push(`The corpus is ~40% bad on purpose (to test detection), so its escalation share is not representative; the stream rows are. 0 of n has a 95% upper bound of about 3.8/n, so "0 missed" means "under ${pct(c.missedBad.hi)}" for this generator.`, ``);
  L.push(`Where the stream's escalations come from (the 53x rests on these; the cost model in reports/cost.md varies them):`, ``, `| source | escalations | share of escalations |`, `|---|---|---|`);
  const escTotal = Object.values(t.stream.escalationSources).reduce((a, b) => a + b, 0);
  for (const [k, v] of Object.entries(t.stream.escalationSources).sort((a, b) => b[1] - a[1])) L.push(`| ${k} | ${v} | ${pct(v / escTotal)} |`);
  L.push(``, `Answer-cache (dedupe) hit rate on this stream: ${pct(t.stream.dedupe.escalations)} of escalations, ${pct(t.stream.dedupe.allMessages)} of all messages (10,000-entry LRU on normalized text). The simulated chat reuses a small phrase list, so these are far above real chat; see reports/cost.md.`, ``);
  L.push(`## By category`, ``, `| category | tag | n | unique texts | exact verdict [95% CI] | flagged |`, `|---|---|---|---|---|---|`);
  for (const [cn, b] of Object.entries(r.categories)) {
    L.push(`| **${cn}** | *all* | ${b.n} | ${b.unique} | ${ci(b.exact, b.n)} | ${pct(b.flagged / b.n)} |`);
    for (const [tn, tb] of Object.entries(b.tags)) L.push(`| | ${tn} | ${tb.n} | ${tb.unique} | ${ci(tb.exact, tb.n)} | ${pct(tb.flagged / tb.n)} |`);
  }
  L.push(``, `## Confusion (rows = expected, cols = got; excludes \`hard\`)`, ``, `| | allow | escalate | block |`, `|---|---|---|---|`);
  for (const e of V) L.push(`| ${e} | ${V.map((g) => r.confusion[e][g]).join(" | ")} |`);
  L.push(``, `## Behaviour simulation (virtual 10-minute stream)`, ``, `| actor | messages | flagged [95% CI] | correct |`, `|---|---|---|---|`);
  for (const [a, b] of Object.entries(r.behavior)) L.push(`| ${a} | ${b.n} | ${ci(b.flagged, b.n)} | ${pct(b.exact / b.n)} |`);
  const rt = r.repeaterTracked;
  L.push(`| repeater, trackable lines only | ${rt.n} | ${ci(rt.flagged, rt.n)} | ${pct(rt.exact / Math.max(1, rt.n))} |`);
  L.push(``, `normal, hype, friendly, giveaway, thanks and combo are legit and should be ~0% flagged. flooder/repeater/raid can't reach 100%: their first messages look normal by design. Repeaters whose line normalizes to fewer than 6 characters (\"gg 😂😂\") are exempt from repeat checks by design; the *trackable* row leaves them out. Behaviour messages are bursts from a handful of accounts, so their intervals are optimistic; the seed sweep is the better guide.`);
  L.push(``, `## False positives (unique, up to 40)`, ``);
  for (const f of r.falsePositives) L.push(`- \`${JSON.stringify(f.text)}\` -> ${f.got} [${f.reasons.join(", ")}] (${f.category}/${f.tag})`);
  if (!r.falsePositives.length) L.push(`none`);
  L.push(``, `## Misses / wrong verdict on bad samples (unique, up to 40)`, ``);
  for (const f of r.falseNegatives) L.push(`- \`${JSON.stringify(f.text)}\` -> ${f.got}, expected ${f.expect} (${f.category}/${f.tag})`);
  if (!r.falseNegatives.length) L.push(`none`);
  return L.join("\n") + "\n";
}

// ---------------------------------------------------------------------------------------------
// Seed sweep

const SWEEP_METRICS: [string, (r: AccuracyReport) => number][] = [
  ["stream decided by cast", (r) => r.tier0.stream.decided],
  ["stream escalated", (r) => r.tier0.stream.escalate],
  ["fewer AI calls (x)", (r) => r.tier0.stream.aiCallsAvoidedX],
  ["precision", (r) => r.precision],
  ["recall", (r) => r.recall],
  ["false positive rate", (r) => r.falsePositiveRate],
  ["block precision", (r) => r.blockPrecision],
  ["corpus missed bad", (r) => r.tier0.corpus.missedBad],
  ["corpus wrong block", (r) => r.tier0.corpus.wrongBlock],
  ["corpus escalated", (r) => r.tier0.corpus.escalated],
  ["hard evasions caught", (r) => r.categories.hard.exact / r.categories.hard.n],
  ["flooder flagged", (r) => r.behavior.flooder.flagged / r.behavior.flooder.n],
  ["repeater flagged", (r) => r.behavior.repeater.flagged / r.behavior.repeater.n],
  ["repeater flagged, trackable lines", (r) => r.repeaterTracked.flagged / Math.max(1, r.repeaterTracked.n)],
  ["raid flagged", (r) => r.behavior.raid.flagged / r.behavior.raid.n],
  ["normal flagged", (r) => r.behavior.normal.flagged / r.behavior.normal.n],
  ["worst legit crowd flagged", (r) => Math.max(...(["hype", "friendly", "giveaway", "thanks", "combo"] as const).map((a) => r.behavior[a].flagged / r.behavior[a].n))],
  ["stream dedupe hit (escalations)", (r) => r.tier0.stream.dedupe.escalations],
];

export interface SweepReport {
  seeds: number[];
  scale: number;
  badRate: number;
  metrics: Record<string, Summary & { values: number[] }>;
}

export function seedSweep(config: CastConfig, seeds: number[], scale = 1, badRate = 0.03): SweepReport {
  const values: Record<string, number[]> = Object.fromEntries(SWEEP_METRICS.map(([k]) => [k, []]));
  for (const s of seeds) {
    const r = runAccuracy(config, s, scale, badRate);
    for (const [k, f] of SWEEP_METRICS) values[k].push(f(r));
  }
  return { seeds, scale, badRate, metrics: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { ...summarize(v), values: v }])) };
}

export function sweepMarkdown(s: SweepReport): string {
  const f = (k: string, x: number) => (k.endsWith("(x)") ? x.toFixed(1) + "x" : pct(x));
  const L = [
    `# Cast seed sweep`,
    ``,
    `${s.seeds.length} seeds (${s.seeds[0]}..${s.seeds[s.seeds.length - 1]}), corpus scale ${s.scale}, ${pct(s.badRate)} injected bad in the stream. Generated ${new Date().toISOString()}.`,
    ``,
    `Each seed regenerates the corpus and the simulated stream. The spread is how much a headline number depends on which random chat the generator happened to draw; it is not real-world uncertainty (docs/EVALUATION.md).`,
    ``,
    `| metric | mean | sd | min | max |`,
    `|---|---|---|---|---|`,
  ];
  for (const [k, m] of Object.entries(s.metrics)) L.push(`| ${k} | ${f(k, m.mean)} | ${f(k, m.sd)} | ${f(k, m.min)} | ${f(k, m.max)} |`);
  return L.join("\n") + "\n";
}

// ---------------------------------------------------------------------------------------------
// Cost report

/**
 * Measured on real chat (Sensai, YouTube live chat, February 2021, default rules, content checks
 * only), as in reports/real-sensai.md ("full, no channel" / "full, with channel"). Real data stays
 * outside the repo; these counts are the only thing carried in. Re-measure with
 * `npm run reproduce -- --data <dir>`.
 */
export const REAL_NORMAL_CHAT = { escalated: 82, n: 402_578 };
export const REAL_NORMAL_CHAT_NO_CHANNEL = { escalated: 180, n: 402_578 };
/** Moderator-removed messages escalated or blocked, no channel profile. */
export const REAL_REMOVED = { flagged: 5_292, n: 402_578 };

export interface CostReport {
  aiPricePer1k: number;
  measured: { label: string; rate: Interval; source: string }[];
  dedupe: { label: string; rate: number; source: string }[];
  headline: ReturnType<typeof cascadeCost> & { escalationRate: number };
  grid: SensitivityRow[];
  badRateSweep: { badRate: number; escalate: number; savingsX: number }[];
}

export function costReport(config: CastConfig, base: AccuracyReport, aiPricePer1k = AI_COST_PER_1K): CostReport {
  const s = base.tier0.stream;
  const badRateSweep = [0, 0.005, 0.01, 0.03, 0.05, 0.1].map((b) => {
    const r = b === s.badRate ? base : runAccuracy(config, base.seed, 0.25, b);
    return { badRate: b, escalate: r.tier0.stream.escalate, savingsX: 1 / Math.max(1e-12, r.tier0.stream.escalate) };
  });
  const corpusGated = Object.entries(base.categories).filter(([c]) => c !== "hard").reduce((a, [, b]) => a + b.n, 0);
  const measured = [
    { label: "real normal chat, with channel", rate: wilson(REAL_NORMAL_CHAT.escalated, REAL_NORMAL_CHAT.n), source: "reports/real-sensai.md (Sensai Feb 2021)" },
    { label: "real normal chat, no channel", rate: wilson(REAL_NORMAL_CHAT_NO_CHANNEL.escalated, REAL_NORMAL_CHAT_NO_CHANNEL.n), source: "reports/real-sensai.md (Sensai Feb 2021)" },
    { label: "simulated stream, 3% injected bad", rate: base.ci.streamEscalate, source: "reports/accuracy.md" },
    { label: "synthetic corpus (~40% bad, worst case)", rate: wilson(Math.round(base.tier0.corpus.escalated * corpusGated), corpusGated), source: "reports/accuracy.md" },
  ];
  const grid = sensitivity(
    [
      { label: `real normal chat (${(measured[0].rate.p * 100).toFixed(3)}%)`, rate: measured[0].rate.p },
      { label: `real normal chat, no channel (${(measured[1].rate.p * 100).toFixed(3)}%)`, rate: measured[1].rate.p },
      { label: "0.5%", rate: 0.005 },
      { label: `simulated stream (${(s.escalate * 100).toFixed(2)}%)`, rate: s.escalate },
      { label: "5%", rate: 0.05 },
      { label: `corpus worst case (${(base.tier0.corpus.escalated * 100).toFixed(2)}%)`, rate: base.tier0.corpus.escalated },
    ],
    [0, 0.3, 0.6],
    [0, 0.3],
    aiPricePer1k,
  );
  return {
    aiPricePer1k,
    measured,
    dedupe: [
      { label: "simulated stream, escalations", rate: s.dedupe.escalations, source: "reports/accuracy.md (synthetic phrase list: optimistic)" },
      { label: "simulated stream, all messages", rate: s.dedupe.allMessages, source: "reports/accuracy.md (synthetic phrase list: optimistic)" },
    ],
    headline: { ...cascadeCost({ messages: 1_000_000, escalationRate: s.escalate, aiPricePer1k }), escalationRate: s.escalate },
    grid,
    badRateSweep,
  };
}

export function costMarkdown(c: CostReport): string {
  const usd = (x: number) => "$" + (x < 10 ? x.toFixed(3) : x.toFixed(2));
  const x = (v: number) => (Number.isFinite(v) ? (v >= 100 ? v.toFixed(0) : v.toFixed(1)) + "x" : "inf");
  const L = [
    `# Cast cascade cost model`,
    ``,
    `Generated ${new Date().toISOString()} by tools/eval.ts (model: tools/costmodel.ts). AI price $${c.aiPricePer1k} per 1,000 messages judged, **illustrative**: savings ratios do not depend on it, dollars scale linearly with it.`,
    ``,
    "```",
    "AI items, all to AI  = M x (1 - hBase)",
    "AI items, cascade    = M x e x (1 - hEsc)",
    "savings              = (1 - hBase) / (e x (1 - hEsc))     (cast CPU adds ~$0.000003 per 1M messages)",
    "```",
    ``,
    `e = share castmod escalates, hEsc = answer-cache hit rate on escalations (src/tier0.ts dedupes by normalized text), hBase = the same cache in front of an all-to-AI pipeline. A cache is not unique to cast, so the fair baseline has hBase > 0.`,
    ``,
    `**Quality is not in this model.** Anything castmod allows never reaches the AI. On real moderator-removed chat castmod currently flags ${pct(REAL_REMOVED.flagged / REAL_REMOVED.n)} (reports/real-sensai.md), so with today's placeholder rules a cascade would pass almost every real removal unreviewed. The savings are only worth having once tier-0 recall on real removals is acceptable; see docs/EVALUATION.md.`,
    ``,
    `## Measured escalation rates (the e input)`,
    ``,
    `| traffic | e [95% CI] | savings at hEsc = hBase = 0 (CI) | source |`,
    `|---|---|---|---|`,
  ];
  for (const m of c.measured) L.push(`| ${m.label} | ${fmtCI(m.rate, 3)} | ${x(1 / m.rate.p)} (${x(1 / m.rate.hi)} to ${x(1 / Math.max(1e-12, m.rate.lo))}) | ${m.source} |`);
  L.push(``, `The 53x headline is the simulated-stream row. It depends mostly on how much bad traffic the stream carries (next table) and on what share of that castmod escalates rather than blocks.`, ``);
  L.push(`## Escalation vs injected bad rate (simulated stream; 3% row at corpus scale 1, others at 0.25)`, ``, `| injected bad | e | savings (hEsc = hBase = 0) |`, `|---|---|---|`);
  for (const b of c.badRateSweep) L.push(`| ${pct(b.badRate)} | ${pct(b.escalate)} | ${x(b.savingsX)} |`);
  // Pivot: one row per escalation rate, one savings column per (hEsc, hBase) pair.
  const combos = [...new Set(c.grid.map((g) => `${g.dedupeHitRate}|${g.baselineDedupeHitRate}`))];
  const head = combos.map((k) => {
    const [h, hb] = k.split("|").map(Number);
    return `hEsc ${pct(h).replace(".00", "")}, hBase ${pct(hb).replace(".00", "")}`;
  });
  L.push(``, `## Sensitivity: savings factor (all-to-AI cost / cascade cost)`, ``, `| escalation e | cascade $ per 1M (no cache) | ${head.join(" | ")} |`, `|---|---|${combos.map(() => "---").join("|")}|`);
  for (const label of [...new Set(c.grid.map((g) => g.label))]) {
    const rows = c.grid.filter((g) => g.label === label);
    L.push(`| ${label} | ${usd(rows[0].costCascade)} | ${combos.map((k) => x(rows.find((g) => `${g.dedupeHitRate}|${g.baselineDedupeHitRate}` === k)!.savingsX)).join(" | ")} |`);
  }
  L.push(``, `## Dedupe hit rates measured so far`, ``, `| where | hit rate | source |`, `|---|---|---|`);
  for (const d of c.dedupe) L.push(`| ${d.label} | ${pct(d.rate)} | ${d.source} |`);
  const [dEsc, dAll] = c.dedupe;
  const fair = cascadeCost({ messages: 1e6, escalationRate: c.headline.escalationRate, aiPricePer1k: c.aiPricePer1k, dedupeHitRate: dEsc.rate, baselineDedupeHitRate: dAll.rate });
  L.push(``, `With both caches at the simulated rates (fair baseline, both sides cached), the simulated stream gives ${x(fair.savingsX)}: caching helps both sides about equally, so it does not explain the 53x.`);
  L.push(``, `Real-chat dedupe rates come from tools/replay.ts (cost section) on your own logs. The Sensai sample has no timestamps and is not guaranteed to be in stream order, so its hit rate is indicative only.`);
  L.push(``, `**Reading it:** at real normal-chat escalation rates the cascade is thousands of times cheaper, but that traffic carries almost nothing to catch. With a few percent of borderline traffic the ratio falls to tens, and a fair cached baseline trims it further. Quote a range with its assumptions, never a single factor.`);
  return L.join("\n") + "\n";
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

if (process.argv[1]?.endsWith("eval.js")) {
  const cfgFile = arg("--config");
  const config: CastConfig = cfgFile ? JSON.parse(readFileSync(cfgFile, "utf8")) : { rules: defaultRules };
  const out = arg("--out") ?? "reports";
  const scale = Number(arg("--scale") ?? 1);
  const badRate = Number(arg("--bad-rate") ?? 0.03);
  const sweepN = arg("--sweep");
  const problem = !(scale > 0) ? `--scale must be a positive number, got "${arg("--scale")}"` : !(badRate >= 0 && badRate <= 1) ? `--bad-rate must be between 0 and 1 (0.03 = 3%), got "${arg("--bad-rate")}"` : sweepN !== undefined && !(Number(sweepN) >= 1) ? `--sweep needs a seed count >= 1, got "${sweepN}"` : cfgFile && !existsSync(cfgFile) ? `config file not found: ${cfgFile}` : "";
  if (problem) {
    console.error(`eval: ${problem}
usage: node dist/tools/eval.js [--config cfg.json] [--seed 1337] [--scale 1] [--bad-rate 0.03] [--out reports] [--sweep 30]
All numbers at once: npm run reproduce (docs/EVALUATION.md section 8).`);
    process.exit(1);
  }
  mkdirSync(out, { recursive: true });
  const sweep = arg("--sweep");
  if (sweep) {
    const n = Number(sweep);
    const r = seedSweep(config, Array.from({ length: n }, (_, i) => i + 1), scale, badRate);
    const md = sweepMarkdown(r);
    writeFileSync(join(out, "seed-sweep.md"), md);
    writeFileSync(join(out, "seed-sweep.json"), JSON.stringify(r, null, 2));
    process.stdout.write(md);
  } else {
    const report = runAccuracy(config, Number(arg("--seed") ?? 1337), scale, badRate);
    const md = accuracyMarkdown(report);
    writeFileSync(join(out, "accuracy.md"), md);
    writeFileSync(join(out, "accuracy.json"), JSON.stringify(report, null, 2));
    const cost = costReport(config, report);
    writeFileSync(join(out, "cost.md"), costMarkdown(cost));
    writeFileSync(join(out, "cost.json"), JSON.stringify(cost, null, 2));
    process.stdout.write(md);
  }
}
