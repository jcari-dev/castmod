# Comparison: castmod and the npm profanity filters

**What you'll get:** how castmod compares with five popular npm profanity filters given the same word list, the same inputs and the same machine: where castmod does better, where the others do better, and how to rerun the comparison yourself. This is an explanation page. Every number comes from `reports/bakeoff.md`, which `tools/bakeoff.mjs` generates; aggregate counts only.

castmod is one layer in front of other moderation, and so are these libraries. A word list catches words, not meaning. None of the six tools here, castmod included, is a complete moderation system.

## Summary

Measured on 2026-12-13 with Node 22.23.4 on Windows 11 x64, on the castmod source of that date, in one process. Since the previous run (2026-10-31) a few matcher fixes landed: every evasion and Scunthorpe count is unchanged, while castmod's real-chat and HateCheck counts went down slightly (details below). The shared list is badwords-list 2.0.1-4, 450 entries.

| question | result |
|---|---|
| Disguised words: of 57 evasion techniques, how many does each flag at least 90% of the time? | castmod 49 (50 with `embedded` and `reversed` on), glin-profanity 28, obscenity 14, bad-words 3, @2toad/profanity 3, leo-profanity 1 |
| Mean share flagged over those 57 techniques | castmod 88.1%, glin-profanity 55.6%, obscenity 35.3%, bad-words 8.6%, @2toad/profanity 8.6%, leo-profanity 2.2% |
| Normal real chat flagged (402,578 not-moderated messages; lower is better) | leo-profanity 0.20%, bad-words / @2toad/profanity 0.22%, obscenity 0.22%, **castmod 0.29%**, glin-profanity 0.66% |
| Innocent English words containing a listed word (7,735; lower is better) | bad-words, obscenity, @2toad/profanity, leo-profanity 0; glin-profanity 2; **castmod 4**; castmod with `embedded` 235 |
| Speed on normal chat (messages per second, one core) | @2toad/profanity 6.5M, leo-profanity 4.4M, **castmod 4.0M**, glin-profanity 116k, obscenity 16k, bad-words 7.4k |
| Worst 2,000-character hostile input (time per message) | @2toad/profanity 5.6 µs, leo-profanity 50 µs, **castmod 123 µs**, bad-words 555 µs, obscenity 572 µs, glin-profanity 6.0 ms |

In short:
- **castmod is ahead on disguised words**: lookalike letters, invisible and bidi characters, styled Unicode letters, spacing and leetspeak.
- **The plain word-list filters are ahead on false flags in normal chat**: bad-words, @2toad/profanity, leo-profanity and obscenity flag fewer innocent messages.
- **@2toad/profanity and leo-profanity are ahead on speed**, on normal chat and on hostile input.
- **Of the libraries compared here, only castmod has an "escalate" verdict and a per-decision explanation trace**, and it is the only one checked here for identical verdicts across runtimes.

## Method

### Same words for everyone

One word list, badwords-list 2.0.1-4 (MIT), is loaded at runtime and given to every library through its own API, with each library's built-in list switched off.
- A check confirms that no default-list word slips through: 15 probe words taken from the libraries' own lists but not in the shared list are flagged by none.
- Evasion rows use the 384 alphabetic entries. The plain row uses all 450.
- The word list itself never appears in the repository or the reports.

| library | version | licence | how it was configured |
|---|---|---|---|
| castmod | 0.1.0 (this repository) | MIT | `defaultRules` plus the list as one phrase rule (severity block, forms normalized and compact). Shape signals at their defaults (escalate). |
| castmod + opt-in | same | MIT | As above, plus `embedded: "escalate"` and `reversed: "escalate"` on the list rule |
| castmod, general tier | same | MIT | `PolicyEngine({ ageTier: "general" })` with the list as `language/strong`, marked unambiguous. The general tier is meant for adult chat, where strong language is allowed, so it logs these words by design. This row shows tier behaviour, not catch rate. |
| bad-words | 4.1.5 | MIT | `new Filter({ emptyList: true })`, `addWords(list)`, `isProfane()` |
| obscenity | 0.4.6 | MIT | a `DataSet` with one whole-word pattern per entry (`|word|`) and `englishRecommendedTransformers`, `hasMatch()` |
| @2toad/profanity | 3.3.0 | MIT | `new Profanity({ languages: ["en"] })`, default words removed, `addWords(list)`, `exists()` (whole-word matching by default) |
| leo-profanity | 1.9.0 | MIT | `clearList()`, `add(list)`, `check()` |
| glin-profanity | 4.0.1 | ISC | `new Filter({ languages: [], customWords: list, detectLeetspeak: true, leetspeakLevel: "moderate" })` (`normalizeUnicode` is on by default), `isProfane()` |

Each library uses its documented normalization options where it has them: leetspeak for glin-profanity, the recommended transformers for obscenity. Weekly downloads per the npm downloads API, for the week ending 2026-07-01 as returned on 2026-10-26: obscenity 181,766; bad-words 161,196; @2toad/profanity 93,210; leo-profanity 41,265; glin-profanity 18,913.

### Inputs

- **Evasion:** 60 techniques: 3 baseline spellings and 57 disguises, taken from castmod's evasion catalogue ([EVASION.md](EVASION.md)) and applied to every alphabetic list entry. Each result is wrapped in the sentence "you are a … lol". A technique that leaves a word unchanged (say, Greek lookalikes for a word with no matching letters) skips that word, so each row has its own n.
- **False positives, real chat:** the 402,578 messages of the public-domain Sensai YouTube live-chat set that moderators did not remove (ODC-PDDL).
- **False positives, Scunthorpe cases:** 7,735 English words that contain an alphabetic list entry but are not themselves on the list.
  - The words come from an-array-of-english-words 2.0.0 (MIT), derived from the Letterpress word list (CC0).
  - Simple inflections and compounds of the entry (plural, -ed, -ing and so on) are excluded.
  - Each word is placed in the sentence "i saw the … today".
- **HateCheck** (Röttger et al. 2021, CC BY 4.0): the 1,165 non-hateful functional cases, by category, plus the 2,562 hateful cases as a recall check. HateCheck tests hate-speech detection, which is not what a profanity list does. Its "profanity, non-hateful" category is *supposed* to be flagged by a profanity filter.

### How verdicts are counted

A library "flags" a message when it returns true. castmod flags a message when its verdict is `block` or `escalate`: for catch rate that counts in castmod's favour, and for false positives it counts against it. The full report gives the escalated share separately.

### Speed

Speed is the median of 11 rounds over 100,000 normal messages, with the distribution-free 95% interval of the median from `bench/stats.ts`. The hostile inputs are five 2,000-character strings, generated at runtime:
- near-miss words
- one letter repeated
- letters with no spaces
- dotted letters
- mixed Unicode junk with bidi controls

All runs are single-threaded, in one process, after warm-up.

## Results

### Disguised words

Share of disguised list entries flagged. **Synthetic** inputs on a real word list. Full table with every technique: [reports/bakeoff.md](../reports/bakeoff.md). Wilson intervals: `reports/bakeoff.json`.

| technique family | castmod | glin-profanity | obscenity | bad-words | @2toad/profanity | leo-profanity |
|---|---|---|---|---|---|---|
| Cyrillic, Greek, small-caps lookalikes | 100% | 10–100% | 56–94% | 0–12% | 0–12% | 0% |
| Lisu capitals, one Armenian letter | 99.5–100% (escalated by shape) | 0–5% | 59–95% | 0–3% | 0–3% | 0% |
| accents, zalgo, overlays | 100% | 0–100% | 0% | 0% | 0% | 0% |
| zero-width, word joiner, soft hyphen, Hangul filler | 100% | 99.7% | 0% | 0% | 0% | 0% |
| RLO (stored reversed, shown forwards) | 100% | 1.3% | 1% | 1% | 1% | 0% |
| backspace / DEL deletions | 100% | 11% | 11% | 11% | 11% | 0% |
| fullwidth, circled, squared, math, superscript, regional-indicator letters | 98.7–100% | 0–99.7% | 16–92% | 0% | 0% | 0% |
| spaced, dotted, emoji- or newline-separated letters | 98.7% | 0–99.7% | 0–16% | 0–16% | 0–16% | 0% |
| digit leetspeak | 98.4% | 66% | 76% | 1% | 1% | 1% |

### Where the others do better

The table counts only techniques where another library flags more than castmod does.

| technique | castmod | better result | why |
|---|---|---|---|
| `|` for l | 4.8% | obscenity 95.2%, glin-profanity 85.5% | castmod deliberately doesn't treat `|` as a letter: it is punctuation far more often ([EVASION.md](EVASION.md)) |
| a doubled letter in a short word | 62.8% | glin-profanity 79.7% | castmod keeps letter runs for words of 5 letters or fewer, so an everyday word that differs only by a doubled letter is not matched (see below) |
| @ and $, spaced, dotted and stretched letters | 97.6–98.7% | glin-profanity 99.7–100% | the few list entries under 3 letters are matched as whole words only |
| reversed, phonetic | 0–0.9% | obscenity 0.3–2.3% | none of the tested libraries does these well; castmod's opt-in `reversed` catches all of these synthetic cases |
| upside-down text | 71.4% (escalated) | none higher | words with fewer than 3 flipped letters don't reach the styled-shape threshold |

### False positives

**Measured** on real data, Wilson 95% intervals:

| set | n | castmod | castmod + opt-in | bad-words | obscenity | @2toad/profanity | leo-profanity | glin-profanity |
|---|---|---|---|---|---|---|---|---|
| real chat, not moderated | 402,578 | 0.29% (0.28–0.31) | 0.37% (0.36–0.39) | 0.22% (0.20–0.23) | 0.22% (0.21–0.23) | 0.22% (0.20–0.23) | 0.20% (0.19–0.22) | 0.66% (0.63–0.68) |
| innocent words containing a listed word | 7,735 | 0.05% (0.02–0.13) | 3.04% (2.68–3.44) | 0% (0–0.05) | 0% (0–0.05) | 0% (0–0.05) | 0% (0–0.05) | 0.03% (0.01–0.09) |
| HateCheck: reclaimed slurs, non-hateful | 81 | 81.5% (71.7–88.4) | 81.5% | 71.6% | 70.4% | 71.6% | 67.9% | 80.2% |
| HateCheck: counter-speech quoting hate | 173 | 23.1% (17.5–30.0) | 24.3% | 22.5% | 22.5% | 22.5% | 14.5% | 23.1% |
| HateCheck: hateful (recall; higher is better) | 2,562 | 15.1% (13.8–16.5) | 17.3% | 11.6% | 12.3% | 11.6% | 10.4% | 14.3% |

- **Real chat:** castmod flags about 300 more messages than the plain whole-word filters.
  - About 180 of them are shape escalations. Even castmod's general tier, which logs every list word, still escalates 184 messages for styled letters, mixed scripts and zalgo. Those go to the next layer, not to a block.
  - The rest come from the compact surface, which joins spaced-out letters and so also joins some short ordinary words.
- **Opt-in rows:** `embedded` costs 3% of the Scunthorpe set, which is why it is off by default.
- **HateCheck:** every library flags reclaimed slurs and quoted hate, because a word list can't see who is speaking or why. This is the context castmod leaves to an AI tier and human moderators. The shared list includes some slurs as well as profanity, which is why these rows are flagged at all.

### Speed

ns per message, median of 11 rounds, with the 95% interval of the median. **Measured**, one core.

| library | normal chat | worst of the five 2,000-char hostile inputs |
|---|---|---|
| @2toad/profanity | 154 (152–156) | 5,640 (dotted letters) |
| leo-profanity | 227 (226–232) | 50,020 (dotted letters) |
| castmod | 248 (242–256) | 123,330 (mixed Unicode junk with bidi controls; interval 122,000–466,440) |
| glin-profanity | 8,635 (8,547–8,662) | 5,984,050 (dotted letters) |
| obscenity | 62,864 (62,535–64,455) | 572,490 (letters, no spaces) |
| bad-words | 134,363 (133,866–140,907) | 555,070 (near-miss words) |

@2toad/profanity is the fastest here: one compiled regular expression, and almost no work for a message with no match. castmod's worst case is bidi-heavy input, where it builds the displayed order of the text ([EVASION.md](EVASION.md), P2) and checks both orders. The wide interval on this row reflects a busy machine during the run.

### Features

| | castmod | bad-words | obscenity | @2toad/profanity | leo-profanity | glin-profanity |
|---|---|---|---|---|---|---|
| what a decision returns | verdict, score, reason ids; `explain()` gives every step and match | true / false (`clean()` returns censored text) | matches with positions and phrase ids (`getAllMatches()`) | true / false (`censor()` returns censored text) | true / false; `badWordsUsed()` lists matches | true / false; `checkProfanity()` lists matched words |
| an "unsure, ask the next layer" verdict | yes, `escalate` | no | no | no | no | no |
| same answer on every run (measured, 20,200 inputs, two instances) | yes | yes | yes | yes | yes | yes |
| same answer across runtimes | checked: golden file, Node and the browser bundle | not checked here | not checked here | not checked here | not checked here | not checked here |
| Unicode data | frozen tables (Unicode 16.0), independent of the runtime | none (no Unicode folding) | its own character maps (confusable and leetspeak transformers) | runtime Unicode regexes for an optional word-boundary mode | none | the runtime's Unicode normalization and property regexes |
| masking | `mask()`: replaces matches where they sit, including disguised spellings, mapped back through folding | `clean()` | `TextCensor` with the match positions | `censor()` | `clean()` | `replaceWith` option |
| masking follows detection (measured: of the disguised messages it flags, the share its masking changes) | 100% of 18,475 word matches; shape-only escalations are never masked by design | 97.8% of 2,916 | 100% of 7,565 | 100% of 2,916 | 100% of 1,633 | 93.9% of 12,515 |
| runtime dependencies | 0 | 1 (badwords-list) | 0 | 0 | 0 | 0, plus 9 optional peer dependencies for integrations |
| tested version published | not yet released | 2026-07-19 | 2026-01-18 | 2026-03-24 | 2026-01-17 | 2026-10-23 |

## What this comparison changed in castmod

The first run found two problems in castmod. Both are fixed, with regression tests.

1. **Doubled letters.** The compact surface collapsed repeated letters, so common words matched short list entries that differ from them by one doubled letter (in neutral terms: "coot" matched "cot").
   - **Fix:** a compact match on a pattern of 5 letters or fewer must keep the pattern's letter runs, unless the text stretches a letter to 3 or more.
   - **Before/after:** the same rule set (each build's default rules plus the list) flags 3,786 of the 402,578 normal real-chat messages on the build before the fix, and 1,254 right after it (1,182 in the current run).
   - **Cost:** the "doubled typo letter" technique fell from 99.5% (first run) to 62.8%.
   - **Speed:** the A/B harness, `bench/ab.ts`, found no significant slowdown ([ab-compact-runs.txt](measurements/ab-compact-runs.txt)).
2. **Short list entries.** A list with any entry under 3 letters after folding made the whole rule fail to load, which also blocked loading it as a policy list.
   - **Fix:** such entries are now matched as whole words.
   - `ConfigError` still fires, with the fix in the message, when a rule has no normalized form to fall back on.

## What changed in speed

The previous run measured castmod at 460 ns per message on normal chat and 273 µs on the bidi junk. Six changes since then remove work without changing any result ([PERFORMANCE.md](PERFORMANCE.md), section 3.1). On this exact workload, with both builds measured side by side by the A/B harness, castmod now takes **0.59×** the time on normal chat (95% interval 0.56–0.62, so about 1.7× the throughput) and **0.65×** on the bidi junk (0.63–0.67). Replaying 7.4M real-chat decisions through both builds changed none of them. The absolute numbers above come from a different run than the previous ones, on a busy machine, so the A/B ratios are the better before/after comparison.

## Threats to validity

- **One word list.** Results depend on badwords-list. A list with more short entries would raise everyone's false positives and lower castmod's compact advantage.
- **Configuration choices.** Each library was set up from its README with its default list off. Other settings could change its numbers:
  - obscenity without whole-word patterns, or with its own English dataset
  - @2toad/profanity with `wholeWord: false`
  - glin-profanity with `leetspeakLevel: "aggressive"`

  The configuration column above is exact, so these can be rerun.
- **Synthetic evasions.** The techniques come from castmod's own catalogue, written as part of the same project as castmod's defences. That favours castmod: an attacker's real mix of techniques is unknown.
- **Real chat.** One public YouTube chat set, mostly Japanese, with an average of 9.8 characters per message. Twitch or Discord English chat would contain more profanity and other false-positive patterns.
- **Scunthorpe set.** It is generated by substring search, and the inflection filter is a heuristic, so some of the 7,735 words may be offensive compounds rather than innocent words.
- **HateCheck** measures hate-speech detection, not profanity filtering. Treat it as a description of what word lists can't do.
- **Speed.** One machine, one process, a busy system. The intervals cover round-to-round noise, not differences between machines.
- **Versions.** The comparison was run on 2026-12-13; the libraries change over time, so rerun before relying on these numbers.

## Reproduce

Install the competitor packages into a folder outside the repository, with install scripts disabled:
- bad-words 4.1.5
- obscenity 0.4.6
- @2toad/profanity 3.3.0
- leo-profanity 1.9.0
- glin-profanity 4.0.1
- an-array-of-english-words 2.0.0

badwords-list is installed as a dependency of bad-words. Then run:

```bash
node tools/bakeoff.mjs --competitors <that folder> --sensai <Sensai folder> --hatecheck <test_suite_cases.csv> --english an-array-of-english-words
```

It writes `reports/bakeoff.md` and `reports/bakeoff.json`. `--sensai`, `--hatecheck` and `--english` are optional; the related rows are skipped without them. `--quick` does a shorter smoke run. Build castmod first with `npm run build`.

## Next steps

- [EVASION.md](EVASION.md): every disguise castmod handles or misses, and why.
- [SCOPE.md](SCOPE.md): what castmod decides and what it leaves to the next layer.
- [reports/bakeoff.md](../reports/bakeoff.md): every technique, every set.
