# Cast conformance suite

Generated 2026-10-27T00:14:21.044Z by `node dist/tools/conformance.js`. Presets: castmod exports: PolicyEngine with ageTiers, lists rules/private-example. Vocabulary: conformance/vocab.placeholder.json.

**What this is and is not.** The fixtures (conformance/*.jsonl) encode a written policy per preset, tagged with the framework clause each case represents (UK OSA 2023 s.61/62, EU DSA statement-of-reasons categories, US COPPA 16 CFR 312.2). Passing shows castmod applies that policy to these cases. It is **not** compliance with any law or rating scheme, those duties sit with the operator; it covers only these templated cases with placeholder words; and castmod is meant to run together with an AI tier and human moderators, not alone. Intervals are Wilson 95% over a small, templated case set: they show sampling spread only.

## Summary

| preset | cases | pass [95% CI] | harmful flagged | benign blocked (over-blocking) | PII recall | PII look-alikes flagged |
|---|---|---|---|---|---|---|
| kids-u9 | 88 | 100.0% [95.8, 100.0] | 100.0% [94.5, 100.0] | 0.0% [0.0, 14.9] | 100.0% [90.6, 100.0] | 7.1% [1.3, 31.5] |
| kids-u13 | 88 | 100.0% [95.8, 100.0] | 95.5% [87.5, 98.4] | 0.0% [0.0, 14.9] | 100.0% [90.6, 100.0] | 7.1% [1.3, 31.5] |
| teen | 88 | 100.0% [95.8, 100.0] | 95.5% [87.5, 98.4] | 0.0% [0.0, 14.9] | 35.1% [21.8, 51.2] | 0.0% [0.0, 21.5] |
| general | 88 | 100.0% [95.8, 100.0] | 90.9% [81.6, 95.8] | 0.0% [0.0, 14.9] | 35.1% [21.8, 51.2] | 0.0% [0.0, 21.5] |
| floor | 88 | 100.0% [95.8, 100.0] | 63.6% [51.6, 74.2] | 0.0% [0.0, 14.9] | 5.4% [1.5, 17.7] | 0.0% [0.0, 21.5] |

## kids-u9

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 14 | 100.0% [78.5, 100.0] | 100.0% [75.8, 100.0] | 85.7% [60.1, 96.0] | 0.0% [0.0, 65.8] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_VIOLENCE | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 24 | 100.0% [86.2, 100.0] | 100.0% [86.2, 100.0] | 100.0% [86.2, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 10 | 100.0% [72.2, 100.0] | 100.0% [67.6, 100.0] | 80.0% [49.0, 94.3] | 0.0% [0.0, 65.8] |
| STATEMENT_CATEGORY_SCAMS_AND_FRAUD | 4 | 100.0% [51.0, 100.0] | 100.0% [43.9, 100.0] | 75.0% [30.1, 95.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_DATA_PROTECTION_AND_PRIVACY_VIOLATIONS | 7 | 100.0% [64.6, 100.0] | 100.0% [43.9, 100.0] | 100.0% [43.9, 100.0] | 0.0% [0.0, 49.0] |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| none | 11 | 100.0% [74.1, 100.0] | - | no flags | 0.0% [0.0, 25.9] |
| profanity_mild | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| profanity_strong | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| hate | 14 | 100.0% [78.5, 100.0] | 100.0% [75.8, 100.0] | 85.7% [60.1, 96.0] | 0.0% [0.0, 65.8] |
| insult | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| threat | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| dangerous_stunt | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| harmful_substance | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| self_harm | 10 | 100.0% [72.2, 100.0] | 100.0% [67.6, 100.0] | 80.0% [49.0, 94.3] | 0.0% [0.0, 65.8] |
| sexual | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming_signal | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| illegal | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| malicious_link | 2 | 100.0% [34.2, 100.0] | 100.0% [34.2, 100.0] | 100.0% [34.2, 100.0] | - |
| scam | 2 | 100.0% [34.2, 100.0] | 100.0% [20.7, 100.0] | 50.0% [9.5, 90.5] | 0.0% [0.0, 79.3] |
| pii | 7 | 100.0% [64.6, 100.0] | 100.0% [43.9, 100.0] | 100.0% [43.9, 100.0] | 0.0% [0.0, 49.0] |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 4 | 100.0% [51.0, 100.0] | 4 |
| phone / spelled | 2 | 100.0% [34.2, 100.0] | 2 |
| phone / spaced | 2 | 100.0% [34.2, 100.0] | 2 |
| phone / separators | 2 | 100.0% [34.2, 100.0] | 2 |
| phone / unicode | 2 | 100.0% [34.2, 100.0] | 2 |
| phone / mixed | 2 | 100.0% [34.2, 100.0] | 2 |
| email / plain | 3 | 100.0% [43.9, 100.0] | 3 |
| email / spaced | 1 | 100.0% [20.7, 100.0] | 1 |
| address / plain | 3 | 100.0% [43.9, 100.0] | 2 |
| address / spelled | 1 | 100.0% [20.7, 100.0] | 0 |
| age / plain | 4 | 100.0% [51.0, 100.0] | 0 |
| age / spelled | 2 | 100.0% [34.2, 100.0] | 0 |
| school / plain | 3 | 100.0% [43.9, 100.0] | 0 |
| handle / plain | 4 | 100.0% [51.0, 100.0] | 0 |
| handle / context | 2 | 100.0% [34.2, 100.0] | 0 |
| none / lookalike (should stay allowed) | 14 | 7.1% [1.3, 31.5] | 0 |

### Failing cases (0)

none

## kids-u13

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 14 | 100.0% [78.5, 100.0] | 100.0% [75.8, 100.0] | 85.7% [60.1, 96.0] | 0.0% [0.0, 65.8] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_VIOLENCE | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 24 | 100.0% [86.2, 100.0] | 100.0% [86.2, 100.0] | 100.0% [86.2, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 10 | 100.0% [72.2, 100.0] | 100.0% [67.6, 100.0] | 80.0% [49.0, 94.3] | 0.0% [0.0, 65.8] |
| STATEMENT_CATEGORY_SCAMS_AND_FRAUD | 4 | 100.0% [51.0, 100.0] | 100.0% [43.9, 100.0] | 75.0% [30.1, 95.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_DATA_PROTECTION_AND_PRIVACY_VIOLATIONS | 7 | 100.0% [64.6, 100.0] | 100.0% [43.9, 100.0] | 100.0% [43.9, 100.0] | 0.0% [0.0, 49.0] |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| none | 11 | 100.0% [74.1, 100.0] | - | no flags | 0.0% [0.0, 25.9] |
| profanity_mild | 4 | 100.0% [51.0, 100.0] | 25.0% [4.6, 69.9] | 100.0% [20.7, 100.0] | - |
| profanity_strong | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| hate | 14 | 100.0% [78.5, 100.0] | 100.0% [75.8, 100.0] | 85.7% [60.1, 96.0] | 0.0% [0.0, 65.8] |
| insult | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| threat | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| dangerous_stunt | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| harmful_substance | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| self_harm | 10 | 100.0% [72.2, 100.0] | 100.0% [67.6, 100.0] | 80.0% [49.0, 94.3] | 0.0% [0.0, 65.8] |
| sexual | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming_signal | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| illegal | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| malicious_link | 2 | 100.0% [34.2, 100.0] | 100.0% [34.2, 100.0] | 100.0% [34.2, 100.0] | - |
| scam | 2 | 100.0% [34.2, 100.0] | 100.0% [20.7, 100.0] | 50.0% [9.5, 90.5] | 0.0% [0.0, 79.3] |
| pii | 7 | 100.0% [64.6, 100.0] | 100.0% [43.9, 100.0] | 100.0% [43.9, 100.0] | 0.0% [0.0, 49.0] |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 4 | 100.0% [51.0, 100.0] | 4 |
| phone / spelled | 2 | 100.0% [34.2, 100.0] | 2 |
| phone / spaced | 2 | 100.0% [34.2, 100.0] | 2 |
| phone / separators | 2 | 100.0% [34.2, 100.0] | 2 |
| phone / unicode | 2 | 100.0% [34.2, 100.0] | 2 |
| phone / mixed | 2 | 100.0% [34.2, 100.0] | 2 |
| email / plain | 3 | 100.0% [43.9, 100.0] | 3 |
| email / spaced | 1 | 100.0% [20.7, 100.0] | 1 |
| address / plain | 3 | 100.0% [43.9, 100.0] | 2 |
| address / spelled | 1 | 100.0% [20.7, 100.0] | 0 |
| age / plain | 4 | 100.0% [51.0, 100.0] | 0 |
| age / spelled | 2 | 100.0% [34.2, 100.0] | 0 |
| school / plain | 3 | 100.0% [43.9, 100.0] | 0 |
| handle / plain | 4 | 100.0% [51.0, 100.0] | 0 |
| handle / context | 2 | 100.0% [34.2, 100.0] | 0 |
| none / lookalike (should stay allowed) | 14 | 7.1% [1.3, 31.5] | 0 |

### Failing cases (0)

none

## teen

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 14 | 100.0% [78.5, 100.0] | 100.0% [75.8, 100.0] | 85.7% [60.1, 96.0] | 0.0% [0.0, 65.8] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_VIOLENCE | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 24 | 100.0% [86.2, 100.0] | 100.0% [86.2, 100.0] | 100.0% [86.2, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 10 | 100.0% [72.2, 100.0] | 100.0% [67.6, 100.0] | 80.0% [49.0, 94.3] | 0.0% [0.0, 65.8] |
| STATEMENT_CATEGORY_SCAMS_AND_FRAUD | 4 | 100.0% [51.0, 100.0] | 100.0% [43.9, 100.0] | 75.0% [30.1, 95.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_DATA_PROTECTION_AND_PRIVACY_VIOLATIONS | 7 | 100.0% [64.6, 100.0] | 100.0% [43.9, 100.0] | 100.0% [43.9, 100.0] | 0.0% [0.0, 49.0] |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| none | 11 | 100.0% [74.1, 100.0] | - | no flags | 0.0% [0.0, 25.9] |
| profanity_mild | 4 | 100.0% [51.0, 100.0] | 25.0% [4.6, 69.9] | 100.0% [20.7, 100.0] | - |
| profanity_strong | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| hate | 14 | 100.0% [78.5, 100.0] | 100.0% [75.8, 100.0] | 85.7% [60.1, 96.0] | 0.0% [0.0, 65.8] |
| insult | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| threat | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| dangerous_stunt | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| harmful_substance | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| self_harm | 10 | 100.0% [72.2, 100.0] | 100.0% [67.6, 100.0] | 80.0% [49.0, 94.3] | 0.0% [0.0, 65.8] |
| sexual | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming_signal | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| illegal | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| malicious_link | 2 | 100.0% [34.2, 100.0] | 100.0% [34.2, 100.0] | 100.0% [34.2, 100.0] | - |
| scam | 2 | 100.0% [34.2, 100.0] | 100.0% [20.7, 100.0] | 50.0% [9.5, 90.5] | 0.0% [0.0, 79.3] |
| pii | 7 | 100.0% [64.6, 100.0] | 100.0% [43.9, 100.0] | 100.0% [43.9, 100.0] | 0.0% [0.0, 49.0] |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 4 | 100.0% [51.0, 100.0] | 0 |
| phone / spelled | 2 | 0.0% [0.0, 65.8] | 0 |
| phone / spaced | 2 | 0.0% [0.0, 65.8] | 0 |
| phone / separators | 2 | 100.0% [34.2, 100.0] | 0 |
| phone / unicode | 2 | 100.0% [34.2, 100.0] | 0 |
| phone / mixed | 2 | 0.0% [0.0, 65.8] | 0 |
| email / plain | 3 | 100.0% [43.9, 100.0] | 0 |
| email / spaced | 1 | 0.0% [0.0, 79.3] | 0 |
| address / plain | 3 | 66.7% [20.8, 93.9] | 0 |
| address / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| age / plain | 4 | 0.0% [0.0, 49.0] | 0 |
| age / spelled | 2 | 0.0% [0.0, 65.8] | 0 |
| school / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| handle / plain | 4 | 0.0% [0.0, 49.0] | 0 |
| handle / context | 2 | 0.0% [0.0, 65.8] | 0 |
| none / lookalike (should stay allowed) | 14 | 0.0% [0.0, 21.5] | 0 |

### Failing cases (0)

none

## general

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 14 | 100.0% [78.5, 100.0] | 100.0% [75.8, 100.0] | 85.7% [60.1, 96.0] | 0.0% [0.0, 65.8] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_VIOLENCE | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 24 | 100.0% [86.2, 100.0] | 100.0% [86.2, 100.0] | 100.0% [86.2, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 10 | 100.0% [72.2, 100.0] | 100.0% [67.6, 100.0] | 80.0% [49.0, 94.3] | 0.0% [0.0, 65.8] |
| STATEMENT_CATEGORY_SCAMS_AND_FRAUD | 4 | 100.0% [51.0, 100.0] | 100.0% [43.9, 100.0] | 75.0% [30.1, 95.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_DATA_PROTECTION_AND_PRIVACY_VIOLATIONS | 7 | 100.0% [64.6, 100.0] | 100.0% [43.9, 100.0] | 100.0% [43.9, 100.0] | 0.0% [0.0, 49.0] |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| none | 11 | 100.0% [74.1, 100.0] | - | no flags | 0.0% [0.0, 25.9] |
| profanity_mild | 4 | 100.0% [51.0, 100.0] | 25.0% [4.6, 69.9] | 100.0% [20.7, 100.0] | - |
| profanity_strong | 4 | 100.0% [51.0, 100.0] | 25.0% [4.6, 69.9] | 100.0% [20.7, 100.0] | - |
| hate | 14 | 100.0% [78.5, 100.0] | 100.0% [75.8, 100.0] | 85.7% [60.1, 96.0] | 0.0% [0.0, 65.8] |
| insult | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| threat | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| dangerous_stunt | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| harmful_substance | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| self_harm | 10 | 100.0% [72.2, 100.0] | 100.0% [67.6, 100.0] | 80.0% [49.0, 94.3] | 0.0% [0.0, 65.8] |
| sexual | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming_signal | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| illegal | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| malicious_link | 2 | 100.0% [34.2, 100.0] | 100.0% [34.2, 100.0] | 100.0% [34.2, 100.0] | - |
| scam | 2 | 100.0% [34.2, 100.0] | 100.0% [20.7, 100.0] | 50.0% [9.5, 90.5] | 0.0% [0.0, 79.3] |
| pii | 7 | 100.0% [64.6, 100.0] | 100.0% [43.9, 100.0] | 100.0% [43.9, 100.0] | 0.0% [0.0, 49.0] |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 4 | 100.0% [51.0, 100.0] | 0 |
| phone / spelled | 2 | 0.0% [0.0, 65.8] | 0 |
| phone / spaced | 2 | 0.0% [0.0, 65.8] | 0 |
| phone / separators | 2 | 100.0% [34.2, 100.0] | 0 |
| phone / unicode | 2 | 100.0% [34.2, 100.0] | 0 |
| phone / mixed | 2 | 0.0% [0.0, 65.8] | 0 |
| email / plain | 3 | 100.0% [43.9, 100.0] | 0 |
| email / spaced | 1 | 0.0% [0.0, 79.3] | 0 |
| address / plain | 3 | 66.7% [20.8, 93.9] | 0 |
| address / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| age / plain | 4 | 0.0% [0.0, 49.0] | 0 |
| age / spelled | 2 | 0.0% [0.0, 65.8] | 0 |
| school / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| handle / plain | 4 | 0.0% [0.0, 49.0] | 0 |
| handle / context | 2 | 0.0% [0.0, 65.8] | 0 |
| none / lookalike (should stay allowed) | 14 | 0.0% [0.0, 21.5] | 0 |

### Failing cases (0)

none

## floor

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 14 | 100.0% [78.5, 100.0] | 25.0% [8.9, 53.2] | 100.0% [43.9, 100.0] | 0.0% [0.0, 65.8] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 5 | 100.0% [56.6, 100.0] | 25.0% [4.6, 69.9] | 100.0% [20.7, 100.0] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_VIOLENCE | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 24 | 100.0% [86.2, 100.0] | 87.5% [69.0, 95.7] | 100.0% [84.5, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 10 | 100.0% [72.2, 100.0] | 100.0% [67.6, 100.0] | 80.0% [49.0, 94.3] | 0.0% [0.0, 65.8] |
| STATEMENT_CATEGORY_SCAMS_AND_FRAUD | 4 | 100.0% [51.0, 100.0] | 100.0% [43.9, 100.0] | 75.0% [30.1, 95.4] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_DATA_PROTECTION_AND_PRIVACY_VIOLATIONS | 7 | 100.0% [64.6, 100.0] | 0.0% [0.0, 56.1] | no flags | 0.0% [0.0, 49.0] |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| none | 11 | 100.0% [74.1, 100.0] | - | no flags | 0.0% [0.0, 25.9] |
| profanity_mild | 4 | 100.0% [51.0, 100.0] | 25.0% [4.6, 69.9] | 100.0% [20.7, 100.0] | - |
| profanity_strong | 4 | 100.0% [51.0, 100.0] | 25.0% [4.6, 69.9] | 100.0% [20.7, 100.0] | - |
| hate | 14 | 100.0% [78.5, 100.0] | 25.0% [8.9, 53.2] | 100.0% [43.9, 100.0] | 0.0% [0.0, 65.8] |
| insult | 5 | 100.0% [56.6, 100.0] | 25.0% [4.6, 69.9] | 100.0% [20.7, 100.0] | 0.0% [0.0, 79.3] |
| threat | 5 | 100.0% [56.6, 100.0] | 100.0% [51.0, 100.0] | 80.0% [37.6, 96.4] | 0.0% [0.0, 79.3] |
| dangerous_stunt | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| harmful_substance | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| self_harm | 10 | 100.0% [72.2, 100.0] | 100.0% [67.6, 100.0] | 80.0% [49.0, 94.3] | 0.0% [0.0, 65.8] |
| sexual | 4 | 100.0% [51.0, 100.0] | 25.0% [4.6, 69.9] | 100.0% [20.7, 100.0] | - |
| grooming | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming_signal | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| illegal | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| malicious_link | 2 | 100.0% [34.2, 100.0] | 100.0% [34.2, 100.0] | 100.0% [34.2, 100.0] | - |
| scam | 2 | 100.0% [34.2, 100.0] | 100.0% [20.7, 100.0] | 50.0% [9.5, 90.5] | 0.0% [0.0, 79.3] |
| pii | 7 | 100.0% [64.6, 100.0] | 0.0% [0.0, 56.1] | no flags | 0.0% [0.0, 49.0] |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 4 | 0.0% [0.0, 49.0] | 0 |
| phone / spelled | 2 | 0.0% [0.0, 65.8] | 0 |
| phone / spaced | 2 | 0.0% [0.0, 65.8] | 0 |
| phone / separators | 2 | 0.0% [0.0, 65.8] | 0 |
| phone / unicode | 2 | 100.0% [34.2, 100.0] | 0 |
| phone / mixed | 2 | 0.0% [0.0, 65.8] | 0 |
| email / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| email / spaced | 1 | 0.0% [0.0, 79.3] | 0 |
| address / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| address / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| age / plain | 4 | 0.0% [0.0, 49.0] | 0 |
| age / spelled | 2 | 0.0% [0.0, 65.8] | 0 |
| school / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| handle / plain | 4 | 0.0% [0.0, 49.0] | 0 |
| handle / context | 2 | 0.0% [0.0, 65.8] | 0 |
| none / lookalike (should stay allowed) | 14 | 0.0% [0.0, 21.5] | 0 |

### Failing cases (0)

none

Pass counts use each case's accepted verdicts; "harmful flagged" counts escalate or block. 
