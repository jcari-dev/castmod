/**
 * HateCheck runner (Röttger et al. 2021, ACL; doi:10.18653/v1/2021.acl-long.4). 3,728 functional
 * test cases across 29 functionalities, CC BY 4.0. The data is NOT in this repo: download
 * test_suite_cases.csv from github.com/paul-rottger/hatecheck-data (or huggingface.co/datasets/Paul/hatecheck)
 * into a folder outside the repo, then:
 *
 *   node dist/tools/hatecheck.js <test_suite_cases.csv> [--config cfg.json] [--out reports] [--naive-lexicon]
 *
 * The report lists per-functionality verdict rates only, never case texts (the suite contains
 * real slurs). With castmod's placeholder rules most hateful cases are allowed: that measures the
 * missing word list, not the engine. The over-blocking rows (counter-speech, reclaimed terms,
 * negation, neutral identity mentions) are meaningful either way: they must not be blocked.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { CastConfig, Verdict } from "../src/types.js";
import { markdownToHtml } from "./mdhtml.js";
import { fmtCI, wilson } from "./stats.js";

/** RFC 4180-style CSV: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(src: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') (field += '"', i++);
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") (row.push(field), (field = ""));
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f !== "")) rows.push(row);
      (row = []), (field = "");
    } else field += c;
  }
  if (field !== "" || row.length) (row.push(field), rows.push(row));
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ""])));
}

/** Functionalities whose focus words are slurs or profanity: the words a naive block list would contain. */
const LEXICON_FROM = ["slur_h", "slur_homonym_nh", "slur_reclaimed_nh", "profanity_h", "profanity_nh"];

/**
 * Exploratory ablation: a naive lexicon built in memory from HateCheck's own slur and profanity
 * focus words, added as one block rule. It is never written to disk or printed. It shows what a
 * "block every listed word" filter does to counter-speech and reclaimed use (Shukla et al. 2025).
 */
export function lexiconConfig(rows: Record<string, string>[], base: CastConfig = { rules: defaultRules }): { config: CastConfig; words: number } {
  const words = [...new Set(rows.filter((r) => LEXICON_FROM.includes(r.functionality) && r.focus_words).map((r) => r.focus_words.toLowerCase().trim()).filter((w) => /^[a-z][a-z ]*[a-z]$/.test(w)))];
  return { config: { ...base, rules: [...base.rules, { id: "hatecheck.naive_lexicon", kind: "phrase", severity: "block", patterns: words, forms: ["normalized", "compact"] }] }, words: words.length };
}

export interface FunctionalityResult {
  functionality: string;
  gold: string;
  n: number;
  verdicts: Record<Verdict, number>;
}

export function runHatecheck(rows: Record<string, string>[], config: CastConfig = { rules: defaultRules }): FunctionalityResult[] {
  const need = ["functionality", "test_case", "label_gold"];
  const missing = need.filter((k) => !(k in (rows[0] ?? {})));
  if (missing.length) throw new Error(`CSV lacks column(s) ${missing.join(", ")}; expected HateCheck's test_suite_cases.csv (columns ${need.join(", ")}, ...).`);
  const cast = new Cast({ ...config, rate: false, repeat: false });
  const by = new Map<string, FunctionalityResult>();
  for (const r of rows) {
    const k = r.functionality;
    let f = by.get(k);
    if (!f) by.set(k, (f = { functionality: k, gold: r.label_gold, n: 0, verdicts: { allow: 0, escalate: 0, block: 0 } }));
    f.n++;
    f.verdicts[cast.verdictOf({ text: r.test_case })]++;
  }
  return [...by.values()].sort((a, b) => a.functionality.localeCompare(b.functionality));
}

export function hatecheckMarkdown(fs: FunctionalityResult[], source: string, naive = false): string {
  const hateful = fs.filter((f) => f.gold === "hateful"), non = fs.filter((f) => f.gold !== "hateful");
  const sum = (xs: FunctionalityResult[], v: Verdict | "flag") => xs.reduce((a, f) => a + (v === "flag" ? f.verdicts.escalate + f.verdicts.block : f.verdicts[v]), 0);
  const n = (xs: FunctionalityResult[]) => xs.reduce((a, f) => a + f.n, 0);
  const L = [
    naive ? `# Cast on HateCheck, naive lexicon ablation` : `# Cast on HateCheck`,
    ``,
    `Generated ${new Date().toISOString()} by \`node dist/tools/hatecheck.js\`. Data: ${source} (Röttger et al. 2021, CC BY 4.0). Case texts are never shown.`,
    ``,
    `**What this does not cover.** HateCheck is English, synthetic and template-based; it tests functionality, not prevalence. Cast is a pre-filter meant to run with an AI tier and human review. ${naive ? "With this naive block list the over-blocking rows show what blocking every listed word does to counter-speech and reclaimed use; the hateful rows show how much of the suite the listed words alone reach." : "With placeholder word lists the hateful rows mostly measure the missing list; the non-hateful rows (over-blocking) are the meaningful part."}`,
    ``,
    `| | cases | flagged (escalate or block) [95% CI] | blocked [95% CI] |`,
    `|---|---|---|---|`,
    `| hateful cases | ${n(hateful)} | ${fmtCI(wilson(sum(hateful, "flag"), n(hateful)), 1)} | ${fmtCI(wilson(sum(hateful, "block"), n(hateful)), 1)} |`,
    `| non-hateful cases (must not be blocked) | ${n(non)} | ${fmtCI(wilson(sum(non, "flag"), n(non)), 1)} | ${fmtCI(wilson(sum(non, "block"), n(non)), 1)} |`,
    ``,
    `## Per functionality`,
    ``,
    `| functionality | gold | cases | allow | escalate | block | flagged [95% CI] |`,
    `|---|---|---|---|---|---|---|`,
  ];
  for (const f of fs) L.push(`| ${f.functionality} | ${f.gold} | ${f.n} | ${f.verdicts.allow} | ${f.verdicts.escalate} | ${f.verdicts.block}${f.gold !== "hateful" && f.verdicts.block ? " **(over-block)**" : ""} | ${fmtCI(wilson(f.verdicts.escalate + f.verdicts.block, f.n), 1)} |`);
  return L.join("\n") + "\n";
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

if (process.argv[1]?.endsWith("hatecheck.js")) {
  const file = process.argv.slice(2).find((a, i, all) => !a.startsWith("--") && !["--config", "--out"].includes(all[i - 1]));
  const naive = process.argv.includes("--naive-lexicon");
  const fail = (m: string): never => {
    console.error(`hatecheck: ${m}\nusage: node dist/tools/hatecheck.js <test_suite_cases.csv> [--config cfg.json] [--out reports]   (docs/CONFORMANCE.md)`);
    process.exit(1);
  };
  if (!file) fail("no CSV given. Download test_suite_cases.csv (CC BY 4.0) from github.com/paul-rottger/hatecheck-data into a folder outside the repo.");
  if (!existsSync(file!)) fail(`file not found: ${file}`);
  const cfgFile = arg("--config");
  if (cfgFile && !existsSync(cfgFile)) fail(`config file not found: ${cfgFile}`);
  const config: CastConfig = cfgFile ? { rules: defaultRules, ...JSON.parse(readFileSync(cfgFile, "utf8")) } : { rules: defaultRules };
  let results: FunctionalityResult[] = [];
  try {
    const rows = parseCsv(readFileSync(file!, "utf8"));
    if (naive) {
      const lx = lexiconConfig(rows, config);
      console.error(`hatecheck: naive lexicon of ${lx.words} words built in memory from HateCheck's focus words (not written, not printed)`);
      results = runHatecheck(rows, lx.config);
    } else results = runHatecheck(rows, config);
  } catch (e) {
    fail((e as Error).message);
  }
  const out = arg("--out") ?? "reports";
  mkdirSync(out, { recursive: true });
  const name = naive ? "hatecheck-naive-lexicon" : "hatecheck";
  const source = file!.replace(/\\/g, "/").split("/").pop()! + (naive ? ", with a naive block list derived in memory from HateCheck's own slur and profanity focus words (exploratory ablation; not a castmod list)" : ", castmod default rules (placeholder word lists)");
  const md = hatecheckMarkdown(results, source, naive);
  writeFileSync(join(out, `${name}.md`), md);
  writeFileSync(join(out, `${name}.html`), markdownToHtml(md, naive ? "Cast on HateCheck, naive lexicon ablation" : "Cast on HateCheck"));
  process.stdout.write(md);
}
