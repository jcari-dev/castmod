/**
 * Text normalizer: one pass (ASCII) or two tight passes (Unicode), reusable buffers, no
 * per-message allocation.
 *
 * Surfaces (RawText / NormalizedText / CompactText):
 *   normalized: lowercase, confusables folded, accents stripped, every run of
 *               non-word characters collapsed to one space. "Héllo,  WORLD!!" -> "hello world"
 *   compact:    normalized + leetspeak folded + separators removed + repeated
 *               characters collapsed.               "fr33  f.o.l.l.o.w" -> "frefolow"
 *               compactFlags marks which compact chars start / end an original token, so
 *               compact matches can still require word boundaries ("free subscription"
 *               must not match "free subs" just because separators were dropped).
 *
 * Patterns are compiled through the same normalizer, so both sides always agree.
 */

import { BMP_RLE, EXP_B64, PLANE1_RLE, SCRIPT_BMP_RLE, SCRIPT_PLANE1_RLE } from "./unicode-tables.js";

export const SPACE = 32;
export const C_START = 1;
export const C_END = 2;

export const F_NON_ASCII = 1;
export const F_LINK = 2; // something that looks like a URL or domain
export const F_SYMBOL = 4; // leet symbols inside words (@, $)
export const F_INVISIBLE = 8; // zero-width / format characters were present

// ASCII class table: 0 = separator, otherwise the lowercased code.
export const ASCII_NORM = new Uint8Array(128);
// Leetspeak folding for the compact surface (applied after lowercasing).
export const ASCII_LEET = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  if ((c >= 48 && c <= 57) || (c >= 97 && c <= 122)) ASCII_NORM[c] = c;
  else if (c >= 65 && c <= 90) ASCII_NORM[c] = c | 0x20;
  ASCII_LEET[c] = ASCII_NORM[c];
}
const leet: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s" };
for (const k in leet) ASCII_LEET[k.charCodeAt(0)] = leet[k].charCodeAt(0);

/*
 * Fold tables, frozen at build time (tools/gen-unicode.ts from tools/unicode-def.ts) so the
 * runtime never calls ICU: folding is byte-identical on every Node version and runtime, and no
 * code point pays a first-sight cost (no lazy fill, no latency spike that depends on history).
 * This is the approach ICU itself uses for normalization data: precomputed per-code-point
 * mappings looked up in O(1), instead of normalizing whole strings.
 *
 * FOLD[c] (BMP) and PLANE1[cp - 0x10000]:
 *   1       separator (emit one space)
 *   2       drop, invisible (format chars, default-ignorables)  -> F_INVISIBLE
 *   3       drop, combining mark (accents after decomposition)
 *   v >= 4  exactly one output unit (v - 4)
 *   v < 0   several units: EXP[-v - 1] = count, then the units (ligatures, NFKD bombs)
 * Output units are ASCII with case preserved (so caps counting works) or lowercased non-ASCII
 * word characters; separators are emitted as 32. Planes 2+ need no table: tags and variation
 * selectors (U+E0000-E0FFF) are invisible, everything else (CJK extensions, emoji) separates.
 */
function b64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
/** Zigzag LEB128 varints, as written by the generator. */
function varints(bytes: Uint8Array): number[] {
  const out: number[] = [];
  let z = 0;
  let mul = 1;
  for (const byte of bytes) {
    z += (byte & 0x7f) * mul;
    if (byte & 0x80) mul *= 0x80;
    else {
      out.push(z % 2 === 0 ? z / 2 : -(z + 1) / 2);
      z = 0;
      mul = 1;
    }
  }
  return out;
}
function decodeTable(rle: string, base: number): Int32Array {
  const t = new Int32Array(65536);
  const pairs = varints(b64(rle));
  let i = 0;
  for (let p = 0; p < pairs.length; p += 2) {
    const count = pairs[p];
    const key = pairs[p + 1];
    for (let j = 0; j < count; j++, i++) t[i] = key % 2 === 0 ? key / 2 + base + i + 4 : (key - 1) / 2;
  }
  if (i !== 65536) throw new Error("cast: corrupt unicode table");
  return t;
}
const FOLD = decodeTable(BMP_RLE, 0);
const PLANE1 = decodeTable(PLANE1_RLE, 0x10000);
const EXP = varints(b64(EXP_B64));

/**
 * Script class per code point (frozen, tools/unicode-def.ts scriptClass): low 5 bits = bucket
 * (1 latin, 2 cyrillic, 3 greek, ... 9 han, 10 kana, 11 hangul, 14 other; 0 = not a letter),
 * bit 5 = STYLED (fullwidth / math / circled / negative letters). Used only for the "weird
 * shape" signals, which can escalate but never block.
 */
function decodeRaw(rle: string): Uint8Array {
  const t = new Uint8Array(65536);
  const pairs = varints(b64(rle));
  let i = 0;
  for (let p = 0; p < pairs.length; p += 2) {
    t.fill(pairs[p + 1], i, i + pairs[p]);
    i += pairs[p];
  }
  if (i !== 65536) throw new Error("cast: corrupt script table");
  return t;
}
const SCRIPT = decodeRaw(SCRIPT_BMP_RLE);
const SCRIPT1 = decodeRaw(SCRIPT_PLANE1_RLE);
export const A_MIXED_SCRIPT = 1; // a word mixes Latin / Cyrillic / Greek letters ("frее" with Cyrillic е)
export const A_STYLED = 2; // 3+ styled letters (𝐟𝐫𝐞𝐞, ｆｒｅｅ, 🅵🆁🅴🅴)
export const A_ZALGO = 4; // 3+ combining marks stacked on one character
/** Styled only because of fullwidth ASCII (ＬＭＡＯ), no CJK in the message: the engine escalates it
 *  unless the channel mostly chats in han / kana / hangul, where fullwidth is ordinary typing. */
export const A_WIDE = 8;
/** Letters this close after an open bracket are kaomoji parts ((ФωФ), (ｉДｉ)), not a word. */
const KAOMOJI_SPAN = 12;

/**
 * One character of a host name, folded: lowercase a-z / 0-9 / '.' / '-', 0 if the character
 * cannot be part of a host, or -1 if it is invisible / a combining mark (skip it, keep the host). Non-ASCII goes through the same frozen FOLD table (lookalikes,
 * fullwidth) and the ideographic / fullwidth / halfwidth full stops count as dots (UTS #46).
 */
export function hostUnit(c: number): number {
  if (c < 128) return ASCII_NORM[c] || (c === 46 || c === 45 ? c : 0);
  if (c === 0x3002 || c === 0xff0e || c === 0xff61) return 46;
  if (c >= 0xd800 && c <= 0xdfff) return 0;
  const v = FOLD[c];
  // Invisible and combining characters are dropped by the normalizer, so they must not split a
  // host either: "ev\u200Bil.com", "e\u00ADvil.com", "evi\u0301l.com" are all "evil.com". -1 = skip.
  if (v === 2 || v === 3) return -1;
  if (v < 4) return 0;
  const u = v - 4;
  return u < 128 ? ASCII_NORM[u] || (u === 46 || u === 45 ? u : 0) : 0;
}

const ENC = new TextEncoder();
/** Below this length a plain loop beats the native encodeInto call overhead (measured). */
const ENCODE_MIN = 8;

export class Normalizer {
  readonly norm: Uint16Array;
  readonly compact: Uint16Array;
  readonly compactFlags: Uint8Array;
  normLen = 0;
  compactLen = 0;
  flags = 0;
  /** Longest run of the same (case-folded) source character. */
  maxRun = 0;
  letters = 0;
  upper = 0;
  /** Which path the last run() took: 0 = ASCII byte fast path, 1 = Unicode fold path. */
  route = 0;
  /** Bitmask of script buckets seen (1 << bucket). */
  scripts = 0;
  /** A_* "weird shape" bits. */
  anomaly = 0;
  /** Most frequent non-Latin script bucket in the message (0 = none) and its letter count. */
  foreignScript = 0;
  foreignLetters = 0;
  private readonly scriptCounts = new Int32Array(16);
  /**
   * The folded text hit the buffer cap before the input ended (expansion characters like U+FDFA
   * fold to 18 units each). The engine treats this exactly like an overlong input, so expansion
   * can't be used to push a term past the scanned part.
   */
  capped = false;
  private h = 0;
  private readonly bytes: Uint8Array;

  constructor(private readonly maxLen: number) {
    // Folding can expand text (ligatures, NFKD bombs); give it headroom and clamp writes.
    this.norm = new Uint16Array(maxLen * 4 + 32);
    this.compact = new Uint16Array(maxLen * 4 + 32);
    this.compactFlags = new Uint8Array(maxLen * 4 + 32);
    this.bytes = new Uint8Array(maxLen * 3 + 8);
  }

  /**
   * Routing by composition: each message takes the cheapest path that is safe for its characters.
   *   pure ASCII  -> scanAscii over bytes (most chat): copied by encodeInto (>= 8 units) or by a
   *                  tiny probe loop (< 8 units, where the native call overhead loses)
   *   otherwise   -> scanString(): fused per-code-point fold + emit
   * encodeInto both copies the string out and answers "is it ASCII?" in one native call
   * (UTF-8 bytes written == UTF-16 units read). Byte loops beat charCodeAt on sliced/cons
   * strings by ~2x (measured). 
   */
  run(text: string): void {
    const src = text.length > this.maxLen ? text.slice(0, this.maxLen) : text;
    let ascii = false;
    let len = src.length;
    if (len >= ENCODE_MIN) {
      const r = ENC.encodeInto(src, this.bytes);
      ascii = r.written === len && r.read === len;
    } else {
      // Short message ("W", "gg", "LUL"): a tiny probe + copy beats the native call, and keeps
      // short ASCII off the Unicode path (which carries script / weird-shape bookkeeping).
      const b = this.bytes;
      ascii = true;
      for (let i = 0; i < len; i++) {
        const c = src.charCodeAt(i);
        if (c > 127) {
          ascii = false;
          break;
        }
        b[i] = c;
      }
    }
    if (ascii) {
      this.route = 0;
      this.capped = false;
      this.scanAscii(this.bytes, len);
      // Pure ASCII: only Latin is possible and no weird shape can occur.
      this.scripts = this.letters > 0 ? 2 : 0;
      this.anomaly = 0;
      this.foreignScript = 0;
      this.foreignLetters = 0;
      return;
    }
    this.route = 1;
    this.scanString(src);
  }

  /**
   * Hot path: pure-ASCII bytes, one pass. Same output as scanString() on ASCII input,
   * specialised for Uint8Array with no Unicode branches. The equivalence test compares them.
   */
  private scanAscii(src: Uint8Array, len: number): void {
    const norm = this.norm;
    const compact = this.compact;
    const cflags = this.compactFlags;
    let inTok = false;
    let n = 0;
    let h = 0x811c9dc5; // FNV-1a of the normalized surface, fused into the scan
    let hSpace = h; // hash before the last separator, in case it gets trimmed
    let m = 0;
    let flags = 0;
    let maxRun = len > 0 ? 1 : 0;
    let run = 0;
    let prevRaw = -1;
    let letters = 0;
    let upper = 0;
    let prevWord = false;

    // Module-level bindings are hoisted to locals and constants written as literals: in this loop
    // every module-scope access costs a context load + TDZ hole check (measured ~40% slower).
    const NORM = ASCII_NORM;
    const LEET = ASCII_LEET;
    for (let i = 0; i < len; i++) {
      const c = src[i];
      const lo = NORM[c];
      const cp = LEET[c];
      if (lo !== 0) {
        if (c >= 97) letters++;
        else if (c >= 65) {
          upper++;
          letters++;
        }
      } else if (cp !== 0) flags |= 4 /* F_SYMBOL */;
      else if (c === 46) {
        if (prevWord && i + 1 < len && NORM[src[i + 1]] !== 0) flags |= 2 /* F_LINK */;
      } else if (c === 58 && i + 2 < len && src[i + 1] === 47 && src[i + 2] === 47) flags |= 2 /* F_LINK */;

      const key = lo !== 0 ? lo : c;
      if (key === prevRaw) {
        if (++run > maxRun) maxRun = run;
      } else {
        prevRaw = key;
        run = 1;
      }

      if (lo !== 0) {
        norm[n++] = lo;
        h = Math.imul(h ^ lo, 0x01000193);
        prevWord = true;
      } else {
        if (n > 0 && norm[n - 1] !== 32) {
          norm[n++] = 32;
          hSpace = h;
          h = Math.imul(h ^ 32, 0x01000193);
        }
        prevWord = false;
      }

      if (cp !== 0) {
        if (m === 0 || compact[m - 1] !== cp) {
          compact[m] = cp;
          cflags[m++] = inTok ? 0 : 1 /* C_START */;
        } else if (!inTok) cflags[m - 1] |= 1;
        inTok = true;
      } else if (inTok) {
        cflags[m - 1] |= 2 /* C_END */;
        inTok = false;
      }
    }
    if (inTok) cflags[m - 1] |= 2 /* C_END */;
    if (n > 0 && norm[n - 1] === 32) {
      n--;
      h = hSpace;
    }
    this.h = h & 0x3fffffff;
    this.normLen = n;
    this.compactLen = m;
    this.flags = flags;
    this.maxRun = maxRun;
    this.letters = letters;
    this.upper = upper;
  }

  /**
   * Unicode path, one fused pass: each source code unit is folded through FOLD (0..n output
   * units) and every output unit goes straight through the same emission logic as scanAscii.
   * Fused rather than fold-then-scan: a separate units buffer cost an extra pass and lost to
   * V8's native NFKD quick-check on already-normalized scripts (measured), so there is exactly
   * one loop over the text. Flags, letters, caps and runs are tracked on the way.
   */
  private scanString(src: string): void {
    const norm = this.norm;
    const compact = this.compact;
    const cflags = this.compactFlags;
    const NORM = ASCII_NORM;
    const LEET = ASCII_LEET;
    const F = FOLD;
    const cap = norm.length - 24; // headroom for the longest expansion (18 units)
    let inTok = false;
    let n = 0;
    let h = 0x811c9dc5;
    let hSpace = h;
    let m = 0;
    let flags = 0;
    let letters = 0;
    let upper = 0;
    let prevWord = false;
    let maxRun = 0;
    let run = 0;
    let prevKey = -1;
    let pendingDot = false; // '.' seen right after a word char; becomes a link hint if a word char follows
    let pendingColon = 0; // progress through "://"
    // Weird-shape tracking (UTS #39 s5 mixed-script per word, styled letters, zalgo stacks).
    const SC = SCRIPT;
    const counts = this.scriptCounts;
    counts.fill(0);
    let scripts = 0;
    let tokMask = 0; // latin / cyrillic / greek bits seen in the current word
    let mixed = false;
    let styled = 0;
    let wide = 0; // styled letters that are fullwidth ASCII (U+FF01-FF5E)
    let markRun = 0;
    let zalgo = false;
    let parenAt = -1 - KAOMOJI_SPAN; // index of the open bracket still open, if any

    let i = 0;
    for (; i < src.length && n < cap && m < cap; i++) {
      const c = src.charCodeAt(i);
      if (c === 0x28 || c === 0xff08) parenAt = i;
      else if (c === 0x29 || c === 0xff09) parenAt = -1 - KAOMOJI_SPAN;
      // Resolve this source unit to output units: `u` is the first, `rem` how many, `at` the
      // EXP cursor for expansions.
      let u: number;
      let rem = 1;
      let at = -1;
      let key: number;
      let sc = 0;
      if (c < 128) {
        u = c;
        key = NORM[c] || c;
        if ((c | 32) >= 97 && (c | 32) <= 122) sc = 1;
      } else {
        flags |= 1 /* F_NON_ASCII */;
        if (c >= 0xd800 && c <= 0xdfff) {
          const d = src.charCodeAt(i + 1);
          if (c <= 0xdbff && d >= 0xdc00 && d <= 0xdfff) {
            const cp = ((c - 0xd800) << 10) + (d - 0xdc00) + 0x10000;
            i++;
            if (cp < 0x20000) {
              const v = PLANE1[cp - 0x10000];
              sc = SCRIPT1[cp - 0x10000];
              if (v >= 4) {
                u = v - 4;
                key = u < 128 ? NORM[u] || u : u;
              } else if (v === 1) {
                u = 32;
                key = cp;
              } else if (v === 2) {
                flags |= 8 /* F_INVISIBLE */;
                continue;
              } else if (v === 3) {
                if (++markRun >= 3) zalgo = true;
                continue;
              } else {
                at = -v - 1;
                rem = EXP[at];
                u = EXP[at + 1];
                key = cp;
              }
            } else if (cp >= 0xe0000 && cp <= 0xe0fff) {
              flags |= 8 /* F_INVISIBLE: tags, variation selectors supplement */;
              continue;
            } else {
              u = 32; // planes 2+: CJK extensions and the like have no 16-bit unit; separator
              key = cp;
              if (cp < 0x40000) sc = 9; // planes 2-3 are Han
            }
          } else {
            u = 32; // lone surrogate: invalid UTF-16, treat as a separator
            key = c;
          }
        } else {
          const v = F[c];
          sc = SC[c];
          if (v >= 4) {
            u = v - 4;
            key = u < 128 ? NORM[u] || u : u;
          } else if (v === 1) {
            u = 32;
            key = c;
          } else if (v === 2) {
            flags |= 8 /* F_INVISIBLE */;
            continue; // invisible: not even a separator, so "fr\u200Bee" -> "free"
          } else if (v === 3) {
            if (++markRun >= 3) zalgo = true; // zalgo: marks stacked on one character
            continue; // combining mark
          } else {
            at = -v - 1;
            rem = EXP[at];
            u = EXP[at + 1];
            key = c;
          }
        }
      }

      markRun = 0;
      if (sc !== 0) {
        const b = sc & 31;
        scripts |= 1 << b;
        counts[b]++;
        // A run of one styled character (ｗｗｗｗ = "lol", ８８８ = clapping) spells nothing; count
        // it once.
        if (sc & 32 && key !== prevKey) {
          styled++;
          if (c >= 0xff01 && c <= 0xff5e) wide++;
        }
        if (b <= 3 && i - parenAt > KAOMOJI_SPAN) tokMask |= 1 << b;
      }

      if (key === prevKey) {
        if (++run > maxRun) maxRun = run;
      } else {
        prevKey = key;
        run = 1;
        if (maxRun === 0) maxRun = 1;
      }

      for (let j = 0; ; ) {
        // ---- emit one output unit `u` (same logic as scanAscii) ----
        let lo: number;
        let cp: number;
        if (u < 128) {
          lo = NORM[u];
          cp = LEET[u];
          if (lo !== 0) {
            if (u >= 97) letters++;
            else if (u >= 65) {
              upper++;
              letters++;
            }
            if (pendingDot) flags |= 2 /* F_LINK */;
          } else if (cp !== 0) flags |= 4 /* F_SYMBOL */;
          if (u === 58) pendingColon = 1;
          else if (u === 47 && pendingColon > 0) {
            if (++pendingColon === 3) flags |= 2 /* F_LINK */;
          } else pendingColon = 0;
          pendingDot = u === 46 && prevWord;
        } else {
          lo = u;
          cp = u;
          letters++;
          pendingDot = false;
          pendingColon = 0;
        }

        if (lo !== 0) {
          norm[n++] = lo;
          h = Math.imul(h ^ lo, 0x01000193);
          prevWord = true;
        } else {
          if (n > 0 && norm[n - 1] !== 32) {
            norm[n++] = 32;
            hSpace = h;
            h = Math.imul(h ^ 32, 0x01000193);
          }
          prevWord = false;
          // End of a word: two of latin / cyrillic / greek inside one word = mixed script.
          if ((tokMask & (tokMask - 1)) !== 0) mixed = true;
          tokMask = 0;
        }

        if (cp !== 0) {
          if (m === 0 || compact[m - 1] !== cp) {
            compact[m] = cp;
            cflags[m++] = inTok ? 0 : 1 /* C_START */;
          } else if (!inTok) cflags[m - 1] |= 1;
          inTok = true;
        } else if (inTok) {
          cflags[m - 1] |= 2 /* C_END */;
          inTok = false;
        }
        // ---- next unit of an expansion ----
        if (++j === rem) break;
        u = EXP[at + 1 + j];
      }
    }
    if (inTok) cflags[m - 1] |= 2 /* C_END */;
    if (n > 0 && norm[n - 1] === 32) {
      n--;
      h = hSpace;
    }
    this.h = h & 0x3fffffff;
    this.normLen = n;
    this.compactLen = m;
    this.flags = flags;
    this.capped = i < src.length;
    this.maxRun = maxRun;
    this.letters = letters;
    this.upper = upper;
    if ((tokMask & (tokMask - 1)) !== 0) mixed = true;
    this.scripts = scripts;
    // CJK keyboards type fullwidth letters and digits as ordinary text (ｗｗｗ, ８８８, ＣＭ), so next
    // to han / kana / hangul they are not a disguise and do not count as styled.
    let wideOnly = false;
    if ((scripts & ((1 << 9) | (1 << 10) | (1 << 11))) !== 0) styled -= wide;
    else if (styled >= 3 && styled - wide < 3) wideOnly = true;
    this.anomaly = (mixed ? A_MIXED_SCRIPT : 0) | (styled >= 3 && !wideOnly ? A_STYLED : 0) | (zalgo ? A_ZALGO : 0) | (wideOnly ? A_WIDE : 0);
    let fb = 0;
    let fc = 0;
    for (let b = 2; b < 15; b++) if (counts[b] > fc) (fb = b), (fc = counts[b]);
    this.foreignScript = fb;
    this.foreignLetters = fc;
  }

  normString(): string {
    return decode(this.norm, this.normLen);
  }

  compactString(): string {
    return decode(this.compact, this.compactLen);
  }

  /** FNV-1a over the normalized surface (computed during the scan), folded to 30 bits so it stays a V8 small integer (fast Map key). */
  hash(): number {
    return this.h;
  }
}

function decode(buf: Uint16Array, len: number): string {
  let s = "";
  for (let i = 0; i < len; i += 4096) {
    s += String.fromCharCode.apply(null, buf.subarray(i, Math.min(len, i + 4096)) as unknown as number[]);
  }
  return s;
}
