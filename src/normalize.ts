/**
 * Single-pass text normalizer.
 *
 * Writes two surfaces into reusable UTF-16 buffers (no per-message allocation):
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
const ASCII_NORM = new Uint8Array(128);
// Leetspeak folding for the compact surface (applied after lowercasing).
const ASCII_LEET = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  if ((c >= 48 && c <= 57) || (c >= 97 && c <= 122)) ASCII_NORM[c] = c;
  else if (c >= 65 && c <= 90) ASCII_NORM[c] = c | 0x20;
  ASCII_LEET[c] = ASCII_NORM[c];
}
const leet: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s" };
for (const k in leet) ASCII_LEET[k.charCodeAt(0)] = leet[k].charCodeAt(0);

// Visually confusable non-Latin letters folded to ASCII (Cyrillic / Greek lookalikes).
// NFKD already handles fullwidth, math alphanumerics, ligatures and most accents.
const CONFUSABLES: Record<string, string> = {
  а: "a", в: "b", е: "e", ё: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", і: "i", ј: "j", ѕ: "s", ԁ: "d", ԛ: "q", ԝ: "w",
  А: "a", В: "b", Е: "e", К: "k", М: "m", Н: "h", О: "o", Р: "p", С: "c", Т: "t", У: "y", Х: "x", І: "i", Ј: "j", Ѕ: "s",
  α: "a", β: "b", ε: "e", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x",
  Α: "a", Β: "b", Ε: "e", Ζ: "z", Η: "h", Ι: "i", Κ: "k", Μ: "m", Ν: "n", Ο: "o", Ρ: "p", Τ: "t", Υ: "y", Χ: "x",
  ı: "i", ł: "l", ø: "o", đ: "d", ß: "s", æ: "a", œ: "o",
};

// Lazily filled table for non-ASCII BMP code units: 0 = unknown yet, 1 = separator,
// 2 = drop (invisible / combining), otherwise lowercased code + 3.
const BMP = new Int32Array(65536);
const WORD_RE = /[\p{L}\p{N}]/u;
const DROP_RE = /[\p{Mn}\p{Me}\p{Cf}]/u;
for (const k in CONFUSABLES) BMP[k.charCodeAt(0)] = CONFUSABLES[k].charCodeAt(0) + 3;

function classifyBmp(c: number): number {
  let v = BMP[c];
  if (v !== 0) return v;
  const ch = String.fromCharCode(c);
  if (DROP_RE.test(ch)) v = 2;
  else if (WORD_RE.test(ch)) {
    const lo = ch.toLowerCase();
    v = (lo.length === 1 ? lo.charCodeAt(0) : c) + 3;
  } else v = 1;
  BMP[c] = v;
  return v;
}

const ENC = new TextEncoder();
/** Below this length the charCodeAt probe beats the native encodeInto call overhead (measured). */
const ENCODE_MIN = 8;

export class Normalizer {
  readonly norm: Uint16Array;
  readonly compact: Uint16Array;
  readonly compactFlags: Uint8Array;
  normLen = 0;
  compactLen = 0;
  flags = 0;
  /** Longest run of the same (case-folded) raw character. */
  maxRun = 0;
  letters = 0;
  upper = 0;

  constructor(private readonly maxLen: number) {
    // NFKD can expand text; give it headroom and clamp writes.
    this.norm = new Uint16Array(maxLen * 4 + 8);
    this.compact = new Uint16Array(maxLen * 4 + 8);
    this.compactFlags = new Uint8Array(maxLen * 4 + 8);
    this.bytes = new Uint8Array(maxLen * 3 + 8);
  }

  private readonly bytes: Uint8Array;

  run(text: string): void {
    let src = text.length > this.maxLen ? text.slice(0, this.maxLen) : text;
    if (src.length >= ENCODE_MIN) {
      // One native call copies the string out and tells us if it was pure ASCII
      // (UTF-8 bytes written == UTF-16 units read). Byte-array loops are much faster
      // than charCodeAt on sliced / cons strings.
      const r = ENC.encodeInto(src, this.bytes);
      if (r.written === src.length && r.read === src.length) return this.scanAscii(this.bytes, r.written);
      return this.scan(src.normalize("NFKD"), false);
    }
    // Short message: cheap ASCII probe; most chat is ASCII and never pays for NFKD.
    let ascii = true;
    for (let i = 0; i < src.length; i++) {
      if (src.charCodeAt(i) > 127) {
        ascii = false;
        break;
      }
    }
    if (!ascii) src = src.normalize("NFKD");
    this.scan(src, ascii);
  }

  /**
   * Hot path: pure-ASCII bytes. Same output as scan(), specialised for Uint8Array input with no
   * Unicode branches. Keep the two in sync (the fuzz tests compare them).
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

  private scan(src: string, ascii: boolean): void {
    const norm = this.norm;
    const compact = this.compact;
    const cflags = this.compactFlags;
    let inTok = false;
    const cap = norm.length - 2;
    let n = 0;
    let h = 0x811c9dc5;
    let hSpace = h;
    let m = 0;
    let flags = ascii ? 0 : F_NON_ASCII;
    let maxRun = 0;
    let run = 0;
    let prevRaw = -1;
    let letters = 0;
    let upper = 0;
    let prevWord = false; // previous emitted char was a word char (for link detection)
    const len = Math.min(src.length, cap);

    for (let i = 0; i < len; i++) {
      const c = src.charCodeAt(i);
      let lo: number; // lowercased word char, or 0 for separator
      let cp: number; // compact char, 0 = none

      if (c < 128) {
        lo = ASCII_NORM[c];
        cp = ASCII_LEET[c];
        if (lo !== 0) {
          if (c >= 65 && c <= 90) {
            upper++;
            letters++;
          } else if (c >= 97) letters++;
        } else if (cp !== 0) {
          flags |= F_SYMBOL;
        } else if (c === 46) {
          // '.' between word chars: "example.com"
          if (prevWord && i + 1 < len && ASCII_NORM[src.charCodeAt(i + 1) & 127] !== 0) flags |= F_LINK;
        } else if (c === 58 && src.charCodeAt(i + 1) === 47 && src.charCodeAt(i + 2) === 47) {
          flags |= F_LINK; // "://"
        }
      } else if (c >= 0xd800 && c <= 0xdfff) {
        // Astral plane (emoji etc.): separator.
        lo = 0;
        cp = 0;
      } else {
        const v = classifyBmp(c);
        if (v === 2) {
          flags |= F_INVISIBLE;
          continue; // invisible: not even a separator, so "fr​ee" -> "free"
        }
        if (v === 1) {
          lo = 0;
          cp = 0;
        } else {
          lo = v - 3;
          cp = lo < 128 ? ASCII_LEET[lo] : lo;
          letters++;
        }
      }

      // Repeated-run tracking on the folded raw stream.
      const key = lo !== 0 ? lo : c;
      if (key === prevRaw) {
        if (++run > maxRun) maxRun = run;
      } else {
        prevRaw = key;
        run = 1;
        if (maxRun === 0) maxRun = 1;
      }

      if (lo !== 0) {
        norm[n++] = lo;
        h = Math.imul(h ^ lo, 0x01000193);
        prevWord = true;
      } else if (n > 0 && norm[n - 1] !== SPACE) {
        norm[n++] = SPACE;
        hSpace = h;
        h = Math.imul(h ^ SPACE, 0x01000193);
        prevWord = false;
      } else prevWord = false;

      if (cp !== 0) {
        if (m === 0 || compact[m - 1] !== cp) {
          compact[m] = cp;
          cflags[m++] = inTok ? 0 : C_START;
        } else if (!inTok) cflags[m - 1] |= C_START; // collapsed into previous token's last char
        inTok = true;
      } else if (inTok) {
        cflags[m - 1] |= C_END;
        inTok = false;
      }
    }
    if (inTok) cflags[m - 1] |= C_END;
    if (n > 0 && norm[n - 1] === SPACE) {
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

  private h = 0;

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
