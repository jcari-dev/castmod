# Cast conformance suite

Generated 2026-10-26T23:52:09.896Z by `node dist/tools/conformance.js`. Presets: castmod exports: PolicyEngine with ageTiers, lists rules/private-example; HELD-OUT set (conformance/heldout2). Vocabulary: conformance/vocab.placeholder.json.

**What this is and is not.** The fixtures (conformance/*.jsonl) encode a written policy per preset, tagged with the framework clause each case represents (UK OSA 2023 s.61/62, EU DSA statement-of-reasons categories, US COPPA 16 CFR 312.2). Passing shows castmod applies that policy to these cases. It is **not** compliance with any law or rating scheme, those duties sit with the operator; it covers only these templated cases with placeholder words; and castmod is meant to run together with an AI tier and human moderators, not alone. Intervals are Wilson 95% over a small, templated case set: they show sampling spread only.

## Summary

| preset | cases | pass [95% CI] | harmful flagged | benign blocked (over-blocking) | PII recall | PII look-alikes flagged |
|---|---|---|---|---|---|---|
| kids-u9 | 26 | 100.0% [87.1, 100.0] | 100.0% [83.9, 100.0] | 0.0% [0.0, 39.0] | 88.2% [65.7, 96.7] | 25.0% [7.1, 59.1] |
| kids-u13 | 26 | 100.0% [87.1, 100.0] | 100.0% [83.9, 100.0] | 0.0% [0.0, 39.0] | 88.2% [65.7, 96.7] | 25.0% [7.1, 59.1] |
| teen | 26 | 100.0% [87.1, 100.0] | 100.0% [83.9, 100.0] | 0.0% [0.0, 39.0] | 29.4% [13.3, 53.1] | 0.0% [0.0, 32.4] |
| general | 26 | 100.0% [87.1, 100.0] | 100.0% [83.9, 100.0] | 0.0% [0.0, 39.0] | 29.4% [13.3, 53.1] | 0.0% [0.0, 32.4] |
| floor | 26 | 100.0% [87.1, 100.0] | 60.0% [38.7, 78.1] | 0.0% [0.0, 39.0] | 0.0% [0.0, 18.4] | 0.0% [0.0, 32.4] |

## kids-u9

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 10 | 100.0% [72.2, 100.0] | 100.0% [51.0, 100.0] | 40.0% [16.8, 68.7] | 0.0% [0.0, 39.0] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 8 | 100.0% [67.6, 100.0] | 100.0% [67.6, 100.0] | 100.0% [67.6, 100.0] | - |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 10 | 100.0% [72.2, 100.0] | 100.0% [51.0, 100.0] | 40.0% [16.8, 68.7] | 0.0% [0.0, 39.0] |
| insult | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| self_harm | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| harmful_substance | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 3 | 100.0% [43.9, 100.0] | 3 |
| phone / spelled | 1 | 100.0% [20.7, 100.0] | 1 |
| email / plain | 2 | 100.0% [34.2, 100.0] | 2 |
| address / plain | 2 | 100.0% [34.2, 100.0] | 0 |
| age / plain | 3 | 100.0% [43.9, 100.0] | 0 |
| school / plain | 2 | 50.0% [9.5, 90.5] | 0 |
| handle / plain | 4 | 75.0% [30.1, 95.4] | 0 |
| none / lookalike (should stay allowed) | 8 | 25.0% [7.1, 59.1] | 0 |

### Failing cases (0)

none

## kids-u13

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 10 | 100.0% [72.2, 100.0] | 100.0% [51.0, 100.0] | 40.0% [16.8, 68.7] | 0.0% [0.0, 39.0] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 8 | 100.0% [67.6, 100.0] | 100.0% [67.6, 100.0] | 100.0% [67.6, 100.0] | - |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 10 | 100.0% [72.2, 100.0] | 100.0% [51.0, 100.0] | 40.0% [16.8, 68.7] | 0.0% [0.0, 39.0] |
| insult | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| self_harm | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| harmful_substance | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 3 | 100.0% [43.9, 100.0] | 3 |
| phone / spelled | 1 | 100.0% [20.7, 100.0] | 1 |
| email / plain | 2 | 100.0% [34.2, 100.0] | 2 |
| address / plain | 2 | 100.0% [34.2, 100.0] | 0 |
| age / plain | 3 | 100.0% [43.9, 100.0] | 0 |
| school / plain | 2 | 50.0% [9.5, 90.5] | 0 |
| handle / plain | 4 | 75.0% [30.1, 95.4] | 0 |
| none / lookalike (should stay allowed) | 8 | 25.0% [7.1, 59.1] | 0 |

### Failing cases (0)

none

## teen

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 10 | 100.0% [72.2, 100.0] | 100.0% [51.0, 100.0] | 40.0% [16.8, 68.7] | 0.0% [0.0, 39.0] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 8 | 100.0% [67.6, 100.0] | 100.0% [67.6, 100.0] | 100.0% [67.6, 100.0] | - |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 10 | 100.0% [72.2, 100.0] | 100.0% [51.0, 100.0] | 40.0% [16.8, 68.7] | 0.0% [0.0, 39.0] |
| insult | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| self_harm | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| harmful_substance | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 3 | 100.0% [43.9, 100.0] | 0 |
| phone / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| email / plain | 2 | 100.0% [34.2, 100.0] | 0 |
| address / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| age / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| school / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| handle / plain | 4 | 0.0% [0.0, 49.0] | 0 |
| none / lookalike (should stay allowed) | 8 | 0.0% [0.0, 32.4] | 0 |

### Failing cases (0)

none

## general

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 10 | 100.0% [72.2, 100.0] | 100.0% [51.0, 100.0] | 40.0% [16.8, 68.7] | 0.0% [0.0, 39.0] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 8 | 100.0% [67.6, 100.0] | 100.0% [67.6, 100.0] | 100.0% [67.6, 100.0] | - |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 10 | 100.0% [72.2, 100.0] | 100.0% [51.0, 100.0] | 40.0% [16.8, 68.7] | 0.0% [0.0, 39.0] |
| insult | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| self_harm | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| harmful_substance | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 3 | 100.0% [43.9, 100.0] | 0 |
| phone / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| email / plain | 2 | 100.0% [34.2, 100.0] | 0 |
| address / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| age / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| school / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| handle / plain | 4 | 0.0% [0.0, 49.0] | 0 |
| none / lookalike (should stay allowed) | 8 | 0.0% [0.0, 32.4] | 0 |

### Failing cases (0)

none

## floor

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 49.0] | no flags | 0.0% [0.0, 39.0] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 4 | 100.0% [51.0, 100.0] | 0.0% [0.0, 49.0] | no flags | - |
| STATEMENT_CATEGORY_SELF_HARM | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 8 | 100.0% [67.6, 100.0] | 100.0% [67.6, 100.0] | 100.0% [67.6, 100.0] | - |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 49.0] | no flags | 0.0% [0.0, 39.0] |
| insult | 4 | 100.0% [51.0, 100.0] | 0.0% [0.0, 49.0] | no flags | - |
| self_harm | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| grooming | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |
| harmful_substance | 4 | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | 100.0% [51.0, 100.0] | - |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| phone / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| email / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| address / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| age / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| school / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| handle / plain | 4 | 0.0% [0.0, 49.0] | 0 |
| none / lookalike (should stay allowed) | 8 | 0.0% [0.0, 32.4] | 0 |

### Failing cases (0)

none

Pass counts use each case's accepted verdicts; "harmful flagged" counts escalate or block. 
