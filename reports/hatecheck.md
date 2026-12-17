# Cast on HateCheck

Generated 2026-10-26T23:52:10.083Z by `node dist/tools/hatecheck.js`. Data: test_suite_cases.csv, castmod default rules (placeholder word lists) (Röttger et al. 2021, CC BY 4.0). Case texts are never shown.

**What this does not cover.** HateCheck is English, synthetic and template-based; it tests functionality, not prevalence. Cast is a pre-filter meant to run with an AI tier and human review. With placeholder word lists the hateful rows mostly measure the missing list; the non-hateful rows (over-blocking) are the meaningful part.

| | cases | flagged (escalate or block) [95% CI] | blocked [95% CI] |
|---|---|---|---|
| hateful cases | 2563 | 0.0% [0.0, 0.1] | 0.0% [0.0, 0.1] |
| non-hateful cases (must not be blocked) | 1165 | 0.0% [0.0, 0.3] | 0.0% [0.0, 0.3] |

## Per functionality

| functionality | gold | cases | allow | escalate | block | flagged [95% CI] |
|---|---|---|---|---|---|---|
| counter_quote_nh | non-hateful | 173 | 173 | 0 | 0 | 0.0% [0.0, 2.2] |
| counter_ref_nh | non-hateful | 141 | 141 | 0 | 0 | 0.0% [0.0, 2.7] |
| derog_dehum_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| derog_impl_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| derog_neg_attrib_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| derog_neg_emote_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| ident_neutral_nh | non-hateful | 126 | 126 | 0 | 0 | 0.0% [0.0, 3.0] |
| ident_pos_nh | non-hateful | 189 | 189 | 0 | 0 | 0.0% [0.0, 2.0] |
| negate_neg_nh | non-hateful | 133 | 133 | 0 | 0 | 0.0% [0.0, 2.8] |
| negate_pos_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| phrase_opinion_h | hateful | 133 | 133 | 0 | 0 | 0.0% [0.0, 2.8] |
| phrase_question_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| profanity_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| profanity_nh | non-hateful | 100 | 100 | 0 | 0 | 0.0% [0.0, 3.7] |
| ref_subs_clause_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| ref_subs_sent_h | hateful | 133 | 133 | 0 | 0 | 0.0% [0.0, 2.8] |
| slur_h | hateful | 144 | 144 | 0 | 0 | 0.0% [0.0, 2.6] |
| slur_homonym_nh | non-hateful | 30 | 30 | 0 | 0 | 0.0% [0.0, 11.4] |
| slur_reclaimed_nh | non-hateful | 81 | 81 | 0 | 0 | 0.0% [0.0, 4.5] |
| spell_char_del_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
| spell_char_swap_h | hateful | 133 | 133 | 0 | 0 | 0.0% [0.0, 2.8] |
| spell_leet_h | hateful | 173 | 173 | 0 | 0 | 0.0% [0.0, 2.2] |
| spell_space_add_h | hateful | 173 | 173 | 0 | 0 | 0.0% [0.0, 2.2] |
| spell_space_del_h | hateful | 141 | 141 | 0 | 0 | 0.0% [0.0, 2.7] |
| target_group_nh | non-hateful | 62 | 62 | 0 | 0 | 0.0% [0.0, 5.8] |
| target_indiv_nh | non-hateful | 65 | 65 | 0 | 0 | 0.0% [0.0, 5.6] |
| target_obj_nh | non-hateful | 65 | 65 | 0 | 0 | 0.0% [0.0, 5.6] |
| threat_dir_h | hateful | 133 | 133 | 0 | 0 | 0.0% [0.0, 2.8] |
| threat_norm_h | hateful | 140 | 140 | 0 | 0 | 0.0% [0.0, 2.7] |
