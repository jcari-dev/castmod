/**
 * Replay real (or exported) chat logs through the engine. No users needed: grab public chat
 * logs, run them through, read what would have been flagged.
 *
 *   node dist/tools/replay.js <file...> [--config cfg.json] [--diff other.json] [--no-behavior]
 *        [--show 10] [--redact] [--out cast-replay] [--name replay]
 *        [--group-field src] [--bad-labels flagged,deleted] [--channel id] [--ai-price 1]
 *
 * Input formats (auto-detected per line):
 *   JSONL      {"text"|"message"|"content"|"body": "...", "user"|"userId"|"user_id"|"author": "...",
 *               "channel"|"channelId"|"channel_id": "...", "timestamp"|"ts"|"time": ms or ISO,
 *               "label"|"expect": "allow"|"escalate"|"block" or a moderation label (see below),
 *               "src"|"group"|"category": a sub-label used for the per-group split}
 *   Twitch IRC raw lines   @...;user-id=1;tmi-sent-ts=...;mod=0 :nick!nick@nick.tmi.twitch.tv PRIVMSG #chan :text
 *   Plain text             one message per line
 * Parquet: convert first with tools/data/convert-parquet.mjs (hyparquet lives there, not in this repo).
 *
 * Labels. A verdict label (allow/escalate/block) is an expected verdict. Any other label is a
 * moderator's binary call: "flagged", "removed", "deleted", "hidden", "banned", "toxic", "spam",
 * "1", "true" count as bad; "allow", "ok", "clean", "normal", "nonflagged", "0", "false" as good;
 * --bad-labels replaces the bad list. Cast "catches" a bad message when it escalates or blocks it:
 * in a cascade only those ever reach the AI, so that rate bounds the whole system's recall.
 *
 * The report (markdown and HTML) has: verdicts, a confusion table against the
 * labels, per-group and per-script splits with Wilson 95% intervals, an AI cost table with the
 * measured answer-cache hit rate, reasons, and examples per cell. --redact replaces every
 * message text with its length, script and a short hash: use it for anything that leaves your
 * machine, and never write real-data reports into this repo. Output: <out>/replay.md and replay.html
 * (default --out cast-replay). Step-by-step guide: docs/REPLAY.md.
 *
 * --diff runs a second config over the same data and lists every message whose verdict changed:
 * the safe way to tune rules before shipping them.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { CastConfig, ChatMessage, Verdict } from "../src/types.js";
import { cacheHitRate, cascadeCost } from "./costmodel.js";
import { markdownToHtml } from "./mdhtml.js";
import { fmtCI, wilson } from "./stats.js";

export interface ReplayMessage extends ChatMessage {
  /** Expected verdict, when the label is one. */
  label?: Verdict;
  /** Ground truth "a moderator would act on this", when the data has any label. */
  truth?: boolean;
  /** Sub-label for the per-group split (e.g. Sensai's deleted / hidden / nonflagged). */
  group?: string;
}

export interface ParseOptions {
  /** Labels that mean "bad". Default DEFAULT_BAD. */
  badLabels?: ReadonlySet<string>;
  /** JSON field holding the sub-label. Default: src, then group, then category, then the raw label. */
  groupField?: string;
}

const VERDICTS = new Set(["allow", "escalate", "block"]);
export const DEFAULT_BAD: ReadonlySet<string> = new Set(["flagged", "removed", "deleted", "hidden", "banned", "toxic", "spam", "bad", "1", "true", "positive", "offensive"]);
const GOOD = new Set(["allow", "ok", "clean", "normal", "nonflagged", "nonflag", "good", "0", "false", "negative"]);

export function parseLine(line: string, opts: ParseOptions = {}): ReplayMessage | null {
  if (!line.trim()) return null;
  if (line.startsWith("{")) {
    try {
      const o = JSON.parse(line) as Record<string, unknown>;
      const text = o.text ?? o.message ?? o.content ?? o.body;
      if (typeof text !== "string") return null;
      const s = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : undefined);
      const tsRaw = o.timestamp ?? o.ts ?? o.time ?? o.created_at;
      const timestamp = typeof tsRaw === "number" ? (tsRaw < 1e12 ? tsRaw * 1000 : tsRaw) : typeof tsRaw === "string" ? Date.parse(tsRaw) || undefined : undefined;
      const raw = s(o.label ?? o.expect)?.toLowerCase();
      const m: ReplayMessage = {
        text,
        userId: s(o.user ?? o.userId ?? o.user_id ?? o.author ?? o.username),
        channelId: s(o.channel ?? o.channelId ?? o.channel_id ?? o.room),
        messageId: s(o.id ?? o.messageId ?? o.message_id),
        timestamp,
        trusted: o.trusted === true || o.mod === true,
        label: raw && VERDICTS.has(raw) ? (raw as Verdict) : undefined,
      };
      if (raw !== undefined) {
        const bad = opts.badLabels ?? DEFAULT_BAD;
        if (m.label) m.truth = m.label !== "allow";
        else if (bad.has(raw)) m.truth = true;
        else if (opts.badLabels || GOOD.has(raw)) m.truth = false;
      }
      const group = s(opts.groupField ? o[opts.groupField] : (o.src ?? o.group ?? o.category)) ?? (m.label ? undefined : raw);
      if (group !== undefined) m.group = group;
      return m;
    } catch {
      return { text: line };
    }
  }
  // Twitch IRC (with or without tags).
  const irc = /^(?:@(\S+) )?:([^!\s]+)!\S+ PRIVMSG (#\S+) :(.*)$/.exec(line);
  if (irc) {
    const tags = Object.fromEntries((irc[1] ?? "").split(";").map((kv) => kv.split("=") as [string, string]));
    const badges = tags.badges ?? "";
    return {
      text: irc[4],
      userId: tags["user-id"] || irc[2],
      channelId: irc[3],
      messageId: tags.id,
      timestamp: tags["tmi-sent-ts"] ? Number(tags["tmi-sent-ts"]) : undefined,
      trusted: tags.mod === "1" || badges.includes("broadcaster") || badges.includes("vip"),
      newUser: tags["first-msg"] === "1" ? true : undefined,
    };
  }
  return { text: line };
}

/** What readMessages saw, for actionable warnings. */
export interface ReadReport {
  lines: number;
  messages: number;
  /** JSON lines with no text / message / content / body field. */
  noText: number;
  /** Label values that are neither a verdict nor a known moderation label, with counts. */
  unknownLabels: Map<string, number>;
}

export async function readMessages(files: string[], opts: ParseOptions = {}, report?: ReadReport): Promise<ReplayMessage[]> {
  const out: ReplayMessage[] = [];
  for (const f of files) {
    const rl = createInterface({ input: createReadStream(f, "utf8"), crlfDelay: Infinity });
    for await (const line of rl) {
      const m = parseLine(line, opts);
      if (report) {
        if (line.trim()) report.lines++;
        if (!m && line.startsWith("{")) report.noText++;
        if (m && m.truth === undefined && line.startsWith("{") && /"(label|expect)"/.test(line)) {
          try {
            const raw = String((JSON.parse(line) as Record<string, unknown>).label ?? (JSON.parse(line) as Record<string, unknown>).expect);
            report.unknownLabels.set(raw, (report.unknownLabels.get(raw) ?? 0) + 1);
          } catch {
            // not JSON after all: counted as plain text
          }
        }
      }
      if (m) out.push(m);
    }
  }
  if (report) report.messages = out.length;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Script / language split (report-side only; the engine never uses ICU, tools may)

const SCRIPTS: [string, RegExp][] = [
  ["Japanese (kana)", /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ["Hangul", /\p{Script=Hangul}/u],
  ["Han", /\p{Script=Han}/u],
  ["Cyrillic", /\p{Script=Cyrillic}/u],
  ["Arabic", /\p{Script=Arabic}/u],
  ["Thai", /\p{Script=Thai}/u],
  ["Devanagari", /\p{Script=Devanagari}/u],
  ["Greek", /\p{Script=Greek}/u],
  ["Latin", /\p{Script=Latin}/u],
];

/** Coarse script bucket of a message: any kana makes it Japanese, otherwise the first script found in priority order. */
export function scriptOf(text: string): string {
  for (const [name, re] of SCRIPTS) if (re.test(text)) return name;
  if (/\p{Extended_Pictographic}/u.test(text)) return "emoji only";
  if (/\p{L}/u.test(text)) return "other letters";
  return "digits/symbols only";
}

/** What a redacted report shows instead of a message: never the text itself. */
export function redact(text: string): string {
  return `[${[...text].length} chars, ${scriptOf(text)}, #${createHash("sha256").update(text).digest("hex").slice(0, 8)}]`;
}

// ---------------------------------------------------------------------------------------------

interface RunStats {
  verdicts: Record<Verdict, number>;
  reasons: Map<string, number>;
  users: Map<string, number>;
  examples: Map<string, string[]>;
  results: Verdict[];
  escKeys: string[];
  allKeys: string[];
  msPerRun: number;
}

function run(config: CastConfig, msgs: ReplayMessage[], show: number): RunStats {
  const cast = new Cast(config);
  const st: RunStats = { verdicts: { allow: 0, escalate: 0, block: 0 }, reasons: new Map(), users: new Map(), examples: new Map(), results: [], escKeys: [], allKeys: [], msPerRun: 0 };
  // Synthetic timestamps keep behaviour checks meaningful for logs without times (1 msg / 100 ms).
  let fake = Date.UTC(2026, 0, 1);
  const t0 = performance.now();
  for (const m of msgs) {
    const r = cast.check(m.timestamp === undefined ? { ...m, timestamp: (fake += 100) } : m);
    st.results.push(r.verdict);
    st.verdicts[r.verdict]++;
    if (r.verdict === "allow") continue;
    if (m.userId) st.users.set(m.userId, (st.users.get(m.userId) ?? 0) + 1);
    for (const reason of r.reasons) {
      st.reasons.set(reason, (st.reasons.get(reason) ?? 0) + 1);
      const ex = st.examples.get(reason) ?? [];
      if (ex.length < show && !ex.includes(m.text)) ex.push(m.text);
      st.examples.set(reason, ex);
    }
  }
  st.msPerRun = performance.now() - t0;
  // Dedupe keys after timing, so the throughput line measures the engine alone.
  msgs.forEach((m, i) => {
    const key = cast.surface(m.text);
    st.allKeys.push(key);
    if (st.results[i] === "escalate") st.escKeys.push(key);
  });
  return st;
}

export interface ReportOptions {
  show?: number;
  diffConfig?: CastConfig;
  redact?: boolean;
  /** USD per 1,000 messages judged by the AI (illustrative default 1). */
  aiPricePer1k?: number;
  /** Answer-cache entries for the dedupe simulation (Tier0 default 10,000). */
  cacheSize?: number;
}

const pct = (a: number, b: number) => (b ? ((a / b) * 100).toFixed(2) : "0.00") + "%";
const V: Verdict[] = ["allow", "escalate", "block"];

/** Markdown replay report. The 4th argument may be a diff config (old signature) or options. */
export function replayReport(msgs: ReplayMessage[], config: CastConfig, show = 10, diffOrOpts?: CastConfig | ReportOptions): string {
  const o: ReportOptions = diffOrOpts && "rules" in diffOrOpts ? { diffConfig: diffOrOpts as CastConfig } : ((diffOrOpts as ReportOptions | undefined) ?? {});
  show = o.show ?? show;
  const q = (s: string) => "`" + (o.redact ? redact(s) : JSON.stringify(s.length > 160 ? s.slice(0, 160) + "…" : s)) + "`";
  const st = run(config, msgs, show);
  const n = msgs.length;
  const L: string[] = [`# Cast replay`, ``, `${n.toLocaleString()} messages in ${st.msPerRun.toFixed(0)} ms (${Math.round((n / st.msPerRun) * 1000).toLocaleString()} msgs/s, single thread, including behaviour state).${o.redact ? " Message texts are redacted to length, script and hash." : ""}`, ``];
  L.push(`| verdict | count | share [95% CI] |`, `|---|---|---|`);
  for (const v of V) L.push(`| ${v} | ${st.verdicts[v]} | ${fmtCI(wilson(st.verdicts[v], n), 3)} |`);

  // ---- expected-verdict labels (synthetic-style data) ----
  // A file that mixes moderator labels ("flagged") with "allow" is moderator-labelled: its "allow"
  // means "not removed", not "castmod should allow", so the expected-verdict section is skipped.
  const moderatorLabels = msgs.some((m) => m.truth !== undefined && m.label === undefined);
  const labelled = moderatorLabels ? 0 : msgs.filter((m) => m.label !== undefined).length;
  if (labelled) {
    let tp = 0, fp = 0, fn = 0, tn = 0, exact = 0;
    const fps: string[] = [];
    const fns: string[] = [];
    msgs.forEach((m, i) => {
      if (!m.label) return;
      const got = st.results[i];
      const should = m.label !== "allow";
      const did = got !== "allow";
      if (got === m.label) exact++;
      if (should && did) tp++;
      else if (!should && did) (fp++, fps.length < show && fps.push(m.text));
      else if (should && !did) (fn++, fns.length < show && fns.push(m.text));
      else tn++;
    });
    const p = tp / Math.max(1, tp + fp);
    const r = tp / Math.max(1, tp + fn);
    L.push(``, `## Accuracy on ${labelled} labelled messages`, ``, `| metric | value [95% CI] |`, `|---|---|`);
    L.push(`| precision | ${fmtCI(wilson(tp, tp + fp))} |`, `| recall | ${fmtCI(wilson(tp, tp + fn))} |`, `| F1 | ${((2 * p * r) / Math.max(1e-9, p + r) * 100).toFixed(2)}% |`, `| exact verdict | ${fmtCI(wilson(exact, labelled))} |`, `| false positive rate | ${fmtCI(wilson(fp, fp + tn))} |`);
    if (fps.length) L.push(``, `False positives:`, ``, ...fps.map((t) => `- ${q(t)}`));
    if (fns.length) L.push(``, `Misses:`, ``, ...fns.map((t) => `- ${q(t)}`));
  }

  // ---- moderator labels (real data): confusion, groups, scripts ----
  const truthN = msgs.filter((m) => m.truth !== undefined).length;
  if (truthN) {
    const conf = { bad: { allow: 0, escalate: 0, block: 0 }, good: { allow: 0, escalate: 0, block: 0 } };
    const cellEx: Record<string, string[]> = {};
    const groups = new Map<string, { truth: boolean | undefined; n: number; v: Record<Verdict, number> }>();
    const scripts = new Map<string, { bad: number; badFlag: number; good: number; goodFlag: number }>();
    msgs.forEach((m, i) => {
      if (m.truth === undefined) return;
      const got = st.results[i];
      const t = m.truth ? "bad" : "good";
      conf[t][got]++;
      const cell = `${t} -> ${got}`;
      const ex = (cellEx[cell] ??= []);
      if (ex.length < show && !ex.includes(m.text)) ex.push(m.text);
      const gk = m.group ?? t;
      const g = groups.get(gk) ?? { truth: m.truth, n: 0, v: { allow: 0, escalate: 0, block: 0 } };
      g.n++;
      g.v[got]++;
      groups.set(gk, g);
      const sk = scriptOf(m.text);
      const s = scripts.get(sk) ?? { bad: 0, badFlag: 0, good: 0, goodFlag: 0 };
      if (m.truth) (s.bad++, got !== "allow" && s.badFlag++);
      else (s.good++, got !== "allow" && s.goodFlag++);
      scripts.set(sk, s);
    });
    const bad = conf.bad.allow + conf.bad.escalate + conf.bad.block;
    const good = conf.good.allow + conf.good.escalate + conf.good.block;
    const caught = conf.bad.escalate + conf.bad.block;
    const falseFlag = conf.good.escalate + conf.good.block;
    L.push(``, `## Against moderator labels (${truthN.toLocaleString()} labelled: ${bad.toLocaleString()} bad, ${good.toLocaleString()} good)`, ``);
    L.push(`"Caught" = escalated or blocked. In a cascade only caught messages reach the AI, so the caught rate on bad messages is an upper bound on the recall of cast + AI together.`, ``);
    L.push(`| label \\ cast | allow | escalate | block | caught [95% CI] |`, `|---|---|---|---|---|`);
    L.push(`| bad | ${conf.bad.allow} | ${conf.bad.escalate} | ${conf.bad.block} | ${fmtCI(wilson(caught, bad), 3)} |`);
    L.push(`| good | ${conf.good.allow} | ${conf.good.escalate} | ${conf.good.block} | ${fmtCI(wilson(falseFlag, good), 3)} |`);
    L.push(``, `| metric | value [95% CI] |`, `|---|---|`);
    L.push(`| recall of tier 0 (bad caught) | ${fmtCI(wilson(caught, bad), 3)} |`);
    L.push(`| block recall (bad blocked outright) | ${fmtCI(wilson(conf.bad.block, bad), 3)} |`);
    L.push(`| precision of flags (in this sample's class balance) | ${fmtCI(wilson(caught, caught + falseFlag), 2)} |`);
    L.push(`| good messages flagged | ${fmtCI(wilson(falseFlag, good), 3)} |`);
    L.push(`| good messages blocked | ${fmtCI(wilson(conf.good.block, good), 3)} |`);
    L.push(``, `Precision depends on the share of bad messages in the data; a balanced sample (like Sensai's) overstates it relative to live chat, where removals are rare.`);
    L.push(``, `### By group`, ``, `| group | truth | n | allow | escalate | block | caught [95% CI] |`, `|---|---|---|---|---|---|---|`);
    for (const [k, g] of [...groups].sort((a, b) => b[1].n - a[1].n)) L.push(`| ${k} | ${g.truth ? "bad" : "good"} | ${g.n} | ${g.v.allow} | ${g.v.escalate} | ${g.v.block} | ${fmtCI(wilson(g.v.escalate + g.v.block, g.n), 3)} |`);
    L.push(``, `### By script (coarse, from the message's letters)`, ``, `| script | bad n | bad caught [95% CI] | good n | good flagged [95% CI] |`, `|---|---|---|---|---|`);
    for (const [k, s] of [...scripts].sort((a, b) => b[1].bad + b[1].good - a[1].bad - a[1].good)) L.push(`| ${k} | ${s.bad} | ${fmtCI(wilson(s.badFlag, s.bad), 3)} | ${s.good} | ${fmtCI(wilson(s.goodFlag, s.good), 3)} |`);
    L.push(``, `### Examples by cell (up to ${show} each)`);
    for (const cell of ["bad -> block", "bad -> escalate", "good -> block", "good -> escalate", "bad -> allow"]) {
      const ex = cellEx[cell];
      if (ex?.length) L.push(``, `**${cell}**`, ``, ...ex.map((t) => `- ${q(t)}`));
    }
  }

  // ---- cost ----
  const price = o.aiPricePer1k ?? 1;
  const cap = o.cacheSize ?? 10_000;
  const hEsc = cacheHitRate(st.escKeys, cap);
  const hAll = cacheHitRate(st.allKeys, cap);
  const e = st.verdicts.escalate / Math.max(1, n);
  const eGood = (() => {
    let k = 0, m = 0;
    msgs.forEach((x, i) => {
      if (x.truth === false) (m++, st.results[i] === "escalate" && k++);
    });
    return m ? { k, m } : undefined;
  })();
  const rows: [string, number, number, number][] = [
    ["no cache on either side", e, 0, 0],
    ["cache on escalations only", e, hEsc.rate, 0],
    ["cache on both sides (fair)", e, hEsc.rate, hAll.rate],
  ];
  if (eGood) rows.push(["good messages only, no cache", eGood.k / eGood.m, 0, 0]);
  L.push(``, `## AI cost (cascade vs all to AI)`, ``, `Escalation rate e = ${fmtCI(wilson(st.verdicts.escalate, n), 3)}. Answer cache: ${cap.toLocaleString()} entries on castmod's normalized text, replayed in file order: ${pct(hEsc.hits, hEsc.lookups)} of escalations and ${pct(hAll.hits, hAll.lookups)} of all messages would be answered from it. Price $${price} per 1,000 AI judgements (illustrative). Model: tools/costmodel.ts.`, ``);
  L.push(`| scenario | e | all to AI per 1M | cascade per 1M | savings |`, `|---|---|---|---|---|`);
  for (const [label, rate, h, hb] of rows) {
    const c = cascadeCost({ messages: 1_000_000, escalationRate: rate, aiPricePer1k: price, dedupeHitRate: h, baselineDedupeHitRate: hb });
    L.push(`| ${label} | ${(rate * 100).toFixed(3)}% | $${c.costAllAi.toFixed(2)} | $${c.costCascade.toFixed(3)} | ${Number.isFinite(c.savingsX) ? c.savingsX.toFixed(1) + "x" : "inf"} |`);
  }
  if (truthN) L.push(``, `Savings say nothing about quality: compare with the caught rate above.`);

  L.push(``, `## Reasons`, ``, `| reason | flagged messages | examples |`, `|---|---|---|`);
  for (const [k, v] of [...st.reasons].sort((a, b) => b[1] - a[1])) L.push(`| ${k} | ${v} | ${(st.examples.get(k) ?? []).slice(0, 3).map(q).join("<br>")} |`);
  const top = [...st.users].sort((a, b) => b[1] - a[1]).slice(0, show);
  if (top.length) L.push(``, `## Most-flagged users`, ``, ...top.map(([u, c]) => `- ${o.redact ? redact(u) : u}: ${c}`));

  if (o.diffConfig) {
    const other = run(o.diffConfig, msgs, show);
    const changes: string[] = [];
    let changed = 0;
    const moves = new Map<string, number>();
    msgs.forEach((m, i) => {
      if (st.results[i] === other.results[i]) return;
      changed++;
      const k = `${st.results[i]} -> ${other.results[i]}`;
      moves.set(k, (moves.get(k) ?? 0) + 1);
      if (changes.length < show * 5) changes.push(`- ${k}: ${q(m.text)}`);
    });
    L.push(``, `## Diff vs second config`, ``, `${changed} of ${n} verdicts changed (${pct(changed, n)}).`, ``, ...[...moves].map(([k, v]) => `- **${k}**: ${v}`), ``, ...changes);
  }
  return L.join("\n") + "\n";
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}
function loadConfig(file: string | undefined): CastConfig {
  if (!file) return { rules: defaultRules };
  const raw = JSON.parse(readFileSync(file, "utf8")) as CastConfig | CastConfig["rules"];
  // A config without rules (e.g. only { "anomaly": ... }) runs on top of the default rules.
  return Array.isArray(raw) ? { rules: raw } : { ...raw, rules: raw.rules ?? defaultRules };
}

const USAGE = `usage: node dist/tools/replay.js <chat.jsonl | twitch.log | chat.txt ...> [options]

  try it:   node dist/tools/replay.js examples/replay-sample.jsonl
  options:  --out DIR          where to write replay.md and replay.html (default: cast-replay)
            --name NAME        report file name (default: replay)
            --config FILE      rules or a full castmod config (JSON); default: the built-in rules
            --diff FILE        a second config: list every verdict it would change
            --redact           replace message texts with length, script and hash (for sharing)
            --no-behavior      content checks only (use when your log has no user ids or times)
            --bad-labels a,b   label values that mean "removed" (default: flagged, removed, deleted, ...)
            --group-field F    JSON field for the per-group split (default: src, group or category)
            --channel ID       channel id for messages that have none (enables the channel profile)
            --show N           examples per table cell (default 10)
            --ai-price P       USD per 1,000 AI judgements for the cost table (default 1, illustrative)
  how-to:   docs/REPLAY.md`;

function fail(msg: string): never {
  console.error(`replay: ${msg}

${USAGE}`);
  process.exit(1);
}

function num(name: string, def: number, min = 0): number {
  const v = arg(name);
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min) fail(`${name} needs a number >= ${min}, got "${v}"`);
  return n;
}

if (process.argv[1]?.endsWith("replay.js")) {
  const flagsWithValue = new Set(["--config", "--diff", "--show", "--out", "--name", "--group-field", "--bad-labels", "--channel", "--ai-price", "--cache-size"]);
  const known = new Set([...flagsWithValue, "--no-behavior", "--redact", "--html", "--help", "-h"]);
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) (console.log(USAGE), process.exit(0));
  const unknownFlag = argv.find((a) => a.startsWith("-") && !known.has(a));
  if (unknownFlag) fail(`unknown option ${unknownFlag}`);
  const files = argv.filter((a, i, all) => !a.startsWith("--") && !flagsWithValue.has(all[i - 1]));
  if (!files.length) fail("no input file given.");
  for (const f of files) if (!existsSync(f)) fail(`file not found: ${f}`);
  for (const f of [arg("--config"), arg("--diff")]) if (f && !existsSync(f)) fail(`config file not found: ${f}`);
  const noBehavior = argv.includes("--no-behavior");
  const withBehavior = (c: CastConfig): CastConfig => (noBehavior ? { ...c, rate: false, repeat: false } : c);
  const bad = arg("--bad-labels");
  const seen: ReadReport = { lines: 0, messages: 0, noText: 0, unknownLabels: new Map() };
  const msgs = await readMessages(files, { badLabels: bad ? new Set(bad.toLowerCase().split(",")) : undefined, groupField: arg("--group-field") }, seen);
  if (!msgs.length) fail(`no messages found in ${files.join(", ")} (${seen.lines} non-empty lines${seen.noText ? `, ${seen.noText} JSON lines without a "text", "message", "content" or "body" field` : ""}).`);
  if (seen.noText) console.error(`replay: warning: skipped ${seen.noText} JSON lines without a "text", "message", "content" or "body" field.`);
  if (seen.unknownLabels.size) {
    const list = [...seen.unknownLabels].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `"${k}" (${v})`).join(", ");
    console.error(`replay: warning: label values not understood, so those messages count as unlabelled: ${list}. If one of them means "removed", pass --bad-labels with it (this replaces the default list), e.g. --bad-labels ${[...seen.unknownLabels.keys()][0]}`);
  }
  if (!noBehavior && !msgs.some((m) => m.userId)) console.error(`replay: note: no user ids in the input, so rate and repeat checks see one anonymous user. Pass --no-behavior for content checks only.`);
  let config: CastConfig, diffConfig: CastConfig | undefined;
  try {
    config = withBehavior(loadConfig(arg("--config")));
    diffConfig = arg("--diff") ? withBehavior(loadConfig(arg("--diff"))) : undefined;
    new Cast(config);
    if (diffConfig) new Cast(diffConfig);
  } catch (e) {
    fail(`could not load the config: ${(e as Error).message}`);
  }
  const channel = arg("--channel");
  if (channel) for (const m of msgs) m.channelId ??= channel;
  const md = replayReport(msgs, config, 10, {
    show: num("--show", 10),
    diffConfig,
    redact: argv.includes("--redact"),
    aiPricePer1k: num("--ai-price", 1),
    cacheSize: num("--cache-size", 10_000, 1),
  });
  const out = arg("--out") ?? "cast-replay";
  const name = arg("--name") ?? "replay";
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${name}.md`), md);
  writeFileSync(join(out, `${name}.html`), markdownToHtml(md, "Cast replay"));
  process.stdout.write(md);
  console.error(`
replay: wrote ${join(out, `${name}.html`)} and ${name}.md (${msgs.length.toLocaleString()} messages).${argv.includes("--redact") ? "" : " The report contains message texts: pass --redact before sharing it."}`);
}
