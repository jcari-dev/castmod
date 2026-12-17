/**
 * One command for every evaluation number (docs/EVALUATION.md):
 *   npm run reproduce                                    synthetic: accuracy, cost, 30-seed sweep, ablations, safety
 *   npm run reproduce -- --data <data-dir>/sensai      + Sensai replays, real ablations, label study (H1-H11)
 *   npm run reproduce -- --vtuber <data-dir>/vtuber1b  + behaviour checks vs real bans (H12; run convert-vtuber.mjs first)
 *   npm run reproduce -- --vtuber-oos <dir-a>,<dir-b>  + the flood preset out of sample, repeat and raid (H17, H18)
 *
 * Writes reports/accuracy.*, cost.*, seed-sweep.*, ablation.md and, with --data, reports/real-sensai.md
 * (aggregates only: no message text ever enters the repo). Redacted per-message replays go to <data>/replay/.
 * The label study needs the hand-label files in <data>; when one is missing, the blind sheet it
 * needs is written there instead and the hypothesis is reported as pending.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultRules } from "../src/defaults.js";
import type { CastConfig } from "../src/types.js";
import { REAL_VARIANTS, realAblationMarkdown, runReal, runSyntheticAblations, safetyCheck, safetyMarkdown, syntheticAblationMarkdown, syntheticSafety, type RealCounts, type SafetyResult } from "./ablate-eval.js";
import { behaviorMarkdown, evaluateBehavior, RATE_SWEEP, rateSweepMarkdown, readJsonl, toBan, toMessage } from "./behavior-eval.js";
import { accuracyMarkdown, costMarkdown, costReport, runAccuracy, seedSweep, sweepMarkdown } from "./eval.js";
import { ceiling, drawSample, readLabels, reliability, strata, unblind, weighted, writeBlindSheet, type Ceiling } from "./labelstudy.js";
import { conformanceMarkdown, DEFAULT_LISTS, fixtureRows, resolvePresets, runPii, runPreset, type ConformanceReport } from "./conformance.js";
import { PII_CASES, PRESETS } from "./conformance-cases.js";
import { markdownToHtml } from "./mdhtml.js";
import { readMessages, replayReport } from "./replay.js";
import { expectedCost, type CostMatrix } from "./costmodel.js";
import { PIS, precisionAt, riskCoverage, toRates } from "./selective.js";
import { oosMarkdown, readMonth, runMonth, verdicts, type MonthReport } from "./vtuber-oos.js";
import { clopperPearson, diffCI, fmtCI, ratioCI, wilson } from "./stats.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

const out = arg("--out") ?? "reports";
const data = arg("--data");
const vtuber = arg("--vtuber");
const vtuberOos = arg("--vtuber-oos");
const config: CastConfig = { rules: defaultRules };
mkdirSync(out, { recursive: true });
const log = (s: string) => process.stderr.write(s + "\n");
const pct = (x: number, d = 1) => (x * 100).toFixed(d) + "%";

// ---- synthetic ----
log("accuracy + cost (seed 1337)");
const acc = runAccuracy(config);
writeFileSync(join(out, "accuracy.md"), accuracyMarkdown(acc));
writeFileSync(join(out, "accuracy.json"), JSON.stringify(acc, null, 2));
const cost = costReport(config, acc);
writeFileSync(join(out, "cost.md"), costMarkdown(cost));
writeFileSync(join(out, "cost.json"), JSON.stringify(cost, null, 2));
log("seed sweep (30 seeds)");
const sweep = seedSweep(config, Array.from({ length: 30 }, (_, i) => i + 1));
writeFileSync(join(out, "seed-sweep.md"), sweepMarkdown(sweep));
writeFileSync(join(out, "seed-sweep.json"), JSON.stringify(sweep, null, 2));
log("synthetic ablations + safety");
const syn = runSyntheticAblations();
const safety: SafetyResult[] = syntheticSafety();

type Outcome = { id: string; prediction: string; result: string; verdict: "supported" | "not supported" | "pending" | "not testable" };
const outcomes: Outcome[] = [];
const synRow = (id: string) => syn.find((r) => r.id === id)!.r;
{
  const r = synRow("no compact form");
  const missed = r.categories.abuse.tags.spaced.n - r.categories.abuse.tags.spaced.exact + (r.categories.abuse.tags.split.n - r.categories.abuse.tags.split.exact);
  outcomes.push({ id: "H1 compact form", prediction: "missed > 0 on spaced/split", result: `${missed} wrong on spaced+split; missed bad overall ${pct(r.tier0.corpus.missedBad, 2)}`, verdict: r.tier0.corpus.missedBad > 0 ? "supported" : "not supported" });
}
{
  const r = synRow("no whole-word matching");
  const sub = r.categories.trap.tags.substring;
  outcomes.push({ id: "H2 whole-word", prediction: "substring traps flagged > 0 and clean blocked > 0", result: `substring traps flagged ${sub.flagged}/${sub.n}; clean blocked ${r.confusion.allow.block}`, verdict: sub.flagged > 0 && r.confusion.allow.block > 0 ? "supported" : "not supported" });
}
{
  const r = synRow("no rate limit"), f = r.behavior.flooder, w = wilson(f.flagged, f.n);
  outcomes.push({ id: "H3 rate limit", prediction: "flooders flagged < 10%", result: `flooders flagged ${fmtCI(w, 1)} (full: ${pct(acc.behavior.flooder.flagged / acc.behavior.flooder.n)})`, verdict: w.hi < 0.1 ? "supported" : "not supported" });
}
{
  const r = synRow("no repeat/raid checks"), a = wilson(r.behavior.repeater.flagged, r.behavior.repeater.n), b = wilson(r.behavior.raid.flagged, r.behavior.raid.n);
  outcomes.push({ id: "H4 repeat/raid", prediction: "repeaters and raid flagged < 5%", result: `repeaters ${fmtCI(a, 1)}, raid ${fmtCI(b, 1)}`, verdict: a.hi < 0.05 && b.hi < 0.05 ? "supported" : "not supported" });
}
{
  const r = synRow("ignore raid announcements"), f = r.behavior.friendly;
  outcomes.push({ id: "H5 raid announcements", prediction: "friendly raid flagged > 1%", result: `friendly raid flagged ${fmtCI(wilson(f.flagged, f.n), 1)} (full: ${acc.behavior.friendly.flagged}/${acc.behavior.friendly.n})`, verdict: f.flagged / f.n > 0.01 ? "supported" : "not supported" });
}

let md = `# Cast ablations and safety invariants\n\nGenerated ${new Date().toISOString()} by \`npm run reproduce\`. Hypotheses: docs/PREREGISTRATION.md. Each row removes one mechanism by configuration only.\n\n${syntheticAblationMarkdown(syn)}\n`;

// ---- real data ----
let realMd = "";
if (data) {
  const flaggedFile = join(data, "flagged.jsonl"), nonflagFile = join(data, "nonflag.jsonl");
  for (const f of [flaggedFile, nonflagFile])
    if (!existsSync(f)) {
      console.error(`reproduce: ${f} not found. --data expects the Sensai folder with flagged.jsonl and nonflag.jsonl; make them with: node tools/data/convert-parquet.mjs chats_flagged_2021-02.parquet flagged.jsonl flagged (and nonflag ... allow). See docs/EVALUATION.md section 8.`);
      process.exit(1);
    }
  log(`reading ${flaggedFile}, ${nonflagFile}`);
  const msgs = await readMessages([flaggedFile, nonflagFile]);
  mkdirSync(join(data, "replay"), { recursive: true });
  for (const [name, cfg, channel] of [["nochannel", config, undefined], ["channel", { ...config, anomaly: { unusualScript: "log" } }, "holo"]] as const) {
    log(`replay ${name}`);
    const input = channel ? msgs.map((m) => ({ ...m, channelId: m.channelId ?? channel })) : msgs;
    const rmd = replayReport(input, { ...cfg, rate: false, repeat: false } as CastConfig, 10, { redact: true });
    writeFileSync(join(data, "replay", `${name}.md`), rmd);
    writeFileSync(join(data, "replay", `${name}.html`), markdownToHtml(rmd, "Cast replay"));
  }
  log("real ablations");
  const real: RealCounts[] = REAL_VARIANTS.map((v) => runReal(v.id, v.config, msgs, v.channel));
  const [full, chan, noAnom] = real;
  {
    const drop = 1 - noAnom.badCaught / full.badCaught;
    const ratio = ratioCI(full.badCaught, full.bad, full.goodFlagged, full.good);
    const dGood = diffCI(chan.goodFlagged, chan.good, full.goodFlagged, full.good);
    const relBad = 1 - chan.badCaught / full.badCaught;
    outcomes.push({ id: "H6a anomaly signals", prediction: "removing them cuts removals caught by > 50%", result: `${full.badCaught} -> ${noAnom.badCaught} (${pct(drop)} fewer)`, verdict: drop > 0.5 ? "supported" : "not supported" });
    outcomes.push({ id: "H6b discrimination", prediction: "removal:normal flag-rate ratio CI above 1", result: `${ratio.r.toFixed(2)} [${ratio.lo.toFixed(2)}, ${ratio.hi.toFixed(2)}]`, verdict: ratio.lo > 1 ? "supported" : "not supported" });
    outcomes.push({ id: "H6c channel profile", prediction: "normal flagged falls (diff CI < 0) and removals caught fall < 15% relative", result: `normal ${full.goodFlagged} -> ${chan.goodFlagged} (diff ${(dGood.d * 100).toFixed(3)} pp [${(dGood.lo * 100).toFixed(3)}, ${(dGood.hi * 100).toFixed(3)}]); removals ${full.badCaught} -> ${chan.badCaught} (${pct(relBad)} fewer)`, verdict: dGood.hi < 0 && relBad < 0.15 ? "supported" : "not supported" });
  }
  log("safety on real data");
  safety.push(safetyCheck("Sensai, no channel", { ...config, rate: false, repeat: false }, msgs.map((m) => ({ text: m.text, clean: m.truth === false }))));

  // ---- label study ----
  log("label study");
  const groups = strata(msgs);
  const pop = Object.fromEntries([...groups].map(([k, v]) => [k, v.length]));
  const round1 = drawSample(groups, 200, 20261026);
  const r1File = join(data, "sample-labels.txt");
  const studyLines: string[] = [];
  if (existsSync(r1File)) {
    const labels = readLabels(r1File);
    const per = ["deleted", "hidden"].map((src) => ({ src, population: pop[src], c: ceiling(round1.filter((i) => i.src === src), labels) }));
    const w = weighted(per);
    studyLines.push(`### Round 1 (exploratory; seed 20261026, 200 per stratum)`, ``, `| stratum | n | W | S | X | C | B | text-only ceiling | text + repeat ceiling | needs AI (not repeated) |`, `|---|---|---|---|---|---|---|---|---|---|`);
    for (const s of per) studyLines.push(`| ${s.src} (population ${s.population.toLocaleString()}) | ${s.c.n} | ${["W", "S", "X", "C", "B"].map((k) => s.c.categories[k] ?? 0).join(" | ")} | ${fmtCI(s.c.text, 1)} | ${fmtCI(s.c.textOrRepeat, 1)} | ${fmtCI(s.c.needsAi, 1)} |`);
    studyLines.push(`| all removals, weighted | | | | | | | ${pct(w.text.p)} [${pct(w.text.lo)}, ${pct(w.text.hi)}] | ${pct(w.textOrRepeat.p)} [${pct(w.textOrRepeat.lo)}, ${pct(w.textOrRepeat.hi)}] | |`, ``);
    const r1Deleted = per[0].c;

    // H7: fresh blind replication on deleted.
    const exclude = new Set(round1.map((i) => i.id));
    const h7 = drawSample(groups, 200, 7, ["deleted"], exclude);
    const h7Labels = join(data, "labels-h7.txt"), h7Key = join(data, "blind-h7.key");
    if (!existsSync(h7Labels)) {
      writeBlindSheet(h7, 7, join(data, "blind-h7.tsv"), h7Key);
      outcomes.push({ id: "H7 replication", prediction: "new text-only and text+repeat ceilings inside round-1 CIs", result: `blind sheet written to ${join(data, "blind-h7.tsv")}`, verdict: "pending" });
    } else {
      const c = ceiling(h7, unblind(readLabels(h7Labels), h7Key));
      const inText = c.text.p >= r1Deleted.text.lo && c.text.p <= r1Deleted.text.hi;
      const inTr = c.textOrRepeat.p >= r1Deleted.textOrRepeat.lo && c.textOrRepeat.p <= r1Deleted.textOrRepeat.hi;
      studyLines.push(`### H7 confirmatory replication (blind; seed 7, 200 new deleted rows)`, ``, `| n | W | S | X | C | B | text-only ceiling | text + repeat ceiling | needs AI |`, `|---|---|---|---|---|---|---|---|---|`);
      studyLines.push(`| ${c.n} | ${["W", "S", "X", "C", "B"].map((k) => c.categories[k] ?? 0).join(" | ")} | ${fmtCI(c.text, 1)} | ${fmtCI(c.textOrRepeat, 1)} | ${fmtCI(c.needsAi, 1)} |`, ``);
      outcomes.push({ id: "H7 replication", prediction: `text-only in [${pct(r1Deleted.text.lo)}, ${pct(r1Deleted.text.hi)}], text+repeat in [${pct(r1Deleted.textOrRepeat.lo)}, ${pct(r1Deleted.textOrRepeat.hi)}]`, result: `text-only ${fmtCI(c.text, 1)}; text+repeat ${fmtCI(c.textOrRepeat, 1)}`, verdict: inText && inTr ? "supported" : "not supported" });
    }

    // H8: blind re-label of 100 round-1 items.
    const pickRng = drawSample(new Map([["r1", round1.map((i) => ({ text: i.text, truth: true, group: "r1" }))]]), 100, 11);
    const h8Items = pickRng.map((p) => ({ id: round1[p.row].id, text: round1[p.row].text }));
    const h8Labels = join(data, "labels-h8.txt"), h8Key = join(data, "blind-h8.key");
    if (!existsSync(h8Labels)) {
      writeBlindSheet(h8Items, 11, join(data, "blind-h8.tsv"), h8Key);
      outcomes.push({ id: "H8 reliability", prediction: "kappa >= 0.60, binary agreement >= 90%", result: `blind sheet written to ${join(data, "blind-h8.tsv")}`, verdict: "pending" });
    } else {
      const rel = reliability(labels, unblind(readLabels(h8Labels), h8Key));
      studyLines.push(`### H8 intra-rater reliability (blind re-label of ${rel.kappa.n} round-1 items)`, ``, `Cohen's kappa ${rel.kappa.kappa.toFixed(2)} (observed agreement ${pct(rel.kappa.observed)}, chance ${pct(rel.kappa.expected)}); binary text-catchable agreement ${fmtCI(rel.binaryAgreement, 1)}.`, ``);
      outcomes.push({ id: "H8 reliability", prediction: "kappa >= 0.60, binary agreement >= 90%", result: `kappa ${rel.kappa.kappa.toFixed(2)}, binary ${pct(rel.binaryAgreement.p)}`, verdict: rel.kappa.kappa >= 0.6 && rel.binaryAgreement.p >= 0.9 ? "supported" : "not supported" });
    }
  }
  // ---- H10 / H11: base-rate precision, selective risk, cost matrix ----
  log("selective risk + base-rate precision");
  const rc = riskCoverage(msgs);
  const c30 = rc.counts.get(30)!;
  const sel: string[] = [`## Precision at the natural base rate (H10)`, ``, `Sensai is 50/50 by construction; live chat is not. Precision of a castmod flag (escalate or block) at base rate pi, from Sensai's per-class rates (default thresholds): TPR ${fmtCI(wilson(c30.bad.escalate + c30.bad.block, c30.bad.allow + c30.bad.escalate + c30.bad.block), 3)}, FPR ${fmtCI(wilson(c30.good.escalate + c30.good.block, c30.good.allow + c30.good.escalate + c30.good.block), 3)}.`, ``, `| base rate pi | ${PIS.map((p) => pct(p, 1)).join(" | ")} | 50% (Sensai as sampled) |`, `|---|${PIS.map(() => "---").join("|")}|---|`, `| precision of a flag | ${PIS.map((p) => pct(precisionAt(c30, p), 1)).join(" | ")} | ${pct(precisionAt(c30, 0.5), 1)} |`, ``];
  sel.push(`## Selective risk vs coverage (H11)`, ``, `Coverage = share decided by cast; risk = errors among decided (removal allowed or normal blocked), reweighted to pi. Bound: 95% upper confidence bound (union of four one-sided Clopper-Pearson bounds over ${rc.counts.size} thresholds), valid for this sample if it were i.i.d. from deployment, which it is not (docs/EVALUATION.md). "Allow everything" has coverage 100% and risk = pi.`, ``, `| escalate threshold | pi | coverage | selective risk | upper confidence bound | allow-all risk |`, `|---|---|---|---|---|---|`);
  for (const p of rc.points.filter((p) => p.pi === 0.01 || p.threshold === 30)) sel.push(`| ${p.threshold} | ${pct(p.pi, 1)} | ${pct(p.coverage, 3)} | ${pct(p.risk, 3)} | ${pct(p.riskBound, 3)} | ${pct(p.allowAllRisk, 3)} |`);
  const p30 = rc.points.find((p) => p.pi === 0.01 && p.threshold === 30)!;
  outcomes.push({ id: "H10 base-rate precision", prediction: "precision of a flag at pi = 1% < 10%", result: `${pct(precisionAt(c30, 0.01), 1)} (50/50 sample: ${pct(precisionAt(c30, 0.5), 1)})`, verdict: precisionAt(c30, 0.01) < 0.1 ? "supported" : "not supported" });
  outcomes.push({ id: "H11 selective risk", prediction: "risk at default threshold, pi = 1%, >= 0.9 pi (no better than allow-all by 10%)", result: `risk ${pct(p30.risk, 3)} at coverage ${pct(p30.coverage, 3)}; allow-all ${pct(p30.allowAllRisk, 3)}; upper confidence bound ${pct(p30.riskBound, 3)}`, verdict: p30.risk >= 0.9 * 0.01 ? "supported" : "not supported" });
  const rates = toRates(c30);
  const scenarios: [string, CostMatrix][] = [
    ["cheap AI, careful AI", { falseAllow: 1, falseBlock: 10, aiCall: 0.001, aiRecall: 0.9, aiFalsePositive: 0.001 }],
    ["expensive AI", { falseAllow: 1, falseBlock: 10, aiCall: 0.02, aiRecall: 0.9, aiFalsePositive: 0.001 }],
    ["trigger-happy AI", { falseAllow: 1, falseBlock: 10, aiCall: 0.001, aiRecall: 0.95, aiFalsePositive: 0.02 }],
    ["cheap, very precise AI", { falseAllow: 1, falseBlock: 10, aiCall: 0.0005, aiRecall: 0.9, aiFalsePositive: 0.0001 }],
  ];
  sel.push(``, `## Expected cost per 1,000 messages under an explicit cost matrix (Elkan 2001), pi = 1%`, ``, `Costs in one unit: a removal left up = 1, a fine message blocked = 10. AI price and quality are **assumptions** (no live AI has been measured). Cast's own rates are measured on Sensai.`, ``, `| scenario | AI call | AI recall | AI false positive | cascade | all to AI | allow everything |`, `|---|---|---|---|---|---|---|`);
  for (const [name, m] of scenarios) {
    const e = expectedCost(rates, 0.01, m);
    sel.push(`| ${name} | ${m.aiCall} | ${pct(m.aiRecall, 0)} | ${pct(m.aiFalsePositive, 2)} | ${(e.cascade * 1000).toFixed(2)} | ${(e.allAi * 1000).toFixed(2)} | ${(e.allowAll * 1000).toFixed(2)} |`);
  }
  sel.push(``, `Reading it: with today's placeholder rules the cascade costs within 1% of "allow everything", because it passes 99.85% of removals unreviewed. "All to AI" is cheaper than both only when pi x AI recall x cost(false allow) > cost(AI call) + AI false-positive rate x (1 - pi) x cost(false block), i.e. when the AI is cheap **and** very precise (last row). The cascade's advantage over "all to AI" today is avoiding the AI's own false blocks and fees, not catching more.`, ``);
  const selMd = sel.join("\n") + "\n";
  realMd = `# Cast on Sensai (aggregates only)\n\nGenerated ${new Date().toISOString()} by \`npm run reproduce -- --data <dir>\`. Data: Sensai (Uechi 2021, ODC-PDDL), February 2021, ${msgs.length.toLocaleString()} messages; populations ${JSON.stringify(pop)}. No message text appears here.\n\n${realAblationMarkdown(real)}\n${selMd}\n## Label study\n\n${studyLines.join("\n")}\n`;
}

// ---- conformance suite (docs/CONFORMANCE.md) ----
{
  log("conformance suite");
  const vocab = JSON.parse(readFileSync(join("conformance", "vocab.placeholder.json"), "utf8")) as Record<string, string>;
  const resolved = await resolvePresets(arg("--presets"), arg("--lists") ?? (existsSync(DEFAULT_LISTS) ? DEFAULT_LISTS : undefined));
  const rep: ConformanceReport = { source: resolved.source, baseline: resolved.baseline, vocab: "conformance/vocab.placeholder.json", presets: {} };
  for (const p of PRESETS) rep.presets[p] = { results: runPreset(resolved.configs[p], fixtureRows(p), vocab), pii: runPii(resolved.configs[p], PII_CASES) };
  const cmd = conformanceMarkdown(rep);
  writeFileSync(join(out, "conformance.md"), cmd);
  writeFileSync(join(out, "conformance.html"), markdownToHtml(cmd, "Cast conformance"));
  writeFileSync(join(out, "conformance.json"), JSON.stringify(rep, null, 1));
}

// ---- H12: behaviour checks vs real bans (VTuber 1B) ----
let behaviourMd = "";
{
  const pending = (why: string) => outcomes.push({ id: "H12 behaviour vs bans", prediction: "rate-flag precision above base rate (risk-ratio CI > 1); recall < 20%", result: why, verdict: "pending" });
  if (!vtuber) pending("not yet run: needs VTuber 1B (one month of chats plus ban_events); then npm run reproduce -- --vtuber <data-dir>/vtuber1b");
  else if (!existsSync(join(vtuber, "behavior.jsonl")) || !existsSync(join(vtuber, "bans.jsonl"))) {
    pending(`no behavior.jsonl / bans.jsonl in ${vtuber}: run node tools/data/convert-vtuber.mjs ${vtuber} first`);
  } else {
    log("behaviour vs bans (VTuber 1B)");
    const msgsV = await readJsonl(join(vtuber, "behavior.jsonl"), toMessage);
    const bansV = await readJsonl(join(vtuber, "bans.jsonl"), toBan);
    const sumFile = join(vtuber, "summary.json");
    const summary = existsSync(sumFile) ? (JSON.parse(readFileSync(sumFile, "utf8")) as { chats: number; deletions: number; chosenVideos: number; seed: number }) : undefined;
    const r = evaluateBehavior(msgsV, bansV);
    behaviourMd = behaviorMarkdown(r, `VTuber 1B (ODC-PDDL), ${summary ? `${summary.chosenVideos} videos sampled with seed ${summary.seed}` : "converted sample"}`, summary && summary.deletions ? { deletions: summary.deletions, chats: summary.chats } : undefined);
    const rr = ratioCI(r.truePositives, r.flaggedPairs, r.bannedPairs - r.truePositives, r.pairs - r.flaggedPairs);
    const recall = wilson(r.truePositives, r.bannedPairs);
    const noFlags = r.flaggedPairs === 0;
    outcomes.push({ id: "H12 behaviour vs bans", prediction: "rate-flag precision above base rate (risk-ratio CI > 1); recall < 20%", result: noFlags ? `no pair was flagged (0 of ${r.pairs.toLocaleString()}), so the risk ratio is undefined; recall ${fmtCI(recall, 1)}` : `risk ratio ${rr.r.toFixed(2)} [${rr.lo.toFixed(2)}, ${rr.hi.toFixed(2)}]; recall ${fmtCI(recall, 1)}`, verdict: !noFlags && rr.lo > 1 && recall.p < 0.2 ? "supported" : "not supported" });
    behaviourMd += rateSweepMarkdown(RATE_SWEEP.map((x) => ({ label: x.label, r: evaluateBehavior(msgsV, bansV, { rules: defaultRules, rate: { ...x.rate, score: 40, cooldownMs: 10_000 } }) })));
  }
}

// ---- H17, H18: VTuber 1B months the preset was not chosen on ----
if (vtuberOos) {
  const months: MonthReport[] = [];
  for (const d of vtuberOos.split(",")) {
    const need = ["behavior.jsonl", "bans.jsonl", "deletions.jsonl", "summary.json"].filter((f) => !existsSync(join(d, f)));
    if (need.length) throw new Error(`${d} lacks ${need.join(", ")}: run node tools/data/convert-vtuber.mjs ${d} first.`);
    log(`H17/H18: ${d}`);
    const summary = JSON.parse(readFileSync(join(d, "summary.json"), "utf8")) as { chatFile: string };
    const dels = await readJsonl(join(d, "deletions.jsonl"), (o) => (typeof o.channelId === "string" ? { channelId: o.channelId, timestamp: typeof o.timestamp === "number" ? o.timestamp : NaN, mod: o.mod === true } : undefined));
    months.push(runMonth(summary.chatFile.replace(/^chats_|\.parquet$/g, ""), await readMonth(join(d, "behavior.jsonl")), await readJsonl(join(d, "bans.jsonl"), toBan), dels));
  }
  for (const v of verdicts(months).rows) outcomes.push(v);
  writeFileSync(join(out, "behavior-vtuber-oos.md"), oosMarkdown(months));
}

const h9ok = safety.every((s) => s.blocks === s.contentBlocks + s.behaviourBlocks && s.deterministic) && safety.filter((s) => s.dataset.startsWith("Sensai")).every((s) => s.cleanBlocked === 0);
outcomes.push({ id: "H9 safety", prediction: "every block names a content rule or a behaviour throttle; 0 normal chat blocked on real data; runs identical", result: safety.map((s) => `${s.dataset}: ${s.blocks} blocks, ${s.blocks - s.contentBlocks - s.behaviourBlocks} unexplained, ${s.deterministic ? "deterministic" : "NON-DETERMINISTIC"}`).join("; "), verdict: h9ok ? "supported" : "not supported" });

md += `\n${safetyMarkdown(safety)}\n## Pre-registered hypotheses: outcomes\n\n| hypothesis | prediction | result | verdict |\n|---|---|---|---|\n${outcomes.map((o) => `| ${o.id} | ${o.prediction} | ${o.result} | **${o.verdict}** |`).join("\n")}\n`;
if (behaviourMd) writeFileSync(join(out, "behavior-vtuber.md"), `# Cast behaviour checks on VTuber 1B (aggregates only)

Generated ${new Date().toISOString()} by \`npm run reproduce -- --vtuber <dir>\`.

${behaviourMd}`);
writeFileSync(join(out, "ablation.md"), md);
if (realMd) writeFileSync(join(out, "real-sensai.md"), realMd + "\n" + md.slice(md.indexOf("## H9")));
process.stdout.write(md + (realMd ? "\n" + realMd : ""));
