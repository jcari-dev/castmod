import type { Rule } from "./types.js";

/**
 * Starter rule set. Abuse terms are PLACEHOLDERS: swap in your own lists from
 * private config, never commit real slur lists to the repo.
 */
export const defaultRules: Rule[] = [
  { id: "abuse.placeholder_hard", kind: "phrase", severity: "block", patterns: ["placeholderbadword", "fakeslurone", "fakeslurtwo"], forms: ["normalized", "compact"] },
  { id: "abuse.placeholder_soft", kind: "phrase", severity: "escalate", patterns: ["fakeinsult", "mildfakeinsult"] },
  { id: "spam.engagement_bait", kind: "phrase", severity: "escalate", score: 45, patterns: ["free followers", "cheap viewers", "buy followers", "free subs", "viewbot"], forms: ["normalized", "compact"] },
  { id: "spam.scam_crypto", kind: "phrase", severity: "escalate", score: 50, patterns: ["double your crypto", "send btc", "giveaway claim now", "airdrop claim"] },
  { id: "spam.phrase_url", kind: "regex", severity: "escalate", score: 25, pattern: "\\b(dm|message|msg) me (for|to get) (promo|promotion|collab|followers)\\b" },
  { id: "link.trusted", kind: "domain", severity: "allow", domains: ["youtube.com", "youtu.be", "twitch.tv", "clips.twitch.tv", "discord.com", "github.com", "wikipedia.org"] },
  { id: "link.shortener", kind: "domain", severity: "escalate", score: 35, domains: ["bit.ly", "tinyurl.com", "t.co", "is.gd", "cutt.ly"] },
  { id: "link.blocked", kind: "domain", severity: "block", domains: ["spam-domain.example", "free-nitro.example", "steamcommunity-gift.example"] },
  // Shape scores are sized so hype ("NOOOOOOOOOOOOO", flood + caps = 25) stays under the escalate
  // threshold (30) on its own; any two shapes with a wall of text, or a shape plus content, escalate.
  { id: "shape.char_flood", kind: "shape", severity: "log", score: 15, maxRepeatedRun: 12 },
  { id: "shape.caps", kind: "shape", severity: "log", score: 10, maxCapsRatio: 0.85 },
  { id: "shape.wall_of_text", kind: "shape", severity: "log", score: 20, maxLength: 500 },
];
