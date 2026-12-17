// Moving from glin-profanity to castmod. Only the castmod side runs here; glin-profanity is not installed.
//
// glin-profanity 4.0.1 (README), the calls this replaces:
//   import { checkProfanity, Filter } from "glin-profanity";
//   checkProfanity(text, { detectLeetspeak: true })   // { containsProfanity, profaneWords, ... }
//   const filter = new Filter({ customWords: [...], ignoreWords: [...], replaceWith: "***" });
//   filter.isProfane(text)                             // boolean
//   filter.checkProfanity(text).processedText          // text with replacements
//
// Tested in test/examples.test.ts.
import { Cast } from "castmod";
import { rulesFromWordList } from "./migrate-wordlist.mjs";

// #region shim
/** isProfane and checkProfanity, backed by cast. processedText comes from cast.mask(). */
export function createGlinFilter({ customWords = [], ignoreWords = [] } = {}) {
  const cast = new Cast({ rules: rulesFromWordList(customWords, { whitelist: ignoreWords }) });
  return {
    cast,
    isProfane: (text) => cast.checkText(text).verdict === "block",
    checkProfanity: (text) => {
      const r = cast.checkText(text);
      // reasons are rule ids; explain() gives the matched surface text when you need the words.
      return { containsProfanity: r.verdict === "block", verdict: r.verdict, reasons: r.reasons, processedText: cast.mask(text) };
    },
  };
}
// #endregion
