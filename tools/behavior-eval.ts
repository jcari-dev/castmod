/**
 * Behaviour checks against real moderator bans (docs/PREREGISTRATION.md H12).
 *
 * Input: a chat log with userId, channelId (VTuber 1B: the videoId) and timestamp, in time order,
 * plus a ban list of (userId, channelId, timestamp). VTuber 1B has no message text, so the
 * converter gives every message a unique placeholder text: only the per-user rate check can fire.
 *
 * Unit of analysis: a (user, channel) pair. Positive = that user was banned in that channel.
 */
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { CastConfig, ChatMessage } from "../src/types.js";
import { fmtCI, ratioCI, wilson } from "./stats.js";

export interface BanEvent {
  userId: string;
  channelId: string;
  /** NaN when the source has no ban time (VTuber 1B before Feb 2021): the pair still counts as banned, lead time is unknown. */
  timestamp: number;
}

export interface PairStats {
  messages: number;
  flagged: number;
  firstFlag?: number;
}

export interface BehaviorResult {
  messages: number;
  flaggedMessages: number;
  pairs: number;
  bannedPairs: number;
  flaggedPairs: number;
  truePositives: number;
  /** Banned pairs whose first flag came before the ban, out of flaggedWithBanTime (pairs with a known ban time). */
  flaggedBeforeBan: number;
  flaggedWithBanTime: number;
  /** Messages and flagged messages from users never banned anywhere in the data. */
  neverBanned: { messages: number; flagged: number };
  outOfOrder: number;
}

const key = (u: string, c: string) => `${u}\u0001${c}`;

/** Streams messages through castmod and scores pairs against bans. The repeat check is off unless config sets it (VTuber 1B has no text). */
export function evaluateBehavior(messages: Iterable<ChatMessage>, bans: BanEvent[], config: CastConfig = { rules: defaultRules }): BehaviorResult {
  const cast = new Cast({ repeat: false, ...config });
  const pairs = new Map<string, PairStats>();
  const banAt = new Map<string, number>();
  const bannedUsers = new Set<string>();
  for (const b of bans) {
    const k = key(b.userId, b.channelId);
    const prev = banAt.get(k);
    // Keep the earliest known ban time; an undated ban only marks the pair as banned.
    banAt.set(k, prev === undefined ? b.timestamp : Number.isNaN(prev) ? b.timestamp : Number.isNaN(b.timestamp) ? prev : Math.min(prev, b.timestamp));
    bannedUsers.add(b.userId);
  }
  let n = 0, flaggedMessages = 0, outOfOrder = 0, last = -Infinity;
  const never = { messages: 0, flagged: 0 };
  for (const m of messages) {
    if (!m.userId || !m.channelId || typeof m.timestamp !== "number") continue;
    if (m.timestamp < last) outOfOrder++;
    last = Math.max(last, m.timestamp);
    n++;
    const v = cast.verdictOf(m);
    const k = key(m.userId, m.channelId);
    let p = pairs.get(k);
    if (!p) pairs.set(k, (p = { messages: 0, flagged: 0 }));
    p.messages++;
    const flagged = v !== "allow";
    if (flagged) {
      flaggedMessages++;
      p.flagged++;
      p.firstFlag ??= m.timestamp;
    }
    if (!bannedUsers.has(m.userId)) (never.messages++, flagged && never.flagged++);
  }
  let banned = 0, flaggedPairs = 0, tp = 0, before = 0, timed = 0;
  for (const [k, p] of pairs) {
    const ban = banAt.get(k);
    if (ban !== undefined) banned++;
    if (p.flagged) flaggedPairs++;
    if (ban !== undefined && p.flagged) {
      tp++;
      if (!Number.isNaN(ban)) {
        timed++;
        if (p.firstFlag! < ban) before++;
      }
    }
  }
  return { messages: n, flaggedMessages, pairs: pairs.size, bannedPairs: banned, flaggedPairs, truePositives: tp, flaggedBeforeBan: before, flaggedWithBanTime: timed, neverBanned: never, outOfOrder };
}

/** Exploratory sweep (not pre-registered): stricter per-user rate limits than the default (burst 8, 1/s). */
export const RATE_SWEEP: { label: string; rate: { burst: number; perSecond: number } }[] = [
  { label: "default (burst 8, 1/s)", rate: { burst: 8, perSecond: 1 } },
  { label: "burst 5, 1 per 2 s", rate: { burst: 5, perSecond: 0.5 } },
  { label: "burst 3, 1 per 5 s", rate: { burst: 3, perSecond: 0.2 } },
  { label: "burst 2, 1 per 10 s", rate: { burst: 2, perSecond: 0.1 } },
];

export function rateSweepMarkdown(rows: { label: string; r: BehaviorResult }[]): string {
  const L = [``, `### Exploratory: stricter rate limits (not pre-registered)`, ``, `| rate limit | pairs flagged | precision (banned among flagged) | risk ratio vs not flagged | recall of banned pairs | flags per 1M messages, never-banned users |`, `|---|---|---|---|---|---|`];
  for (const { label, r } of rows) {
    const rr = ratioCI(r.truePositives, r.flaggedPairs, r.bannedPairs - r.truePositives, r.pairs - r.flaggedPairs);
    L.push(`| ${label} | ${r.flaggedPairs.toLocaleString()} | ${r.flaggedPairs ? fmtCI(wilson(r.truePositives, r.flaggedPairs), 2) : "-"} | ${r.flaggedPairs ? `${rr.r.toFixed(2)} [${rr.lo.toFixed(2)}, ${rr.hi.toFixed(2)}]` : "-"} | ${fmtCI(wilson(r.truePositives, r.bannedPairs), 2)} | ${((r.neverBanned.flagged / Math.max(1, r.neverBanned.messages)) * 1e6).toFixed(0)} |`);
  }
  return L.join("\n") + "\n";
}

export function behaviorMarkdown(r: BehaviorResult, source: string, deletionRate?: { deletions: number; chats: number }): string {
  const precision = wilson(r.truePositives, r.flaggedPairs);
  const base = wilson(r.bannedPairs, r.pairs);
  const rr = ratioCI(r.truePositives, r.flaggedPairs, r.bannedPairs - r.truePositives, r.pairs - r.flaggedPairs);
  const L = [
    `## Behaviour checks vs real bans (H12)`,
    ``,
    `Source: ${source}. ${r.messages.toLocaleString()} messages, ${r.pairs.toLocaleString()} (user, channel) pairs, ${r.bannedPairs.toLocaleString()} banned. Only the rate check can fire (no message text).${r.outOfOrder ? ` **${r.outOfOrder.toLocaleString()} messages were out of time order**: the converter should sort by timestamp.` : ""}`,
    ``,
    `| metric | value [95% CI] |`,
    `|---|---|`,
    `| messages flagged | ${fmtCI(wilson(r.flaggedMessages, r.messages), 3)} |`,
    `| pairs flagged | ${fmtCI(wilson(r.flaggedPairs, r.pairs), 3)} |`,
    `| base rate of banned pairs | ${fmtCI(base, 3)} |`,
    `| precision: flagged pairs later or already banned | ${r.flaggedPairs ? fmtCI(precision, 2) : "undefined: no pair was flagged"} |`,
    `| ban rate, flagged vs not flagged (risk ratio) | ${r.flaggedPairs ? `${rr.r.toFixed(2)} [${rr.lo.toFixed(2)}, ${rr.hi.toFixed(2)}]` : "undefined: no pair was flagged"} |`,
    `| recall: banned pairs flagged | ${fmtCI(wilson(r.truePositives, r.bannedPairs), 2)} |`,
    `| lead time: flagged banned pairs flagged before the ban | ${r.flaggedWithBanTime ? fmtCI(wilson(r.flaggedBeforeBan, r.flaggedWithBanTime), 1) + ` (of ${r.flaggedWithBanTime} with a ban time)` : "not available: the source has no ban times for these pairs"} |`,
    `| flags per 1M messages from never-banned users | ${((r.neverBanned.flagged / Math.max(1, r.neverBanned.messages)) * 1e6).toFixed(0)} (${r.neverBanned.flagged} of ${r.neverBanned.messages.toLocaleString()}) |`,
  ];
  if (deletionRate) L.push(`| natural removal base rate: deletion events / chats | ${fmtCI(wilson(deletionRate.deletions, deletionRate.chats), 4)} |`);
  return L.join("\n") + "\n";
}

/** Reads the converter's JSONL (one object per line). Throws an actionable error on a bad line. */
export async function readJsonl<T>(file: string, map: (o: Record<string, unknown>) => T | undefined): Promise<T[]> {
  const out: T[] = [];
  let line = 0;
  const rl = createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
  for await (const l of rl) {
    line++;
    if (!l.trim()) continue;
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(l);
    } catch {
      throw new Error(`${file}:${line} is not JSON. Expected one JSON object per line, as written by tools/data/convert-vtuber.mjs.`);
    }
    const v = map(o);
    if (v !== undefined) out.push(v);
  }
  return out;
}

const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);

export const toMessage = (o: Record<string, unknown>): ChatMessage | undefined => {
  const userId = str(o.userId), channelId = str(o.channelId), ts = o.timestamp;
  if (!userId || !channelId || typeof ts !== "number") return undefined;
  return { text: str(o.text) ?? "", userId, channelId, timestamp: ts };
};
export const toBan = (o: Record<string, unknown>): BanEvent | undefined => {
  const userId = str(o.userId), channelId = str(o.channelId);
  if (!userId || !channelId) return undefined;
  return { userId, channelId, timestamp: typeof o.timestamp === "number" ? o.timestamp : NaN };
};
