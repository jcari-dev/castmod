// Moving from obscenity to castmod. Only the castmod side runs here; obscenity is not installed.
//
// obscenity 0.4.6 (README), the calls this replaces:
//   import { RegExpMatcher, TextCensor, englishDataset, englishRecommendedTransformers } from "obscenity";
//   const matcher = new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers });
//   matcher.hasMatch(text)                       // boolean
//   matcher.getAllMatches(text, true)            // [{ startIndex, endIndex, ... }]
//   new TextCensor().applyTo(text, matches)      // matched spans replaced by grawlix
//
// Tested in test/examples.test.ts.
import { Cast } from "castmod";
import { rulesFromWordList } from "./migrate-wordlist.mjs";

// #region shim
/** hasMatch, getAllMatches and censoring, backed by castmod. TextCensor.applyTo becomes cast.mask(). */
export function createMatcher(words, { whitelist = [] } = {}) {
  const cast = new Cast({ rules: rulesFromWordList(words, { whitelist }) });
  return {
    cast,
    hasMatch: (text) => cast.checkText(text).verdict === "block",
    // explain() matches are positions on castmod's folded surfaces, not on the original string.
    getAllMatches: (text) => cast.explain({ text }).matches.filter((m) => m.accepted && m.rule === "wordlist"),
    censor: (text) => cast.mask(text),
  };
}
// #endregion
