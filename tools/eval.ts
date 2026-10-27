/**
 * Accuracy evaluation against the deterministic corpus + behaviour simulation.
 *   node dist/tools/eval.js [--config cfg.json] [--seed 1337] [--scale 1] [--out reports]
 * Writes reports/accuracy.md and reports/accuracy.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { CastConfig, Verdict } from "../src/types.js";
import { generateCorpus, type Sample } from "./corpus.js";
import { simulateStream, type Actor } from "./simulate.js";

export interface Bucket {
  n: number;
  exact: number;
  flagged: number;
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
  falsePositives: { text: string; got: Verdict; reasons: string[]; category: string; tag: string }[];
  falseNegatives: { text: string; got: Verdict; expect: Verdict; category: string; tag: string }[];
  behavior: Record<Actor, Bucket>;
  /** Tier-0 view: what cast decides alone vs hands to the AI tier. */
  tier0: {
    corpus: { decided: number; escalated: number; missedBad: number; wrongBlock: number };
    stream: { messages: number; allow: number; block: number; escalate: number; decided: number; aiCallsAvoidedX: number; costPerMillionAllAi: number; costPerMillionTier0: number; aiCostPer1k: number };
  };
}

const V: Verdict[] = ["allow", "escalate", "block"];
const bucket = (): Bucket => ({ n: 0, exact: 0, flagged: 0 });

export function runAccuracy(config: CastConfig, seed = 1337, scale = 1): AccuracyReport {
  // Content accuracy: behaviour checks off so one sample can't affect another.
  const cast = new Cast({ ...config, rate: false, repeat: false });
  const corpus: Sample[] = generateCorpus(seed, scale);
  const categories: AccuracyReport["categories"] = {};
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

  // Behaviour accuracy: fresh engine with the configured behaviour settings.
  const live = new Cast(config);
  const behavior = {} as Record<Actor, Bucket>;
  for (const m of simulateStream(seed)) {
    if (m.event === "raid") {
      live.noteRaid(m.channelId!, m.timestamp);
      continue;
    }
    const b = (behavior[m.actor] ??= bucket());
    const got = live.verdictOf(m);
    const shouldFlag = m.actor === "flooder" || m.actor === "repeater" || m.actor === "raid";
    b.n++;
    if (got !== "allow") b.flagged++;
    if ((got !== "allow") === shouldFlag) b.exact++;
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
  // Production-like stream: the simulated live chat plus 3% content violations (as in the bench).
  const aiCostPer1k = 1.0; // illustrative: USD per 1,000 AI moderation calls; scale to your provider
  const counts = { allow: 0, block: 0, escalate: 0 };
  {
    const live2 = new Cast(config);
    // uni_* samples (Unicode evasions) are left out so the stream mix stays comparable across versions.
    const bads = corpus.filter((s) => s.expect !== "allow" && s.category !== "hard" && !s.tag.startsWith("uni_"));
    let k = 0;
    for (const m of simulateStream(seed)) {
      if (m.event === "raid") {
        live2.noteRaid(m.channelId!, m.timestamp);
        continue;
      }
      const text = (k++ * 2654435761) % 100 < 3 ? bads[k % bads.length].text : m.text; // deterministic 3%
      counts[live2.verdictOf({ ...m, text })]++;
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
      costPerMillionAllAi: aiCostPer1k * 1000,
      costPerMillionTier0: (counts.escalate / streamN) * aiCostPer1k * 1000,
      aiCostPer1k,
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
    falsePositives: fps,
    falseNegatives: fns,
    behavior,
    tier0,
  };
}

const pct = (x: number) => (x * 100).toFixed(2) + "%";

export function accuracyMarkdown(r: AccuracyReport): string {
  const L: string[] = [];
  L.push(`# Cast accuracy report`, ``, `seed ${r.seed}, ${r.samples} samples. Generated ${new Date().toISOString()}.`, ``);
  L.push(`| metric | value |`, `|---|---|`);
  L.push(`| precision (flagged that should be) | ${pct(r.precision)} |`, `| recall (bad that got flagged) | ${pct(r.recall)} |`, `| F1 | ${pct(r.f1)} |`);
  L.push(`| block precision | ${pct(r.blockPrecision)} |`, `| false positive rate (clean+trap) | ${pct(r.falsePositiveRate)} |`, ``);
  const t = r.tier0;
  L.push(`## Tier-0: what cast decides without the AI`, ``);
  L.push(`| | value |`, `|---|---|`);
  L.push(`| production-like stream: decided by cast alone (allow + block) | **${pct(t.stream.decided)}** (${t.stream.messages} messages) |`);
  L.push(`| production-like stream: escalated to the AI tier | ${pct(t.stream.escalate)} -> ${t.stream.aiCallsAvoidedX.toFixed(0)}x fewer AI calls |`);
  L.push(`| cost per 1M messages, everything to AI (at $${t.stream.aiCostPer1k}/1k calls, illustrative) | $${t.stream.costPerMillionAllAi.toFixed(2)} |`);
  L.push(`| cost per 1M messages, cast first | **$${t.stream.costPerMillionTier0.toFixed(2)}** (+ cast itself: ~0.0002 CPU-seconds per 1k messages) |`);
  L.push(`| labelled corpus: bad messages cast let through as allow (missed) | ${pct(t.corpus.missedBad)} |`);
  L.push(`| labelled corpus: clean messages cast blocked (wrong block) | ${pct(t.corpus.wrongBlock)} |`);
  L.push(`| labelled corpus: decided alone / escalated | ${pct(t.corpus.decided)} / ${pct(t.corpus.escalated)} |`, ``);
  L.push(`The corpus is ~40% bad on purpose (to test detection), so its escalation share is not representative; the stream rows are.`, ``);
  L.push(`## By category`, ``, `| category | tag | n | exact verdict | flagged |`, `|---|---|---|---|---|`);
  for (const [c, b] of Object.entries(r.categories)) {
    L.push(`| **${c}** | *all* | ${b.n} | ${pct(b.exact / b.n)} | ${pct(b.flagged / b.n)} |`);
    for (const [t, tb] of Object.entries(b.tags)) L.push(`| | ${t} | ${tb.n} | ${pct(tb.exact / tb.n)} | ${pct(tb.flagged / tb.n)} |`);
  }
  L.push(``, `## Confusion (rows = expected, cols = got; excludes \`hard\`)`, ``, `| | allow | escalate | block |`, `|---|---|---|---|`);
  for (const e of V) L.push(`| ${e} | ${V.map((g) => r.confusion[e][g]).join(" | ")} |`);
  L.push(``, `## Behaviour simulation (virtual 10-minute stream)`, ``, `| actor | messages | flagged | correct |`, `|---|---|---|---|`);
  for (const [a, b] of Object.entries(r.behavior)) L.push(`| ${a} | ${b.n} | ${pct(b.flagged / b.n)} | ${pct(b.exact / b.n)} |`);
  L.push(``, `normal, hype, friendly, giveaway, thanks and combo are legit and should be ~0% flagged. flooder/repeater/raid can't reach 100%: their first messages look normal by design.`);
  L.push(``, `## False positives (unique, up to 40)`, ``);
  for (const f of r.falsePositives) L.push(`- \`${JSON.stringify(f.text)}\` -> ${f.got} [${f.reasons.join(", ")}] (${f.category}/${f.tag})`);
  if (!r.falsePositives.length) L.push(`none`);
  L.push(``, `## Misses / wrong verdict on bad samples (unique, up to 40)`, ``);
  for (const f of r.falseNegatives) L.push(`- \`${JSON.stringify(f.text)}\` -> ${f.got}, expected ${f.expect} (${f.category}/${f.tag})`);
  if (!r.falseNegatives.length) L.push(`none`);
  return L.join("\n") + "\n";
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

if (process.argv[1]?.endsWith("eval.js")) {
  const cfgFile = arg("--config");
  const config: CastConfig = cfgFile ? JSON.parse(readFileSync(cfgFile, "utf8")) : { rules: defaultRules };
  const report = runAccuracy(config, Number(arg("--seed") ?? 1337), Number(arg("--scale") ?? 1));
  const out = arg("--out") ?? "reports";
  mkdirSync(out, { recursive: true });
  const md = accuracyMarkdown(report);
  writeFileSync(join(out, "accuracy.md"), md);
  writeFileSync(join(out, "accuracy.json"), JSON.stringify(report, null, 2));
  process.stdout.write(md);
}
