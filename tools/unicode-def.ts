/**
 * The DEFINITION of castmod's Unicode folding. Dev/build-time only: it uses the host's ICU
 * (String.normalize, toLowerCase, \p{...}). tools/gen-unicode.ts runs it over every BMP and
 * plane-1 code point and freezes the results into src/unicode-tables.ts, so the runtime never
 * touches ICU and gives byte-identical results on every Node / runtime version.
 *
 * fold(cp) = NFKD -> drop combining marks and default-ignorables -> fold confusables ->
 * lowercase non-ASCII letters (ASCII keeps its case so caps counting still works) -> anything
 * that is not a letter or digit becomes a separator (32).
 */

// Visually confusable non-Latin letters folded to ASCII (Cyrillic / Greek lookalikes) plus a few
// Latin letters NFKD does not decompose. Hand-curated and deliberately small (docs/EVASION.md):
// a lookalike earns a fold only if it is a common disguise for Latin text; everything else is
// left alone and noticed by shape (mixed script / styled), which escalates instead.
export const CONFUSABLES: Record<string, string> = {
  а: "a", в: "b", е: "e", ё: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", і: "i", ј: "j", ѕ: "s", ԁ: "d", ԛ: "q", ԝ: "w",
  А: "a", В: "b", Е: "e", К: "k", М: "m", Н: "h", О: "o", Р: "p", С: "c", Т: "t", У: "y", Х: "x", І: "i", Ј: "j", Ѕ: "s",
  α: "a", β: "b", ε: "e", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x",
  Α: "a", Β: "b", Ε: "e", Ζ: "z", Η: "h", Ι: "i", Κ: "k", Μ: "m", Ν: "n", Ο: "o", Ρ: "p", Τ: "t", Υ: "y", Χ: "x",
  ı: "i", ł: "l", ø: "o", đ: "d", ß: "s", æ: "a", œ: "o",
  ӏ: "l", һ: "h", ɑ: "a", ɡ: "g",
  // "Small caps" text generators: Latin letters with no decomposition. Also STYLED (below).
  ᴀ: "a", ʙ: "b", ᴄ: "c", ᴅ: "d", ᴇ: "e", ꜰ: "f", ɢ: "g", ʜ: "h", ɪ: "i", ᴊ: "j", ᴋ: "k", ʟ: "l", ᴍ: "m",
  ɴ: "n", ᴏ: "o", ᴘ: "p", ʀ: "r", ꜱ: "s", ᴛ: "t", ᴜ: "u", ᴠ: "v", ᴡ: "w", ʏ: "y", ᴢ: "z",
};

/**
 * Letters that are real Unicode letters but, in chat, almost only come out of "fancy text"
 * generators: small caps, the turned letters of upside-down text (ɐ ǝ ɥ ɹ ʍ ...: reversed AND
 * flipped, so folding cannot recover the word), and the Cherokee and Lisu letters that look like
 * Latin capitals. They are not folded (except small caps, above): they count as STYLED, so three
 * or more in a message escalate by shape. Fold for matching, shape for escalation.
 */
export const STYLED_LETTERS = "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘʀꜱᴛᴜᴠᴡʏᴢ" + "ɐǝɟƃɥᴉʞɯɹʇʍʎ";
const STYLED_SET = new Set([...STYLED_LETTERS].map((c) => c.codePointAt(0)!));
/** Cherokee (U+13A0-13FF, AB70-ABBF) and Lisu (U+A4D0-A4FF): whole blocks of Latin-capital lookalikes. */
function styledBlock(cp: number): boolean {
  return (cp >= 0x13a0 && cp <= 0x13ff) || (cp >= 0xab70 && cp <= 0xabbf) || (cp >= 0xa4d0 && cp <= 0xa4ff);
}

/** Explicit overrides for symbols that spell letters but have no decomposition. */
export function override(cp: number): number[] | null {
  if (cp >= 0x1f1e6 && cp <= 0x1f1ff) return [97 + cp - 0x1f1e6]; // regional indicators 🇦-🇿 (flags spell words)
  if (cp >= 0x1f150 && cp <= 0x1f169) return [65 + cp - 0x1f150]; // negative circled 🅐-🅩 (capital shapes)
  if (cp >= 0x1f170 && cp <= 0x1f189) return [65 + cp - 0x1f170]; // negative squared 🅰-🆉
  // Ideographic and halfwidth full stops act as dots in host names (UTS #46): fold to '.', which
  // is a separator on the normalized surface anyway but lets link detection see "a。b".
  if (cp === 0x3002 || cp === 0xff61) return [46];
  return null;
}

const WORD_RE = /[\p{L}\p{N}]/u;
const MARK_RE = /[\p{Mn}\p{Me}]/u;
// Invisible = format chars plus every Default_Ignorable_Code_Point (Hangul fillers U+115F/1160/
// 3164/FFA0, Mongolian selectors, CGJ, tags...): UTS #39 / DerivedCoreProperties.
const INVISIBLE_RE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
const CONF = new Map<number, number>();
for (const k in CONFUSABLES) CONF.set(k.charCodeAt(0), CONFUSABLES[k].charCodeAt(0));

export interface Fold {
  units: number[];
  /** Only meaningful when units is empty: true = invisible (sets F_INVISIBLE), false = combining mark. */
  invisible: boolean;
}

export function fold(cp: number): Fold {
  const ch0 = String.fromCodePoint(cp);
  if (INVISIBLE_RE.test(ch0)) return { units: [], invisible: true };
  const o = override(cp);
  if (o) return { units: o, invisible: false };
  const conf = CONF.get(cp);
  if (conf !== undefined) return { units: [conf], invisible: false };
  // Hangul syllables stay composed: decomposing them into jamo helps no rule and would make
  // 11,172 table expansions (most of the table size). They are word characters as-is.
  if (cp >= 0xac00 && cp <= 0xd7a3) return { units: [cp], invisible: false };
  const out: number[] = [];
  for (const ch of ch0.normalize("NFKD")) {
    const d = ch.codePointAt(0)!;
    if (d < 128) out.push(d);
    else if (CONF.has(d)) out.push(CONF.get(d)!);
    else if (INVISIBLE_RE.test(ch) || MARK_RE.test(ch)) continue;
    else if (WORD_RE.test(ch)) {
      for (const l of ch.toLowerCase().normalize("NFKD")) {
        if (MARK_RE.test(l)) continue;
        const e = l.codePointAt(0)!;
        // Astral letters have no single 16-bit unit; treat as a separator.
        out.push(e < 128 ? e : CONF.get(e) ?? (e > 0xffff ? 32 : e));
      }
    } else out.push(32);
  }
  return { units: out, invisible: false };
}

/**
 * Script bucket per code point, for the "weird shape" signals (UTS #39 section 5 mixed-script
 * detection, plus a per-channel script profile). Only letters and digits get a script; everything
 * else is 0 (Common). Bit 5 (STYLED) marks compatibility-only letter forms: fullwidth, math
 * alphanumerics, circled / squared / negative letters, superscripts... text people rarely type by
 * accident. Buckets are a FIXED list: castmod never grows language lists, it only notices shape.
 */
export const SCRIPT_BUCKETS = ["common", "latin", "cyrillic", "greek", "armenian", "arabic", "hebrew", "indic", "seasian", "han", "kana", "hangul", "georgian", "ethiopic", "other"] as const;
export const STYLED = 0x20;
const SCRIPT_RE: [number, RegExp][] = [
  [1, /\p{Script=Latin}/u],
  [2, /\p{Script=Cyrillic}/u],
  [3, /\p{Script=Greek}/u],
  [4, /\p{Script=Armenian}/u],
  [5, /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u],
  [6, /\p{Script=Hebrew}/u],
  [7, /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}]/u],
  [8, /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u],
  [9, /[\p{Script=Han}\p{Script=Bopomofo}]/u],
  [10, /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  [11, /\p{Script=Hangul}/u],
  [12, /\p{Script=Georgian}/u],
  [13, /\p{Script=Ethiopic}/u],
];
export function scriptClass(cp: number): number {
  // Regional indicators are flag emoji (🇵🇭) far more often than a disguise, and 。 is
  // punctuation: neither is a letter shape (real-chat replay, docs/real-chat.html). They still
  // fold for matching, so 🇫🇷🇪🇪 still hits "free".
  if ((cp >= 0x1f1e6 && cp <= 0x1f1ff) || cp === 0x3002 || cp === 0xff61) return 0;
  if (override(cp)) return 1 | STYLED; // negative circled/squared letters
  if (STYLED_SET.has(cp)) return 1 | STYLED;
  const ch = String.fromCodePoint(cp);
  if (!/[\p{L}\p{N}]/u.test(ch)) return 0;
  if (styledBlock(cp)) return 14 | STYLED;
  // Compatibility-only mapping to ASCII letters/digits (NFKD changes it, NFD does not) = styled.
  const nfkd = ch.normalize("NFKD");
  const styled = cp >= 128 && nfkd !== ch.normalize("NFD") && /^[A-Za-z0-9]+$/.test(nfkd.replace(/[\p{Mn}\p{Me}]/gu, "")) ? STYLED : 0;
  if (styled) return 1 | STYLED;
  if (cp < 128) return /[A-Za-z]/.test(ch) ? 1 : 0; // ASCII digits are Common
  for (const [b, re] of SCRIPT_RE) if (re.test(ch)) return b;
  return /\p{Script=Common}|\p{Script=Inherited}/u.test(ch) ? 0 : 14;
}
