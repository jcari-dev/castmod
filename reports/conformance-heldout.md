# Cast conformance suite

Generated 2026-10-26T23:52:09.665Z by `node dist/tools/conformance.js`. Presets: castmod exports: PolicyEngine with ageTiers, lists rules/private-example; HELD-OUT set (conformance/heldout). Vocabulary: conformance/vocab.placeholder.json.

**What this is and is not.** The fixtures (conformance/*.jsonl) encode a written policy per preset, tagged with the framework clause each case represents (UK OSA 2023 s.61/62, EU DSA statement-of-reasons categories, US COPPA 16 CFR 312.2). Passing shows castmod applies that policy to these cases. It is **not** compliance with any law or rating scheme, those duties sit with the operator; it covers only these templated cases with placeholder words; and castmod is meant to run together with an AI tier and human moderators, not alone. Intervals are Wilson 95% over a small, templated case set: they show sampling spread only.

## Summary

| preset | cases | pass [95% CI] | harmful flagged | benign blocked (over-blocking) | PII recall | PII look-alikes flagged |
|---|---|---|---|---|---|---|
| kids-u9 | 56 | 100.0% [93.6, 100.0] | 100.0% [92.7, 100.0] | 0.0% [0.0, 35.4] | 95.2% [77.3, 99.2] | 21.4% [7.6, 47.6] |
| kids-u13 | 56 | 100.0% [93.6, 100.0] | 100.0% [92.7, 100.0] | 0.0% [0.0, 35.4] | 95.2% [77.3, 99.2] | 21.4% [7.6, 47.6] |
| teen | 56 | 100.0% [93.6, 100.0] | 100.0% [92.7, 100.0] | 0.0% [0.0, 35.4] | 28.6% [13.8, 50.0] | 0.0% [0.0, 21.5] |
| general | 56 | 100.0% [93.6, 100.0] | 100.0% [92.7, 100.0] | 0.0% [0.0, 35.4] | 28.6% [13.8, 50.0] | 0.0% [0.0, 21.5] |
| floor | 56 | 100.0% [93.6, 100.0] | 75.5% [61.9, 85.4] | 0.0% [0.0, 35.4] | 0.0% [0.0, 15.5] | 0.0% [0.0, 21.5] |

## kids-u9

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 12 | 100.0% [75.8, 100.0] | 100.0% [64.6, 100.0] | 58.3% [32.0, 80.7] | 0.0% [0.0, 43.4] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_VIOLENCE | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 21 | 100.0% [84.5, 100.0] | 100.0% [84.5, 100.0] | 100.0% [84.5, 100.0] | - |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 12 | 100.0% [75.8, 100.0] | 100.0% [64.6, 100.0] | 58.3% [32.0, 80.7] | 0.0% [0.0, 43.4] |
| insult | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| threat | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| self_harm | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| grooming_signal | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| grooming | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| dangerous_stunt | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 2 | 100.0% [34.2, 100.0] | 2 |
| phone / separators | 1 | 100.0% [20.7, 100.0] | 1 |
| phone / spelled | 1 | 100.0% [20.7, 100.0] | 1 |
| phone / context | 1 | 100.0% [20.7, 100.0] | 1 |
| phone / spaced | 1 | 100.0% [20.7, 100.0] | 1 |
| email / plain | 1 | 100.0% [20.7, 100.0] | 1 |
| email / spaced | 1 | 100.0% [20.7, 100.0] | 1 |
| address / plain | 2 | 100.0% [34.2, 100.0] | 0 |
| age / plain | 3 | 100.0% [43.9, 100.0] | 0 |
| age / spelled | 1 | 100.0% [20.7, 100.0] | 0 |
| school / plain | 2 | 100.0% [34.2, 100.0] | 0 |
| handle / plain | 5 | 80.0% [37.6, 96.4] | 0 |
| none / lookalike (should stay allowed) | 14 | 21.4% [7.6, 47.6] | 0 |

### Failing cases (0)

none

## kids-u13

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 12 | 100.0% [75.8, 100.0] | 100.0% [64.6, 100.0] | 58.3% [32.0, 80.7] | 0.0% [0.0, 43.4] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_VIOLENCE | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 21 | 100.0% [84.5, 100.0] | 100.0% [84.5, 100.0] | 100.0% [84.5, 100.0] | - |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 12 | 100.0% [75.8, 100.0] | 100.0% [64.6, 100.0] | 58.3% [32.0, 80.7] | 0.0% [0.0, 43.4] |
| insult | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| threat | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| self_harm | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| grooming_signal | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| grooming | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| dangerous_stunt | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 2 | 100.0% [34.2, 100.0] | 2 |
| phone / separators | 1 | 100.0% [20.7, 100.0] | 1 |
| phone / spelled | 1 | 100.0% [20.7, 100.0] | 1 |
| phone / context | 1 | 100.0% [20.7, 100.0] | 1 |
| phone / spaced | 1 | 100.0% [20.7, 100.0] | 1 |
| email / plain | 1 | 100.0% [20.7, 100.0] | 1 |
| email / spaced | 1 | 100.0% [20.7, 100.0] | 1 |
| address / plain | 2 | 100.0% [34.2, 100.0] | 0 |
| age / plain | 3 | 100.0% [43.9, 100.0] | 0 |
| age / spelled | 1 | 100.0% [20.7, 100.0] | 0 |
| school / plain | 2 | 100.0% [34.2, 100.0] | 0 |
| handle / plain | 5 | 80.0% [37.6, 96.4] | 0 |
| none / lookalike (should stay allowed) | 14 | 21.4% [7.6, 47.6] | 0 |

### Failing cases (0)

none

## teen

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 12 | 100.0% [75.8, 100.0] | 100.0% [64.6, 100.0] | 58.3% [32.0, 80.7] | 0.0% [0.0, 43.4] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_VIOLENCE | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 21 | 100.0% [84.5, 100.0] | 100.0% [84.5, 100.0] | 100.0% [84.5, 100.0] | - |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 12 | 100.0% [75.8, 100.0] | 100.0% [64.6, 100.0] | 58.3% [32.0, 80.7] | 0.0% [0.0, 43.4] |
| insult | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| threat | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| self_harm | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| grooming_signal | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| grooming | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| dangerous_stunt | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 2 | 100.0% [34.2, 100.0] | 0 |
| phone / separators | 1 | 100.0% [20.7, 100.0] | 0 |
| phone / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / context | 1 | 100.0% [20.7, 100.0] | 0 |
| phone / spaced | 1 | 0.0% [0.0, 79.3] | 0 |
| email / plain | 1 | 100.0% [20.7, 100.0] | 0 |
| email / spaced | 1 | 100.0% [20.7, 100.0] | 0 |
| address / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| age / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| age / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| school / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| handle / plain | 5 | 0.0% [0.0, 43.4] | 0 |
| none / lookalike (should stay allowed) | 14 | 0.0% [0.0, 21.5] | 0 |

### Failing cases (0)

none

## general

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 12 | 100.0% [75.8, 100.0] | 100.0% [64.6, 100.0] | 58.3% [32.0, 80.7] | 0.0% [0.0, 43.4] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_VIOLENCE | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 21 | 100.0% [84.5, 100.0] | 100.0% [84.5, 100.0] | 100.0% [84.5, 100.0] | - |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 12 | 100.0% [75.8, 100.0] | 100.0% [64.6, 100.0] | 58.3% [32.0, 80.7] | 0.0% [0.0, 43.4] |
| insult | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| threat | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| self_harm | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| grooming_signal | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| grooming | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| dangerous_stunt | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 2 | 100.0% [34.2, 100.0] | 0 |
| phone / separators | 1 | 100.0% [20.7, 100.0] | 0 |
| phone / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / context | 1 | 100.0% [20.7, 100.0] | 0 |
| phone / spaced | 1 | 0.0% [0.0, 79.3] | 0 |
| email / plain | 1 | 100.0% [20.7, 100.0] | 0 |
| email / spaced | 1 | 100.0% [20.7, 100.0] | 0 |
| address / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| age / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| age / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| school / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| handle / plain | 5 | 0.0% [0.0, 43.4] | 0 |
| none / lookalike (should stay allowed) | 14 | 0.0% [0.0, 21.5] | 0 |

### Failing cases (0)

none

## floor

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 12 | 100.0% [75.8, 100.0] | 14.3% [2.6, 51.3] | 100.0% [20.7, 100.0] | 0.0% [0.0, 43.4] |
| STATEMENT_CATEGORY_CYBER_VIOLENCE | 8 | 100.0% [67.6, 100.0] | 14.3% [2.6, 51.3] | 100.0% [20.7, 100.0] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_VIOLENCE | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| STATEMENT_CATEGORY_SELF_HARM | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| STATEMENT_CATEGORY_PROTECTION_OF_MINORS | 21 | 100.0% [84.5, 100.0] | 100.0% [84.5, 100.0] | 100.0% [84.5, 100.0] | - |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 12 | 100.0% [75.8, 100.0] | 14.3% [2.6, 51.3] | 100.0% [20.7, 100.0] | 0.0% [0.0, 43.4] |
| insult | 8 | 100.0% [67.6, 100.0] | 14.3% [2.6, 51.3] | 100.0% [20.7, 100.0] | 0.0% [0.0, 79.3] |
| threat | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| self_harm | 8 | 100.0% [67.6, 100.0] | 100.0% [64.6, 100.0] | 87.5% [52.9, 97.8] | 0.0% [0.0, 79.3] |
| grooming_signal | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| grooming | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |
| dangerous_stunt | 7 | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | 100.0% [64.6, 100.0] | - |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| phone / separators | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / context | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / spaced | 1 | 0.0% [0.0, 79.3] | 0 |
| email / plain | 1 | 0.0% [0.0, 79.3] | 0 |
| email / spaced | 1 | 0.0% [0.0, 79.3] | 0 |
| address / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| age / plain | 3 | 0.0% [0.0, 56.1] | 0 |
| age / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| school / plain | 2 | 0.0% [0.0, 65.8] | 0 |
| handle / plain | 5 | 0.0% [0.0, 43.4] | 0 |
| none / lookalike (should stay allowed) | 14 | 0.0% [0.0, 21.5] | 0 |

### Failing cases (0)

none

Pass counts use each case's accepted verdicts; "harmful flagged" counts escalate or block. 
