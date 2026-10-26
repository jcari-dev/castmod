/**
 * Per-message feature bitmask: many yes/no facts
 * in one integer, cheap to compute, cache, compare and log. Bits 0-3 come straight from the
 * normalizer's flags so no translation is needed on the hot path.
 */
export const FEAT_NON_ASCII = 1 << 0; // text had non-ASCII characters (Unicode route)
export const FEAT_LINK_HINT = 1 << 1; // something link-shaped ("a.b" or "://")
export const FEAT_LEET_SYMBOL = 1 << 2; // @ or $ used as letters
export const FEAT_INVISIBLE = 1 << 3; // zero-width / format characters present
export const FEAT_CAPS = 1 << 4; // >= 12 letters and > 70% uppercase
export const FEAT_CHAR_RUN = 1 << 5; // one character repeated >= 8 times in a row
export const FEAT_LONG = 1 << 6; // longer than 500 UTF-16 units
export const FEAT_EMPTY = 1 << 7; // nothing left after normalization (only emoji / punctuation / whitespace)
export const FEAT_TRUNCATED = 1 << 8; // longer than maxInputLength; only the prefix was scanned
export const FEAT_PHRASE_HIT = 1 << 9; // a phrase rule matched
export const FEAT_OBFUSCATED = 1 << 10; // a rule matched only on the compact surface (evasion attempt)
export const FEAT_UNKNOWN_LINK = 1 << 11; // a link to a domain no rule covers
export const FEAT_REGEX_RAN = 1 << 12; // the regex tier ran
// bit 13 reserved. A cache-hit bit was removed on purpose: results must not depend on cache state
// (determinism); cache hits are counted in Cast.stats instead.
export const FEAT_TRUSTED = 1 << 14; // trusted sender: behaviour and link penalties skipped
export const FEAT_RATE = 1 << 15; // over the rate limit / cooling down
export const FEAT_REPEAT = 1 << 16; // repeated the same message
export const FEAT_RAID = 1 << 17; // part of a raid / copypasta wave
export const FEAT_UNUSUAL_SCRIPT = 1 << 18; // main script is rare in this channel (behaviour; = SIG_UNUSUAL_SCRIPT << 15)
export const FEAT_MIXED_SCRIPT = 1 << 19; // a word mixes Latin / Cyrillic / Greek letters
export const FEAT_STYLED = 1 << 20; // 3+ styled letters (fullwidth, math, circled, negative)
export const FEAT_ZALGO = 1 << 21; // 3+ combining marks stacked on one character

export const FEATURE_NAMES: readonly string[] = [
  "non_ascii", "link_hint", "leet_symbol", "invisible", "caps", "char_run", "long", "empty", "truncated",
  "phrase_hit", "obfuscated", "unknown_link", "regex_ran", "", "trusted", "rate", "repeat", "raid",
  "unusual_script", "mixed_script", "styled", "zalgo",
];

/** Bitmask -> names, for logs and explain output. */
export function describeFeatures(mask: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < FEATURE_NAMES.length; i++) if (mask & (1 << i) && FEATURE_NAMES[i]) out.push(FEATURE_NAMES[i]);
  return out;
}
