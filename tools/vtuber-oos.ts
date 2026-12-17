/**
 * H17 and H18 (docs/PREREGISTRATION.md addenda 6 and 7) on VTuber 1B months converted by
 * tools/data/convert-vtuber.mjs (which must have written len and deletions.jsonl):
 *
 *   node dist/tools/vtuber-oos.js <data-dir>/vtuber1b-2021-03 <data-dir>/vtuber1b-2022-03 [--out reports]
 *
 * Writes <out>/behavior-vtuber-oos.md and .json: aggregates only, no IDs.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { basename, join } from "node:path";
import { defaultRules } from "../src/defaults.js";
import type { CastConfig, ChatMessage, RepeatConfig } from "../src/types.js";
import { evaluateBehavior, readJsonl, toBan, type BanEvent, type BehaviorResult } from "./behavior-eval.js";
import { Rng } from "./rng.js";
import { clopperPearson, fmtCI, ratioCI, wilson } from "./stats.js";

/** One month's messages, stored column-wise so ten million of them fit in memory. */
export interface Month {
  users: string[];
  streams: string[];
  user: Int32Array;
  stream: Int32Array;
  ts: Float64Array;
  len: Int32Array;
  n: number;
}

export interface Deletion {
  channelId: string;
  timestamp: number;
  mod: boolean;
}

/** Builds a Month from in-memory rows (tests) or streams behavior.jsonl (real runs). */
export function monthFrom(rows: { userId: string; channelId: string; timestamp: number; len?: number }[]): Month {
  const b = builder(rows.length);
  for (const r of rows) b.add(r.userId, r.channelId, r.timestamp, r.len ?? -1);
  return b.done();
}

function builder(cap: number) {
  const users: string[] = [], streams: string[] = [];
  const ui = new Map<string, number>(), si = new Map<string, number>();
  let user = new Int32Array(Math.max(16, cap)), stream = new Int32Array(user.length), ts = new Float64Array(user.length), len = new Int32Array(user.length);
  let n = 0;
  const grow = () => {
    const g = <T extends Int32Array | Float64Array>(a: T): T => {
      const x = new (a.constructor as new (n: number) => T)(a.length * 2);
      x.set(a);
      return x;
    };
    (user = g(user)), (stream = g(stream)), (ts = g(ts)), (len = g(len));
  };
  const id = (m: Map<string, number>, list: string[], s: string) => {
    let i = m.get(s);
    if (i === undefined) m.set(s, (i = list.push(s) - 1));
    return i;
  };
  return {
    add(u: string, s: string, t: number, l: number) {
      if (n === user.length) grow();
      user[n] = id(ui, users, u);
      stream[n] = id(si, streams, s);
      ts[n] = t;
      len[n] = l;
      n++;
    },
    done: (): Month => ({ users, streams, user, stream, ts, len, n }),
  };
}

export async function readMonth(file: string): Promise<Month> {
  const b = builder(1 << 20);
  let line = 0;
  const rl = createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
  for await (const l of rl) {
    line++;
    if (!l.trim()) continue;
    const o = JSON.parse(l) as { userId?: string; channelId?: string; timestamp?: number; len?: number };
    if (!o.userId || !o.channelId || typeof o.timestamp !== "number") throw new Error(`${file}:${line} lacks userId, channelId or timestamp. Re-run tools/data/convert-vtuber.mjs.`);
    b.add(o.userId, o.channelId, o.timestamp, typeof o.len === "number" ? o.len : -1);
  }
  return b.done();
}

/** Letters only, so normalization (which folds leet digits) cannot merge two lengths. */
const letters = (n: number): string => {
  let s = "";
  do (s = String.fromCharCode(97 + (n % 26)) + s), (n = Math.floor(n / 26));
  while (n > 0);
  return s;
};

/**
 * Messages as castmod sees them. "unique": every message a distinct placeholder (H12, H17).
 * "length": messages of 6+ characters share a placeholder per length, so the repeat check treats
 * equal-length messages from one user as copies (H18a's upper-bound proxy).
 */
export function* messages(m: Month, text: "unique" | "length"): Generator<ChatMessage> {
  for (let i = 0; i < m.n; i++) {
    const l = m.len[i];
    yield { text: text === "length" && l >= 6 ? `length${letters(l)}` : `m${i.toString(36)}`, userId: m.users[m.user[i]], channelId: m.streams[m.stream[i]], timestamp: m.ts[i] };
  }
}

export const RATE_CONFIGS = [
  { id: "P", label: "P: burst 5, 1 per 2 s (preset under test)", rate: { burst: 5, perSecond: 0.5 } },
  { id: "A", label: "A: burst 4, 1 per 3 s (a-priori alternative)", rate: { burst: 4, perSecond: 1 / 3 } },
  { id: "default", label: "default: burst 8, 1 per s (reference)", rate: { burst: 8, perSecond: 1 } },
] as const;

/** The engine's default repeat settings with the raid check disabled (channelMax unreachable). */
export const REPEAT_ONLY: RepeatConfig = { userMax: 3, channelMax: Number.MAX_SAFE_INTEGER, raidShare: 0.05, newUserMessages: 3, windowMs: 30_000, score: 45, raidScore: 40 };

export const rateConfig = (rate: { burst: number; perSecond: number }): CastConfig => ({ rules: defaultRules, rate: { ...rate, score: 40, cooldownMs: 10_000 } });
export const repeatConfig: CastConfig = { rules: defaultRules, rate: false, repeat: REPEAT_ONLY };

export interface Scored {
  rr: { r: number; lo: number; hi: number } | undefined;
  recall: ReturnType<typeof wilson>;
  fpPerM: number;
  fpHiPerM: number;
  lead: ReturnType<typeof wilson> | undefined;
}

export function score(r: BehaviorResult): Scored {
  const nb = r.neverBanned;
  return {
    rr: r.flaggedPairs ? ratioCI(r.truePositives, r.flaggedPairs, r.bannedPairs - r.truePositives, r.pairs - r.flaggedPairs) : undefined,
    recall: wilson(r.truePositives, r.bannedPairs),
    fpPerM: (nb.flagged / Math.max(1, nb.messages)) * 1e6,
    // Two-sided Wilson upper bound, or the one-sided 95% exact bound when nothing was flagged.
    fpHiPerM: (nb.flagged ? wilson(nb.flagged, nb.messages).hi : clopperPearson(0, nb.messages, 0.05).hi) * 1e6,
    lead: r.flaggedWithBanTime ? wilson(r.flaggedBeforeBan, r.flaggedWithBanTime) : undefined,
  };
}

export interface RaidPremise {
  streams: number;
  burstMinutes: number;
  otherMinutes: number;
  shareBurst: number;
  shareOther: number;
  ratio: number;
  lo: number;
  hi: number;
  /** Banned pairs with a ban time and at least one message; and how many had <= 3 messages before the ban. */
  bannedTimed: number;
  bannedNew: number;
}

/**
 * H18b. Burst minute: >= 5 moderator deletions and >= 5% of that minute's messages. New-account
 * message: the user's 1st-3rd message in that stream. Ratio of new-account shares, burst vs other
 * minutes, with a bootstrap over streams.
 */
export function raidPremise(m: Month, deletions: Deletion[], bans: BanEvent[], resamples = 2000, seed = 7): RaidPremise {
  const minute = (t: number) => Math.floor(t / 60_000);
  const cell = (s: number, t: number) => `${s}:${minute(t)}`;
  const streamIdx = new Map(m.streams.map((s, i) => [s, i]));
  const del = new Map<string, number>();
  for (const d of deletions) {
    const s = streamIdx.get(d.channelId);
    if (!d.mod || s === undefined || !Number.isFinite(d.timestamp)) continue;
    const k = cell(s, d.timestamp);
    del.set(k, (del.get(k) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  const cells = new Map<string, { s: number; msgs: number; fresh: number }>();
  for (let i = 0; i < m.n; i++) {
    const pk = `${m.user[i]}:${m.stream[i]}`;
    const k = (seen.get(pk) ?? 0) + 1;
    seen.set(pk, k);
    const ck = cell(m.stream[i], m.ts[i]);
    let c = cells.get(ck);
    if (!c) cells.set(ck, (c = { s: m.stream[i], msgs: 0, fresh: 0 }));
    c.msgs++;
    if (k <= 3) c.fresh++;
  }
  // Per stream: [fresh in burst, msgs in burst, fresh other, msgs other].
  const per = Array.from({ length: m.streams.length }, () => [0, 0, 0, 0]);
  let burstMinutes = 0, otherMinutes = 0;
  for (const [k, c] of cells) {
    const d = del.get(k) ?? 0;
    const burst = d >= 5 && d >= 0.05 * c.msgs;
    burst ? burstMinutes++ : otherMinutes++;
    const p = per[c.s];
    if (burst) (p[0] += c.fresh), (p[1] += c.msgs);
    else (p[2] += c.fresh), (p[3] += c.msgs);
  }
  const ratioOf = (idx: Iterable<number>) => {
    let a = 0, b = 0, c = 0, d = 0;
    for (const i of idx) (a += per[i][0]), (b += per[i][1]), (c += per[i][2]), (d += per[i][3]);
    return { sb: b ? a / b : NaN, so: d ? c / d : NaN, r: b && d && c ? a / b / (c / d) : NaN };
  };
  const all = ratioOf(per.keys());
  const rng = new Rng(seed);
  const boots: number[] = [];
  const S = per.length;
  for (let r = 0; r < resamples; r++) {
    const pick: number[] = [];
    for (let i = 0; i < S; i++) pick.push(rng.int(S));
    const x = ratioOf(pick).r;
    if (Number.isFinite(x)) boots.push(x);
  }
  boots.sort((a, b) => a - b);
  const q = (p: number) => (boots.length ? boots[Math.min(boots.length - 1, Math.floor(p * boots.length))] : NaN);
  // Banned pairs: messages before the earliest timed ban in that stream.
  const banAt = new Map<string, number>();
  const userIdx = new Map(m.users.map((u, i) => [u, i]));
  for (const b of bans) {
    const u = userIdx.get(b.userId), s = streamIdx.get(b.channelId);
    if (u === undefined || s === undefined || !Number.isFinite(b.timestamp)) continue;
    const k = `${u}:${s}`;
    banAt.set(k, Math.min(banAt.get(k) ?? Infinity, b.timestamp));
  }
  const before = new Map<string, number>();
  for (let i = 0; i < m.n; i++) {
    const k = `${m.user[i]}:${m.stream[i]}`;
    const t = banAt.get(k);
    if (t === undefined) continue;
    before.set(k, (before.get(k) ?? 0) + (m.ts[i] < t ? 1 : 0));
  }
  let bannedNew = 0;
  for (const c of before.values()) if (c <= 3) bannedNew++;
  return { streams: S, burstMinutes, otherMinutes, shareBurst: all.sb, shareOther: all.so, ratio: all.r, lo: q(0.025), hi: q(0.975), bannedTimed: before.size, bannedNew };
}

export interface MonthReport {
  month: string;
  messages: number;
  streams: number;
  pairs: number;
  bannedPairs: number;
  undatedBans: number;
  rate: { id: string; label: string; r: BehaviorResult; s: Scored }[];
  repeat: { r: BehaviorResult; s: Scored; lengthCoverage: number };
  raid: RaidPremise;
  modDeletions: number;
}

export function runMonth(month: string, m: Month, bans: BanEvent[], deletions: Deletion[]): MonthReport {
  const rate = RATE_CONFIGS.map((c) => {
    const r = evaluateBehavior(messages(m, "unique"), bans, rateConfig(c.rate));
    return { id: c.id, label: c.label, r, s: score(r) };
  });
  const rr = evaluateBehavior(messages(m, "length"), bans, repeatConfig);
  let withLen = 0;
  for (let i = 0; i < m.n; i++) if (m.len[i] >= 0) withLen++;
  const p = rate[0].r;
  return {
    month,
    messages: m.n,
    streams: m.streams.length,
    pairs: p.pairs,
    bannedPairs: p.bannedPairs,
    undatedBans: bans.filter((b) => !Number.isFinite(b.timestamp)).length,
    rate,
    repeat: { r: rr, s: score(rr), lengthCoverage: m.n ? withLen / m.n : 0 },
    raid: raidPremise(m, deletions, bans),
    modDeletions: deletions.filter((d) => d.mod).length,
  };
}

export interface Verdict {
  id: string;
  prediction: string;
  result: string;
  verdict: "supported" | "not supported" | "not testable";
}

const pctOr = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : "-");
const rrTxt = (s: Scored) => (s.rr ? `${s.rr.r.toFixed(1)} [${s.rr.lo.toFixed(1)}, ${s.rr.hi.toFixed(1)}]` : "undefined (no pair flagged)");

/** Applies the pre-registered predictions and decision rules to the month reports. */
export function verdicts(months: MonthReport[]): { rows: Verdict[]; decision: string } {
  const rows: Verdict[] = [];
  const get = (m: MonthReport, id: string) => m.rate.find((x) => x.id === id)!;
  const h17 = { a: (s: Scored) => !!s.rr && s.rr.lo > 10, b: (s: Scored) => s.recall.p < 0.05, c: (s: Scored) => s.fpPerM < 200, d: (s: Scored) => !!s.lead && s.lead.p >= 0.8 };
  for (const m of months) {
    const s = get(m, "P").s;
    rows.push({ id: `H17a ${m.month}`, prediction: "P: risk ratio lower bound > 10", result: rrTxt(s), verdict: h17.a(s) ? "supported" : "not supported" });
    rows.push({ id: `H17b ${m.month}`, prediction: "P: recall < 5%", result: fmtCI(s.recall, 2), verdict: h17.b(s) ? "supported" : "not supported" });
    rows.push({ id: `H17c ${m.month}`, prediction: "P: < 200 flags per 1M never-banned messages", result: `${s.fpPerM.toFixed(0)} (upper ${s.fpHiPerM.toFixed(0)})`, verdict: h17.c(s) ? "supported" : "not supported" });
    rows.push({ id: `H17d ${m.month}`, prediction: "P: >= 80% of flagged banned pairs flagged before the ban", result: s.lead ? fmtCI(s.lead, 1) : "no flagged banned pair with a ban time", verdict: !s.lead ? "not testable" : h17.d(s) ? "supported" : "not supported" });
  }
  for (const m of months) {
    const s = m.repeat.s;
    rows.push({ id: `H18a ${m.month}`, prediction: "length proxy: risk ratio lower bound > 1, recall < 10%", result: `risk ratio ${rrTxt(s)}; recall ${fmtCI(s.recall, 2)}`, verdict: s.rr && s.rr.lo > 1 && s.recall.p < 0.1 ? "supported" : "not supported" });
    const r = m.raid;
    rows.push({ id: `H18b(a) ${m.month}`, prediction: "new-account share, deletion-burst vs other minutes: ratio lower bound > 1", result: Number.isFinite(r.ratio) ? `${r.ratio.toFixed(2)} [${r.lo.toFixed(2)}, ${r.hi.toFixed(2)}] (${r.burstMinutes} burst minutes)` : `undefined (${r.burstMinutes} burst minutes)`, verdict: !Number.isFinite(r.ratio) ? "not testable" : Number.isFinite(r.lo) && r.lo > 1 ? "supported" : "not supported" });
    const w = wilson(r.bannedNew, r.bannedTimed);
    rows.push({ id: `H18b(b) ${m.month}`, prediction: ">= 50% of timed banned pairs had <= 3 messages before the ban", result: `${fmtCI(w, 1)} (${r.bannedNew} of ${r.bannedTimed})`, verdict: r.bannedTimed === 0 ? "not testable" : w.p >= 0.5 ? "supported" : "not supported" });
  }
  const ok = (id: string) => months.length > 0 && months.every((m) => { const s = get(m, id).s; return h17.a(s) && h17.c(s); });
  const aBetter = ok("A") && months.every((m) => get(m, "A").s.recall.p > get(m, "P").s.recall.p);
  const every = months.length === 1 ? "in the one month run" : `in all ${months.length} months`;
  const decision = !ok("P") && !ok("A") ? `Neither P nor A met (a) and (c) ${every}: the data supports no YouTube rate preset.` : aBetter ? `A met (a) and (c) ${every} with higher recall than P: A replaces P as the YouTube preset.` : ok("P") ? `P met (a) and (c) ${every}: P ships as the YouTube preset.` : "P failed (a) or (c) in some month; A passed but the rule only lets A replace P when it also beats P on recall, so no preset is supported.";
  return { rows, decision };
}

export function oosMarkdown(months: MonthReport[]): string {
  const { rows, decision } = verdicts(months);
  const L: string[] = [`# Cast behaviour checks on VTuber 1B, out of sample (H17, H18; aggregates only)`, ``, `Generated ${new Date().toISOString()} by \`node dist/tools/vtuber-oos.js\`. Pre-registered in docs/PREREGISTRATION.md, addenda 6 and 7.`, ``];
  L.push(`| month | streams | messages | (user, stream) pairs | banned pairs | undated bans | moderator deletions |`, `|---|---|---|---|---|---|---|`);
  for (const m of months) L.push(`| ${m.month} | ${m.streams} | ${m.messages.toLocaleString()} | ${m.pairs.toLocaleString()} | ${m.bannedPairs.toLocaleString()} | ${m.undatedBans.toLocaleString()} | ${m.modDeletions.toLocaleString()} |`);
  L.push(``, `## H17: rate limits`, ``, `| month | configuration | pairs flagged | banned among flagged | risk ratio | recall of banned pairs | flags per 1M never-banned messages [upper] | flagged before the ban |`, `|---|---|---|---|---|---|---|---|`);
  for (const m of months)
    for (const x of m.rate) L.push(`| ${m.month} | ${x.label} | ${x.r.flaggedPairs.toLocaleString()} | ${x.r.flaggedPairs ? fmtCI(wilson(x.r.truePositives, x.r.flaggedPairs), 1) : "-"} | ${rrTxt(x.s)} | ${fmtCI(x.s.recall, 2)} | ${x.s.fpPerM.toFixed(0)} [${x.s.fpHiPerM.toFixed(0)}] | ${x.s.lead ? fmtCI(x.s.lead, 1) : "-"} |`);
  L.push(``, `**Decision rule:** ${decision}`, ``, `## H18a: the repeat check with message length standing in for text (upper-bound proxy)`, ``, `| month | pairs flagged | banned among flagged | risk ratio | recall of banned pairs | flags per 1M never-banned messages (upper bound of the real check) | messages with a length |`, `|---|---|---|---|---|---|---|`);
  for (const m of months) {
    const r = m.repeat.r;
    L.push(`| ${m.month} | ${r.flaggedPairs.toLocaleString()} | ${r.flaggedPairs ? fmtCI(wilson(r.truePositives, r.flaggedPairs), 1) : "-"} | ${rrTxt(m.repeat.s)} | ${fmtCI(m.repeat.s.recall, 2)} | ${m.repeat.s.fpPerM.toFixed(0)} | ${(m.repeat.lengthCoverage * 100).toFixed(1)}% |`);
  }
  L.push(``, `## H18b: do removal waves come from new accounts?`, ``, `| month | burst minutes | other minutes | new-account share, burst | new-account share, other | ratio [bootstrap 95%] | timed banned pairs with <= 3 messages before the ban |`, `|---|---|---|---|---|---|---|`);
  for (const m of months) {
    const r = m.raid;
    L.push(`| ${m.month} | ${r.burstMinutes.toLocaleString()} | ${r.otherMinutes.toLocaleString()} | ${pctOr(r.shareBurst)} | ${pctOr(r.shareOther)} | ${Number.isFinite(r.ratio) ? `${r.ratio.toFixed(2)} [${r.lo.toFixed(2)}, ${r.hi.toFixed(2)}]` : "undefined"} | ${fmtCI(wilson(r.bannedNew, r.bannedTimed), 1)} (${r.bannedNew} of ${r.bannedTimed}) |`);
  }
  L.push(``, `## Pre-registered outcomes`, ``, `| hypothesis | prediction | result | verdict |`, `|---|---|---|---|`, ...rows.map((v) => `| ${v.id} | ${v.prediction} | ${v.result} | **${v.verdict}** |`));
  L.push(``, `## What these numbers do not cover`, ``, `- No message text: the real repeat and raid checks hash text, so neither ran as built. H18a is a proxy whose flags are a superset of the real check's; H18b tests the raid check's premise, not the check.`, `- Bans mix timeouts with permanent hides, and most bans are for content, which a rate or repeat check cannot see.`, `- YouTube VTuber streams indexed by Holodex (Hololive, Nijisanji and others), in the months above only; other platforms and communities may differ.`, `- A ban is a moderator decision, not ground truth: missed bad actors count as unbanned.`);
  return L.join("\n") + "\n";
}

const isMain = process.argv[1] && basename(process.argv[1]) === "vtuber-oos.js";
if (isMain) {
  const argv = process.argv.slice(2);
  const oi = argv.indexOf("--out");
  const out = oi === -1 ? "reports" : argv[oi + 1];
  const dirs = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1] === "--out"));
  if (!dirs.length) {
    console.error("usage: node dist/tools/vtuber-oos.js <month-dir> [<month-dir> ...] [--out reports]\nEach <month-dir> needs behavior.jsonl, bans.jsonl and deletions.jsonl from tools/data/convert-vtuber.mjs.");
    process.exit(1);
  }
  const months: MonthReport[] = [];
  for (const d of dirs) {
    for (const f of ["behavior.jsonl", "bans.jsonl", "deletions.jsonl", "summary.json"]) if (!existsSync(join(d, f))) throw new Error(`${join(d, f)} is missing: run node tools/data/convert-vtuber.mjs ${d} (the current version writes deletions.jsonl and len).`);
    const summary = JSON.parse(readFileSync(join(d, "summary.json"), "utf8")) as { chatFile: string };
    const month = summary.chatFile.replace(/^chats_|\.parquet$/g, "");
    process.stderr.write(`${month}: reading\n`);
    const m = await readMonth(join(d, "behavior.jsonl"));
    const bans = await readJsonl(join(d, "bans.jsonl"), toBan);
    const dels = await readJsonl(join(d, "deletions.jsonl"), (o) => (typeof o.channelId === "string" ? { channelId: o.channelId, timestamp: typeof o.timestamp === "number" ? o.timestamp : NaN, mod: o.mod === true } : undefined));
    process.stderr.write(`${month}: ${m.n.toLocaleString()} messages; running\n`);
    months.push(runMonth(month, m, bans, dels));
  }
  mkdirSync(out, { recursive: true });
  const md = oosMarkdown(months);
  writeFileSync(join(out, "behavior-vtuber-oos.md"), md);
  writeFileSync(join(out, "behavior-vtuber-oos.json"), JSON.stringify({ months: months.map((m) => ({ ...m, rate: m.rate.map((x) => ({ id: x.id, label: x.label, ...x.r, ...x.s })), repeat: { ...m.repeat.r, ...m.repeat.s, lengthCoverage: m.repeat.lengthCoverage } })), outcomes: verdicts(months) }, null, 1));
  process.stdout.write(md);
}
