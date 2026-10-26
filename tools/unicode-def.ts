/**
 * The DEFINITION of cast's Unicode folding. Dev/build-time only: it uses the host's ICU
 * (String.normalize, toLowerCase, \p{...}). tools/gen-unicode.ts runs it over every BMP and
 * plane-1 code point and freezes the results into src/unicode-tables.ts, so the runtime never
 * touches ICU and gives byte-identical results on every Node / runtime version.
 *
 * fold(cp) = NFKD -> drop combining marks and default-ignorables -> fold confusables ->
 * lowercase non-ASCII letters (ASCII keeps its case so caps counting still works) -> anything
 * that is not a letter or digit becomes a separator (32).
 */

// Visually confusable non-Latin letters folded to ASCII (Cyrillic / Greek lookalikes) plus a few
// Latin letters NFKD does not decompose. Hand-curated.
export const CONFUSABLES: Record<string, string> = {
  а: "a", в: "b", е: "e", ё: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", і: "i", ј: "j", ѕ: "s", ԁ: "d", ԛ: "q", ԝ: "w",
  А: "a", В: "b", Е: "e", К: "k", М: "m", Н: "h", О: "o", Р: "p", С: "c", Т: "t", У: "y", Х: "x", І: "i", Ј: "j", Ѕ: "s",
  α: "a", β: "b", ε: "e", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x",
  Α: "a", Β: "b", Ε: "e", Ζ: "z", Η: "h", Ι: "i", Κ: "k", Μ: "m", Ν: "n", Ο: "o", Ρ: "p", Τ: "t", Υ: "y", Χ: "x",
  ı: "i", ł: "l", ø: "o", đ: "d", ß: "s", æ: "a", œ: "o",
};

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
