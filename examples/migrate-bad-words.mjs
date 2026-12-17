// Moving from bad-words to castmod. Only the castmod side runs here; bad-words is not installed.
//
// bad-words 4.1.5 (README and dist/index.d.ts), the calls this replaces:
//   import { Filter } from "bad-words";
//   const filter = new Filter();                 // or new Filter({ list: [...] }), new Filter({ emptyList: true })
//   filter.isProfane(text)                       // boolean
//   filter.clean(text)                           // listed words replaced by *
//   filter.addWords(...words); filter.removeWords(...words)
//
// Tested in test/examples.test.ts.
import { Cast } from "castmod";
import { rulesFromWordList } from "./migrate-wordlist.mjs";

// #region shim
/** The bad-words calls people use, backed by cast. clean() is cast.mask(), with placeHolder as its char. */
export function createFilter({ list = [], exclude = [], placeHolder = "*" } = {}) {
  let words = [...list];
  const cast = new Cast({ rules: rulesFromWordList(words, { whitelist: exclude }) });
  const reload = () => cast.reload(rulesFromWordList(words, { whitelist: exclude }));
  return {
    cast,
    isProfane: (text) => cast.checkText(text).verdict === "block",
    clean: (text) => cast.mask(text, { char: placeHolder }),
    addWords: (...more) => { words.push(...more); reload(); },
    removeWords: (...less) => { words = words.filter((w) => !less.includes(w)); reload(); },
  };
}
// #endregion
