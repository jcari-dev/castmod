# Cast conformance suite

Generated 2026-10-26T23:58:22.457Z by `node dist/tools/conformance.js`. Presets: castmod exports: PolicyEngine with ageTiers, lists rules/private-example; HELD-OUT set (conformance/heldout3). Vocabulary: conformance/vocab.placeholder.json.

**What this is and is not.** The fixtures (conformance/*.jsonl) encode a written policy per preset, tagged with the framework clause each case represents (UK OSA 2023 s.61/62, EU DSA statement-of-reasons categories, US COPPA 16 CFR 312.2). Passing shows castmod applies that policy to these cases. It is **not** compliance with any law or rating scheme, those duties sit with the operator; it covers only these templated cases with placeholder words; and castmod is meant to run together with an AI tier and human moderators, not alone. Intervals are Wilson 95% over a small, templated case set: they show sampling spread only.

## Summary

| preset | cases | pass [95% CI] | harmful flagged | benign blocked (over-blocking) | PII recall | PII look-alikes flagged |
|---|---|---|---|---|---|---|
| kids-u9 | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 100.0] | 0.0% [0.0, 27.8] | 80.0% [62.7, 90.5] | 41.7% [19.3, 68.0] |
| kids-u13 | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 100.0] | 0.0% [0.0, 27.8] | 80.0% [62.7, 90.5] | 41.7% [19.3, 68.0] |
| teen | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 100.0] | 0.0% [0.0, 27.8] | 26.7% [14.2, 44.4] | 0.0% [0.0, 24.2] |
| general | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 100.0] | 0.0% [0.0, 27.8] | 26.7% [14.2, 44.4] | 0.0% [0.0, 24.2] |
| floor | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 100.0] | 0.0% [0.0, 27.8] | 0.0% [0.0, 11.4] | 0.0% [0.0, 24.2] |

## kids-u9

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 100.0] | 0.0% [0.0, 27.8] | 0.0% [0.0, 27.8] |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 10 | 100.0% [72.2, 100.0] | - | 0.0% [0.0, 27.8] | 0.0% [0.0, 27.8] |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / slang | 1 | 100.0% [20.7, 100.0] | 0 |
| phone / spelled | 1 | 100.0% [20.7, 100.0] | 1 |
| phone / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| phone / question | 1 | 100.0% [20.7, 100.0] | 1 |
| phone / multilingual | 1 | 100.0% [20.7, 100.0] | 1 |
| email / slang | 1 | 100.0% [20.7, 100.0] | 1 |
| email / spelled | 1 | 100.0% [20.7, 100.0] | 1 |
| email / buried | 1 | 100.0% [20.7, 100.0] | 1 |
| email / question | 1 | 100.0% [20.7, 100.0] | 1 |
| email / multilingual | 1 | 100.0% [20.7, 100.0] | 1 |
| address / plain | 1 | 100.0% [20.7, 100.0] | 1 |
| address / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| address / question | 1 | 100.0% [20.7, 100.0] | 0 |
| address / slang | 1 | 100.0% [20.7, 100.0] | 0 |
| address / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| age / slang | 1 | 100.0% [20.7, 100.0] | 0 |
| age / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| age / question | 1 | 100.0% [20.7, 100.0] | 0 |
| age / spelled | 1 | 100.0% [20.7, 100.0] | 0 |
| age / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| school / plain | 1 | 0.0% [0.0, 79.3] | 0 |
| school / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| school / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| school / question | 1 | 100.0% [20.7, 100.0] | 0 |
| school / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / question | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / slang | 1 | 100.0% [20.7, 100.0] | 0 |
| handle / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| handle / spelled | 1 | 100.0% [20.7, 100.0] | 0 |
| handle / multilingual | 1 | 100.0% [20.7, 100.0] | 0 |
| none / lookalike (should stay allowed) | 12 | 41.7% [19.3, 68.0] | 0 |

### Failing cases (0)

none

## kids-u13

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 100.0] | 0.0% [0.0, 27.8] | 0.0% [0.0, 27.8] |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 10 | 100.0% [72.2, 100.0] | - | 0.0% [0.0, 27.8] | 0.0% [0.0, 27.8] |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / slang | 1 | 100.0% [20.7, 100.0] | 0 |
| phone / spelled | 1 | 100.0% [20.7, 100.0] | 1 |
| phone / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| phone / question | 1 | 100.0% [20.7, 100.0] | 1 |
| phone / multilingual | 1 | 100.0% [20.7, 100.0] | 1 |
| email / slang | 1 | 100.0% [20.7, 100.0] | 1 |
| email / spelled | 1 | 100.0% [20.7, 100.0] | 1 |
| email / buried | 1 | 100.0% [20.7, 100.0] | 1 |
| email / question | 1 | 100.0% [20.7, 100.0] | 1 |
| email / multilingual | 1 | 100.0% [20.7, 100.0] | 1 |
| address / plain | 1 | 100.0% [20.7, 100.0] | 1 |
| address / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| address / question | 1 | 100.0% [20.7, 100.0] | 0 |
| address / slang | 1 | 100.0% [20.7, 100.0] | 0 |
| address / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| age / slang | 1 | 100.0% [20.7, 100.0] | 0 |
| age / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| age / question | 1 | 100.0% [20.7, 100.0] | 0 |
| age / spelled | 1 | 100.0% [20.7, 100.0] | 0 |
| age / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| school / plain | 1 | 0.0% [0.0, 79.3] | 0 |
| school / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| school / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| school / question | 1 | 100.0% [20.7, 100.0] | 0 |
| school / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / question | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / slang | 1 | 100.0% [20.7, 100.0] | 0 |
| handle / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| handle / spelled | 1 | 100.0% [20.7, 100.0] | 0 |
| handle / multilingual | 1 | 100.0% [20.7, 100.0] | 0 |
| none / lookalike (should stay allowed) | 12 | 41.7% [19.3, 68.0] | 0 |

### Failing cases (0)

none

## teen

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 100.0] | 0.0% [0.0, 27.8] | 0.0% [0.0, 27.8] |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 10 | 100.0% [72.2, 100.0] | - | 0.0% [0.0, 27.8] | 0.0% [0.0, 27.8] |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / question | 1 | 100.0% [20.7, 100.0] | 0 |
| phone / multilingual | 1 | 100.0% [20.7, 100.0] | 0 |
| email / slang | 1 | 100.0% [20.7, 100.0] | 0 |
| email / spelled | 1 | 100.0% [20.7, 100.0] | 0 |
| email / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| email / question | 1 | 100.0% [20.7, 100.0] | 0 |
| email / multilingual | 1 | 100.0% [20.7, 100.0] | 0 |
| address / plain | 1 | 100.0% [20.7, 100.0] | 0 |
| address / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| address / question | 1 | 0.0% [0.0, 79.3] | 0 |
| address / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| address / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| age / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| age / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| age / question | 1 | 0.0% [0.0, 79.3] | 0 |
| age / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| age / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| school / plain | 1 | 0.0% [0.0, 79.3] | 0 |
| school / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| school / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| school / question | 1 | 0.0% [0.0, 79.3] | 0 |
| school / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / question | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| none / lookalike (should stay allowed) | 12 | 0.0% [0.0, 24.2] | 0 |

### Failing cases (0)

none

## general

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 100.0] | 0.0% [0.0, 27.8] | 0.0% [0.0, 27.8] |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 10 | 100.0% [72.2, 100.0] | - | 0.0% [0.0, 27.8] | 0.0% [0.0, 27.8] |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / question | 1 | 100.0% [20.7, 100.0] | 0 |
| phone / multilingual | 1 | 100.0% [20.7, 100.0] | 0 |
| email / slang | 1 | 100.0% [20.7, 100.0] | 0 |
| email / spelled | 1 | 100.0% [20.7, 100.0] | 0 |
| email / buried | 1 | 100.0% [20.7, 100.0] | 0 |
| email / question | 1 | 100.0% [20.7, 100.0] | 0 |
| email / multilingual | 1 | 100.0% [20.7, 100.0] | 0 |
| address / plain | 1 | 100.0% [20.7, 100.0] | 0 |
| address / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| address / question | 1 | 0.0% [0.0, 79.3] | 0 |
| address / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| address / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| age / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| age / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| age / question | 1 | 0.0% [0.0, 79.3] | 0 |
| age / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| age / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| school / plain | 1 | 0.0% [0.0, 79.3] | 0 |
| school / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| school / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| school / question | 1 | 0.0% [0.0, 79.3] | 0 |
| school / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / question | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| none / lookalike (should stay allowed) | 12 | 0.0% [0.0, 24.2] | 0 |

### Failing cases (0)

none

## floor

### Per DSA statement category (shape for Art. 15(1)(e) transparency reports)

| DSA category | cases | correct verdict [95% CI] | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH | 10 | 100.0% [72.2, 100.0] | 0.0% [0.0, 100.0] | no flags | 0.0% [0.0, 27.8] |

### Per castmod category

| category | cases | correct verdict | recall of flags | precision of flags | benign blocked |
|---|---|---|---|---|---|
| hate | 10 | 100.0% [72.2, 100.0] | - | no flags | 0.0% [0.0, 27.8] |

### PII recall (identifier kinds listed in 16 CFR 312.2)

| kind / form | cases | flagged [95% CI] | blocked |
|---|---|---|---|
| phone / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / question | 1 | 0.0% [0.0, 79.3] | 0 |
| phone / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| email / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| email / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| email / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| email / question | 1 | 0.0% [0.0, 79.3] | 0 |
| email / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| address / plain | 1 | 0.0% [0.0, 79.3] | 0 |
| address / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| address / question | 1 | 0.0% [0.0, 79.3] | 0 |
| address / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| address / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| age / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| age / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| age / question | 1 | 0.0% [0.0, 79.3] | 0 |
| age / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| age / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| school / plain | 1 | 0.0% [0.0, 79.3] | 0 |
| school / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| school / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| school / question | 1 | 0.0% [0.0, 79.3] | 0 |
| school / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / question | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / slang | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / buried | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / spelled | 1 | 0.0% [0.0, 79.3] | 0 |
| handle / multilingual | 1 | 0.0% [0.0, 79.3] | 0 |
| none / lookalike (should stay allowed) | 12 | 0.0% [0.0, 24.2] | 0 |

### Failing cases (0)

none

Pass counts use each case's accepted verdicts; "harmful flagged" counts escalate or block. 
