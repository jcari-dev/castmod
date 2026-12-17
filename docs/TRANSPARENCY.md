# Transparency card: castmod 0.1.1

**What you'll get:** a release-level summary in the spirit of model cards: what castmod is for, what it must not be used for, what it was evaluated on, the measured results with confidence intervals, known failure modes, and every change that alters verdicts. It's updated with each release. This is an explanation page (Diátaxis), and it is not legal advice.

> **Not a guarantee.** castmod is one cheap layer of a moderation setup. It will miss harmful messages and will sometimes flag harmless ones. The operator remains responsible for moderation decisions and for legal compliance; get your own legal review. The software is provided "as is", without warranty ([LICENSE](../LICENSE)).

## Release

| | |
|---|---|
| version | 0.1.1 (npm package `castmod`) |
| engine fingerprint, default rules | `castmod-0.1.1/unicode-16.0-55dac82d/b720bc8ece5776f3` |
| runtime | Node 20+ and browsers (`castmod/web`); tests pass on Node 22.23, 24.24 and 26.15, Windows 11, plus a browser bundle equivalence test |

## Intended use

- A **first, cheap check** in front of AI moderation and human moderators, for high-volume live chat (Twitch, YouTube Live, Discord, in-app chat).
- Deciding cases that are facts, not judgements:
  - **block:** listed terms (including disguised spellings), listed domains, floods
  - **allow:** clearly clean chat
  - **escalate:** everything that needs context
- **Reducing cost and load:** fewer AI calls and fewer items in the human queue. The decisions stay with your AI and people.

## Out of scope

Don't use castmod:
- as the **sole decision-maker** for bans, account suspensions or anything with lasting consequences for a person
- for **legal, law-enforcement or child-safety determinations** without human review
- to judge **meaning**: sarcasm, intent, threats in context, quotes, reclaimed language or counter-speech
- on **non-text content**: images, voice, video, files, or the content behind links
- as a substitute for an operator's own **policy, appeals process and legal obligations**

## Evaluation data

| data | kind | size | what it can show | gaps |
|---|---|---|---|---|
| Sensai, YouTube live chat (Feb 2021), ODC-PDDL | **real** | 402,578 normal + 402,578 removed messages | false blocks and false escalations on real normal chat; how many removed messages castmod flags | no user ids, channels or timestamps, so behaviour checks weren't exercised. Mostly Japanese. Labels mark moderator removal, not ground-truth harm. Placeholder word lists. ([real-chat.html](real-chat.html)) |
| labelled corpus, `tools/corpus.ts`, seed 1337 | **synthetic** | 35,550 lines | that each folding and matching mechanism works and stays fixed | built from the same placeholder terms the rules use, so it isn't a real-world accuracy figure ([numbers.html](numbers.html) §2) |
| VTuber 1B, YouTube live chat with bans (52 streams, seed 7), ODC-PDDL | **real** | 1,997,014 messages, 305,385 user-stream pairs, 2,735 banned | whether the flood check flags real users, and whether it predicts bans | no message text, so only the rate check runs ([reports/behavior-vtuber.md](../reports/behavior-vtuber.md)) |
| simulated stream, `tools/simulate.ts` | **synthetic** | 22,319 messages | behaviour checks: floods, repeats, raids, hype | generated crowd behaviour ([numbers.html](numbers.html) §1) |

## Measured results (95% Wilson intervals)

| measure | result | 95% interval | data |
|---|---|---|---|
| normal real messages **blocked** | 0 of 402,578 | 0 to 0.0010% | real |
| normal real messages **escalated**, with a channel profile | 82 of 402,578 (0.0204%) | 0.0164% to 0.0253% | real |
| normal real messages escalated, no channel | 180 of 402,578 (0.0447%) | 0.0386% to 0.0517% | real |
| removed real messages **flagged** (escalated or blocked), with a channel | 5,245 of 402,578 (1.30%), mostly shape signals | 1.268% to 1.338% | real, placeholder lists: **effectively no real catch rate yet** |
| of which deleted by a moderator | 2,219 of 27,837 (7.97%) | 7.66% to 8.30% | real |
| known-bad messages allowed | 0 of 13,000 | 0 to 0.030% | synthetic |
| clean messages blocked | 0 of 22,000 | 0 to 0.018% | synthetic |
| clean messages flagged (all escalate, none block) | 159 of 22,000 (0.72%) | 0.62% to 0.84% | synthetic |
| simulated stream escalated to AI | 422 of 22,319 (1.89%) | 1.72% to 2.08% | synthetic |
| flood flags on real users (default limit) | 0 of 1,997,014 messages | 0 to about 1.5 per million (never-banned users) | real |
| known-hard evasions caught exactly | 100 of 550 (18.2%); 200 (36.4%) flagged | 15.2% to 21.6% | synthetic, reported, not gated |

The intervals are computed from the counts in [real-sensai.md](../reports/real-sensai.md) and [accuracy.md](../reports/accuracy.md), using the Wilson score method. The removed-message rate measures catch on moderator-removed text, which includes harmless messages from banned authors. It is neither recall nor precision. Speed: about 2.1–3.7 M msgs/s per core on real text, cache off ([real-chat.html](real-chat.html) §5), measured on one i9-13900K. Confidence intervals for speed: [PERFORMANCE.md](PERFORMANCE.md).

## Known failure modes

- **Context blindness:** warnings, quotes and counter-speech containing listed words are escalated, or blocked if the term is on a block list. Lexicon filters are documented to over-block such text ([LIMITATIONS.md](LIMITATIONS.md) §5).
- **Evasions it misses by default:** a term inside a longer token and reversed text (opt-in per phrase rule with `embedded` / `reversed`), phonetic spelling and new coded language. ASCII art is noticed by shape and escalated ([EVASION.md](EVASION.md)).
- **Non-Latin chat:** handled mostly by shape (mixed scripts, styled letters) rather than by understanding. Fullwidth text in a mostly-CJK channel is treated as normal.
- **Behaviour checks:** on real YouTube chat (VTuber 1B, 1,997,014 messages), the default flood limit flagged no one, including none of the 2,735 banned users. Repeat and raid detection is validated only on synthetic traffic ([reports/behavior-vtuber.md](../reports/behavior-vtuber.md)).
- **Empty lists:** the default rules contain placeholder abuse terms, so without your lists castmod catches almost no real abuse.

## Verdict changelog

Changes that alter verdicts for the same input and config:

| change | effect | where |
|---|---|---|
| Default shape scores lowered (char flood 20→15, caps 15→10) | hype like "NOOOOOOOO" no longer escalates on its own | `src/defaults.ts` |
| Fullwidth letters next to CJK text aren't styled; one repeated styled character counts once; `。` and flag emoji lose their script | fewer false escalations on Japanese chat | `src/normalize.ts`, Unicode tables |
| Fullwidth-only styling depends on the channel (normal in mostly-CJK channels); letters right after `(` or `（` don't count toward mixed script | real-chat false escalations 159 → 42 | `src/normalize.ts`, `src/engine.ts` |
| `new Cast()` with no rules uses `defaultRules` | previously threw `ConfigError`; no verdict changes for any config that was valid before | `src/engine.ts` |


## Next steps

- [LIMITATIONS.md](LIMITATIONS.md): the full list of limits.
- [SECURITY.md](../SECURITY.md): report an evasion privately.
- [safety-standards.html](safety-standards.html): which external frameworks castmod is designed to support, and the claims it must not make.
