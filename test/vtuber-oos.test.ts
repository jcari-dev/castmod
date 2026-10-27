import { test } from "node:test";
import assert from "node:assert/strict";
import { messages, monthFrom, oosMarkdown, raidPremise, runMonth, verdicts, type Deletion } from "../tools/vtuber-oos.js";
import type { BanEvent } from "../tools/behavior-eval.js";

// One stream, 1 h. 200 regulars chat every 20-60 s; flooders "f0".."f4" send a message every 0.5 s
// for a minute and are banned at the end; "r0".."r4" repeat one equal-length line every 3 s and are banned;
// at minute 30, 40 new accounts arrive while moderators delete 30 messages.
function world() {
  const rows: { userId: string; channelId: string; timestamp: number; len: number }[] = [];
  const t0 = 1.7e12;
  let x = 1;
  const rnd = () => ((x = (x * 48271) % 2147483647) / 2147483647);
  for (let u = 0; u < 200; u++) for (let t = rnd() * 60_000; t < 3_600_000; t += 20_000 + rnd() * 40_000) rows.push({ userId: `u${u}`, channelId: "s1", timestamp: t0 + t, len: 3 + Math.floor(rnd() * 60) });
  const bans: BanEvent[] = [];
  for (let f = 0; f < 5; f++) {
    for (let k = 0; k < 120; k++) rows.push({ userId: `f${f}`, channelId: "s1", timestamp: t0 + 600_000 + f * 1000 + k * 500, len: 10 + k });
    bans.push({ userId: `f${f}`, channelId: "s1", timestamp: t0 + 700_000 + f * 1000 });
  }
  for (let r = 0; r < 5; r++) {
    for (let k = 0; k < 8; k++) rows.push({ userId: `r${r}`, channelId: "s1", timestamp: t0 + 1_200_000 + r * 100 + k * 3000, len: 42 });
    bans.push({ userId: `r${r}`, channelId: "s1", timestamp: t0 + 1_300_000 });
  }
  for (let n = 0; n < 40; n++) rows.push({ userId: `n${n}`, channelId: "s1", timestamp: t0 + 1_800_000 + n * 1000, len: 20 });
  bans.push({ userId: "n0", channelId: "s1", timestamp: t0 + 1_900_000 }, { userId: "ghost", channelId: "s1", timestamp: NaN });
  const dels: Deletion[] = Array.from({ length: 30 }, (_, i) => ({ channelId: "s1", timestamp: t0 + 1_800_000 + i * 150, mod: true }));
  dels.push({ channelId: "s1", timestamp: t0 + 100, mod: false });
  rows.sort((a, b) => a.timestamp - b.timestamp);
  return { m: monthFrom(rows), bans, dels };
}

test("vtuber-oos: rate configs catch flooders before the ban, length proxy catches repeaters, regulars stay clean", () => {
  const { m, bans, dels } = world();
  const rep = runMonth("test", m, bans, dels);
  const P = rep.rate.find((r) => r.id === "P")!;
  assert.equal(P.r.truePositives, 5, "every flooder is flagged");
  assert.equal(P.r.flaggedBeforeBan, 5, "and flagged before the ban");
  assert.equal(P.r.neverBanned.flagged, 0, "no regular is flagged");
  assert.ok(P.s.rr && P.s.rr.lo > 1);
  assert.equal(rep.undatedBans, 1);
  // The repeat proxy flags the equal-length repeaters (4th copy within 30 s).
  assert.ok(rep.repeat.r.truePositives >= 5, `repeaters flagged: ${rep.repeat.r.truePositives}`);
  assert.equal(rep.modDeletions, 30, "author retractions are not moderator deletions");
});

test("vtuber-oos: length placeholders merge equal lengths only, and short lines stay unique", () => {
  const m = monthFrom([
    { userId: "a", channelId: "s", timestamp: 1, len: 26 },
    { userId: "a", channelId: "s", timestamp: 2, len: 26 },
    { userId: "a", channelId: "s", timestamp: 3, len: 27 },
    { userId: "a", channelId: "s", timestamp: 4, len: 5 },
    { userId: "a", channelId: "s", timestamp: 5, len: 5 },
  ]);
  const t = [...messages(m, "length")].map((x) => x.text);
  assert.equal(t[0], t[1]);
  assert.notEqual(t[1], t[2]);
  assert.notEqual(t[3], t[4]);
  assert.match(t[0], /^[a-z]+$/, "letters only, so leet folding cannot merge lengths");
  assert.equal(new Set([...messages(m, "unique")].map((x) => x.text)).size, 5);
});

test("vtuber-oos: raid premise sees the new-account wave in the deletion-burst minute", () => {
  const { m, bans, dels } = world();
  const r = raidPremise(m, dels, bans, 200);
  assert.ok(r.burstMinutes >= 1);
  assert.ok(r.shareBurst > r.shareOther, `${r.shareBurst} vs ${r.shareOther}`);
  // n0 had 1 message before its ban; flooders and repeaters had more than 3.
  assert.equal(r.bannedTimed, 11);
  assert.equal(r.bannedNew, 1);
});

test("vtuber-oos: verdicts follow the pre-registered rules, and the report holds no IDs", () => {
  const { m, bans, dels } = world();
  const rep = runMonth("2099-01", m, bans, dels);
  const v = verdicts([rep]);
  assert.equal(v.rows.filter((r) => r.id.startsWith("H17")).length, 4);
  assert.equal(v.rows.find((r) => r.id === "H18b(b) 2099-01")!.verdict, "not supported");
  assert.equal(verdicts([runMonth("e", monthFrom([{ userId: "a", channelId: "s", timestamp: 1 }]), [], [])]).rows.find((r) => r.id === "H18b(a) e")!.verdict, "not testable");
  const md = oosMarkdown([rep]);
  assert.doesNotMatch(md, /\b(u\d+|f\d|r\d|n\d+|ghost)\b/);
  assert.match(md, /What these numbers do not cover/);
  assert.match(verdicts([]).decision, /no YouTube rate preset/);
});
