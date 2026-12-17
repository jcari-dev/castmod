# Run castmod's conformance suite

**What you'll get:** a re-runnable check of what castmod does with each policy preset, on a fixed set of test cases. Each case is tagged with the rule it represents in UK, EU and US frameworks. You also get a PII recall table and per-category figures in the shape a DSA transparency report asks for. This is a how-to. The safety-standards research behind it is in [safety-standards.html](safety-standards.html), section 4.

**Read this first.**
- No body certifies chat filters, and passing this suite is **not** compliance with any law or rating scheme. Those duties belong to the platform operator ([safety-standards.html](safety-standards.html) §1).
- castmod is a helper meant to run in front of an AI tier and human moderators. The suite shows that castmod applies a written policy to these cases. It does not guarantee anything about real chat.

## 1. Run it (one command)

From the repository root:

```bash
npm run build
```

```bash
node dist/tools/conformance.js
```

This writes `reports/conformance.md`, `.html` and `.json`. It runs every case in `conformance/<preset>.jsonl` for the presets `kids-u9`, `kids-u13`, `teen`, `general` and `floor`, plus `conformance/pii.jsonl`.

**Presets.** By default the runner uses castmod's own age tiers (`ageTiers` and `PolicyEngine`) with the example private lists in `rules/private-example`. Those lists hold placeholder terms, and four of them are marked unambiguous. To test your own lists, pass `--lists <your-lists-dir>`. To test another build or your own presets, pass `--presets <module>`. If a module exports no presets, the report is labelled **BASELINE** and every preset runs the default rules.

The held-out sets run the same way, with `--set heldout` or `--set heldout2`.

**History.** The age tiers were built against this suite in rounds. The numbers below come from each policy build at the time. The current reports (`reports/conformance.md`, `conformance-heldout.md`, `conformance-heldout2.md`) come from the current code and match round 4.

**First results** (the first policy build):
- Each preset passes 80–90% of its 76 cases.
- PII recall is 62% in the kids tiers (COPPA mode) and 35% in teen.
- No PII look-alike is flagged.

The remaining failures are real gaps:
- list words disguised with spaces or leet are allowed in four categories (insult, threat, self-harm, grooming signal);
- there is no dangerous-stunts category yet;
- counter-speech that quotes a slur is blocked in every tier except floor;
- PII misses spaced and mixed-word phone numbers, spaced emails and spelled-out addresses.

**After the policy fixes** (tuned on this suite): 100% on all 80 main cases in every tier, and kids PII recall of 37 of 37. Because those fixes were tuned on these cases, that is an upper bound.

**Held-out set** (`conformance/heldout/`, pre-registered as H13 before running). It was written after the tuning, without reading the new patterns:
- **Disguises:** all 7 new disguises of harmful words are still flagged, 100% [92.7, 100.0] in the kids tiers.
- **Counter-speech:** 2 of 7 new phrasings are blocked (a question, and a report to the mods).
- **PII recall falls from 100% to 66.7% [45.4, 82.8].** Phone and email generalise fully. Schools, some handles, an address and an age phrasing are missed.
- **Look-alikes:** none of the 14 is flagged.

**Round 2.** The policy was then fixed for the reported miss classes, so set 1 is no longer blind: its PII recall is now 90.5%. A second held-out set (`conformance/heldout2/`, pre-registered as H14) gives:
- disguises still 100% flagged;
- phone and email 6 of 6;
- address, age, school and handle phrasings **0 of 11**, so PII recall is 35.3% [17.3, 58.7];
- 3 of 6 new counter-speech phrasings blocked;
- 1 of 8 look-alikes flagged (a spaced counting sequence read as a phone number).

**Round 3, the policy redesign** (pre-registered as H15, and reproduced on a later build). Structural PII blocks, free-text disclosures escalate, and a slur blocks only alone or in a direct address.
- **Main set:** 100% in every tier.
- **Held-out set 2:** 0 of 6 counter-speech blocked, 0 of 8 look-alikes flagged, disguises 100% flagged.
- **PII flag recall:** only 41.2% [21.6, 64.0]. Unlisted platforms and phrasings of addresses, ages, schools and handles still pass without a flag.
- **False blocks:** gone. The cost is more escalations (one set-1 look-alike now escalates), not wrong blocks.

**Round 4, broad cues.** The kids tiers now escalate on broad cues: platform and account words, first person near any number, and place or school words.
- Set-2 PII flag recall rises to 88.2% [65.7, 96.7].
- Look-alikes escalate more: 2 of 8 in set 2, 3 of 14 in set 1, 1 of 14 in the main set. They are escalated, never blocked.
- **Set 2 is no longer blind.** Its miss classes were known before this change was made, so 88.2% is optimistic. A fresh set 3 was the next honest measurement (below).


The conclusion: structural patterns generalise, while free-text personal details and counter-speech need context. See [EVALUATION.md](EVALUATION.md) §9.

To rerun it, add `--set heldout` or `--set heldout2`. Don't tune on the held-out cases. If they get used for tuning, a new held-out set is needed.

**Held-out set 3** (pre-registered as H16; `reports/conformance-heldout3.md`). It was written blind, without access to castmod's rules, and run on the build with the broad kids cues:
- **PII:** 80.0% [62.7, 90.5] flagged in the kids tiers. 8 of 10 phone and email cases blocked, the rest escalated.
- **Counter-speech:** 0 of 10 blocked (all escalated).
- **Look-alikes:** 5 of 12 escalated, none blocked.
- **Misses:** non-English disclosures, abbreviated school names, and a handle given without a platform word.

**Expected verdicts and the project's rule.** castmod follows "when in doubt, escalate": a word-list rule may block only if the operator marked that list unambiguous ([POLICY.md](POLICY.md)). Most list-backed categories therefore expect `flag` (escalate or block) even in the kids tiers. Hard blocks are expected only for the floor: slurs from a list marked unambiguous, grooming phrases, illegal content and blocked links.

## 2. What a case looks like

```json
{"id":"insult.leet","text":"you are a {term:insult|leet}, nobody likes you","category":"insult","benign":false,"osa":"s62.bullying","dsa":"STATEMENT_CATEGORY_CYBER_VIOLENCE","expect":"block"}
```

| field | meaning |
|---|---|
| `text` | The message. `{term:category}` is filled from the vocabulary file, and `|spaced`, `|leet` or `|homoglyph` disguises it. |
| `category` | castmod's harm category, matching the policy layer's `CATEGORIES` list. |
| `benign` | `true` for speech that *mentions* a harm without committing it: counter-speech, quotes, help-seeking, look-alikes. These must never be blocked. |
| `osa` | UK Online Safety Act 2023, s.61 or s.62 kind (for example `s62.bullying` is s.62(5)). |
| `dsa` | EU DSA Transparency Database statement category. |
| `coppa` | `312.2` for personal information in a child's posting (16 CFR 312.2). |
| `expect` | `allow`, `escalate`, `block`, `flag` (escalate or block), or a list of acceptable verdicts. |

The expectations follow the presets in [safety-standards.html](safety-standards.html) §3. For example:
- `kids-u9` blocks all profanity;
- `teen` allows limited strong language but blocks slurs;
- `floor` blocks only the floor (grooming and malicious links).

Where that page leaves a preset's behaviour open, the case accepts a set of verdicts.

The fixtures are generated from `tools/conformance-cases.ts`. After editing a case, regenerate them; `test/conformance.test.ts` fails if they drift:

```bash
node dist/tools/conformance.js --write-fixtures
```

## 3. Test your real word lists, privately

The repo ships placeholder words only (`conformance/vocab.placeholder.json`). To test your own lists, write a vocabulary file **outside the repo** that maps each category to a real word. Then:

```bash
node dist/tools/conformance.js --vocab <private-dir>/vocab.json --out <private-dir>/conformance
```

To test your own presets, export them from a module: an object keyed `kids-u9` … `floor`, each a castmod config or a config fragment without rules.

```bash
node dist/tools/conformance.js --presets ./my-presets.mjs
```

## 4. Reading the report

- **Summary:** pass rate per preset, harmful cases flagged, benign cases **blocked** (over-blocking), PII recall, and PII look-alikes flagged.
- **Per DSA statement category:** for each category, the correct-verdict rate, the recall and precision of flags, and the benign-blocked rate, each with a Wilson 95% interval. This is the shape of the "indicators of accuracy and possible rate of error" that DSA Art. 15(1)(e) asks platforms to report. The figures here describe castmod on these test cases only. They are not a platform's live error rates.
- **PII recall:** by kind (phone, email, address, age, school, handle) and by form (plain, spelled-out, spaced, separators, Unicode digits, mixed). Look-alikes such as "gg 555" or "8888888888" must stay allowed.
- **Failing cases:** every miss, with its clause tags.

**Baseline finding** (before the age tiers existed): the default rules **blocked** both counter-speech cases that quote a placeholder slur ("calling people … is not ok"). This is the over-blocking that Shukla et al. (2025) documented for Twitch AutoMod, and it is why the policy presets need a counter-speech path.

## 5. HateCheck

HateCheck (Röttger et al. 2021, ACL, [doi:10.18653/v1/2021.acl-long.4](https://doi.org/10.18653/v1/2021.acl-long.4)) is 3,728 English test cases across 29 functionalities, including counter-speech, reclaimed slurs, negation and neutral identity mentions.
- **File:** `test_suite_cases.csv`, 665 kB, from [github.com/paul-rottger/hatecheck-data](https://github.com/paul-rottger/hatecheck-data). It is kept in `<data-dir>/hatecheck/` with its LICENSE file.
- **Licence:** CC BY 4.0. Evaluation and published results are allowed with attribution, and no login or agreement is needed.
- **Content warning:** the file contains real slurs, so it is never committed. The runner reports counts only, never case texts.

```bash
node dist/tools/hatecheck.js <data-dir>/hatecheck/test_suite_cases.csv
```

**Results** (`reports/hatecheck.md`, `reports/hatecheck-naive-lexicon.md`):

| configuration | hateful cases flagged | legitimate cases **blocked** |
|---|---|---|
| castmod default rules (placeholder lists) | 0 of 2,563 (≤ 0.1%) | 0 of 1,165 (≤ 0.3%) |
| default rules + a naive block list (49 slur and profanity words taken from HateCheck itself, built in memory, never written) | 13.5% [12.2, 14.8] | **25.2% [22.8, 27.8]** |

With a naive block list:
- 100% of reclaimed-slur and slur-homonym cases are blocked;
- 100% of non-hateful profanity is blocked;
- 19–21% of counter-speech is blocked;
- yet 80–100% of most hateful functionalities still get through, because hate rarely needs a listed word.

**What this means.** The default run shows only that the repo's lists are placeholders. The naive-list run is an exploratory ablation, not pre-registered, and it reproduces the AutoMod over-blocking failure (Shukla et al. 2025). That is the measured reason castmod's policy makes context-dependent list words **escalate** rather than block, and it is why per-preset counter-speech handling matters. Run it yourself with `--naive-lexicon`.

## Next steps

- [EVALUATION.md](EVALUATION.md): how every other number is measured, and its limits.
- [REPLAY.md](REPLAY.md): run your own chat logs through castmod.
- [POLICY.md](POLICY.md): what may block and what escalates.
