// Moving from leo-profanity to castmod. Only the castmod side runs here; leo-profanity is not installed.
//
// leo-profanity 1.9.0 (README and src/index.d.ts), the calls this replaces:
//   const filter = require("leo-profanity");
//   filter.check(text)                           // boolean
//   filter.clean(text)                           // listed words replaced by *
//   filter.add([...]); filter.remove([...]); filter.clearList(); filter.list()
//   filter.addWhitelist([...])
//
// Tested in test/examples.test.ts.
import { Cast } from "castmod";
import { rulesFromWordList } from "./migrate-wordlist.mjs";

// #region shim
/** check, clean, add, remove, clearList, list and addWhitelist, backed by cast. clean is cast.mask(). */
export function createLeoFilter(words = []) {
  let list = [...words];
  let allowed = [];
  const cast = new Cast({ rules: rulesFromWordList(list, { whitelist: allowed }) });
  const reload = () => cast.reload(rulesFromWordList(list, { whitelist: allowed }));
  return {
    cast,
    check: (text) => cast.checkText(text).verdict === "block",
    // nbLetters 0 or 1 map to keep "none" / "first"; castmod has no keep-N-letters option.
    clean: (text, replaceKey = "*", nbLetters = 0) => cast.mask(text, { char: replaceKey, keep: nbLetters >= 1 ? "first" : "none" }),
    add: (more) => { list.push(...[more].flat()); reload(); },
    remove: (less) => { const drop = [less].flat(); list = list.filter((w) => !drop.includes(w)); reload(); },
    clearList: () => { list = []; reload(); },
    list: () => [...list],
    addWhitelist: (more) => { allowed.push(...[more].flat()); reload(); },
  };
}
// #endregion
