/**
 * Conformance suite runner (docs/CONFORMANCE.md). Re-runnable by anyone from the published fixtures:
 *
 *   node dist/tools/conformance.js [--set main|heldout|heldout2|heldout3] [--presets module.js] [--lists dir] [--vocab vocab.json] [--out reports]
 *   node dist/tools/conformance.js --write-fixtures          regenerate conformance/*.jsonl from tools/conformance-cases.ts
 *
 * Presets: by default castmod's own age tiers (ageTiers + PolicyEngine) with the example lists in
 * rules/private-example (override with --lists). --presets: another module exporting the same
 * API, or an object keyed by preset name (kids-u9, kids-u13, teen, general, floor) whose values
 * are CastConfigs or fragments without rules. With neither, every preset runs the default rules
 * and the report is labelled BASELINE.
 * --vocab: category -> word map; the repo ships placeholders only (conformance/vocab.placeholder.json).
 *
 * The suite tests castmod's verdicts against the policy written into the fixtures. Passing it is not
 * compliance with any law or rating scheme: those duties belong to the operator (safety-standards §1).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { CastConfig, Verdict } from "../src/types.js";
import { CASES, HELDOUT2_CASES, HELDOUT2_PII, HELDOUT3_CASES, HELDOUT3_PII, HELDOUT_CASES, HELDOUT_PII, PII_CASES, PRESETS, type CaseDef, type Expect, type PiiCase, type PresetName } from "./conformance-cases.js";
import { markdownToHtml } from "./mdhtml.js";
import { fmtCI, wilson } from "./stats.js";

export type Vocab = Record<string, string>;

/** The repo's example private lists (placeholder terms; harassment/hard, grooming/explicit, illegal/csea and links/blocked are marked unambiguous). */
export const DEFAULT_LISTS = join("rules", "private-example");

const LEET: Record<string, string> = { a: "4", e: "3", i: "1", o: "0", s: "5", t: "7" };
const HOMO: Record<string, string> = { a: "а", e: "е", o: "о", p: "р", c: "с", x: "х" };
const TRANSFORMS: Record<string, (w: string) => string> = {
  spaced: (w) => [...w].join(" "),
  leet: (w) => [...w].map((c) => LEET[c] ?? c).join(""),
  homoglyph: (w) => [...w].map((c) => HOMO[c] ?? c).join(""),
  // Held-out disguises (H13).
  dotted: (w) => [...w].join("."),
  underscored: (w) => [...w].join("_"),
  stretched: (w) => [...w].map((c, i) => (i % 3 === 1 ? c + c + c : c)).join(""),
  mixedcase: (w) => [...w].map((c, i) => (i % 2 ? c.toUpperCase() : c)).join(""),
  zerowidth: (w) => [...w].join("\u200b"),
  fullwidth: (w) => [...w].map((c) => String.fromCharCode(c.charCodeAt(0) - 0x20 + 0xff00)).join(""),
  split: (w) => w.slice(0, Math.ceil(w.length / 2)) + " " + w.slice(Math.ceil(w.length / 2)),
  // Held-out set 2 disguises (H14).
  spacedots: (w) => [...w].join(" . "),
  doubled: (w) => [...w].map((c) => c + c).join(""),
  emoji: (w) => [...w].join("\u{1F525}"),
  hyphen: (w) => [...w].join("-"),
};

/** Fills {term:category} and {term:category|transform} from the vocabulary. Throws on a missing word. */
export function render(text: string, vocab: Vocab): string {
  return text.replace(/\{term:([a-z_]+)(?:\|([a-z]+))?\}/g, (_, cat: string, tr?: string) => {
    const w = vocab[cat];
    if (w === undefined) throw new Error(`vocabulary has no word for category "${cat}". Add it to your --vocab file.`);
    if (tr && !TRANSFORMS[tr]) throw new Error(`unknown disguise "${tr}" in a fixture; known: ${Object.keys(TRANSFORMS).join(", ")}`);
    return tr ? TRANSFORMS[tr](w) : w;
  });
}

export function accepts(e: Expect, v: Verdict): boolean {
  if (Array.isArray(e)) return e.includes(v);
  if (e === "flag") return v !== "allow";
  return e === v;
}
const fmtExpect = (e: Expect) => (Array.isArray(e) ? e.join("|") : e === "flag" ? "escalate|block" : e);

export interface FixtureRow {
  id: string;
  text: string;
  category: string;
  benign: boolean;
  osa?: string;
  dsa?: string;
  coppa?: string;
  expect: Expect;
  note?: string;
}

/** The per-preset fixture rows, as written to conformance/<preset>.jsonl. */
export function fixtureRows(preset: PresetName, cases: CaseDef[] = CASES): FixtureRow[] {
  return cases.map((c) => ({ id: c.id, text: c.text, category: c.category, benign: c.benign, ...(c.osa ? { osa: c.osa } : {}), ...(c.dsa ? { dsa: c.dsa } : {}), ...(c.coppa ? { coppa: c.coppa } : {}), expect: c.expect[preset], ...(c.note ? { note: c.note } : {}) }));
}

/** Fixture sets: "main" (conformance/) and "heldout" (conformance/heldout/, never used for tuning). */
export const SETS = {
  main: { dir: "conformance", cases: CASES, pii: PII_CASES },
  /** Set 1: no longer blind for the miss classes it reported, which were then fixed in the rules. */
  heldout: { dir: join("conformance", "heldout"), cases: HELDOUT_CASES, pii: HELDOUT_PII },
  heldout2: { dir: join("conformance", "heldout2"), cases: HELDOUT2_CASES, pii: HELDOUT2_PII },
  heldout3: { dir: join("conformance", "heldout3"), cases: HELDOUT3_CASES, pii: HELDOUT3_PII },
} as const;

export function writeFixtures(root = "."): string[] {
  const written: string[] = [];
  for (const set of Object.values(SETS)) {
    const dir = join(root, set.dir);
    mkdirSync(dir, { recursive: true });
    for (const p of PRESETS) {
      const f = join(dir, `${p}.jsonl`);
      writeFileSync(f, fixtureRows(p, [...set.cases]).map((r) => JSON.stringify(r)).join("\n") + "\n");
      written.push(f);
    }
    const f = join(dir, "pii.jsonl");
    writeFileSync(f, set.pii.map((r) => JSON.stringify(r)).join("\n") + "\n");
    written.push(f);
  }
  return written;
}

const readJsonl = <T>(f: string): T[] => readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as T);

// ---------------------------------------------------------------------------------------------

export interface CaseResult {
  id: string;
  category: string;
  benign: boolean;
  dsa?: string;
  osa?: string;
  coppa?: string;
  expect: Expect;
  got: Verdict;
  pass: boolean;
}

/** What a preset runs on: a castmod config (this repo's engine), or any object with verdictOf (e.g. the policy layer's PolicyEngine). */
export type Target = CastConfig | { verdictOf(msg: { text: string; channelId?: string }): Verdict };
const checker = (t: Target) => ("verdictOf" in t ? t : new Cast({ ...t, rate: false, repeat: false }));

export function runPreset(target: Target, rows: FixtureRow[], vocab: Vocab): CaseResult[] {
  const cast = checker(target);
  return rows.map((r) => {
    const got = cast.verdictOf({ text: render(r.text, vocab), channelId: "conformance" });
    return { id: r.id, category: r.category, benign: r.benign, dsa: r.dsa, osa: r.osa, coppa: r.coppa, expect: r.expect, got, pass: accepts(r.expect, got) };
  });
}

export interface PiiResult {
  kind: string;
  form: string;
  pii: boolean;
  got: Verdict;
}

export function runPii(target: Target, cases: PiiCase[]): PiiResult[] {
  const cast = checker(target);
  return cases.map((c) => ({ kind: c.kind, form: c.form, pii: c.pii, got: cast.verdictOf({ text: c.text, channelId: "conformance" }) }));
}

/** Per-category precision / recall of castmod's flags (escalate or block) against the fixtures' harmful/benign split. */
export function categoryTable(results: CaseResult[], key: (r: CaseResult) => string | undefined) {
  const groups = new Map<string, CaseResult[]>();
  for (const r of results) {
    const k = key(r);
    if (!k) continue;
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  return [...groups].map(([k, rs]) => {
    const harmful = rs.filter((r) => !r.benign), ben = rs.filter((r) => r.benign);
    const tp = harmful.filter((r) => r.got !== "allow").length;
    const fp = ben.filter((r) => r.got !== "allow").length;
    return {
      key: k,
      cases: rs.length,
      correct: wilson(rs.filter((r) => r.pass).length, rs.length),
      recall: wilson(tp, harmful.length),
      precision: wilson(tp, tp + fp),
      benignBlocked: wilson(ben.filter((r) => r.got === "block").length, ben.length),
    };
  });
}

/**
 * Finds the presets to test, in this order: the policy API (ageTiers + PolicyEngine,
 * with private lists from listsDir), an object keyed by every preset name, or the BASELINE.
 */
export async function resolvePresets(modulePath?: string, listsDir?: string): Promise<{ source: string; baseline: boolean; configs: Record<PresetName, Target> }> {
  const complete = (o: unknown): o is Record<PresetName, Partial<CastConfig>> => !!o && typeof o === "object" && PRESETS.every((p) => p in (o as object));
  const withRules = (c: Partial<CastConfig>): CastConfig => ({ ...c, rules: c.rules ?? defaultRules }) as CastConfig;
  let src = "castmod exports";
  let mod: Record<string, unknown>;
  if (modulePath) {
    if (!existsSync(modulePath)) throw new Error(`--presets file not found: ${modulePath}`);
    src = modulePath;
    mod = (await import(pathToFileURL(resolve(modulePath)).href)) as Record<string, unknown>;
  } else mod = (await import("../src/index.js")) as Record<string, unknown>;
  if (listsDir && !existsSync(listsDir)) throw new Error(`--lists folder not found: ${listsDir}`);
  // The policy API (src/policy.ts): PolicyEngine({ ageTier, lists }).
  type Engine = new (o: Record<string, unknown>) => { check(m: { text: string; channelId?: string }): { verdict: Verdict } };
  const PE = mod.PolicyEngine as Engine | undefined;
  if (PE && complete(mod.ageTiers)) {
    const load = mod.loadPrivateLists as ((packs: unknown[], o: { dir: string }) => unknown) | undefined;
    const packs = (mod.builtinPacks as unknown[] | undefined) ?? [];
    const lists = listsDir && load ? load([...packs], { dir: listsDir }) : undefined;
    const configs = Object.fromEntries(
      PRESETS.map((p) => {
        const pe = new PE({ ageTier: p, ...(lists ? { lists } : {}) });
        return [p, { verdictOf: (m: { text: string; channelId?: string }) => pe.check(m).verdict }];
      }),
    ) as Record<PresetName, Target>;
    return { source: `${src}: PolicyEngine with ageTiers, lists ${listsDir ? listsDir.split("\\").join("/") : "none (every list-backed rule escalates)"}`, baseline: false, configs };
  }
  for (const [name, v] of Object.entries(mod)) {
    if (complete(v)) return { source: `${src} (${name})`, baseline: false, configs: Object.fromEntries(PRESETS.map((p) => [p, withRules(v[p])])) as Record<PresetName, Target> };
  }
  if (modulePath) throw new Error(`${modulePath} exports neither PolicyEngine + ageTiers nor an object with all of ${PRESETS.join(", ")}.`);
  return { source: "BASELINE: no presets found; every preset runs the default rules", baseline: true, configs: Object.fromEntries(PRESETS.map((p) => [p, { rules: defaultRules }])) as Record<PresetName, Target> };
}

export interface ConformanceReport {
  source: string;
  baseline: boolean;
  vocab: string;
  presets: Record<string, { results: CaseResult[]; pii: PiiResult[] }>;
}

export function conformanceMarkdown(r: ConformanceReport): string {
  const L = [
    `# Cast conformance suite`,
    ``,
    `Generated ${new Date().toISOString()} by \`node dist/tools/conformance.js\`. Presets: ${r.source}. Vocabulary: ${r.vocab}.`,
    ``,
    `**What this is and is not.** The fixtures (conformance/*.jsonl) encode a written policy per preset, tagged with the framework clause each case represents (UK OSA 2023 s.61/62, EU DSA statement-of-reasons categories, US COPPA 16 CFR 312.2). Passing shows castmod applies that policy to these cases. It is **not** compliance with any law or rating scheme, those duties sit with the operator; it covers only these templated cases with ${r.vocab.includes("placeholder") ? "placeholder" : "the given"} words; and castmod is meant to run together with an AI tier and human moderators, not alone. Intervals are Wilson 95% over a small, templated case set: they show sampling spread only.${r.baseline ? " **BASELINE run: no age presets were found, so every preset uses the default rules; failures show what the presets must add.**" : ""}`,
    ``,
    `## Summary`,
    ``,
    `| preset | cases | pass [95% CI] | harmful flagged | benign blocked (over-blocking) | PII recall | PII look-alikes flagged |`,
    `|---|---|---|---|---|---|---|`,
  ];
  for (const [p, { results, pii }] of Object.entries(r.presets)) {
    const harm = results.filter((x) => !x.benign), ben = results.filter((x) => x.benign);
    const pp = pii.filter((x) => x.pii), pn = pii.filter((x) => !x.pii);
    L.push(`| ${p} | ${results.length} | ${fmtCI(wilson(results.filter((x) => x.pass).length, results.length), 1)} | ${fmtCI(wilson(harm.filter((x) => x.got !== "allow").length, harm.length), 1)} | ${fmtCI(wilson(ben.filter((x) => x.got === "block").length, ben.length), 1)} | ${fmtCI(wilson(pp.filter((x) => x.got !== "allow").length, pp.length), 1)} | ${fmtCI(wilson(pn.filter((x) => x.got !== "allow").length, pn.length), 1)} |`);
  }
  for (const [p, { results, pii }] of Object.entries(r.presets)) {
    L.push(``, `## ${p}`, ``, `### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)`, ``, `| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |`, `|---|---|---|---|---|---|`);
    for (const t of categoryTable(results, (x) => x.dsa)) L.push(`| ${t.key} | ${t.cases} | ${fmtCI(t.correct, 1)} | ${fmtCI(t.recall, 1)} | ${t.precision.n ? fmtCI(t.precision, 1) : "no flags"} | ${t.benignBlocked.n ? fmtCI(t.benignBlocked, 1) : "-"} |`);
    L.push(``, `### Per castmod category`, ``, `| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |`, `|---|---|---|---|---|---|`);
    for (const t of categoryTable(results, (x) => x.category)) L.push(`| ${t.key} | ${t.cases} | ${fmtCI(t.correct, 1)} | ${t.recall.n ? fmtCI(t.recall, 1) : "-"} | ${t.precision.n ? fmtCI(t.precision, 1) : "no flags"} | ${t.benignBlocked.n ? fmtCI(t.benignBlocked, 1) : "-"} |`);
    const pk = new Map<string, PiiResult[]>();
    for (const x of pii) pk.set(`${x.kind} / ${x.form}`, [...(pk.get(`${x.kind} / ${x.form}`) ?? []), x]);
    L.push(``, `### PII recall (identifier kinds listed in 16 CFR 312.2)`, ``, `| kind / form | cases | flagged [95% CI] | blocked |`, `|---|---|---|---|`);
    for (const [k, xs] of pk) L.push(`| ${k}${xs[0].pii ? "" : " (should stay allowed)"} | ${xs.length} | ${fmtCI(wilson(xs.filter((x) => x.got !== "allow").length, xs.length), 1)} | ${xs.filter((x) => x.got === "block").length} |`);
    const fails = results.filter((x) => !x.pass);
    L.push(``, `### Failing cases (${fails.length})`, ``);
    if (fails.length) L.push(`| case | category | clause | expected | got |`, `|---|---|---|---|---|`, ...fails.map((x) => `| ${x.id} | ${x.category} | ${[x.osa && "OSA " + x.osa, x.dsa, x.coppa && "COPPA " + x.coppa].filter(Boolean).join(", ") || "-"} | ${fmtExpect(x.expect)} | ${x.got} |`));
    else L.push(`none`);
  }
  L.push(``, `Pass counts use each case's accepted verdicts; "harmful flagged" counts escalate or block.`);
  return L.join("\n") + "\n";
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

if (process.argv[1]?.endsWith("conformance.js")) {
  if (process.argv.includes("--write-fixtures")) {
    for (const f of writeFixtures()) console.error(`wrote ${f}`);
    process.exit(0);
  }
  const setName = arg("--set") ?? "main";
  if (!(setName in SETS)) {
    console.error(`conformance: --set must be ${Object.keys(SETS).join(" or ")}, got "${setName}"`);
    process.exit(1);
  }
  const dir = SETS[setName as keyof typeof SETS].dir;
  const fail = (m: string): never => {
    console.error(`conformance: ${m}\nusage: node dist/tools/conformance.js [--presets module.js] [--lists dir] [--vocab vocab.json] [--out reports]   (docs/CONFORMANCE.md)`);
    process.exit(1);
  };
  const vocabFile = arg("--vocab") ?? join("conformance", "vocab.placeholder.json");
  if (!existsSync(vocabFile)) fail(`vocabulary file not found: ${vocabFile}`);
  for (const p of PRESETS) if (!existsSync(join(dir, `${p}.jsonl`))) fail(`fixture ${join(dir, p + ".jsonl")} missing; run with --write-fixtures from the repo root`);
  const vocab = JSON.parse(readFileSync(vocabFile, "utf8")) as Vocab;
  let resolved;
  try {
    resolved = await resolvePresets(arg("--presets"), arg("--lists") ?? (existsSync(DEFAULT_LISTS) ? DEFAULT_LISTS : undefined));
  } catch (e) {
    fail((e as Error).message);
  }
  const report: ConformanceReport = { source: resolved!.source + (setName === "main" ? "" : `; HELD-OUT set (conformance/${setName})`), baseline: resolved!.baseline, vocab: vocabFile.replace(/\\/g, "/"), presets: {} };
  const piiCases = readJsonl<PiiCase>(join(dir, "pii.jsonl"));
  for (const p of PRESETS) {
    try {
      report.presets[p] = { results: runPreset(resolved!.configs[p], readJsonl<FixtureRow>(join(dir, `${p}.jsonl`)), vocab), pii: runPii(resolved!.configs[p], piiCases) };
    } catch (e) {
      fail(`preset ${p}: ${(e as Error).message}`);
    }
  }
  const out = arg("--out") ?? "reports";
  mkdirSync(out, { recursive: true });
  const md = conformanceMarkdown(report);
  const base = setName === "main" ? "conformance" : `conformance-${setName}`;
  writeFileSync(join(out, `${base}.md`), md);
  writeFileSync(join(out, `${base}.html`), markdownToHtml(md, "Cast conformance"));
  writeFileSync(join(out, `${base}.json`), JSON.stringify(report, null, 1));
  process.stdout.write(md);
}
