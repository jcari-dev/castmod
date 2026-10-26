/**
 * Replay real (or exported) chat logs through the engine. No users needed: grab public chat
 * logs, run them through, read what would have been flagged.
 *
 *   node dist/tools/replay.js <file...> [--config cfg.json] [--diff other.json] [--no-behavior] [--show 20] [--out reports]
 *
 * Input formats (auto-detected per line):
 *   JSONL      {"text"|"message"|"content": "...", "user"|"userId"|"user_id"|"author": "...",
 *               "channel"|"channelId"|"channel_id": "...", "timestamp"|"ts"|"time": ms or ISO,
 *               "label"|"expect": "allow"|"escalate"|"block"}      (label optional -> accuracy metrics)
 *   Twitch IRC raw lines   @...;user-id=1;tmi-sent-ts=...;mod=0 :nick!nick@nick.tmi.twitch.tv PRIVMSG #chan :text
 *   Plain text             one message per line
 *
 * --diff runs a second config over the same data and lists every message whose verdict changed:
 * the safe way to tune rules before shipping them.
 */
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { CastConfig, ChatMessage, Verdict } from "../src/types.js";

export interface ReplayMessage extends ChatMessage {
  label?: Verdict;
}

const VERDICTS = new Set(["allow", "escalate", "block"]);

export function parseLine(line: string): ReplayMessage | null {
  if (!line.trim()) return null;
  if (line.startsWith("{")) {
    try {
      const o = JSON.parse(line) as Record<string, unknown>;
      const text = o.text ?? o.message ?? o.content ?? o.body;
      if (typeof text !== "string") return null;
      const s = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);
      const tsRaw = o.timestamp ?? o.ts ?? o.time ?? o.created_at;
      const timestamp = typeof tsRaw === "number" ? (tsRaw < 1e12 ? tsRaw * 1000 : tsRaw) : typeof tsRaw === "string" ? Date.parse(tsRaw) || undefined : undefined;
      const label = s(o.label ?? o.expect);
      return {
        text,
        userId: s(o.user ?? o.userId ?? o.user_id ?? o.author ?? o.username),
        channelId: s(o.channel ?? o.channelId ?? o.channel_id ?? o.room),
        messageId: s(o.id ?? o.messageId ?? o.message_id),
        timestamp,
        trusted: o.trusted === true || o.mod === true,
        label: label && VERDICTS.has(label) ? (label as Verdict) : undefined,
      };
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

export async function readMessages(files: string[]): Promise<ReplayMessage[]> {
  const out: ReplayMessage[] = [];
  for (const f of files) {
    const rl = createInterface({ input: createReadStream(f, "utf8"), crlfDelay: Infinity });
    for await (const line of rl) {
      const m = parseLine(line);
      if (m) out.push(m);
    }
  }
  return out;
}

interface RunStats {
  verdicts: Record<Verdict, number>;
  reasons: Map<string, number>;
  users: Map<string, number>;
  examples: Map<string, string[]>;
  results: Verdict[];
  msPerRun: number;
}

function run(config: CastConfig, msgs: ReplayMessage[], show: number): RunStats {
  const cast = new Cast(config);
  const st: RunStats = { verdicts: { allow: 0, escalate: 0, block: 0 }, reasons: new Map(), users: new Map(), examples: new Map(), results: [], msPerRun: 0 };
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
  return st;
}

const pct = (a: number, b: number) => (b ? ((a / b) * 100).toFixed(2) : "0.00") + "%";
const q = (s: string) => "`" + JSON.stringify(s.length > 160 ? s.slice(0, 160) + "…" : s) + "`";

export function replayReport(msgs: ReplayMessage[], config: CastConfig, show = 10, diffConfig?: CastConfig): string {
  const st = run(config, msgs, show);
  const n = msgs.length;
  const L: string[] = [`# Cast replay`, ``, `${n.toLocaleString()} messages in ${st.msPerRun.toFixed(0)} ms (${Math.round((n / st.msPerRun) * 1000).toLocaleString()} msgs/s, single thread, including behaviour state).`, ``];
  L.push(`| verdict | count | share |`, `|---|---|---|`);
  for (const v of ["allow", "escalate", "block"] as Verdict[]) L.push(`| ${v} | ${st.verdicts[v]} | ${pct(st.verdicts[v], n)} |`);

  const labelled = msgs.filter((m) => m.label !== undefined).length;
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
    L.push(``, `## Accuracy on ${labelled} labelled messages`, ``, `| metric | value |`, `|---|---|`);
    L.push(`| precision | ${pct(tp, tp + fp)} |`, `| recall | ${pct(tp, tp + fn)} |`, `| F1 | ${((2 * p * r) / Math.max(1e-9, p + r) * 100).toFixed(2)}% |`, `| exact verdict | ${pct(exact, labelled)} |`, `| false positive rate | ${pct(fp, fp + tn)} |`);
    if (fps.length) L.push(``, `False positives:`, ...fps.map((t) => `- ${q(t)}`));
    if (fns.length) L.push(``, `Misses:`, ...fns.map((t) => `- ${q(t)}`));
  }

  L.push(``, `## Reasons`, ``, `| reason | flagged messages | examples |`, `|---|---|---|`);
  for (const [k, v] of [...st.reasons].sort((a, b) => b[1] - a[1])) L.push(`| ${k} | ${v} | ${(st.examples.get(k) ?? []).slice(0, 3).map(q).join("<br>")} |`);
  const top = [...st.users].sort((a, b) => b[1] - a[1]).slice(0, show);
  if (top.length) L.push(``, `## Most-flagged users`, ``, ...top.map(([u, c]) => `- ${u}: ${c}`));

  if (diffConfig) {
    const other = run(diffConfig, msgs, show);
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
  return Array.isArray(raw) ? { rules: raw } : raw;
}

if (process.argv[1]?.endsWith("replay.js")) {
  const flagsWithValue = new Set(["--config", "--diff", "--show", "--out"]);
  const files = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !flagsWithValue.has(all[i - 1]));
  if (!files.length) {
    console.error("usage: node dist/tools/replay.js <chat.jsonl|chat.txt|twitch.log ...> [--config cfg.json] [--diff other.json] [--no-behavior] [--show 10] [--out reports]");
    process.exit(1);
  }
  const noBehavior = process.argv.includes("--no-behavior");
  const withBehavior = (c: CastConfig): CastConfig => (noBehavior ? { ...c, rate: false, repeat: false } : c);
  const msgs = await readMessages(files);
  const diffFile = arg("--diff");
  const md = replayReport(msgs, withBehavior(loadConfig(arg("--config"))), Number(arg("--show") ?? 10), diffFile ? withBehavior(loadConfig(diffFile)) : undefined);
  const out = arg("--out") ?? "reports";
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "replay.md"), md);
  process.stdout.write(md);
}
