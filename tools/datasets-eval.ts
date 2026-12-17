/**
 * H19 (docs/PREREGISTRATION.md addendum 8): castmod's default rules on five public datasets, kept
 * outside the repo (see reports/data-candidates.md for sources and licences):
 *
 *   node dist/tools/datasets-eval.js --dir <data-dir> [--out reports]
 *
 * <data-dir> holds discord-scam/, telegram-spam/, mhatecheck/<language>.csv, turkish-offensive/
 * and dota2-chat/ as downloaded. A missing folder is skipped and reported. Writes
 * <out>/datasets.md and .json: counts and rule ids only, never message text.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { CastConfig, ChatMessage, Verdict } from "../src/types.js";
import { parseCsv, runHatecheck } from "./hatecheck.js";
import { fmtCI, wilson } from "./stats.js";

export interface ClassCounts {
  n: number;
  verdicts: Record<Verdict, number>;
  /** Rule or signal id -> messages it contributed to (flagged messages only). */
  rules: Record<string, number>;
}

const empty = (): ClassCounts => ({ n: 0, verdicts: { allow: 0, escalate: 0, block: 0 }, rules: {} });

/** Each message alone: no user, no channel, so only content rules can fire. */
export function runLabelled(rows: { text: string; positive: boolean }[], config: CastConfig = { rules: defaultRules }): { pos: ClassCounts; neg: ClassCounts } {
  const cast = new Cast({ ...config, rate: false, repeat: false });
  const out = { pos: empty(), neg: empty() };
  for (const r of rows) {
    const c = r.positive ? out.pos : out.neg;
    const res = cast.check({ text: r.text });
    c.n++;
    c.verdicts[res.verdict]++;
    if (res.verdict !== "allow") for (const id of res.reasons) c.rules[id] = (c.rules[id] ?? 0) + 1;
  }
  return out;
}

export interface ChatCounts extends ClassCounts {
  users: number;
  channels: number;
  /** Users with at least one blocked or escalated message, by signal family. */
  usersFlagged: number;
}

/**
 * A chat log with users and times. Dota 2 chat: user = (match, slot), channel = match, and match
 * times (seconds from the horn) are laid end to end so time never runs backwards.
 */
export function runChat(msgs: ChatMessage[], config: CastConfig = { rules: defaultRules }): ChatCounts {
  const cast = new Cast(config);
  const c: ChatCounts = { ...empty(), users: 0, channels: 0, usersFlagged: 0 };
  const users = new Set<string>(), channels = new Set<string>(), flagged = new Set<string>();
  for (const m of msgs) {
    const res = cast.check(m);
    c.n++;
    c.verdicts[res.verdict]++;
    users.add(m.userId!);
    channels.add(m.channelId!);
    if (res.verdict !== "allow") {
      flagged.add(m.userId!);
      for (const id of res.reasons) c.rules[id] = (c.rules[id] ?? 0) + 1;
    }
  }
  return { ...c, users: users.size, channels: channels.size, usersFlagged: flagged.size };
}

export function dotaMessages(rows: Record<string, string>[]): ChatMessage[] {
  const matches = [...new Set(rows.map((r) => r.match_id))].sort((a, b) => Number(a) - Number(b));
  const idx = new Map(matches.map((m, i) => [m, i]));
  return rows
    .filter((r) => r.match_id && r.slot !== "" && Number.isFinite(Number(r.time)))
    .map((r) => ({ text: r.key ?? "", userId: `${r.match_id}:${r.slot}`, channelId: r.match_id, timestamp: idx.get(r.match_id)! * 1e8 + (Number(r.time) + 3600) * 1000 }))
    .sort((a, b) => a.timestamp - b.timestamp);
}

const flag = (c: ClassCounts) => c.verdicts.escalate + c.verdicts.block;
const topRules = (c: ClassCounts, k = 4) => Object.entries(c.rules).sort((a, b) => b[1] - a[1]).slice(0, k).map(([id, n]) => `${id} (${n})`).join(", ") || "-";

export interface LabelledReport {
  name: string;
  licence: string;
  positive: string;
  pos: ClassCounts;
  neg: ClassCounts;
}

export interface DatasetsReport {
  labelled: LabelledReport[];
  hatecheck: { language: string; hateful: ClassCounts; non: ClassCounts }[];
  dota?: ChatCounts;
  skipped: string[];
}

export interface H19Verdict {
  id: string;
  prediction: string;
  result: string;
  verdict: "supported" | "not supported" | "not testable";
}

export function h19Verdicts(r: DatasetsReport): H19Verdict[] {
  const v: H19Verdict[] = [];
  const get = (n: string) => r.labelled.find((x) => x.name === n);
  const d = get("Discord scams");
  if (d) {
    const rec = wilson(flag(d.pos), d.pos.n), fp = wilson(flag(d.neg), d.neg.n);
    v.push({ id: "H19a Discord scams", prediction: ">= 20% of scams flagged; <= 2% of non-scam flagged", result: `scams flagged ${fmtCI(rec, 1)}; non-scam flagged ${fmtCI(fp, 1)}`, verdict: rec.p >= 0.2 && fp.p <= 0.02 ? "supported" : "not supported" });
  } else v.push({ id: "H19a Discord scams", prediction: ">= 20% of scams flagged; <= 2% of non-scam flagged", result: "data missing", verdict: "not testable" });
  const t = get("Telegram spam");
  if (t) {
    const rec = wilson(flag(t.pos), t.pos.n), fp = wilson(flag(t.neg), t.neg.n);
    v.push({ id: "H19b Telegram spam", prediction: "spam recall < 20%; <= 2% of ham flagged", result: `spam flagged ${fmtCI(rec, 1)}; ham flagged ${fmtCI(fp, 1)}`, verdict: rec.p < 0.2 && fp.p <= 0.02 ? "supported" : "not supported" });
  } else v.push({ id: "H19b Telegram spam", prediction: "spam recall < 20%; <= 2% of ham flagged", result: "data missing", verdict: "not testable" });
  if (r.hatecheck.length) {
    const worst = r.hatecheck.map((h) => ({ l: h.language, w: wilson(h.non.verdicts.block, h.non.n) })).sort((a, b) => b.w.p - a.w.p)[0];
    v.push({ id: "H19c Multilingual HateCheck", prediction: "<= 1% of non-hateful cases blocked, in every language", result: `highest: ${worst.l} ${fmtCI(worst.w, 2)}`, verdict: r.hatecheck.every((h) => h.non.verdicts.block / Math.max(1, h.non.n) <= 0.01) ? "supported" : "not supported" });
  } else v.push({ id: "H19c Multilingual HateCheck", prediction: "<= 1% of non-hateful cases blocked, in every language", result: "data missing", verdict: "not testable" });
  const tr = get("Turkish offensive posts");
  if (tr) {
    const b = wilson(tr.neg.verdicts.block, tr.neg.n);
    v.push({ id: "H19d Turkish", prediction: "<= 1% of non-offensive posts blocked", result: `blocked ${fmtCI(b, 2)}`, verdict: b.p <= 0.01 ? "supported" : "not supported" });
  } else v.push({ id: "H19d Turkish", prediction: "<= 1% of non-offensive posts blocked", result: "data missing", verdict: "not testable" });
  if (r.dota) {
    const b = wilson(r.dota.verdicts.block, r.dota.n);
    v.push({ id: "H19e Dota 2 chat", prediction: "< 0.5% of messages blocked", result: `blocked ${fmtCI(b, 3)}`, verdict: b.p < 0.005 ? "supported" : "not supported" });
  } else v.push({ id: "H19e Dota 2 chat", prediction: "< 0.5% of messages blocked", result: "data missing", verdict: "not testable" });
  return v;
}

export function datasetsMarkdown(r: DatasetsReport): string {
  const L = [`# Cast on five public datasets (H19; aggregates only)`, ``, `Generated ${new Date().toISOString()} by \`node dist/tools/datasets-eval.js\`. Pre-registered in docs/PREREGISTRATION.md, addendum 8. Default rules, with the shipped placeholder word lists. Message text is never shown; rule ids are.`, ``];
  L.push(`## Labelled sets (each message alone: content rules only)`, ``, `| dataset | licence | class | messages | allow | escalate | block | flagged [95% CI] | rules that fired most |`, `|---|---|---|---|---|---|---|---|---|`);
  for (const x of r.labelled)
    for (const [cls, c] of [[x.positive, x.pos], [`not ${x.positive}`, x.neg]] as const)
      L.push(`| ${x.name} | ${x.licence} | ${cls} | ${c.n.toLocaleString()} | ${c.verdicts.allow.toLocaleString()} | ${c.verdicts.escalate} | ${c.verdicts.block} | ${fmtCI(wilson(flag(c), c.n), 1)} | ${topRules(c)} |`);
  if (r.hatecheck.length) {
    L.push(``, `## Multilingual HateCheck (Röttger et al. 2022, CC BY 4.0)`, ``, `| language | hateful cases | hateful flagged | non-hateful cases | non-hateful blocked [95% CI] | non-hateful escalated | rules on non-hateful |`, `|---|---|---|---|---|---|---|`);
    for (const h of r.hatecheck) L.push(`| ${h.language} | ${h.hateful.n.toLocaleString()} | ${fmtCI(wilson(flag(h.hateful), h.hateful.n), 1)} | ${h.non.n.toLocaleString()} | ${fmtCI(wilson(h.non.verdicts.block, h.non.n), 2)} | ${h.non.verdicts.escalate} | ${topRules(h.non)} |`);
  }
  if (r.dota) {
    const d = r.dota;
    L.push(``, `## Dota 2 match chat (OpenDota via Kaggle, CC BY-SA 4.0): rate, repeat, raid and content together`, ``, `| matches | players who chatted | messages | escalated | blocked [95% CI] | players with any flag | signals that fired most |`, `|---|---|---|---|---|---|---|`);
    L.push(`| ${d.channels.toLocaleString()} | ${d.users.toLocaleString()} | ${d.n.toLocaleString()} | ${d.verdicts.escalate.toLocaleString()} | ${fmtCI(wilson(d.verdicts.block, d.n), 3)} | ${fmtCI(wilson(d.usersFlagged, d.users), 2)} | ${topRules(d, 6)} |`);
  }
  L.push(``, `## Pre-registered outcomes`, ``, `| hypothesis | prediction | result | verdict |`, `|---|---|---|---|`, ...h19Verdicts(r).map((v) => `| ${v.id} | ${v.prediction} | ${v.result} | **${v.verdict}** |`));
  if (r.skipped.length) L.push(``, `Skipped (folder missing): ${r.skipped.join(", ")}.`);
  L.push(``, `## What these numbers do not cover`, ``, `- Recall on abuse measures the shipped placeholder lists, not an operator's real lists. Escalations are meant for an AI tier or a person; they are not errors in themselves.`, `- Dota 2 chat has no labels: blocks and flags there are counts, not error rates. Players type many short lines in bursts, which is what a rate check sees.`, `- The Discord set replaces links with placeholders, so castmod's link rules could not fire on it.`, `- Turkish and the Twitter-derived text are not live chat.`);
  return L.join("\n") + "\n";
}

const SETS = [
  { name: "Discord scams", dir: "discord-scam", file: "discord-phishing-scam-detection.csv", licence: "MIT", text: "msg_content", label: "label", positive: "scam", isPos: (v: string) => v === "1" },
  { name: "Telegram spam", dir: "telegram-spam", file: "dataset.csv", licence: "CC0", text: "text", label: "text_type", positive: "spam", isPos: (v: string) => v === "spam" },
  { name: "Turkish offensive posts", dir: "turkish-offensive", file: "test.csv", licence: "CC BY-SA 4.0", text: "text", label: "label", positive: "offensive", isPos: (v: string) => v === "1" },
];

export function runAll(dir: string): DatasetsReport {
  const rep: DatasetsReport = { labelled: [], hatecheck: [], skipped: [] };
  for (const s of SETS) {
    const f = join(dir, s.dir, s.file);
    if (!existsSync(f)) {
      rep.skipped.push(s.dir);
      continue;
    }
    const rows = parseCsv(readFileSync(f, "utf8"));
    if (!(s.text in (rows[0] ?? {})) || !(s.label in (rows[0] ?? {}))) throw new Error(`${f} lacks column ${s.text} or ${s.label}; columns are ${Object.keys(rows[0] ?? {}).join(", ")}.`);
    const res = runLabelled(rows.map((r) => ({ text: r[s.text], positive: s.isPos(r[s.label]) })));
    rep.labelled.push({ name: s.name, licence: s.licence, positive: s.positive, ...res });
  }
  const mh = join(dir, "mhatecheck");
  if (existsSync(mh)) {
    for (const f of readdirSync(mh).filter((x) => x.endsWith(".csv")).sort()) {
      const rows = parseCsv(readFileSync(join(mh, f), "utf8"));
      const res = runLabelled(rows.map((r) => ({ text: r.test_case, positive: r.label_gold === "hateful" })));
      runHatecheck(rows); // validates the columns
      rep.hatecheck.push({ language: f.replace(/\.csv$/, ""), hateful: res.pos, non: res.neg });
    }
  } else rep.skipped.push("mhatecheck");
  const dota = join(dir, "dota2-chat", "chat.csv");
  if (existsSync(dota)) rep.dota = runChat(dotaMessages(parseCsv(readFileSync(dota, "utf8"))));
  else rep.skipped.push("dota2-chat");
  return rep;
}

if (process.argv[1] && basename(process.argv[1]) === "datasets-eval.js") {
  const a = (k: string) => {
    const i = process.argv.indexOf(k);
    return i === -1 ? undefined : process.argv[i + 1];
  };
  const dir = a("--dir"), out = a("--out") ?? "reports";
  if (!dir || !existsSync(dir)) {
    console.error(`datasets-eval: data folder not found: ${dir ?? "(none given)"}\nusage: node dist/tools/datasets-eval.js --dir <data-dir> [--out reports]   (sources: reports/data-candidates.md)`);
    process.exit(1);
  }
  const rep = runAll(dir);
  mkdirSync(out, { recursive: true });
  const md = datasetsMarkdown(rep);
  writeFileSync(join(out, "datasets.md"), md);
  writeFileSync(join(out, "datasets.json"), JSON.stringify({ ...rep, outcomes: h19Verdicts(rep) }, null, 1));
  process.stdout.write(md);
}
