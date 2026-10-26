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

// Visually confusable non-Latin letters folded to ASCII (Cyrillic / Greek lookalikes).
// NFKD already handles fullwidth, math alphanumerics, ligatures and most accents.
export const CONFUSABLES: Record<string, string> = {
  а: "a", в: "b", е: "e", ё: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", і: "i", ј: "j", ѕ: "s", ԁ: "d", ԛ: "q", ԝ: "w",
  А: "a", В: "b", Е: "e", К: "k", М: "m", Н: "h", О: "o", Р: "p", С: "c", Т: "t", У: "y", Х: "x", І: "i", Ј: "j", Ѕ: "s",
  α: "a", β: "b", ε: "e", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x",
  Α: "a", Β: "b", Ε: "e", Ζ: "z", Η: "h", Ι: "i", Κ: "k", Μ: "m", Ν: "n", Ο: "o", Ρ: "p", Τ: "t", Υ: "y", Χ: "x",
  ı: "i", ł: "l", ø: "o", đ: "d", ß: "s", æ: "a", œ: "o",
};

/*
 * Per-code-point fold table: the approach ICU uses for its own normalization data (precomputed
 * decompositions looked up per code point) instead of normalizing whole strings.
 *
 * For each non-ASCII code point we compute ONCE: NFKD decomposition -> drop combining marks and
 * format characters -> fold confusables -> lowercase -> classify, and store the resulting units.
 * Per message that is one Int32Array load per code unit: no String.normalize() call and no
 * intermediate string (measured before: whole-string NFKD cost ~10 ns/char on Cyrillic and
 * ~50 ns/char on expansion bombs).
 *
 * FOLD[c] for BMP code units:
 *   0       not computed yet (filled lazily; afterwards constant for a given Node/ICU version)
 *   1       separator (emit one space)
 *   2       drop, invisible format char (Cf: zero-width joiners, BOM...)  -> F_INVISIBLE
 *   3       drop, combining mark (Mn/Me: accents after decomposition)
 *   v >= 4  exactly one output unit (v - 4)
 *   v < 0   several units: EXP[-v - 1] = count, then the units (ligatures, NFKD bombs)
 * Output units are ASCII with case preserved (so caps counting still works), or lowercased
 * non-ASCII word characters; separators are emitted as 32.
 */
const FOLD = new Int32Array(65536);
const EXP: number[] = [];
const WORD_RE = /[\p{L}\p{N}]/u;
const MARK_RE = /[\p{Mn}\p{Me}]/u;
// Invisible = format chars plus every Default_Ignorable_Code_Point (Hangul fillers U+115F/1160/3164/FFA0,
// Mongolian selectors, CGJ...): UTS #39 / DerivedCoreProperties. All are dropped without a separator.
const FORMAT_RE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
const CONF_MAP = new Map<number, number>();
for (const k in CONFUSABLES) CONF_MAP.set(k.charCodeAt(0), CONFUSABLES[k].charCodeAt(0));

/** Fold one code point to output units (empty = drop). Cold path: once per distinct code point. */
export function foldCodePoint(cp: number): number[] {
  // Regional indicator symbols spell letters ("🇫🇷"): fold to a-z so they can't smuggle terms.
  if (cp >= 0x1f1e6 && cp <= 0x1f1ff) return [97 + cp - 0x1f1e6];
  const conf = CONF_MAP.get(cp);
  if (conf !== undefined) return [conf];
  const out: number[] = [];
  for (const ch of String.fromCodePoint(cp).normalize("NFKD")) {
    const d = ch.codePointAt(0)!;
    if (d < 128) out.push(d);
    else if (CONF_MAP.has(d)) out.push(CONF_MAP.get(d)!);
    else if (FORMAT_RE.test(ch) || MARK_RE.test(ch)) continue;
    else if (WORD_RE.test(ch)) {
      for (const l of ch.toLowerCase().normalize("NFKD")) {
        if (MARK_RE.test(l)) continue;
        const e = l.codePointAt(0)!;
        // Astral letters have no single 16-bit unit; treat as a separator.
        out.push(e < 128 ? e : CONF_MAP.get(e) ?? (e > 0xffff ? 32 : e));
      }
    } else out.push(32);
  }
  return out;
}

function foldBmp(c: number): number {
  const units = foldCodePoint(c);
  let v: number;
  if (units.length === 0 || FORMAT_RE.test(String.fromCharCode(c))) v = FORMAT_RE.test(String.fromCharCode(c)) ? 2 : 3;
  else if (units.length === 1) v = units[0] === 32 ? 1 : units[0] + 4;
  else {
    v = -(EXP.length + 1);
    EXP.push(units.length, ...units);
  }
  FOLD[c] = v;
  return v;
}

/**
 * Astral code points. Plane 1 (U+10000-1FFFF) holds emoji, math alphanumerics and regional
 * indicators, so it gets a flat table like the BMP (same encoding; a Map lookup per emoji was
 * measured ~3 ns/char slower). Planes 2+ (rare CJK extensions) use a small capped Map.
 */
const PLANE1 = new Int32Array(65536);
const ASTRAL = new Map<number, number[]>();
function foldAstral(cp: number): number[] {
  let u = ASTRAL.get(cp);
  if (u === undefined) {
    u = foldCodePoint(cp);
    if (ASTRAL.size < 4096) ASTRAL.set(cp, u);
  }
  return u;
}
function foldPlane1(cp: number): number {
  const units = foldCodePoint(cp);
  let v: number;
  if (units.length === 0) v = FORMAT_RE.test(String.fromCodePoint(cp)) ? 2 : 3;
  else if (units.length === 1) v = units[0] === 32 ? 1 : units[0] + 4;
  else {
    v = -(EXP.length + 1);
    EXP.push(units.length, ...units);
  }
  PLANE1[cp - 0x10000] = v;
  return v;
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
   *   >= 8 units and pure ASCII -> encodeInto + scanAscii over bytes (most chat)
   *   anything else             -> scanString(): fused per-code-point fold + emit
   * encodeInto both copies the string out and answers "is it ASCII?" in one native call
   * (UTF-8 bytes written == UTF-16 units read). Byte loops beat charCodeAt on sliced/cons
   * strings by ~2x (measured). Below 8 units the call overhead loses, so short messages take scanString.
   */
  run(text: string): void {
    const src = text.length > this.maxLen ? text.slice(0, this.maxLen) : text;
    if (src.length >= ENCODE_MIN) {
      const r = ENC.encodeInto(src, this.bytes);
      if (r.written === src.length && r.read === src.length) {
        this.route = 0;
        return this.scanAscii(this.bytes, r.written);
      }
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

    for (let i = 0; i < src.length && n < cap && m < cap; i++) {
      const c = src.charCodeAt(i);
      // Resolve this source unit to output units: `u` is the first, `rem` how many, `at` the
      // EXP cursor for expansions, `astral` the array for astral code points.
      let u: number;
      let rem = 1;
      let at = -1;
      let astral: number[] | null = null;
      let key: number;
      if (c < 128) {
        u = c;
        key = NORM[c] || c;
      } else {
        flags |= 1 /* F_NON_ASCII */;
        if (c >= 0xd800 && c <= 0xdfff) {
          const d = src.charCodeAt(i + 1);
          if (c <= 0xdbff && d >= 0xdc00 && d <= 0xdfff) {
            const cp = ((c - 0xd800) << 10) + (d - 0xdc00) + 0x10000;
            i++;
            if (cp < 0x20000) {
              let v = PLANE1[cp - 0x10000];
              if (v === 0) v = foldPlane1(cp);
              if (v >= 4) {
                u = v - 4;
                key = u < 128 ? NORM[u] || u : u;
              } else if (v === 1) {
                u = 32;
                key = cp;
              } else if (v === 2) {
                flags |= 8 /* F_INVISIBLE */;
                continue;
              } else if (v === 3) continue;
              else {
                at = -v - 1;
                rem = EXP[at];
                u = EXP[at + 1];
                key = cp;
              }
            } else {
              astral = foldAstral(cp);
              rem = astral.length;
              if (rem === 0) {
                flags |= 8 /* F_INVISIBLE: tags, variation selectors supplement */;
                continue;
              }
              u = astral[0];
              key = rem === 1 && u !== 32 ? (u < 128 ? NORM[u] || u : u) : cp;
            }
          } else {
            u = 32; // lone surrogate: invalid UTF-16, treat as a separator
            key = c;
          }
        } else {
          let v = F[c];
          if (v === 0) v = foldBmp(c);
          if (v >= 4) {
            u = v - 4;
            key = u < 128 ? NORM[u] || u : u;
          } else if (v === 1) {
            u = 32;
            key = c;
          } else if (v === 2) {
            flags |= 8 /* F_INVISIBLE */;
            continue; // invisible: not even a separator, so "fr\u200Bee" -> "free"
          } else if (v === 3) continue; // combining mark
          else {
            at = -v - 1;
            rem = EXP[at];
            u = EXP[at + 1];
            key = c;
          }
        }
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
        u = astral !== null ? astral[j] : EXP[at + 1 + j];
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
