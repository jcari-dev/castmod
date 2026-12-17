// Moving from @2toad/profanity to castmod. Only the castmod side runs here; @2toad/profanity is not installed.
//
// @2toad/profanity 3.3.0 (README), the calls this replaces:
//   import { profanity, Profanity, CensorType } from "@2toad/profanity";
//   profanity.exists(text)                       // boolean
//   profanity.censor(text, CensorType.Word)      // listed words replaced by grawlix
//   profanity.addWords([...]); profanity.removeWords([...])
//   profanity.whitelist.addWords([...])
//
// Tested in test/examples.test.ts.
import { Cast } from "castmod";
import { rulesFromWordList } from "./migrate-wordlist.mjs";

// #region shim
/** exists, censor, addWords, removeWords and whitelist.addWords, backed by cast. censor is cast.mask(). */
export function createProfanity(words = []) {
  let list = [...words];
  let allowed = [];
  const cast = new Cast({ rules: rulesFromWordList(list, { whitelist: allowed }) });
  const reload = () => cast.reload(rulesFromWordList(list, { whitelist: allowed }));
  return {
    cast,
    exists: (text) => cast.checkText(text).verdict === "block",
    // CensorType.Word -> every letter masked; CensorType.FirstChar -> keep the first letter.
    censor: (text, type = "Word") => cast.mask(text, { keep: type === "FirstChar" ? "first" : "none" }),
    addWords: (more) => { list.push(...more); reload(); },
    removeWords: (less) => { list = list.filter((w) => !less.includes(w)); reload(); },
    whitelist: { addWords: (more) => { allowed.push(...more); reload(); } },
  };
}
// #endregion
