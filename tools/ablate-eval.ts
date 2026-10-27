/**
 * Ablations (docs/PREREGISTRATION.md H1-H6) and safety invariants (H9).
 * Each ablation removes one mechanism through configuration only, so the engine code under test
 * is the same code that ships.
 */
import { createHash } from "node:crypto";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { CastConfig, Rule, Verdict } from "../src/types.js";
import { generateCorpus } from "./corpus.js";
import { runAccuracy, type AccuracyReport } from "./eval.js";
import type { ReplayMessage } from "./replay.js";
import { simulateStream } from "./simulate.js";
import { diffCI, fmtCI, ratioCI, wilson } from "./stats.js";

const base = (): CastConfig => ({ rules: defaultRules });
const mapRules = (f: (r: Rule) => Rule | null): CastConfig => ({ rules: defaultRules.map(f).filter((r): r is Rule => r !== null) });
const ANOMALY_OFF = { mixedScript: "off", styled: "off", zalgo: "off" } as const;

export interface SyntheticVariant {
  id: string;
  hypothesis: string;
  config: CastConfig;
  ignoreRaidEvents?: boolean;
}

export const SYNTHETIC_VARIANTS: SyntheticVariant[] = [
  { id: "full", hypothesis: "", config: base() },
  { id: "no compact form", hypothesis: "H1", config: mapRules((r) => (r.kind === "phrase" ? { ...r, forms: ["normalized"] } : r)) },
  { id: "no whole-word matching", hypothesis: "H2", config: mapRules((r) => (r.kind === "phrase" ? { ...r, wholeWord: false } : r)) },
  { id: "no rate limit", hypothesis: "H3", config: { ...base(), rate: false } },
  { id: "no repeat/raid checks", hypothesis: "H4", config: { ...base(), repeat: false } },
  { id: "ignore raid announcements", hypothesis: "H5", config: base(), ignoreRaidEvents: true },
  { id: "no anomaly signals", hypothesis: "H6 (synthetic side)", config: { ...base(), anomaly: { ...ANOMALY_OFF } } },
  { id: "no shape rules", hypothesis: "(exploratory)", config: mapRules((r) => (r.kind === "shape" ? null : r)) },
];

export interface SyntheticRow {
  id: string;
  hypothesis: string;
  r: AccuracyReport;
}

export function runSyntheticAblations(seed = 1337, scale = 1): SyntheticRow[] {
  return SYNTHETIC_VARIANTS.map((v) => ({ id: v.id, hypothesis: v.hypothesis, r: runAccuracy(v.config, seed, scale, 0.03, v.ignoreRaidEvents) }));
}

const rate = (b: { flagged: number; n: number }) => fmtCI(wilson(b.flagged, b.n), 1);

export function syntheticAblationMarkdown(rows: SyntheticRow[]): string {
  const L = [
    `## Synthetic ablations (seed 1337, scale 1)`,
    ``,
    `| removed mechanism | hyp. | missed bad | clean blocked | clean+trap flagged | substring traps flagged | stream escalated | flooders | repeaters | raid | friendly raid |`,
    `|---|---|---|---|---|---|---|---|---|---|---|`,
  ];
  for (const { id, hypothesis, r } of rows) {
    const gated = r.confusion;
    const bad = gated.escalate.allow + gated.escalate.escalate + gated.escalate.block + gated.block.allow + gated.block.escalate + gated.block.block;
    const missed = gated.escalate.allow + gated.block.allow;
    const clean = gated.allow.allow + gated.allow.escalate + gated.allow.block;
    const sub = r.categories.trap.tags.substring;
    const b = r.behavior;
    L.push(
      `| ${id} | ${hypothesis} | ${missed} / ${bad} | ${gated.allow.block} | ${fmtCI(wilson(gated.allow.escalate + gated.allow.block, clean), 2)} | ${sub.flagged} / ${sub.n} | ${fmtCI(r.ci.streamEscalate, 2)} | ${rate(b.flooder)} | ${rate(b.repeater)} | ${rate(b.raid)} | ${rate(b.friendly)} |`,
    );
  }
  return L.join("\n") + "\n";
}

// ---------------------------------------------------------------------------------------------
// Real-data ablations (H6)

export interface RealCounts {
  id: string;
  good: number;
  goodFlagged: number;
  bad: number;
  badCaught: number;
  blocks: number;
  goodBlocked: number;
}

/** Content checks only (as in docs/real-chat.html): verdictOf over every labelled message. */
export function runReal(id: string, config: CastConfig, msgs: ReplayMessage[], channel?: string): RealCounts {
  const cast = new Cast({ ...config, rate: false, repeat: false });
  const c: RealCounts = { id, good: 0, goodFlagged: 0, bad: 0, badCaught: 0, blocks: 0, goodBlocked: 0 };
  let t = Date.UTC(2026, 0, 1);
  for (const m of msgs) {
    if (m.truth === undefined) continue;
    const v = cast.verdictOf({ text: m.text, channelId: m.channelId ?? channel, timestamp: (t += 100) });
    if (v === "block") (c.blocks++, m.truth || c.goodBlocked++);
    if (m.truth) (c.bad++, v !== "allow" && c.badCaught++);
    else (c.good++, v !== "allow" && c.goodFlagged++);
  }
  return c;
}

export const REAL_VARIANTS: { id: string; config: CastConfig; channel?: string }[] = [
  { id: "full, no channel", config: base() },
  { id: "full, with channel", config: { ...base(), anomaly: { unusualScript: "log" } }, channel: "holo" },
  { id: "no anomaly signals", config: { ...base(), anomaly: { ...ANOMALY_OFF } } },
  { id: "no styled signal", config: { ...base(), anomaly: { styled: "off" } } },
  { id: "no mixed-script signal", config: { ...base(), anomaly: { mixedScript: "off" } } },
  { id: "no zalgo signal", config: { ...base(), anomaly: { zalgo: "off" } } },
  { id: "no shape rules", config: mapRules((r) => (r.kind === "shape" ? null : r)) },
];

export function realAblationMarkdown(rows: RealCounts[]): string {
  const full = rows[0];
  const L = [
    `## Real-data ablations (Sensai Feb 2021, content checks only)`,
    ``,
    `| variant | normal flagged [95% CI] | removals caught [95% CI] | caught vs full (Newcombe diff) | removal:normal flag-rate ratio [95% CI] |`,
    `|---|---|---|---|---|`,
  ];
  for (const r of rows) {
    const d = diffCI(r.badCaught, r.bad, full.badCaught, full.bad);
    const ratio = ratioCI(r.badCaught, r.bad, r.goodFlagged, r.good);
    L.push(
      `| ${r.id} | ${r.goodFlagged} · ${fmtCI(wilson(r.goodFlagged, r.good), 3)} | ${r.badCaught} · ${fmtCI(wilson(r.badCaught, r.bad), 3)} | ${(d.d * 100).toFixed(3)} [${(d.lo * 100).toFixed(3)}, ${(d.hi * 100).toFixed(3)}] pp | ${ratio.r.toFixed(2)} [${ratio.lo.toFixed(2)}, ${ratio.hi.toFixed(2)}] |`,
    );
  }
  return L.join("\n") + "\n";
}

// ---------------------------------------------------------------------------------------------
// H9 safety invariants

const BEHAVIOUR_REASONS = new Set(["behavior.rate", "behavior.repeat"]);

export interface SafetyResult {
  dataset: string;
  blocks: number;
  contentBlocks: number;
  behaviourBlocks: number;
  unexplained: string[];
  cleanBlocked: number;
  verdictHash: string;
  deterministic: boolean;
}

/** Every block must name a block-severity content rule; behaviour throttles are counted apart. Two fresh runs must agree. */
export function safetyCheck(dataset: string, config: CastConfig, msgs: { text: string; clean?: boolean; userId?: string; channelId?: string; timestamp?: number }[]): SafetyResult {
  const contentBlock = new Set(config.rules.filter((r) => r.severity === "block" && r.kind !== "shape").map((r) => r.id));
  const runOnce = () => {
    const cast = new Cast(config);
    const verdicts: Verdict[] = [];
    let blocks = 0, contentBlocks = 0, behaviourBlocks = 0, cleanBlocked = 0;
    const unexplained: string[] = [];
    let t = Date.UTC(2026, 0, 1);
    for (const m of msgs) {
      const r = cast.check({ ...m, timestamp: m.timestamp ?? (t += 100) });
      verdicts.push(r.verdict);
      if (r.verdict !== "block") continue;
      blocks++;
      if (m.clean) cleanBlocked++;
      if (r.reasons.some((x) => contentBlock.has(x))) contentBlocks++;
      else if (r.reasons.some((x) => BEHAVIOUR_REASONS.has(x))) behaviourBlocks++;
      else if (unexplained.length < 5) unexplained.push(r.reasons.join(","));
    }
    return { blocks, contentBlocks, behaviourBlocks, cleanBlocked, unexplained, hash: createHash("sha256").update(verdicts.join("")).digest("hex").slice(0, 16) };
  };
  const a = runOnce(), b = runOnce();
  return { dataset, blocks: a.blocks, contentBlocks: a.contentBlocks, behaviourBlocks: a.behaviourBlocks, unexplained: a.unexplained, cleanBlocked: a.cleanBlocked, verdictHash: a.hash, deterministic: a.hash === b.hash };
}

/** The synthetic datasets for H9: the corpus (content only) and the simulated stream (behaviour on). */
export function syntheticSafety(): SafetyResult[] {
  const cfg = base();
  const corpus = generateCorpus(1337, 1).map((s) => ({ text: s.text, clean: s.expect === "allow" }));
  const stream = simulateStream(1337).filter((m) => !m.event).map((m) => ({ text: m.text, userId: m.userId, channelId: m.channelId, timestamp: m.timestamp, clean: !["flooder", "repeater", "raid"].includes(m.actor) }));
  return [safetyCheck("synthetic corpus", { ...cfg, rate: false, repeat: false }, corpus), safetyCheck("simulated stream", cfg, stream)];
}

export function safetyMarkdown(rows: SafetyResult[]): string {
  const L = [`## H9 safety invariants`, ``, `| dataset | blocks | by a content rule | behaviour throttle | unexplained | clean blocked | two fresh runs identical | verdict hash |`, `|---|---|---|---|---|---|---|---|`];
  for (const r of rows) L.push(`| ${r.dataset} | ${r.blocks} | ${r.contentBlocks} | ${r.behaviourBlocks} | ${r.blocks - r.contentBlocks - r.behaviourBlocks}${r.unexplained.length ? " (" + r.unexplained.join("; ") + ")" : ""} | ${r.cleanBlocked} | ${r.deterministic ? "yes" : "**NO**"} | \`${r.verdictHash}\` |`);
  L.push(``, `"Clean blocked" on the simulated stream counts legitimate actors (normal viewers, hype, friendly raid, giveaway, thanks, combo).`);
  return L.join("\n") + "\n";
}
