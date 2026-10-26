/**
 * Behaviour simulation: a virtual live stream with timestamps, so rate limiting,
 * repeat and raid detection can be measured without real users.
 *
 * Actors:
 *   normal    regular viewers, one message every 5-90 s, mostly unique lines
 *   hype      a wave of normal viewers spamming the same short/medium hype line (legit, must NOT be punished)
 *   flooder   one account posting every ~300 ms
 *   repeater  posts the same line every ~4 s
 *   raid      many fresh accounts posting the same long copypasta within a few seconds
 * Legit look-alikes that must NOT be punished (false-positive traps):
 *   friendly  a streamer raids in with 150 fresh viewers greeting together; the platform
 *             announces it (event: "raid") so the engine can tell it from a bot raid
 *   giveaway  "!enter ..." from many accounts, half of them new
 *   thanks    regulars thanking a gifted-sub donor with the same long line
 *   combo     80 viewers spamming an emote combo
 */
import { Rng } from "./rng.js";
import type { ChatMessage } from "../src/types.js";

export type Actor = "normal" | "hype" | "flooder" | "repeater" | "raid" | "friendly" | "giveaway" | "thanks" | "combo";
export interface SimMessage extends ChatMessage {
  actor: Actor;
  /** Platform event instead of a chat line (replayed through cast.noteRaid). */
  event?: "raid";
}

const LINES = [
  "that was so clean", "what game is next", "lol", "gg", "KEKW", "W", "no way", "this boss is hard", "chat is wild today", "hi from canada",
  "how long is the stream today", "love the music", "nice shot", "that was close", "omg", "LUL", "Pog", "first time here", "the new patch is rough",
  "can you show your settings", "is this ranked", "LETS GO", "rip", "monkaS", "what rank", "clip that", "hahaha", "😂😂", "🔥🔥🔥", "o7",
];
const HYPE = ["LETS GOOOO", "W", "KEKW", "GG GG GG", "TEAM BLUE LETS GO", "HAPPY BIRTHDAY STREAMER", "CLIP IT CLIP IT"];
const COPYPASTA = [
  "this streamer is the best ever subscribe now and follow for more content every day",
  "copy paste this message if you think the boss fight was rigged by the devs again",
];

export function simulateStream(seed = 7, durationMs = 10 * 60_000): SimMessage[] {
  const r = new Rng(seed);
  const out: SimMessage[] = [];
  const channelId = "sim_channel";
  const t0 = 1_700_000_000_000;

  // 1500 normal viewers, of which ~10% are active at any one moment.
  for (let u = 0; u < 1500; u++) {
    let t = t0 + r.exp(30_000);
    while (t < t0 + durationMs) {
      const base = r.pick(LINES);
      const text = r.chance(0.6) ? base : `${base} ${r.int(100)}`;
      out.push({ text, userId: `n${u}`, channelId, timestamp: Math.round(t), actor: "normal" });
      t += 5_000 + r.exp(40_000);
    }
  }

  // Hype waves: 3 bursts, 60 viewers each, same line within 10 s. Legit behaviour.
  for (let w = 0; w < 3; w++) {
    const at = t0 + (w + 1) * 150_000;
    const line = HYPE[(w * 3) % HYPE.length];
    for (let u = 0; u < 60; u++) {
      out.push({ text: line, userId: `n${r.int(1500)}`, channelId, timestamp: Math.round(at + r.next() * 10_000), actor: "hype" });
    }
  }

  // 10 flooders for 30 s each.
  for (let f = 0; f < 10; f++) {
    let t = t0 + r.next() * (durationMs - 30_000);
    const end = t + 30_000;
    while (t < end) {
      out.push({ text: `${r.pick(LINES)} ${r.int(1000)}`, userId: `f${f}`, channelId, timestamp: Math.round(t), actor: "flooder" });
      t += 150 + r.exp(150);
    }
  }

  // 15 repeaters, 10 copies each, every ~4 s.
  for (let p = 0; p < 15; p++) {
    let t = t0 + r.next() * (durationMs - 60_000);
    const line = `${r.pick(LINES)} ${r.pick(LINES)} ${p}`;
    for (let k = 0; k < 10; k++) {
      out.push({ text: line, userId: `p${p}`, channelId, timestamp: Math.round(t), actor: "repeater" });
      t += 3_000 + r.exp(1_500);
    }
  }

  // 2 raids, 120 fresh accounts each within 6 s.
  for (let w = 0; w < 2; w++) {
    const at = t0 + 200_000 + w * 250_000;
    for (let a = 0; a < 120; a++) {
      out.push({ text: COPYPASTA[w], userId: `r${w}_${a}`, channelId, timestamp: Math.round(at + r.next() * 6_000), actor: "raid" });
    }
  }

  // Friendly raid at 330 s, announced by the platform just before the greetings.
  out.push({ text: "", channelId, timestamp: t0 + 330_000 - 1, actor: "friendly", event: "raid" });
  for (let a = 0; a < 150; a++) {
    out.push({ text: "raid hype from the other stream hello everyone", userId: `fr${a}`, channelId, timestamp: Math.round(t0 + 330_000 + r.next() * 10_000), actor: "friendly" });
  }
  // Giveaway at 400 s: "!enter" commands, half from accounts that never chatted.
  for (let a = 0; a < 120; a++) {
    const userId = a % 2 ? `n${r.int(1500)}` : `g${a}`;
    out.push({ text: "!enter the giveaway please", userId, channelId, timestamp: Math.round(t0 + 400_000 + r.next() * 15_000), actor: "giveaway" });
  }
  // Gifted-sub thank-you chain at 500 s from regulars.
  for (let a = 0; a < 40; a++) {
    out.push({ text: "thank you so much for the gifted sub", userId: `n${r.int(1500)}`, channelId, timestamp: Math.round(t0 + 500_000 + r.next() * 8_000), actor: "thanks" });
  }
  // Emote combo at 540 s.
  for (let a = 0; a < 80; a++) {
    out.push({ text: "KEKW KEKW KEKW", userId: `n${r.int(1500)}`, channelId, timestamp: Math.round(t0 + 540_000 + r.next() * 5_000), actor: "combo" });
  }

  out.sort((a, b) => a.timestamp! - b.timestamp!);
  return out;
}
