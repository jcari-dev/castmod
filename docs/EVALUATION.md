# How castmod is evaluated

**What you'll get:** what each of castmod's quality and cost numbers measures, how sure each one is, what it does not show, and how to reproduce every one with a single command. This is an explanation page. To run your own logs, see [REPLAY.md](REPLAY.md). For what each dataset is, see [DATASHEETS.md](DATASHEETS.md).

This is the methodology behind every quality and cost number castmod publishes: what each number measures, how sure it is, and what it does not show. The measurement tools are:
- `tools/eval.ts`
- `tools/replay.ts`
- `tools/costmodel.ts`
- `tools/stats.ts`
- `tools/ablate-eval.ts`
- `tools/labelstudy.ts`

Gates live in `test/accuracy.test.ts` and `test/ablation.test.ts`.

**One command reproduces everything:**

```
npm run reproduce -- --data <data-dir>/sensai
```

Without `--data` it runs only the synthetic part. The round-2 hypotheses were written down in [PREREGISTRATION.md](PREREGISTRATION.md) before the analyses ran. In the public history the plan arrives in the same commit as the first results, so the history cannot show that order. Their outcomes are in section 9.

## 1. Which claims are synthetic and which are real

| Claim | Number | Data | Source |
|---|---|---|---|
| Known-bad lines let through as allow | 0 of 13,000 (95% CI upper bound 0.03%) | synthetic | `reports/accuracy.md` |
| Clean lines blocked | 0 of 22,000 (upper bound 0.02%) | synthetic | `reports/accuracy.md` |
| Simulated stream decided without AI | 98.11% [97.92, 98.28] | synthetic | `reports/accuracy.md` |
| Fewer AI calls on the simulated stream | 53x (CI 48x to 58x; 30 seeds 50x to 54x) | synthetic | `reports/accuracy.md`, `reports/seed-sweep.md` |
| Same, across traffic mixes | 7x (corpus worst case) to about 4,900x (real normal chat) | mixed | `reports/cost.md` |
| Normal real chat escalated | 0.020% [0.016, 0.025] with channel; 0.045% without. **In-sample:** the shape defaults were tuned on this data (§14) | **real** | Sensai Feb 2021, `reports/real-sensai.md` |
| Normal real chat blocked | 0 of 402,578. One-sided 95% Clopper-Pearson upper bound: 0.00074% | **real** | same; `reports/ablation.md` (H9) |
| Precision of a castmod flag at a 1% removal base rate | 22.9% (96.7% on Sensai's 50/50 split) | **real** rates, assumed base rate | `reports/real-sensai.md` (H10) |
| Selective risk at 99.94% coverage, base rate 1% | 0.987% (upper confidence bound 0.990%), against 1.000% for "allow everything" | **real** | `reports/real-sensai.md` (H11) |
| Moderator removals caught (escalated or blocked) | 1.315% [1.280, 1.350]; 0.155% without the shape rules | **real** | same |
| Removals a tier-0 filter could plausibly catch | about 5% from text alone, about 50% with per-user repeat data (section 5) | **real**, hand-labelled sample | `reports/real-sensai.md` |
| The same ceiling on moderator deletions, blind replication | 18.0% [13.3, 23.9] from text; 53.5% [46.6, 60.3] with repeat | **real**, pre-registered H7 | `reports/real-sensai.md` |
| Every block names a content rule or a behaviour throttle; runs are deterministic | 0 unexplained of 9,627 blocks | synthetic + real | `reports/ablation.md` (H9) |
| Default rate limit on real users | 0 flags on 1,997,014 messages (52 YouTube streams); 0 of 1,936,800 from never-banned users (upper bound about 1.5 per million) | **real**, with user IDs | VTuber 1B, `reports/behavior-vtuber.md` (H12, §17) |
| Tuned rate limit (burst 5, 1 per 2 s) vs real bans | flagged pairs 58× as likely to be banned [45.5, 74.7]; recall 1.1% | **real**, exploratory | same |

Synthetic numbers show that castmod does what its rules say, and that every disguise it claims to undo stays undone (the tests fail on a regression). They do not show how castmod does on real chat. The same project wrote the rules and the generator, so a perfect synthetic score is partly the two agreeing with each other.

## 2. Statistics

**Intervals.** Every rate is a proportion k/n and is reported with a Wilson score 95% interval (`tools/stats.ts`). Wilson stays inside [0, 1] and behaves at k = 0 and k = n, which is where castmod's headline numbers sit. For k = 0 the upper bound is about 3.8/n, so "0 of 13,000 missed" means "under 0.03% for this generator", not "never".

**What the intervals do not cover.** They assume independent samples, and none of castmod's data is fully independent:
- The synthetic corpus repeats lines. `reports/accuracy.md` shows the unique-text count next to every n: the 2,000 trap samples are only 38 distinct strings, and the 2,226 other-language samples are 30. For those rows the honest sample size is the unique count.
- Stream messages come in bursts from the same accounts (raids, floods), so behaviour-row intervals are too narrow.
- Real chat comes from a handful of streams in one month. Messages within a stream are correlated, and the interval says nothing about other streams, platforms or months.

**Seed sweep.** `node dist/tools/eval.js --sweep 30` regenerates the corpus and the stream for seeds 1 to 30 (`reports/seed-sweep.md`). Findings:
- Content metrics do not move at all (standard deviation 0.00%). Category sizes are fixed and every template behaves the same whatever words are drawn, so seed variance is not a source of uncertainty for them. The open question is how representative the templates are, and only real data answers that.
- The stream numbers move a little: decided 98.01% to 98.14%, savings 50.3x to 53.8x.
- Repeat detection moved from 56% to 70%, and the old 65% gate failed for 3 of 30 seeds. The cause is the simulator: some seeds give a repeater a line that normalizes to under 6 characters ("gg 😂😂" becomes "gg 1"). castmod exempts lines that short from per-user repeat checks on purpose (`RepeatConfig.minLen`). The report now also shows "repeater, trackable lines only", which is 70.0% on every seed. A new test checks the tier-0 contract on seeds 1 to 5, using the interval's lower bound.

## 3. The synthetic evaluation (`npm run eval`)

- **Corpus** (`tools/corpus.ts`): 35,550 labelled lines. They are 20,000 clean, 2,000 traps, 7,200 obfuscated placeholder abuse lines, 1,500 soft insults, 3,000 spam and scams, 1,300 blocked links, and 550 known-hard evasions that are reported but never gated. All abuse terms are fake placeholders.
- **Stream** (`tools/simulate.ts`): a 10-minute virtual live stream with 1,500 viewers, hype waves, flooders, repeaters, bot raids and legitimate look-alikes. Exactly 3% of its messages (`--bad-rate`) are replaced with bad corpus lines by a fixed formula.
- **Where the escalations come from** (seed 1337): 41% are injected spam lines, 41% the simulated bot raid, and 18% injected soft insults. With 0% injected bad lines, the stream still escalates 0.80% (125x), all of it from the raid.

## 4. The cost model (`tools/costmodel.ts`, `reports/cost.md`)

```
AI items, all to AI  = M x (1 - hBase)
AI items, cascade    = M x e x (1 - hEsc)
savings              = (1 - hBase) / (e x (1 - hEsc))
```

- **e** is the share of messages castmod escalates.
- **hEsc** is the answer-cache hit rate on escalations. `src/tier0.ts` dedupes by normalized text, both cached answers and identical in-flight requests.
- **hBase** is the same cache placed in front of an all-to-AI pipeline. The fair baseline caches too, because a cache is not something only castmod can have.
- **Price** is per message judged. Batching changes the number of requests, not the number of items billed, so it is not a cost lever.
- **Budget fallback** is not modelled. It caps spend by turning the excess into unresolved verdicts.
- **castmod's own CPU** is about $0.000003 per 1M messages, at 5M msgs/s per core and $0.05 per core-hour.

**Results.** 53x is one point in a range, and it rests on the simulated traffic mix:

| traffic | e | savings (no cache) |
|---|---|---|
| real normal chat, with channel | 0.020% | about 4,900x |
| real normal chat + removals, Sensai 50/50 sample | 0.090% | 1,106x |
| simulated stream with 0% to 10% injected bad | 0.80% to 4.51% | 125x to 22x |
| synthetic corpus, about 40% bad | 13.9% | 7.2x |

Caching moves the ratio by at most 2.5x in the grid, and helps both sides about equally when both are cached. On the simulated stream with both caches at their measured rates, savings are 47x against 53x uncached.

**Measured cache hit rates are optimistic.**
- The simulated stream hits 81% on escalations, because it reuses a small phrase list.
- The Sensai 50/50 file, replayed in file order, hits 65% on escalations and 53% on all messages. That file is grouped by author, so copies sit together. Treat it as an upper bound.
- Real hit rates need time-ordered logs.

**The model leaves out quality.** Anything castmod allows never reaches the AI, so tier-0's catch rate on bad traffic is a ceiling on the recall of castmod and AI together. On Sensai that ceiling is currently 1.3%. Quote savings next to that number until it moves.

## 5. Why recall on real moderator removals is low (Sensai, February 2021)

**Data.** The Sensai dataset (holodata, Hugging Face, ODC-PDDL) has 402,578 removed and 402,578 normal YouTube live-chat messages, text only. "Deleted" means a moderator removed that one message (27,837 rows). "Hidden" means the author was banned or hidden, so all of their messages are hidden, harmless ones included (374,741 rows).

**Measured with the harness** (`tools/replay.ts`, default rules, content checks only):
- 5,292 of 402,578 removals were escalated and none were blocked: 1.315% [1.280, 1.350] (`reports/real-sensai.md`).
- Most catches come from shape signals (styled text, mixed scripts, all caps, zalgo): without the shape rules, 625 (0.155%) remain.
- No word rule matched any real message, because the default rules are placeholders.
- By script, Latin-script messages make up 59% of removals but only 27% of normal chat.

**Repetition, measured on the whole files with no sampling.** The removal files are grouped by author, so a row identical to its neighbour approximates "the same user repeated the line":

| set | rows | identical to the previous row |
|---|---|---|
| deleted | 27,837 | 64.4% |
| hidden | 374,741 | 48.9% |
| normal | 402,578 | 1.8% |

**Hand-labelled sample.** A seeded stratified sample of 200 deleted and 200 hidden messages (`tools/labelstudy.ts`, seed 20261026) was categorised by hand. The labels are in `<data-dir>/sensai/sample-labels.txt` and contain no message text. Each message got one category:
- **W**: contains a term a real profanity, sexual or insult list would contain.
- **S**: spam shape inside one message, such as a phrase repeated many times, a long character or emoji flood, or a wall built from repetition.
- **X**: link, promotion or scam phrase.
- **C**: needs context. This covers insults without list words, trolling walls (news or novel excerpts, reversed text), political or xenophobic trolling, spoilers, backseating, meta talk, requests, and mentions of other streamers.
- **B**: nothing objectionable visible.

Separately, a message counts as **repeat-catchable** when it is identical to a neighbouring row and its normalized length is at least 6. castmod's per-user repeat check could act on it with user IDs.

| | deleted (n=200) | hidden (n=200) | all removals, weighted by stratum size |
|---|---|---|---|
| W (word list) | 2.5% | 2.0% | |
| S (in-message spam shape) | 20.5% | 1.5% | |
| X (links, promo, scams) | 0% | 0% | |
| C (needs context) | 17.5% | 7.0% | |
| B (nothing visible) | 59.5% | 89.5% | |
| **tier-0 from text alone (W+S+X)** | **23.0% [17.7, 29.3]** | 3.5% [1.7, 7.0] | **4.8% [2.4, 8.6]** |
| plus repeat-catchable | **56.0% [49.1, 62.7]** | 49.5% [42.6, 56.4] | **49.9% [43.1, 56.8]** |
| needs AI (C, not repeated) | 4.5% [2.4, 8.3] | 1.5% [0.5, 4.3] | 1.7% [0.1, 4.6] |
| no visible reason, not repeated | 39.5% | 49.0% | 48.3% |
| caught by castmod today | 0.5% | 0% | 0.15% (full data) |

**What this means:**
1. **A real word list alone barely helps.** About 2% of removals contain a list-style term. Upper bounds for tier-0 recall from text alone are about 23% on deliberate deletions and about 5% across all removals.
2. **The biggest text-only gap is in-message repetition (S, 20.5% of deletions).** These are walls of one phrase repeated dozens of times, mostly coordinated troll waves. castmod has since added a deterministic signal for this, `shape.repeated_phrase`, which escalates copy-paste walls ([RULES.md](RULES.md)). Short hype floods ("NOOOOO") are deliberately allowed and are counted in B, not S.
3. **Behaviour is the main lever.** About half of all removals are repeated lines from one author. Testing that needs user IDs and timestamps, which this dataset lacks (section 7).
4. **"Hidden" is a weak per-message label.** 89.5% of hidden messages look harmless, because the author was removed, not the message. Judge content rules on "deleted", or on per-message labels from another source.
5. **What needs the AI is small but real.** Insults without keywords, harassment written backwards, trolling walls and other-streamer drama need context. That is 4.5% of deletions when not repeated, and 17.5% of deletions counting repeated ones.

**How careful to be with these numbers.**
- One rater labelled the sample, so the labels carry one person's judgement, and no inter-rater agreement was measured.
- Category edges are fuzzy: crude banter versus insult, and request versus backseating.
- The repeat proxy assumes the files are grouped by author, which the dataset does not document.
- All of it comes from one month of mostly Japanese-language VTuber streams during an unusual troll wave.
- Read the bounds as "the order of magnitude achievable", not as forecasts.

## 6. Threats to validity

The threats are grouped by the taxonomy of Wohlin et al. (2012).

**Conclusion validity** (are the statistics right?)
1. **Non-independence.** Wilson intervals assume independent trials. The corpus repeats templates, stream messages come in bursts, and real chat is correlated within a stream. Intervals are therefore too narrow. Mitigation: unique-text counts, and seed sweeps for the synthetic side. For real data, no cluster-robust interval was possible, because Sensai has no stream IDs.
2. **Multiplicity.** Nine pre-registered hypotheses were tested with no correction, so one false "supported" is plausible by chance. Most margins are large (for example, H6b's ratio interval is [25.3, 34.1] against a threshold of 1). H7's text-only estimate, 18.0% against a lower bound of 17.7%, is the narrow one.
3. **Stratified interval.** The weighted ceiling's interval takes the wider of the stratified-normal interval and the weighted Wilson bounds. That is conservative but has no exact coverage guarantee.

**Internal validity** (is the cause what we say it is?)

4. **Circularity.** The rules and the synthetic data have the same author. Mitigation: real-data replay, and gates on invariants (zero wrong blocks, every block explained) rather than on scores alone.
5. **Rater effects.** One rater labelled every sample.
   - H7 was blind to castmod's verdict, to the repeat flag and to the stratum, so it rules out leakage from castmod's output into the labels.
   - H8's kappa of 0.98 is the same rater relabelling items seen about an hour earlier. Recall of distinctive texts explains much of it, so it is an upper bound on consistency and says nothing about agreement between raters.
   - A second, independent rater is the remaining fix.
6. **Repeat proxy.** "Identical to a neighbouring row" assumes the removal files are grouped by author. The very high adjacency rates (64% of deleted rows against 2% of normal chat) are consistent with that, but the dataset does not document it.

**Construct validity** (do the measures mean what we say?)

7. **Removal is not violation.** A removal reflects channel rules, author bans and moderator attention. "Hidden" labels whole authors: 89.5% of hidden messages look harmless. Unmoderated bad messages also sit in the "normal" set.
8. **"Plausibly catchable" is a ceiling, not a forecast.** It assumes a perfect detector within each category.
9. **Class balance.** Sensai is 50/50, which inflates precision. The report gives per-class rates and the false-flag rate instead.
10. **Placeholder rules.** Real lists will change both precision and recall.

**External validity** (does it generalise?)

11. **Domain shift.** The data covers one platform, one community, one month, mostly Japanese chat, and an unusual troll wave.
12. **No behaviour signal in real data.** Rate, repeat and raid are validated only on the simulator, so the "Honest numbers" bar is not met (section 9).
13. **Cost inputs.** Escalation rates come from non-representative traffic. Cache rates are optimistic. The AI price is a placeholder, and no live provider has been called.

## 7. Data roadmap: datasets that would test the behaviour checks

**Status, Oct 26, 2026.** VTuber 1B was downloaded and used (§17, §19). The five datasets in §18 were downloaded after a licence check. The current list of candidates, with licences checked against the Kaggle and Hugging Face APIs, is in [reports/data-candidates.md](../reports/data-candidates.md). The table below is the original roadmap. Its "Kaggle login needed" notes turned out to be wrong for single-file downloads of VTuber 1B.

| Dataset | Licence | Smallest useful file | User id / time / text | Labels | Tests | Gotchas |
|---|---|---|---|---|---|---|
| Twitch chat dataset Xqcow, Sodapoppin (kaggle.com/datasets/twitchspamtcc/twitch-chat-dataset-xqcow-sodapoppin) | "Unknown" | `xqcow.csv`, 53 MB | yes / yes / yes, plus first-message, mod, VIP and sub flags | `Banned` per message | rate, repeat, raid proxy, content | Licence unknown. How the ban label was produced is undocumented. Raw usernames: hash them on load. Kaggle login needed. |
| VTuber 1B (kaggle.com/datasets/uetchy/vtuber-livechat) | ODC-PDDL | `chats_2021-01.parquet` 67 MB + `ban_events.parquet` 27 MB | hashed id / yes / **no text** (body length only) | ban events per author and stream | rate, raid proxy (first appearance), bans | Cannot test repeat or content. Same source and period as Sensai. Kaggle login needed. |
| Daankular/twitch-chat (huggingface.co/datasets/Daankular/twitch-chat) | "other", no text | one channel, e.g. 142,884 rows, a few MB | numeric id / ms / yes, plus raw IRC tags (`first-msg`) | none | rate, repeat, raid (best) | Licence unclear. Real usernames (PII). No moderation labels, so it measures false flags only. |
| Sensai, other months (kaggle.com/datasets/uetchy/sensai) | ODC-PDDL | 0.3 to 11 MB per month | channel only | deleted / hidden | content, stability over months | No timestamps. Same caveats as February. |
| Discord Unveiled (arXiv 2502.00627) | the HF mirror says CC-BY-4.0 | per-server JSON | hashed / yes / yes | none | rate, repeat | **Avoid.** The original Zenodo record was withdrawn for personal-data reasons. |

**Recommended order:**
1. `xqcow.csv`: the only file with user, time, text and a ban label together. Its licence is unknown.
2. VTuber 1B January chats and ban events, for rate and raid against real bans.
3. One Daankular channel, for false-flag rates of the raid check on real `first-msg` traffic.

## 8. Reproduce

```
npm test                                          # all tests, including ablation, safety and seed gates
npm run reproduce                                 # synthetic: accuracy, cost, 30-seed sweep, ablations, H9
npm run reproduce -- --data <data-dir>/sensai   # + Sensai replays, real ablations, label study, selective risk (H1-H11)
npm run reproduce -- --data <data-dir>/sensai --vtuber <data-dir>/vtuber1b   # + behaviour vs real bans (H12)
```

For H12, first run `node tools/data/convert-vtuber.mjs <data-dir>/vtuber1b` once the files are there.

`--data` expects:
- `flagged.jsonl` and `nonflag.jsonl`, made by `tools/data/convert-parquet.mjs` from the Hugging Face parquet files;
- the label files `sample-labels.txt`, `labels-h7.txt` and `labels-h8.txt`, with the blind keys `blind-h7.key` and `blind-h8.key`.

A missing label file is replaced by the blind sheet needed to produce it, and its hypothesis is reported as pending. Outputs:
- `reports/ablation.md`, with the synthetic results, H9 and the hypothesis table;
- `reports/real-sensai.md`, with aggregates only, no message text;
- redacted per-message replays in `<data>/replay/`.

The with-channel replay gives 82 normal and 5,245 removed escalations (`reports/real-sensai.md`). The first ad-hoc replay ([real-chat.html](real-chat.html)) ran on an earlier build and also set a fixed user ID and 50 ms timestamps, so its counts differ.

## 9. Pre-registered hypotheses: outcomes

The plan was written down in [PREREGISTRATION.md](PREREGISTRATION.md) before the analyses ran. Numbers come from `reports/ablation.md` and `reports/real-sensai.md`.

| | Hypothesis | Prediction | Result | Verdict |
|---|---|---|---|---|
| H1 | Compact form is needed | missed > 0 without it | 2,397 of 13,000 bad lines missed (spaced, split and combined disguises) | supported |
| H2 | Whole-word matching is needed | clean blocked > 0 without it | 424 of 530 substring traps flagged, 106 clean lines **blocked** | supported |
| H3 | Rate limit is needed | flooders < 10% without it | 0.0% [0.0, 0.4] (full: 89.9%) | supported |
| H4 | Repeat and raid checks are needed | < 5% without them | repeaters 0.0% [0.0, 2.5], raid 0.0% [0.0, 1.6] | supported |
| H5 | Raid announcements are needed | friendly raid > 1% without them | 80.0% [72.9, 85.6] of a friendly raid flagged | supported |
| H6a | Anomaly signals make the real catches | catches drop > 50% without them | 5,292 → 4,670 (11.8% fewer) | **not supported** |
| H6b | The shape signals discriminate | ratio interval above 1 | removals are flagged 29.4× [25.3, 34.1] as often as normal chat | supported |
| H6c | Channel profile cuts false flags cheaply | normal flagged down, removals down < 15% | normal 180 → 82 (−0.024 pp [−0.032, −0.017]); removals −0.9% | supported |
| H7 | The recall ceiling replicates blind | inside round-1 intervals | text-only 18.0% [13.3, 23.9]; text + repeat 53.5% [46.6, 60.3] | supported (text-only near the lower edge) |
| H8 | Labelling is consistent | kappa ≥ 0.60 | kappa 0.98, binary agreement 99.0% | supported, but inflated by memory (threat 5) |
| H9 | Safety invariants hold | all hold | 8,600 corpus blocks all content rules; 1,027 stream blocks all behaviour throttles; 0 Sensai blocks; every run identical | supported |
| H10 | Precision is low at the natural base rate | below 10% at π = 1% | 22.9% (2.9% at π = 0.1%, 60.7% at 5%) | **not supported** |
| H11 | Coverage buys little risk reduction | risk ≥ 0.9·π | 0.987% at coverage 99.943%, against 1.000% for allow-all | supported |
| H12 | The rate check predicts real bans | risk ratio above 1, recall below 20% | VTuber 1B, 52 streams, 1,997,014 messages, 2,735 of 305,385 user-stream pairs banned: the default rate limit flagged **no pair** (0 flags on 1,936,800 messages from never-banned users), so the ratio is undefined | **not supported** (the default limit never fires on YouTube chat; see §17) |
| H13 | A held-out conformance set scores lower than the tuned set | kids-u13 pass rate drops at least 5 points; PII recall drops at least 10; look-alikes flagged at most 2 of 14 | pass rate 100% → 96.4% [87.9, 99.0] (−3.6); PII recall 100% → 66.7% [45.4, 82.8] (−33); look-alikes 0 of 14 | partly supported: the PII drop and look-alikes as predicted, the pass-rate drop smaller than predicted (disguise handling generalised) |
| H14 | Held-out set 2 (written after set 1's miss classes were fixed) | kids-u13: PII recall ≤ 85%; disguised harmful cases flagged ≥ 90%; counter-speech blocked ≤ 1 of 6; look-alikes ≤ 1 of 8 | PII recall 35.3% [17.3, 58.7] (phone and email 6 of 6; address, age, school and handle 0 of 11); disguises 100% [83.9, 100]; counter-speech blocked **3 of 6**; look-alikes 1 of 8 | (a), (b) and (d) supported; (c) **not supported** |
| H15 | The policy redesign after H14 (structural PII blocks, free-text PII escalates; a slur blocks only alone or in direct address) | kids-u13, held-out set 2: PII flag recall ≥ 80%; counter-speech blocked 0 of 6; look-alikes 0 of 8; disguises ≥ 90%. Main set 100% in every tier | main set 100% in every tier; counter-speech blocked 0 of 6; look-alikes 0 of 8; disguises 100%; PII flag recall **41.2% [21.6, 64.0]** (address, age, school and handle phrasings still pass unflagged: 10 of 17) | (b), (c), (d) and the main set supported; (a) **not supported** |
| H16 | Held-out set 3, written blind without access to the rules, run with broad kids cues | kids-u13: PII flag recall ≥ 70%; phone and email blocked ≥ 8 of 10; counter-speech blocked ≤ 1 of 10; look-alikes flagged ≤ 5 of 12, none blocked | PII flag recall 80.0% [62.7, 90.5]; phone and email blocked 8 of 10 (the other 2 escalate); counter-speech blocked 0 of 10 (all escalate); look-alikes flagged 5 of 12, blocked 0 | supported |
| H17 | The YouTube flood preset P (burst 5, 1 per 2 s), chosen on January, holds on February 2021 | risk ratio lower bound > 10; recall < 5%; < 200 false flags per 1M normal messages; ≥ 80% flagged before the ban | risk ratio 71.4 [49.6, 102.6]; recall 0.94% [0.59, 1.48]; 21 per 1M [upper 27]; 83.3% [60.8, 94.2] before the ban | supported. By the decision rule, the alternative A (burst 4, 1 per 3 s) replaces P, but only just (§19) |
| H18 | Repeat proxy (equal-length lines from one user) and the raid check's new-account premise, February 2021 | (a) proxy risk ratio lower bound > 1, recall < 10%; (b) new-account share higher in deletion-burst minutes; ≥ 50% of banned users had ≤ 3 messages before the ban | (a) 10.6 [8.5, 13.3], recall 3.91%; (b) ratio 1.26 [0.84, 2.92] over 39 burst minutes; 61.6% [59.4, 63.7] | (a) and the second part of (b) supported; the burst-minute ratio **not supported** (interval includes 1) |
| H19 | Default rules on five public datasets | see §18 | see §18 | 2 of 5 supported: over-blocking held in 10 languages and Turkish; Discord scam recall, Telegram false flags and Dota blocks **not supported** |

H10 and H11 were written down in addendum 1 before they were run. H13 (addendum 2) and H14 (addendum 3) were written down before their runs.

**What the two held-out rounds show.**
- **Structural patterns generalise.** Disguise folding, phone numbers and emails held at 100% on cases written without seeing the rules.
- **Free-text personal details don't.** After one round of fixes, set 1's PII recall rose from 66.7% to 90.5%, but that set was no longer blind. The fresh set 2 scored 35.3%: every new phrasing of an address, age, school or handle needs a new rule.
- **Counter-speech markers behave the same way.** Each fix covered the reported phrasings, then new phrasings failed (3 of 6).

The redesign tested in H15 removed the false blocks: no counter-speech blocked, and real normal chat in the kids tiers went from 7 blocks to 0 of 402,578. But soft-cue escalation still depends on which cues are listed, so held-out PII recall stayed at 41.2%.

After H15, broad cues were added to the kids tiers (escalate only). Set-2 PII flag recall rose to 88.2%, and 25% of its look-alikes now escalate. Set 2 had stopped being blind for those classes, so this is not a held-out result; it shows the trade-off instead. Recall comes from escalating more, which is exactly the AI tier's job.

H16 then measured those broad cues on a fresh set written blind, without access to the rules. PII flag recall was 80.0% [62.7, 90.5]: structural PII was mostly blocked, and most free-text disclosures escalated. No counter-speech was blocked. The price is attention, not harm: 5 of 12 innocent look-alikes go to the AI tier. The misses were non-English disclosures, abbreviated school names, and a handle given without a platform word. Broad escalation is the deterministic layer doing its job of routing hard cases to the AI, not detecting them.

This is the expected limit of a deterministic layer: free-text PII and counter-speech are context problems. For kids audiences the defensible design is to escalate them to the AI tier or a human, not to promise recall from word patterns.

**Exploratory results, not pre-registered:**
- Removing every shape rule changes **no** verdict on the synthetic data. On Sensai it cuts real catches from 5,292 to 625 (`reports/real-sensai.md`).
- Among the anomaly signals, removing `styled` loses 516 of the 5,292 real catches (9.8%), `mixedScript` 70 (1.3%), and `zalgo` 4 (0.1%).

## 10. Formal arguments

**Claim 1. The cascade's recall is bounded by tier 0.** Let B be the event "the message is bad", F the event "castmod escalates or blocks it", and A the event "the AI marks an escalated message bad". A blocked message is caught without the AI. An allowed message is never seen by the AI. So the cascade catches a bad message only if F happens, which gives
P(caught | B) = P(F ∧ (blocked ∨ A) | B) ≤ P(F | B).
The cascade's recall is at most tier 0's flag rate on bad traffic, whatever the AI's quality. On Sensai, P(F | B) = 1.315% [1.280, 1.350]. ∎

**Claim 2. The cost formula.** Let each of M messages escalate independently with probability e, and let a fraction h of escalations be answered from the cache. Then the expected number of AI judgements is E[N] = M·e·(1 − h), by linearity of expectation. The baseline is M·(1 − h_base). The ratio of expected costs is (1 − h_base)/(e(1 − h)), because the price per judgement cancels. Batching changes the number of requests, not N, so it does not enter. castmod's own CPU is an additive term, c·M, with c ≈ 3·10⁻¹² USD per message (0.2 µs at $0.05 per core-hour), which is negligible next to e·price whenever e ≥ 10⁻⁶. ∎

The hit rates are measured exactly by replaying the key sequence through an LRU of the configured size (`cacheHitRate`). Tier0's CLOCK cache approximates LRU, so its hit rate is close to this figure but not guaranteed to equal it.

**Claim 3. "0 of n" means at most about 3.8/n.** With k = 0, the Wilson upper bound is z²/(n + z²). That is 3.84/(n + 3.84) at z = 1.96. The exact one-sided bound solves (1 − p)ⁿ = 0.05, so p = 1 − 0.05^(1/n) ≈ 3.0/n: the rule of three (Hanley & Lippman-Hand 1983). The Wilson bound is the more conservative of the two. ∎

**Claim 4. The stratified estimator is unbiased.** Draw simple random samples without replacement within each stratum h, with population weight W_h = N_h/N. Then E[Σ W_h p̂_h] = Σ W_h p_h = p. The variance is Σ W_h² p_h(1 − p_h)/(n_h − 1), with the finite-population correction dropped as conservative, since n_h/N_h < 1% (Cochran 1977). ∎

**Claim 5. The 3% injection change reproduces the published stream exactly.** The old rule was h mod 100 < 3. The new one is (h mod 100) + (⌊h/100⌋ mod 100)/100 < 100·r. At r = 0.03 the left side is an integer plus a fraction in [0, 1), and integer + fraction < 3 ⟺ integer ≤ 2 ⟺ h mod 100 < 3. ∎ This is confirmed empirically: 98.11% and 22,319 messages, identical to before.

**Claim 6. H9's determinism check is sound but not complete.** Two fresh engines, given the same input sequence, produced the same SHA-256 of the verdict vector. That rules out hidden global state across runs. It is not a proof of determinism. That argument (no wall clock, no randomness, frozen Unicode tables) is made in [DESIGN.md](DESIGN.md). The test here only checks it.

## 11. Related work

- **Cascades.** Viola and Jones (2001) made the cheap-stages-first argument canonical: early stages reject most inputs so the expensive stage stays affordable. castmod is a two-stage cascade with a deterministic first stage. Unlike Viola–Jones, the first stage may not reject positives cheaply: its "allow" is final, so its recall bounds the system's (Claim 1). FrugalGPT (Chen, Zaharia & Zou, arXiv 2023; TMLR 2024) studies LLM cascades that escalate to costlier models only when needed. Our cost model is the two-stage special case, with a fixed, non-learned escalation rule and an explicit cache term.
- **Deferral and abstention.** Learning to defer (Madras, Pitassi & Zemel, NeurIPS 2018) and selective classification (Geifman & El-Yaniv, NeurIPS 2017) frame "decide only when confident, otherwise pass on" with learned confidence and risk guarantees. castmod's escalate verdict is a hand-designed abstention region with no learned calibration. This evaluation measures its empirical risk (wrong blocks: 0, upper bound 0.001% on real normal chat) and its coverage (99.9% decided) instead of guaranteeing them.
- **Rule-based moderation in practice.** Jhaver et al. (ACM TOCHI 2019) studied Reddit's AutoModerator and found that rule-based removal carries much of the volume but needs auditing and human oversight for the uncertain cases. That matches castmod's escalate-by-default design. Chandrasekharan et al. (CSCW 2018) found that most removals enforce community-specific norms. Our 17.5% "needs context" share of deletions, and the large "nothing visible" share, are consistent with that. Seering, Kraut and Dabbish (CSCW 2017) show that moderation actions on Twitch shape later behaviour, one reason behaviour signals matter in live chat.
- **Live-chat norm violations.** Moon et al. (EMNLP 2023) built NormVio-RT, 4,583 Twitch comments removed by moderators, and found that adding chat context improves violation detection substantially. This independently supports our finding that context-free single-message rules have a low recall ceiling.
- **Keyword and lexicon limits.** Davidson et al. (ICWSM 2017) show that lexicon methods confuse offensive language with hate speech. Sap et al. (ACL 2019) show that labels and models over-flag African American English. Both argue against a word list as a blocking signal without review. Our measurement fits: a list-style term appears in only about 2% of removals (section 5).
- **Statistics.** Wilson (1927) introduced the score interval. Brown, Cai and DasGupta (2001) and Agresti and Coull (1998) show the Wald interval's poor coverage and recommend Wilson, which is why every rate here uses it. Newcombe (1998) gives the hybrid-score interval for differences. Hanley and Lippman-Hand (1983) give the rule of three. Cohen (1960) gives kappa. Cochran (1977) covers stratified estimation.
- **Method.** Pre-registration follows Nosek et al. (PNAS 2018). The threat taxonomy follows Wohlin et al. (2012). Sanity-checking every headline metric before trusting it follows Kohavi, Tang and Xu (2020).

### References

- Agresti, A., & Coull, B. A. (1998). Approximate is better than "exact" for interval estimation of binomial proportions. *The American Statistician*, 52(2), 119–126. doi:10.1080/00031305.1998.10480550
- Brown, L. D., Cai, T. T., & DasGupta, A. (2001). Interval estimation for a binomial proportion. *Statistical Science*, 16(2), 101–133. doi:10.1214/ss/1009213286
- Chandrasekharan, E., Samory, M., Jhaver, S., et al. (2018). The Internet's hidden rules: An empirical study of Reddit norm violations at micro, meso, and macro scales. *Proc. ACM Hum.-Comput. Interact.* 2(CSCW), Article 32. doi:10.1145/3274301
- Chen, L., Zaharia, M., & Zou, J. (2023). FrugalGPT: How to use large language models while reducing cost and improving performance. arXiv:2305.05176. TMLR 2024.
- Cochran, W. G. (1977). *Sampling Techniques* (3rd ed.). Wiley. ISBN 978-0-471-16240-7
- Cohen, J. (1960). A coefficient of agreement for nominal scales. *Educational and Psychological Measurement*, 20(1), 37–46. doi:10.1177/001316446002000104
- Davidson, T., Warmsley, D., Macy, M., & Weber, I. (2017). Automated hate speech detection and the problem of offensive language. *Proc. ICWSM* 11(1), 512–515. doi:10.1609/icwsm.v11i1.14955
- Geifman, Y., & El-Yaniv, R. (2017). Selective classification for deep neural networks. *NeurIPS 2017*. arXiv:1705.08500
- Hanley, J. A., & Lippman-Hand, A. (1983). If nothing goes wrong, is everything all right? Interpreting zero numerators. *JAMA*, 249(13), 1743–1745. PMID 6827763
- Jhaver, S., Birman, I., Gilbert, E., & Bruckman, A. (2019). Human-machine collaboration for content regulation: The case of Reddit Automoderator. *ACM TOCHI*, 26(5), Article 31. doi:10.1145/3338243
- Kohavi, R., Tang, D., & Xu, Y. (2020). *Trustworthy Online Controlled Experiments*. Cambridge University Press. doi:10.1017/9781108653985
- Madras, D., Pitassi, T., & Zemel, R. (2018). Predict responsibly: Improving fairness and accuracy by learning to defer. *NeurIPS 2018*. arXiv:1711.06664
- Moon, J., Lee, D.-H., Cho, H., et al. (2023). Analyzing norm violations in live-stream chat. *EMNLP 2023*, 852–868. arXiv:2305.10731
- Newcombe, R. G. (1998). Interval estimation for the difference between independent proportions: comparison of eleven methods. *Statistics in Medicine*, 17, 873–890.
- Nosek, B. A., Ebersole, C. R., DeHaven, A. C., & Mellor, D. T. (2018). The preregistration revolution. *PNAS*, 115(11), 2600–2606. doi:10.1073/pnas.1708274114
- Sap, M., Card, D., Gabriel, S., Choi, Y., & Smith, N. A. (2019). The risk of racial bias in hate speech detection. *ACL 2019*, 1668–1678. doi:10.18653/v1/P19-1163
- Seering, J., Kraut, R., & Dabbish, L. (2017). Shaping pro and anti-social behavior on Twitch through moderation and example-setting. *CSCW 2017*, 111–125. doi:10.1145/2998181.2998277
- Uechi, Y. (2021). Sensai: Toxic chat dataset (dataset, ODC-PDDL). https://huggingface.co/datasets/holodata/sensai
- Viola, P., & Jones, M. (2001). Rapid object detection using a boosted cascade of simple features. *CVPR 2001*, I-511–I-518. doi:10.1109/CVPR.2001.990517
- Wilson, E. B. (1927). Probable inference, the law of succession, and statistical inference. *JASA*, 22(158), 209–212. doi:10.1080/01621459.1927.10502953
- Wohlin, C., Runeson, P., Höst, M., Ohlsson, M. C., Regnell, B., & Wesslén, A. (2012). *Experimentation in Software Engineering*. Springer. doi:10.1007/978-3-642-29044-2

The following references were added in round 3. Each comes from the literature map ([literature.html](literature.html)), which gives a link for each.
- Arp, D., et al. (2022). *USENIX Security 2022*. https://www.usenix.org/conference/usenixsecurity22/presentation/arp (pitfalls of ML evaluation, including base rates).
- Chow, C. K. (1970). *IEEE Transactions on Information Theory*. doi:10.1109/TIT.1970.1054406 (the reject option).
- Clopper, C. J., & Pearson, E. S. (1934). *Biometrika*. doi:10.2307/2331986 (exact binomial intervals).
- El-Yaniv, R., & Wiener, Y. (2010). *JMLR* 11. https://jmlr.org/papers/v11/el-yaniv10a.html (selective classification).
- Elkan, C. (2001). *IJCAI 2001*. https://mlanthology.org/ijcai/2001/elkan2001ijcai-foundations (cost-sensitive learning).
- Frénay, B., & Verleysen, M. (2014). *IEEE TNNLS*. doi:10.1109/TNNLS.2013.2292894 (label noise).
- Gebru, T., et al. (2021). *CACM*. doi:10.1145/3458723 (datasheets for datasets).
- Jitkrittum, W., et al. (2023). *NeurIPS 2023*. https://papers.neurips.cc/paper_files/paper/2023/file/1f09e1ee5035a4c3fe38a5681cae5815-Paper-Conference.pdf (when confidence-based deferral fails).
- Kapoor, S., & Narayanan, A. (2023). *Patterns*. doi:10.1016/j.patter.2023.100804 (leakage).
- Northcutt, C. G., et al. (2021). *NeurIPS Datasets and Benchmarks*. arXiv:2103.14749 (label errors in test sets).
- Röttger, P., et al. (2021). HateCheck. *ACL 2021*. https://aclanthology.org/2021.acl-long.4
- Saito, T., & Rehmsmeier, M. (2015). *PLOS ONE*. doi:10.1371/journal.pone.0118432 (precision-recall under class imbalance).
- Sap, M., et al. (2022). *NAACL 2022*. https://aclanthology.org/2022.naacl-main.431 (annotator beliefs and identities).
- Shukla, et al. (2025). *ACL 2025*. arXiv:2506.07667 (audit of Twitch AutoMod).

## 12. Deviations from the pre-registered plan

1. **H7 flood threshold.** H7 labelling made explicit one edge the frozen definitions left implicit. Character or emoji floods count as S only when long (roughly 40 or more repeated units). Shorter hype floods are B. This matches how round 1 treated them (for example, "yeeeeeees" was B and a 100-character flood was S), but it was not written down before labelling.
2. **H9 data.** H9 counted throttle blocks on the simulated stream as "behaviour", as planned. The stream has no content blocks, because injected bad lines are not used in the H9 run.
3. **Kappa interpretation.** H8 was reported as supported by its pre-registered threshold. Section 6 explains why it is weak evidence.
4. **H11 thresholds.** The plan named escalate thresholds up to 100 and ∞. The engine requires escalate < block (80), so the sweep stops at 79 (`src/validate.ts`). Thresholds 30 to 79 give identical verdicts on Sensai, because the shape signals escalate through floors, not scores.

## 13. Coverage needs its risk: selective risk, base rate and cost matrix

**"98% decided" is coverage.** In the selective-classification literature, coverage means nothing without the *selective risk*, the error rate on what was decided (Chow 1970; El-Yaniv & Wiener 2010; Geifman & El-Yaniv 2017). castmod's escalate verdict is Chow's reject option.

**Results on Sensai, reweighted to a natural base rate** (`reports/real-sensai.md`):

| π (removal base rate) | precision of a flag | coverage | selective risk | 95% upper confidence bound | "allow everything" risk |
|---|---|---|---|---|---|
| 0.1% | 2.9% | 99.954% | 0.099% | 0.100% | 0.100% |
| 1% | 22.9% | 99.943% | 0.987% | 0.990% | 1.000% |
| 5% | 60.7% | 99.892% | 4.940% | 4.944% | 5.000% |

**What this means.** With today's placeholder rules, castmod's decisions on moderator removals are almost exactly "allow everything", plus a few escalations. The upper confidence bound holds for this sample under i.i.d. assumptions it doesn't meet, as threats 1 and 11 explain. The precision figure is why a flag must escalate rather than block: at a 1% base rate, about 77% of flags are not removals.

**The cost matrix** (Elkan 2001). `expectedCost()` in `tools/costmodel.ts` prices four outcomes: a false allow, a false block, an AI call, and the AI's own misses and false positives. `reports/real-sensai.md` runs four illustrative scenarios at π = 1%. The cascade costs within 1% of "allow everything" in all four. "All to AI" is cheaper than both only when the AI is both cheap and very precise.

**Claim 7 (cost matrix).** Write the per-class verdict shares as a, e and b (allow, escalate, block), the AI's recall as r and its false-positive rate as f. The expected cost per message is:

E[cascade] = π[a_bad·C_FA + e_bad((1−r)C_FA + C_AI)] + (1−π)[b_good·C_FB + e_good(f·C_FB + C_AI)]

E[all-AI] = π[(1−r)C_FA + C_AI] + (1−π)[f·C_FB + C_AI]

E[allow-all] = π·C_FA

Each line follows from the law of total expectation over class and verdict. When a_bad → 1 and e is small, E[cascade] → E[allow-all]. "All to AI" then beats both exactly when π·r·C_FA > C_AI + f(1−π)C_FB. ∎

**Warning on deferral** (Jitkrittum et al. 2023). Escalating on low confidence is known to break when the downstream expert is a specialist, when labels are noisy, or when deployment data shifts from test data. All three apply to castmod: an AI moderator, moderator labels, and one month of one community. Measure the cascade as a whole on fresh data before trusting any of the numbers above (Madras et al. 2018).

## 14. Leakage and held-out data

Rules tuned while looking at the test data count as leakage (Kapoor & Narayanan 2023). Two of castmod's real-data fixes were made **on** Sensai February 2021:
- the first cut false escalations from 1,494 to 159;
- the second cut them from 159 to 42.

The current count is 82 of 402,578 with a channel profile and 180 without (`reports/real-sensai.md`).

So the normal-chat false-escalation rates (0.045% and 0.020%) are **training-set** figures. The removal-side numbers and the hand-labelled ceilings are less affected, because no fix targeted removals, but they share the same month.

**What this needs:** freeze the rules (the policy fingerprint), then evaluate on held-out data split by time and channel. The cheapest held-out set is another month of the same Sensai dataset (ODC-PDDL, 0.3–11 MB per month). VTuber 1B (H12) is held out by construction, but it has no text.

## 15. Fairness: false blocks on identity terms, dialect and counter-speech

Lexicon filters harm the people they mean to protect. An audit of Twitch AutoMod found that it blocked up to 89.5% of benign examples that use sensitive words in pedagogical or empowering contexts (Shukla et al. 2025). Identity terms and dialect are known false-positive triggers (Sap et al. 2019; Davidson et al. 2017).

**Status: not measurable on castmod's shipped lists, and that is honest rather than reassuring.**
- castmod's block rules today are placeholders, so its false-block rate on identity terms is 0 by construction.
- The figure becomes meaningful only with a real word list, which each operator supplies.
- HateCheck's 29 functional tests (Röttger et al. 2021) have been run ([CONFORMANCE.md](CONFORMANCE.md) section 5). With the placeholder lists, 0 of 1,165 non-hateful cases are blocked. A naive block list built from HateCheck's own slur and profanity words blocks 25.2% [22.8, 27.8] of them (`reports/hatecheck-naive-lexicon.md`).

**The design already limits the damage.** Every block must trace to a block-severity content rule (H9). The real-chat shape signals only ever escalate, never block. `replay` reports false-block rates with intervals, split by script, once the lists exist.

## 16. Label noise

Moderator labels are noisy and local (Northcutt et al. 2021; Frénay & Verleysen 2014; Sap et al. 2022; Chandrasekharan et al. 2018).
- **"Not deleted" doesn't mean fine.** Unmoderated bad messages sit in Sensai's normal set, so false-allow rates measured on it come out too low.
- **"Hidden" labels authors, not messages.** The hand audit found 89.5% of hidden messages harmless.

For these reasons the ceilings in §5 are reported per stratum, and content claims rest on "deleted". H7 also re-checked the ceiling blind.

## 17. Behaviour checks on real users (VTuber 1B, H12)

**Data.** Kaggle `uetchy/vtuber-livechat` (ODC-PDDL), downloaded as single files: `chats_2021-01.parquet`, `ban_events.parquet` and `deletion_events.parquet`. The chats have hashed user IDs, timestamps and stream IDs, but no message text.

**Coverage.** January 15–25, 2021: 52 streams with at least 1,000 messages, 1,997,014 messages, 305,385 (user, stream) pairs. 2,735 of those pairs were banned in that stream, a base rate of 0.896% [0.863, 0.930].

**Deviations,** recorded before running (see [PREREGISTRATION.md](PREREGISTRATION.md)):
- ban events before February 2021 carry no time, so lead time is unavailable;
- deletion events start after this window, so the natural removal rate π can't be measured here.

**Pre-registered result (H12): not supported.** With the default rate limit (burst 8, refilling 1 per second), no user-stream pair was ever flagged. The busiest user sent 10 messages in a 10-second window, and YouTube's own throttling keeps chat below that limit. As a false-positive figure this is strong: 0 of 1,936,800 messages from never-banned users, a one-sided 95% upper bound of about 1.5 per million. As a detector on YouTube, the default limit does nothing.

**Exploratory, not pre-registered: stricter limits** (`reports/behavior-vtuber.md`):

| rate limit | pairs flagged | banned among flagged | risk ratio | recall of banned pairs | flags per 1M normal messages |
|---|---|---|---|---|---|
| burst 5, 1 per 2 s | 60 | 51.7% [39.3, 63.8] | 58.3 [45.5, 74.7] | 1.1% [0.8, 1.6] | 45 |
| burst 3, 1 per 5 s | 651 | 16.1% [13.5, 19.2] | 18.7 [15.6, 22.4] | 3.8% [3.2, 4.6] | 1,692 |
| burst 2, 1 per 10 s | 3,586 | 4.2% [3.6, 4.9] | 4.9 [4.1, 5.7] | 5.5% [4.7, 6.4] | 11,343 |

**What it shows:**
- **Speed is a strong signal when the limit is tuned to the platform.** At burst 5 / 1 per 2 s, a flagged pair is 58× as likely to be banned as an unflagged one.
- **Speed explains few bans.** Even the strictest limit reaches only 5.5% recall, because most bans are for content, not speed.
- **Stricter limits buy recall with false flags.** They catch more banned users, but flag far more normal ones.
- **The default limit suits platforms without their own throttling.** Platforms like YouTube that throttle chat need a per-platform preset, roughly burst 5 / 1 per 2 s. That threshold was chosen after seeing this data. It was then tested out of sample on February 2021 (§19, H17).
- **Repeat and raid checks remain untested on real users,** because this dataset has no text.

## 18. Five more public datasets (H19)

**Data** (each kept outside the repo; sources and licences in [reports/data-candidates.md](../reports/data-candidates.md)):

| dataset | licence | size | what it tests |
|---|---|---|---|
| Discord phishing and scam messages | MIT | 1,831 messages, 201 scams | scam phrases on another platform |
| Telegram spam | CC0 | 20,348 messages, 6,011 spam | spam phrases, false flags on chat |
| Multilingual HateCheck (Röttger et al. 2022) | CC BY 4.0 | 36,582 cases in 10 languages | over-blocking outside English |
| Turkish offensive posts, test split | CC BY-SA 4.0 | 8,851 posts | over-blocking in Turkish |
| Dota 2 match chat (OpenDota) | CC BY-SA 4.0 | 1,439,488 messages, 303,919 players, 49,772 matches | rate and repeat checks on real game chat |

**Pre-registered result (H19, addendum 8): 2 of 5 supported** (`reports/datasets.md`).

| | prediction | result | verdict |
|---|---|---|---|
| (a) Discord scams | at least 20% of scams flagged; at most 2% of non-scam flagged | 6.0% [3.4, 10.1] flagged; 0.4% [0.2, 0.9] false flags | **not supported** |
| (b) Telegram spam | spam recall below 20%; at most 2% of ham flagged | 13.5% recall; **5.1% [4.8, 5.5] of ham flagged** | **not supported** |
| (c) Multilingual HateCheck | at most 1% of non-hateful cases blocked, every language | 0 blocked in all 10 languages (each upper bound about 0.35%) | supported |
| (d) Turkish | at most 1% of non-offensive posts blocked | 0 of 4,436 blocked | supported |
| (e) Dota 2 chat | under 0.5% of messages blocked | **0.578% [0.566, 0.591]** | **not supported** |

**Why the predictions failed** (exploratory, counted by rule id after the run):
- **Discord scams: the phrase list is too short.** Only 12 of 201 scams matched a scam phrase. Real scams are worded in many ways, and their links were replaced by placeholders, so the link rules never ran. Phrase lists alone don't cover scams; known-bad domains and the AI tier have to.
- **Telegram ham: escalate-only PII rules added up to a block.** 620 ham messages contain phone numbers and escalate, which is the intended path. But 72 were **blocked**: a phone number plus an address or an email, each an escalate rule on its own, summed past the block threshold. That breaks the project's rule that only unambiguous lists may block. It is a known limitation of the engine defaults: there, escalate-only rules can still add up to a block. The policy presets make the block threshold unreachable, so score sums don't block under them ([POLICY.md](POLICY.md) §2.1).
- **Dota 2 chat: game chat comes in bursts.** Of the 8,321 blocked messages, 6,194 were rate-limited only, and 1,165 were repeats only. Players type many short lines in a few seconds ("go go go", call-outs). With no labels, these are counts, not errors: some are spam, and some are normal for game chat. Like YouTube (§17), game chat probably needs its own rate preset.
- **Turkish: a quirk of the dataset.** 154 offensive posts escalated on `link.shortener`. They contain real `t.co` links, and no non-offensive post does. The rule did what it should, but the link marks the label.
- **Hateful recall is about 0 everywhere,** because the shipped lists are placeholders. That measures the lists, not the engine.

**Exploratory, not pre-registered: other signals.** On Dota chat, 14,915 messages escalated as `behavior.unusual_script`, 97.5% of them (14,537) lines in Cyrillic, in matches where most chat was in Latin script. They escalate and are never blocked, but in mixed-language communities that is AI cost to budget for.

## 19. The YouTube flood preset out of sample, and repeat and raid on real moderation (H17, H18)

**Data.** VTuber 1B, `chats_2021-02.parquet` (1.3 GB, ODC-PDDL), with the same ban and deletion events as §17. Moderation events start on February 11, 2021, so only streams starting at or after 12:00 UTC that day were eligible. 200 of 1,711 eligible streams were sampled (seed 7): 3,144,298 messages, 346,687 (user, stream) pairs, 1,919 banned pairs, and 2,812 moderator deletions. Every ban here has a time. The plan named March 2021 and March 2022; February replaced them because of download size, and that change was recorded before any February data was seen ([PREREGISTRATION.md](PREREGISTRATION.md)).

**H17: the rate presets** (`reports/behavior-vtuber-oos.md`):

| configuration | pairs flagged | banned among flagged | risk ratio | recall of banned pairs | false flags per 1M normal messages [upper] | flagged before the ban |
|---|---|---|---|---|---|---|
| P: burst 5, 1 per 2 s | 46 | 39.1% [26.4, 53.5] | 71.4 [49.6, 102.6] | 0.94% [0.59, 1.48] | 21 [27] | 83.3% [60.8, 94.2] |
| A: burst 4, 1 per 3 s | 231 | 19.5% [14.9, 25.1] | 36.0 [27.6, 47.0] | 2.34% [1.76, 3.12] | 191 [207] | 91.1% [79.3, 96.5] |
| default: burst 8, 1 per s | 0 | - | undefined | 0.00% [0.00, 0.20] | 0 [1] | - |

- **All four predictions for P held out of sample.** A user flagged by P is about 71 times as likely to be banned as one who isn't, and most flags come before the ban.
- **The decision rule picks A, by a thin margin.** A's false-flag rate is 191 per million against a limit of 200, but the interval's upper end, 207, crosses that limit. On January, A's rate was 220, which would have failed. So the rule's outcome rests on a point estimate near the line. The honest summary: P is the more conservative YouTube preset, and A buys 2.5× the recall for 9× the false flags. Which one ships is an operator's trade-off. The written rule says A; this page says that choice is marginal.
- **Speed still explains few bans.** Even A catches 2.3% of banned users. A rate check is a cheap, precise flag for floods, not a ban predictor.

**H18a: the repeat check, with message length standing in for text.** 1,325 pairs were flagged. Their ban risk ratio is 10.6 [8.5, 13.3], and recall is 3.91% [3.13, 4.87]: **supported**. The proxy treats any equal-length lines as copies, so 2,195 false flags per million is an upper bound for the real check, and its precision (5.7%) is a lower bound.

**H18b: the raid check's premise.**
- **Removal waves and new accounts: not supported.** Only 39 stream-minutes met the deletion-burst definition. New accounts sent 27.7% of messages in those minutes and 22.0% in others, a ratio of 1.26 with a bootstrap interval of [0.84, 2.92]. That is too few bursts to say removal waves come from new accounts. Moderator deletions were rare in this sample (2,812 over 200 streams).
- **Banned users are mostly new to the stream: supported.** 61.6% [59.4, 63.7] of banned users had at most 3 messages in that stream before the ban (169 had none, 1,013 had 1 to 3). The new-account gate is therefore pointed at the right population.
- **Context:** 1,164 of the 1,919 banned users (61%) kept chatting after their ban event. So most of these "bans" are timeouts, which the dataset can't tell apart from permanent bans.

**What this does not show.**
- Whether the real repeat or raid check would fire on real text. VTuber 1B has no text, and none of the five datasets in §18 has raid labels.
- One out-of-sample month only. The registered March runs remain available (`npm run reproduce -- --vtuber-oos <dir-a>,<dir-b>`).
- February 2021 also holds the troll wave seen in the Sensai slice (DATASHEETS §3).

## Next steps

- [REPLAY.md](REPLAY.md): run the same analysis on your own logs, in five minutes.
- [DATASHEETS.md](DATASHEETS.md): what each dataset is and what it can't show.
- [PREREGISTRATION.md](PREREGISTRATION.md): the hypotheses, registered before each analysis.
- [literature.html](literature.html): the literature map these citations come from.
