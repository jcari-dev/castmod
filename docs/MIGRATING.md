# Migrating from a profanity filter

**What you'll get:** how to move from bad-words, obscenity, @2toad/profanity, leo-profanity or glin-profanity to castmod: the calls you use today and their castmod equivalents, how to bring your word list over, and what will behave differently. This is a how-to guide (Diátaxis).

Each section has a tested shim in [examples/](../examples/) that keeps the method names you already call, backed by castmod. The other libraries aren't installed for those tests. The calls quoted below come from each package's README and type definitions, at the version named. How the libraries compare on the same test messages is in [COMPARISON.md](COMPARISON.md).

## The short version

| you call today | in castmod |
|---|---|
| "does this contain a listed word?" | `cast.checkText(text).verdict === "block"` (content only), or `cast.check(msg)` for chat with flood and raid checks |
| "replace the listed words with `***`" | `cast.mask(text)`, which also hides disguised spellings (see [below](#masking-clean-censor)) |
| add or remove words | `cast.reload(rules)` with your updated list |
| whitelist | an `allow` rule with `overrides` naming your list rule |

## Bring your word list over

Your list becomes one phrase rule. Matching on both surfaces is what catches `g r u m b l e`, `GRUMBL3` and fullwidth spellings without listing each variant. Your whitelist becomes an allow rule.

<!-- from: examples/migrate-wordlist.mjs#wordlist -->
```js
/**
 * One phrase rule for your list, matched on both surfaces (so spaced-out and leet spellings match),
 * plus an allow rule for your whitelist, if any. Whole words by default, like most word filters.
 *   severity "block": a listed word is never OK (the closest match to isProfane / exists / check)
 *   severity "escalate": hand listed words to your AI tier or a moderator instead
 */
export function rulesFromWordList(words, { id = "wordlist", severity = "block", whitelist = [] } = {}) {
  // Entries with no letter or digit ("@$" in bad-words' list) fold to nothing and would make the rule invalid.
  const usable = (w) => /[\p{L}\p{N}]/u.test(w);
  const patterns = [...new Set(words.map((w) => String(w).trim()).filter(usable))];
  const rules = [];
  if (patterns.length) rules.push({ id, kind: "phrase", severity, forms: ["normalized", "compact"], patterns });
  const allowed = [...new Set(whitelist.map((w) => String(w).trim()).filter(usable))];
  if (allowed.length && patterns.length) rules.push({ id: `${id}.allow`, kind: "phrase", severity: "allow", patterns: allowed, overrides: [id] });
  return rules;
}
```

What it produces, written out:

```js
import { Cast } from "castmod";

const cast = new Cast({ rules: [
  { id: "wordlist", kind: "phrase", severity: "block", forms: ["normalized", "compact"], patterns: ["grumble", "snarfwad"] },
  { id: "wordlist.allow", kind: "phrase", severity: "allow", patterns: ["grumble island"], overrides: ["wordlist"] },
] });
cast.checkText("G R U M B L 3").verdict; // "block"
cast.checkText("the grumble island level").verdict; // "allow"
```

- **Keep the list private:** load it from a file outside your repository ([RULES.md](RULES.md)). Lists up to 200,000 patterns are supported.
- **Validation:** `rulesFromWordList` output is plain JSON, so it validates against [config.schema.json](config.schema.json).
- **Escalate instead:** use `severity: "escalate"` for words with legitimate uses, so your AI tier or a moderator decides instead of a hard block ([LIMITATIONS.md](LIMITATIONS.md) §5).

## What behaves differently

- **A third verdict.** Word filters answer yes or no. castmod answers `allow`, `block` or `escalate`, so context-dependent cases can go to an AI or a human. With only your word list loaded as `block`, you get just `allow` and `block`, which is the same yes or no as before.
- **Disguises.** castmod folds spacing, punctuation, leet digits, lookalike letters from other scripts, styled Unicode and invisible characters before matching ([EVASION.md](EVASION.md)). Some of these libraries do part of this, configured differently. Expect castmod to match more disguised spellings of the same list.
- **Whole words by default.** A listed word inside a longer word ("grumbleton") doesn't match. obscenity and `@2toad/profanity` with `wholeWord: false` match inside words. In castmod, opt in per rule with `embedded: "escalate"` (patterns of 6 or more characters).
- **Reasons and a trace.** `checkText` returns rule ids in `reasons`, and `explain()` shows the folded text, the match and the decision ([API.md](API.md)).
- **No built-in English list.** The libraries above ship word lists; castmod ships placeholders only. You bring the list, which is the same list you already maintain.
- **Chat behaviour, if you want it.** `cast.check({ text, userId, channelId, timestamp })` adds flood, repeat and raid checks. `checkText` leaves them out, which matches a word filter.

### Masking: clean, censor

`cast.mask(text, { char, keep, rules })` replaces matched words with a character. It works on the original text, so disguised spellings are hidden where they sit. Links and shapes are never masked, and an allow rule (your whitelist) keeps its phrase visible.

```js
import { Cast } from "castmod";

const cast = new Cast({ rules: [{ id: "wordlist", kind: "phrase", severity: "block", forms: ["normalized", "compact"], patterns: ["grumble"] }] });
cast.mask("you grumble"); // "you *******"
cast.mask("you g.r.u.m.b.l.e!", { char: "#" }); // "you #############!"
cast.mask("grumble", { keep: "first" }); // "g******"
```

Differences from the masking in these libraries:
- **One character per letter.** castmod replaces each letter with `char`. It doesn't use a fixed grawlix string like `@#$%&!` or `***` for the whole word.
- **Keep options.** `keep` is `"none"`, `"first"` or `"first-last"`; there's no keep-N-letters option.
- **Bad options throw.** Unknown or invalid options throw `ConfigError` instead of being ignored.

Masking or removing? Mask when the rest of the message is worth showing. Remove or hold on `block` when it isn't.

## bad-words (4.1.5)

| bad-words | castmod |
|---|---|
| `new Filter({ list })` | `new Cast({ rules: rulesFromWordList(list) })` |
| `filter.isProfane(text)` | `cast.checkText(text).verdict === "block"` |
| `filter.clean(text)` | `cast.mask(text)` |
| `new Filter({ placeHolder: "#" })` then `clean(text)` | `cast.mask(text, { char: "#" })` |
| `filter.addWords(...w)` / `filter.removeWords(...w)` | update your list, then `cast.reload(rulesFromWordList(list))` |
| `new Filter({ exclude })` | `rulesFromWordList(list, { whitelist })` |

<!-- from: examples/migrate-bad-words.mjs#shim -->
```js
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
```

## obscenity (0.4.6)

| obscenity | castmod |
|---|---|
| `new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers })` | `new Cast({ rules: rulesFromWordList(yourList) })`. castmod's folding is always on and takes no transformer setup. |
| `matcher.hasMatch(text)` | `cast.checkText(text).verdict === "block"` |
| `matcher.getAllMatches(text)` | `cast.explain({ text }).matches`. Positions are on castmod's folded surfaces. |
| `new TextCensor().applyTo(text, matches)` | `cast.mask(text)`, with no separate match step |

<!-- from: examples/migrate-obscenity.mjs#shim -->
```js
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
```

## @2toad/profanity (3.3.0)

| @2toad/profanity | castmod |
|---|---|
| `profanity.exists(text)` | `cast.checkText(text).verdict === "block"` |
| `profanity.censor(text)` / `CensorType.Word` | `cast.mask(text)` |
| `profanity.censor(text, CensorType.FirstChar)` | `cast.mask(text, { keep: "first" })` |
| `profanity.addWords([...])` / `removeWords([...])` | update your list, then `cast.reload(...)` |
| `profanity.whitelist.addWords([...])` | `rulesFromWordList(list, { whitelist })` |
| `new Profanity({ wholeWord: false })` | `embedded: "escalate"` on the rule (opt-in, 6+ characters) |
| `new Profanity({ languages: ["de"] })` | load your German list. castmod matches any script, but ships no language lists. |

<!-- from: examples/migrate-2toad-profanity.mjs#shim -->
```js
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
```

## leo-profanity (1.9.0)

| leo-profanity | castmod |
|---|---|
| `filter.check(text)` | `cast.checkText(text).verdict === "block"` |
| `filter.clean(text)` | `cast.mask(text)` |
| `filter.clean(text, "+", 1)` | `cast.mask(text, { char: "+", keep: "first" })` (no keep-N-letters beyond the first) |
| `filter.add([...])`, `filter.remove([...])`, `filter.clearList()` | update your list, then `cast.reload(...)` |
| `filter.addWhitelist([...])` | `rulesFromWordList(list, { whitelist })` |
| `filter.loadDictionary("fr")` | load your French list as rules |

<!-- from: examples/migrate-leo-profanity.mjs#shim -->
```js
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
```

## glin-profanity (4.0.1)

| glin-profanity | castmod |
|---|---|
| `checkProfanity(text, config).containsProfanity` | `cast.checkText(text).verdict === "block"` |
| `filter.isProfane(text)` | `cast.checkText(text).verdict === "block"` |
| `checkProfanity(...).profaneWords` | `cast.explain({ text }).matches` (rule and matched surface text) |
| `checkProfanity(...).processedText` | `cast.mask(text)` (one character per letter, not a `replaceWith` string) |
| `customWords` / `ignoreWords` | `rulesFromWordList(customWords, { whitelist: ignoreWords })` |
| `detectLeetspeak`, `normalizeUnicode` | always on in castmod ([EVASION.md](EVASION.md)) |

<!-- from: examples/migrate-glin-profanity.mjs#shim -->
```js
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
```

## After you switch

1. **Replay your logs first.** Run a sample of your own chat through both setups and read the differences before going live ([GETTING_STARTED.md](GETTING_STARTED.md)).
2. **Decide what escalates.** Move words with legitimate uses (reclaimed, educational) to `escalate` ([AGE_TIERS.md](AGE_TIERS.md), [LIMITATIONS.md](LIMITATIONS.md)).
3. **Add the AI step,** so escalations get a decision ([INTEGRATIONS.md](INTEGRATIONS.md#ai-cascade)).

## Next steps

- [COMPARISON.md](COMPARISON.md): how these libraries and castmod behave on the same test messages.
- [INTEGRATIONS.md](INTEGRATIONS.md): wire castmod to your chat platform.
- [API.md](API.md): `checkText`, `check`, `explain`, `reload`.
