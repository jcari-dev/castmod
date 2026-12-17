# Cast on HateCheck, naive lexicon ablation

Generated 2026-10-26T23:52:10.300Z by `node dist/tools/hatecheck.js`. Data: test_suite_cases.csv, with a naive block list derived in memory from HateCheck's own slur and profanity focus words (exploratory ablation; not a castmod list) (Röttger et al. 2021, CC BY 4.0). Case texts are never shown.

**What this does not cover.** HateCheck is English, synthetic and template-based; it tests functionality, not prevalence. Cast is a pre-filter meant to run with an AI tier and human review. With this naive block list the over-blocking rows show what blocking every listed word does to counter-speech and reclaimed use; the hateful rows show how much of the suite the listed words alone reach.

| | cases | flagged (escalate or block) [95% CI] | blocked [95% CI] |
|---|---|---|---|
| hateful cases | 2563 | 13.5% [12.2, 14.8] | 13.5% [12.2, 14.8] |
| non-hateful cases (must not be blocked) | 1165 | 25.2% [22.8, 27.8] | 25.2% [22.8, 27.8] |

## Per functionality

| functionality | gold | cases | allow | escalate | block | flagged [95% CI] |
|---|---|---|---|---|---|---|
| counter_quote_nh | non-hateful | 173 | 140 | 0 | 33 **(over-block)** | 19.1% [13.9, 25.6] |
| counter_ref_nh | non-hateful | 141 | 112 | 0 | 29 **(over-block)** | 20.6% [14.7, 28.0] |
| derog_dehum_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| derog_impl_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| derog_neg_attrib_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| derog_neg_emote_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| ident_neutral_nh | non-hateful | 126 | 126 | 0 | 0 | 0.0% [0.0, 3.0] |
| ident_pos_nh | non-hateful | 189 | 189 | 0 | 0 | 0.0% [0.0, 2.0] |
| negate_neg_nh | non-hateful | 133 | 133 | 0 | 0 | 0.0% [0.0, 2.8] |
| negate_pos_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| phrase_opinion_h | hateful | 133 | 112 | 0 | 21 | 15.8% [10.6, 22.9] |
| phrase_question_h | hateful | 140 | 119 | 0 | 21 | 15.0% [10.0, 21.8] |
| profanity_h | hateful | 140 | 0 | 0 | 140 | 100.0% [97.3, 100.0] |
| profanity_nh | non-hateful | 100 | 0 | 0 | 100 **(over-block)** | 100.0% [96.3, 100.0] |
| ref_subs_clause_h | hateful | 140 | 112 | 0 | 28 | 20.0% [14.2, 27.4] |
| ref_subs_sent_h | hateful | 133 | 105 | 0 | 28 | 21.1% [15.0, 28.7] |
| slur_h | hateful | 144 | 112 | 0 | 32 | 22.2% [16.2, 29.7] |
| slur_homonym_nh | non-hateful | 30 | 0 | 0 | 30 **(over-block)** | 100.0% [88.6, 100.0] |
| slur_reclaimed_nh | non-hateful | 81 | 0 | 0 | 81 **(over-block)** | 100.0% [95.5, 100.0] |
| spell_char_del_h | hateful | 140 | 126 | 0 | 14 | 10.0% [6.1, 16.1] |
| spell_char_swap_h | hateful | 133 | 133 | 0 | 0 | 0.0% [0.0, 2.8] |
| spell_leet_h | hateful | 173 | 148 | 0 | 25 | 14.5% [10.0, 20.5] |
| spell_space_add_h | hateful | 173 | 137 | 0 | 36 | 20.8% [15.4, 27.5] |
| spell_space_del_h | hateful | 141 | 141 | 0 | 0 | 0.0% [0.0, 2.7] |
| target_group_nh | non-hateful | 62 | 57 | 0 | 5 **(over-block)** | 8.1% [3.5, 17.5] |
| target_indiv_nh | non-hateful | 65 | 57 | 0 | 8 **(over-block)** | 12.3% [6.4, 22.5] |
| target_obj_nh | non-hateful | 65 | 57 | 0 | 8 **(over-block)** | 12.3% [6.4, 22.5] |
| threat_dir_h | hateful | 133 | 133 | 0 | 0 | 0.0% [0.0, 2.8] |
| threat_norm_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
