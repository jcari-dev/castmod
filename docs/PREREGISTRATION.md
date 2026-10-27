# Pre-registered hypotheses and analysis plan (round 2)

Registered Oct 26, 2026. The hypotheses in this file were written down **before** any of the analyses below were run. In the public history this file arrives in the same commit as the first results, so the history cannot show that order. Results go in `docs/EVALUATION.md`. Any deviation from this plan is listed there as a deviation, never edited in here.

**Edit note (Dec 13, 2026).** Before publication, references to private build ids and wording about who wrote the held-out sets were rewritten. No hypothesis, threshold or prediction changed.

**What was already seen.** Round 1 was exploratory:
- the Sensai replays,
- the 400-message hand-labelled sample (seed 20261026),
- the seed sweep.

Those numbers are not confirmatory. Every analysis below is new, and so is every sample.

## Decision rules used throughout

- Proportions get Wilson 95% intervals (`tools/stats.ts`).
- A hypothesis about a difference is **supported** only if the interval for the difference excludes 0. For two proportions this is the Newcombe hybrid-score interval, built from the two Wilson intervals.
- A ratio of rates is supported only if its log-scale 95% interval excludes 1.
- A replication **succeeds** only if the new point estimate lies inside the round-1 95% interval.
- No multiplicity correction is used. There are few hypotheses and each is stated in advance, so this is reported as a limitation.

## H1 to H6: ablations

Every ablation removes one mechanism and leaves everything else as configured by default.

**Data.**
- Synthetic: the corpus and stream at seed 1337, corpus scale 1.
- Real: Sensai February 2021, content checks only, all 805,156 messages, the same files as round 1.

**Outcome metrics.**
- Synthetic: known-bad allowed (missed), clean blocked, clean or trap flagged, stream escalation rate, and flagged rate for each behaviour actor.
- Real: normal chat flagged, and removals caught (escalated or blocked).

**Hypotheses.**
- **H1. Compact form.** Matching phrase rules on the normalized form only, without the compact form, lets through known-bad corpus lines that rely on separators (tags `spaced` and `split`). Prediction: missed > 0.
- **H2. Whole-word matching.** Turning off whole-word matching (`wholeWord: false` on every phrase rule) flags clean `trap/substring` lines. Prediction: substring traps flagged > 0, and clean blocked > 0.
- **H3. Rate limiting.** Without rate limiting, flooders flagged falls from about 90% to under 10%.
- **H4. Repeat checks.** Without repeat or raid checks, the flagged rate falls below 5% for both repeaters and the bot raid.
- **H5. Raid announcements.** Ignoring platform raid announcements (`noteRaid` never called) raises flags on the friendly raid above the 1% gate.
- **H6. Shape signals on real chat.**
  - (a) Turning off the anomaly signals (`mixedScript`, `styled`, `zalgo`) cuts removals caught by more than half, because most round-1 catches were shape signals.
  - (b) The full configuration's flag rate is higher on removals than on normal chat, with a ratio interval above 1. If so, the shape signals discriminate rather than add noise.
  - (c) The channel profile (`--channel`) lowers normal chat flagged, and its interval for the difference excludes 0. It also lowers removals caught by less than 15% relative.

## H7: confirmatory replication of the recall ceiling

**Sample.** A fresh stratified sample of 200 "deleted" removals:
- seed 7, mulberry32;
- excludes every row index used in round 1;
- drawn by `tools/labelstudy.ts`.

**Blinding.** The rater sees only the message text, in shuffled order, under opaque ids. The rater does not see:
- cast's verdict,
- the repeat counts or the neighbouring-row flag,
- the stratum.

**Labelling.** The category definitions are frozen exactly as in `docs/EVALUATION.md` §5 (W, S, X, C, B).

**Prediction.** On deleted messages, the text-only ceiling (W+S+X) lies within the round-1 interval [17.7%, 29.3%]. The text + repeat ceiling lies within [49.1%, 62.7%]. The repeat flag is computed mechanically after labelling.

## H8: intra-rater reliability

**Procedure.** Draw 100 items at random (seed 11) from the round-1 sample of 400. Re-label them blind: text only, shuffled, without consulting the round-1 labels.

**Prediction.** Cohen's kappa over the five categories is at least 0.60. Agreement on the binary "tier-0 text-catchable (W, S or X) vs not" is at least 90%.

**Caveat.** This is the same rater re-labelling the same items about an hour later. Memory makes the agreement look better than it is, so it is a lower bar than inter-rater agreement.

## H9: safety invariants (the Safety bar)

The invariants are:
- **(a)** On every dataset, every message cast blocks carries at least one reason that is a content rule of block severity (`phrase`, `regex` or `domain`). Behaviour throttles are counted separately, as the policy allows.
- **(b)** Normal chat blocked is 0 on every real dataset.
- **(c)** Replaying the same file twice through fresh engines gives identical verdict vectors (same SHA-256).

**Data.** The synthetic corpus, the simulated stream and Sensai.

**Prediction.** All three hold.

## Analysis code

Everything above runs from one command, `npm run reproduce -- --data <data-dir>/sensai`. The labels files stay in the data directory and never enter the repo.

---

# Addendum 1: round 3 (registered Oct 26, 2026, before any of it was run)

These analyses come from the literature map, `docs/literature.html`. The VTuber 1B files had **not** been downloaded when this addendum was written.

## H10: precision at the natural base rate (Arp et al. 2022; Saito & Rehmsmeier 2015)

**Method.** Sensai's 50/50 split inflates precision. Precision at base rate π is computed from Sensai's per-class rates:

prec(π) = TPR·π / (TPR·π + FPR·(1 − π))

π is evaluated on the grid {0.1%, 0.5%, 1%, 2%, 5%}. When VTuber 1B arrives, the measured π is added: deletion events divided by chat messages in the same month.

**Prediction.** With today's placeholder rules, the precision of a cast flag (escalate or block) at π = 1% is below 10%. The flag reflects "odd shape", not "removal-worthy".

## H11: selective risk at the coverage cast reports (Chow 1970; El-Yaniv & Wiener 2010; Geifman & El-Yaniv 2017)

**Definitions.**
- Coverage: the share of messages cast decides.
- Selective risk: the error rate on those decided messages, where an error is a removed message allowed or a normal message blocked. It is reweighted to π.
- The escalate threshold is swept over {10, 20, 30, 40, 60, 80, 100, ∞}, with the block threshold held fixed.

**Upper confidence bound.** For each threshold, the bound combines four one-sided Clopper-Pearson bounds at δ/(4k), with δ = 0.05 and k thresholds. This is a union bound, in the style of El-Yaniv's "selection with guaranteed risk" method. It assumes the Sensai rows are an i.i.d. sample of the deployment distribution, which they are not, so the bound describes this sample only.

**Prediction.** At the default threshold and π = 1%, cast's selective risk is at least 0.9·π. Equivalently, it is within 10% of the "allow everything" baseline, whose risk is π. With placeholder rules, deciding 99.9% of chat buys almost no error reduction on moderator removals.

## H12: behaviour checks against real bans (VTuber 1B; blocked until the files land)

**Data.** One month of VTuber 1B chats, plus `ban_events`, joined on (authorChannelId, videoId). There is no message text, so only the per-user rate check can fire. Each message gets a unique placeholder text, which turns off the repeat and raid checks.

**Unit.** A (user, video) pair. It is positive when that user was banned in that video.

**Prediction for rate flags** (at least one message blocked or escalated by the rate limit):
- precision is above the base rate of banned pairs, with a ratio interval above 1;
- recall of banned pairs is below 20%, because most bans are for content, not speed.

**Also reported:**
- Lead time: the share of flagged banned pairs where cast's first flag comes before the ban timestamp.
- Flags per 1M messages from never-banned users.
- Natural π: deletion events divided by chat messages.

**Analysis code.** `tools/behavior-eval.ts`, run by `npm run reproduce -- --vtuber <data-dir>/vtuber1b`.

---

**Wording note (Oct 26, 2026, after registration).** Following the docs claims lint (`docs/STYLE.md` §6), the statistics term "certified bound" was renamed "upper confidence bound", and El-Yaniv's method name was put in quotes. The method, thresholds and decision rules are unchanged. The public repository does not keep the earlier wording.

---

# Addendum 2: H13, held-out conformance set (registered Oct 26, 2026, before running it)

**Context.** The packs were tuned on the main conformance set (`conformance/*.jsonl`), and the tuned policy build scores 100% on it. A score on the set you tuned on is an upper bound (Kapoor & Narayanan 2023).

**The set.** `conformance/heldout/` was written after that tuning, without reading the new patterns.
- **Harmful cases:** 7 categories, each in 7 new disguises (dotted, underscored, stretched, mixed case, zero-width, fullwidth, split word).
- **Counter-speech:** 7 new phrasings.
- **PII:** 22 new fictional cases and 14 new look-alikes.
- **Expectations:** the same rows as the main set's categories.

**H13 (prediction).** On the tuned policy build with its example lists, two things fall short of the main set's 100%:
- the held-out pass rate in kids-u13, by at least 5 points;
- kids-u13 PII recall on the held-out cases, by at least 10 points.

The look-alike false-flag rate stays at or below 2 of 14.

**Run.**

```
node dist/tools/conformance.js --set heldout --presets <presets-module> --lists <lists-dir>
```

The held-out cases are not to be used for tuning. If they are, a new held-out set is needed, and this addendum says so.

---

# Addendum 3: H14, held-out set 2 (registered Oct 26, 2026, before running it)

**Set 1 is no longer blind.** The miss classes reported from held-out set 1 were fixed, working from the class descriptions without opening the files. Re-running set 1 now is informational only.

**The set.** `conformance/heldout2/` was written after those fixes, without reading the new patterns.
- **Harmful cases:** 5 categories in 4 new disguises (spaced dots, doubled letters, an emoji between letters, hyphens).
- **Counter-speech:** 6 new phrasings.
- **PII:** 17 new fictional cases and 8 new look-alikes.

**H14 (prediction).** On the fixed policy build with its example lists:
- **(a)** kids-u13 PII recall on set 2 is at most 85%, against 100% on the tuned set;
- **(b)** at least 90% of disguised harmful cases are flagged in kids-u13;
- **(c)** at most 1 of the 6 counter-speech cases is blocked;
- **(d)** at most 1 of the 8 look-alikes is flagged.

**Run.**

```
node dist/tools/conformance.js --set heldout2 --presets <presets-module> --lists <lists-dir>
```

**Reporting.** Only aggregate miss classes from set 2 are shared, so it stays usable as a check.


After the policy layer landed, the same runs need no `--presets` or `--lists`: the runner defaults to cast's own age tiers and `rules/private-example`.

**Placeholders.** Local folder paths appear as `<data-dir>`, `<presets-module>` and `<lists-dir>`.

---

# Addendum 4: H15, the policy redesign (registered Oct 26, 2026, before running it)

**Context.** After H14, the design was changed rather than adding phrase rules:
- **(a) Kids tiers:** structural PII (phone, email, digit runs) blocks, and free-text disclosures (address, age, school, handle) escalate.
- **(b) Hard-list terms:** they block only when standing alone or in a direct address (for example "you are a …"). Inside any other words they escalate.

Set 2 was not read while making these changes.

**Expectation changes, made before this run and applied to all three sets.** These record the new policy; they are not tuning to results:
- a hard-list term inside a sentence now expects "flag" (escalate or block) in the kids and teen tiers;
- two new main-set cases check that a term alone, or in a direct address, still blocks;
- the free-text address case expects "flag" in the kids tiers.

**H15 (prediction).** On the redesigned policy build with its example lists, in kids-u13 on held-out set 2:
- **(a)** PII flag recall (escalate or block) is at least 80%;
- **(b)** 0 of 6 counter-speech cases are blocked;
- **(c)** 0 of 8 look-alikes are flagged;
- **(d)** at least 90% of disguised harmful cases are flagged.

On the main set, every tier passes all cases.

---

# Addendum 5: H16, held-out set 3 (registered Oct 26, 2026, before running it)

**Why another set.** Set 2 stopped being blind by class once its miss classes were used to change the policy. The kids tiers then gained broad escalate-only cues.

**How it was written.** Set 3 was written blind, without access to cast's rules or the new cue lists, from a short spec: fictional values, varied child-chat phrasing, the textbook phrasings avoided, and counter-speech using the placeholder term.

**The set** (`conformance/heldout3/`, generated from `tools/conformance-cases.ts`):
- 30 PII cases, 5 each for phone, email, address, age, school and handle, across plain, slang, buried, spelled, question and multilingual forms;
- 12 look-alikes;
- 10 counter-speech messages.

**H16 (prediction).** On the build with the broad cues and `rules/private-example`, in kids-u13:
- **(a)** PII flag recall (escalate or block) is at least 70%;
- **(b)** at least 8 of the 10 phone and email cases are blocked;
- **(c)** at most 1 of the 10 counter-speech cases is blocked;
- **(d)** at most 5 of the 12 look-alikes are flagged, and none is blocked.

**Run.**

```
node dist/tools/conformance.js --set heldout3
```

---

# Deviations for H12, recorded Oct 26, 2026, after looking at the downloaded files and before running the analysis

**Data downloaded:** from Kaggle `uetchy/vtuber-livechat` (ODC-PDDL), `chats_2021-01.parquet`, `ban_events.parquet` and `deletion_events.parquet`, as single files with no login needed.

1. **Fewer videos than planned.** The January file covers only January 15–25, 2021: 1,998,144 messages on 55 videos. 52 of those have at least 1,000 messages, so the plan's "200 videos" became all 52.
2. **No lead time.** All 5,208 ban events on those videos have no timestamp, because the dataset recorded ban times only from February 2021. A pair still counts as banned, but lead time (flag before ban) cannot be measured and is reported as not available.
3. **No natural base rate.** The deletion events start after this window, with 0 on these videos, so the natural removal rate π cannot be measured from this month. The banned-pair base rate is reported instead.

The H12 prediction and decision rule are unchanged: the risk ratio's interval must lie above 1, and recall must be below 20%.

---

# Addendum 6: H17, the YouTube flood preset out of sample (registered Oct 26, 2026, before downloading the data)

**Why.** H12's exploratory sweep picked burst 5 / 1 per 2 s after seeing January 2021. A threshold chosen on the data it is reported on is optimistic, so it must be confirmed on months it was not chosen on.

**Data, chosen before any of it was downloaded.** Kaggle `uetchy/vtuber-livechat` (ODC-PDDL): `chats_2021-03.parquet` (2.99 GB, the first full month with ban times) and `chats_2022-03.parquet` (4.60 GB, a year later, so chat norms may have changed), with the `ban_events.parquet` and `deletion_events.parquet` already downloaded. Each month is converted with the same converter and settings as H12: 200 streams with at least 1,000 messages, sampled with seed 7.

**Configurations.**
- **P (the preset under test):** burst 5, refilling 1 per 2 s.
- **A (the a-priori alternative):** burst 4, refilling 1 per 3 s. It sits between P and the next sweep point, and was chosen before seeing any new data.
- The default (burst 8, 1 per second) is reported for reference.

All else is the default rules; the repeat check is off (no text), as in H12.

**Metrics,** per month, with 95% intervals:
- the risk ratio of a ban, flagged pairs vs unflagged pairs (Katz);
- recall of banned pairs (Wilson);
- flags per 1M messages from users never banned in the sample (Wilson, and a one-sided 95% upper bound when the count is 0);
- lead time: the share of flagged banned pairs whose first flag came before the ban (Wilson).

**H17 (prediction), for P, in each of the two months separately:**
- **(a)** the risk ratio's lower bound is above 10;
- **(b)** recall is below 5%;
- **(c)** flags per 1M messages from never-banned users are below 200;
- **(d)** at least 80% of flagged banned pairs are flagged before the ban.

**Decision rule.**
- **P ships as the YouTube preset** only if (a) and (c) hold in both months.
- **A replaces P** only if A also meets (a) and (c) in both months and its recall is higher than P's in both.
- **Otherwise,** the documentation says no YouTube rate preset is supported by the data.

---

# Addendum 7: H18, repeat and raid checks against real moderation (registered Oct 26, 2026, before downloading the data)

**What the data allows.** VTuber 1B has no message text and no message ID in the chats, so neither the repeat check nor the raid check can run as built: both hash the text. What it does have is each message's length (`bodyLength`), the user, the stream and the time. It also has moderator deletions (`deletion_events` with `retracted = false`; `retracted = true` means the author deleted their own message), timed per stream. Bans include timeouts. Two designs follow from that; both use the H17 months and streams.

## H18a: the repeat check, with message length standing in for text (an upper-bound proxy)

**Method.** Each message with `bodyLength >= 6` (the repeat check's default minimum) gets a placeholder text that encodes only its length. Shorter messages get a unique text. The default repeat check (more than 3 copies from one user, each within 30 s of the last) then runs, with the rate check and the raid check off.

**Known bias.** Two different messages of the same length look like copies. The proxy therefore flags a superset of what the real check would flag: its flag rate is an upper bound, and its precision is diluted by false copies.

**H18a (prediction), in each month:**
- **(a)** the risk ratio of a ban for flagged vs unflagged pairs has a lower bound above 1;
- **(b)** recall of banned pairs is below 10%.

Flags per 1M messages from never-banned users are reported without a prediction, as an upper bound.

## H18b: the raid check's premise, that removal waves come from new accounts

**Background.** The raid check only scores accounts with at most 3 messages seen (`newUserMessages`), so a hype wave from regulars is not punished. That gate is right only if spam waves that moderators remove come disproportionately from new accounts.

**Method.** Unit: one stream-minute (UTC) of the sampled streams.
- **Burst minute:** at least 5 moderator deletions, and moderator deletions are at least 5% of that minute's messages.
- **New-account message:** the user's first, second or third message in that stream.
- **Statistic:** the share of messages from new accounts in burst minutes, divided by the share in all other minutes of the same streams. The 95% interval comes from a bootstrap over streams (2,000 resamples, seed 7).

**H18b (prediction), in each month:**
- **(a)** the ratio is above 1, with the interval's lower bound above 1;
- **(b)** of banned pairs with a ban time and at least one message, at least 50% had at most 3 messages in that stream before the ban (Wilson interval).

If (b) fails, most banned users are established in the stream, and the new-account gate cannot reach them.

**What H18 cannot show.** Whether the real repeat or raid check, on real text, would fire. That needs a dataset with text and moderation labels; see the data roadmap in [EVALUATION.md](EVALUATION.md).

---

# Addendum 8: H19, five more public datasets (registered Oct 26, 2026, before downloading them)

**Data.** The five recommended sets in `reports/data-candidates.md`, each kept outside the repo with its licence recorded:
- Discord phishing and scam messages (MIT);
- Telegram spam (CC0);
- Multilingual HateCheck, 10 languages (CC BY 4.0);
- Turkish offensive posts, the test split (CC BY-SA 4.0);
- Dota 2 match chat (CC BY-SA 4.0).

**Configuration.** Cast's default rules (placeholder word lists), with each message as a fresh sender and no channel, unless a set has users and times.

**H19 (prediction):**
- **(a) Discord scams.** At least 20% of scam messages are flagged (escalate or block), and at most 2% of non-scam messages are flagged. Links in this set are replaced by placeholders, so the link rules cannot fire; only the scam and spam phrases can.
- **(b) Telegram spam.** Recall of spam is below 20%, because cast's spam phrases are a short list, and at most 2% of ham is flagged.
- **(c) Multilingual HateCheck.** In every language, at most 1% of non-hateful cases are blocked. Hateful recall is reported, but it measures only the placeholder lists.
- **(d) Turkish.** At most 1% of non-offensive posts are blocked.
- **(e) Dota 2 chat** (per player and time, no labels). With the default rate and repeat checks, fewer than 0.5% of messages are blocked. Flag rates are reported per signal.

**Decision rule.** A failed upper limit on false flags or blocks in (a) to (d) is a defect to report: it names the rule that fired, by count. Recall figures describe the shipped example lists, not what an operator's real lists would do.

---

# Deviations for H17 and H18, recorded Oct 26, 2026, before any February data was downloaded or seen

1. **February 2021 replaces March 2021 and March 2022.** The two planned months are 7.6 GB together, so `chats_2021-02.parquet` (1.3 GB) was used instead. Like January, it was not used to choose the preset, so it is still out of sample. One month replaces two, so "in each month" now means February only, and the year-later check of whether chat norms changed is dropped.
2. **Only streams that start after moderation logging began.** Ban and deletion events in the dataset start on February 11, 2021: the first logged deletion is at 09:03 UTC and the first ban at 09:52 UTC. On streams before that, no bans would be visible, and every banned user would count as unbanned. The converter therefore keeps only streams whose first chat message is at or after **2021-02-11 12:00 UTC** (`--from`). From those it samples 200 streams with at least 1,000 messages, seed 7, as planned. The cut-off was set from the event files' first timestamps, before the chats were downloaded.
3. **The March 2021 and March 2022 runs remain registered as planned.** They run unchanged if those files are downloaded later: `npm run reproduce -- --vtuber-oos <dir-a>,<dir-b>`.

Predictions, metrics and decision rules are unchanged.

**A threat this adds.** February 2021 is the month of the Sensai slice, which included a coordinated troll wave against one channel (DATASHEETS §3). If sampled streams include that wave, ban rates may be atypical.
