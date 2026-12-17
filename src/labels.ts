/**
 * External category schemes a rule can be labelled with (PackRule.labels). Values are the exact
 * strings of each scheme, checked against the primary sources listed in docs/POLICY.md §9
 * ("Category schemes"). validatePack rejects anything not listed here, so a typo can't produce a
 * DSA statement or AI hand-off with a category that doesn't exist.
 *
 * castmod supports operator compliance work; carrying a label is not a claim of compliance.
 */

/**
 * castmod's own harm categories. Policy presets and per-category overrides act on these (like Twitch
 * AutoMod's per-category levels); `labels` map a rule to the external schemes below.
 */
export const CATEGORIES = [
  "profanity_mild", "profanity_strong", "hate", "counter_speech", "insult", "threat", "sexual", "self_harm",
  "dangerous_stunt", "harmful_substance", "grooming", "grooming_signal", "illegal", "pii", "pii_disclosure", "scam", "malicious_link", "link_shortener", "spam", "promo", "shape", "impersonation",
] as const;
export type Category = (typeof CATEGORIES)[number];

/**
 * UK Online Safety Act 2023 s.61 (primary priority) and s.62 (priority) content harmful to children,
 * castmod's short ids -> subsection (legislation.gov.uk/ukpga/2023/50/section/61 and /62).
 * Note s.61(2)/(6): text-only content is NOT pornographic content for s.61, so sexual chat text is
 * not labelled s61.pornography.
 */
export const OSA_KINDS = {
  "s61.pornography": "s.61(2) pornographic content (not text-only content, s.61(6))",
  "s61.suicide": "s.61(3) encourages, promotes or provides instructions for suicide",
  "s61.self_injury": "s.61(4) encourages, promotes or provides instructions for deliberate self-injury",
  "s61.eating_disorder": "s.61(5) encourages, promotes or provides instructions for an eating disorder",
  "s62.abuse": "s.62(2) abusive content targeting race, religion, sex, sexual orientation, disability or gender reassignment",
  "s62.hatred": "s.62(3) incites hatred against people with those characteristics",
  "s62.violence_encouraging": "s.62(4) encourages, promotes or provides instructions for serious violence against a person",
  "s62.bullying": "s.62(5) bullying content",
  "s62.violence_depicting": "s.62(6) depicts serious violence against or graphic injury to a person",
  "s62.violence_animal": "s.62(7) the same for an animal or fictional creature",
  "s62.dangerous_stunts": "s.62(8) encourages a challenge or stunt highly likely to cause serious injury",
  "s62.harmful_substances": "s.62(9) encourages self-administering a harmful substance",
} as const;

/** EU DSA Transparency Database statement categories (transparency.dsa.ec.europa.eu/page/api-documentation). */
export const DSA_CATEGORIES = [
  "STATEMENT_CATEGORY_ANIMAL_WELFARE",
  "STATEMENT_CATEGORY_CONSUMER_INFORMATION",
  "STATEMENT_CATEGORY_CYBER_VIOLENCE",
  "STATEMENT_CATEGORY_CYBER_VIOLENCE_AGAINST_WOMEN",
  "STATEMENT_CATEGORY_DATA_PROTECTION_AND_PRIVACY_VIOLATIONS",
  "STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH",
  "STATEMENT_CATEGORY_INTELLECTUAL_PROPERTY_INFRINGEMENTS",
  "STATEMENT_CATEGORY_NEGATIVE_EFFECTS_ON_CIVIC_DISCOURSE_OR_ELECTIONS",
  "STATEMENT_CATEGORY_NOT_SPECIFIED_NOTICE",
  "STATEMENT_CATEGORY_OTHER_VIOLATION_TC",
  "STATEMENT_CATEGORY_PROTECTION_OF_MINORS",
  "STATEMENT_CATEGORY_RISK_FOR_PUBLIC_SECURITY",
  "STATEMENT_CATEGORY_SCAMS_AND_FRAUD",
  "STATEMENT_CATEGORY_SELF_HARM",
  "STATEMENT_CATEGORY_UNSAFE_AND_PROHIBITED_PRODUCTS",
  "STATEMENT_CATEGORY_VIOLENCE",
] as const;

/** Llama Guard 3 hazard categories (huggingface.co/meta-llama/Llama-Guard-3-8B). */
export const LLAMA_GUARD_CATEGORIES = {
  S1: "Violent Crimes", S2: "Non-Violent Crimes", S3: "Sex-Related Crimes", S4: "Child Sexual Exploitation", S5: "Defamation",
  S6: "Specialized Advice", S7: "Privacy", S8: "Intellectual Property", S9: "Indiscriminate Weapons", S10: "Hate",
  S11: "Suicide & Self-Harm", S12: "Sexual Content", S13: "Elections", S14: "Code Interpreter Abuse",
} as const;

/** OpenAI omni-moderation categories (developers.openai.com/api/docs/guides/moderation). */
export const OPENAI_CATEGORIES = [
  "harassment", "harassment/threatening", "hate", "hate/threatening", "illicit", "illicit/violent",
  "self-harm", "self-harm/intent", "self-harm/instructions", "sexual", "sexual/minors", "violence", "violence/graphic",
] as const;

export const LABEL_VALUES: Record<"osa" | "dsa" | "llamaGuard" | "openai", ReadonlySet<string>> = {
  osa: new Set(Object.keys(OSA_KINDS)),
  dsa: new Set(DSA_CATEGORIES),
  llamaGuard: new Set(Object.keys(LLAMA_GUARD_CATEGORIES)),
  openai: new Set(OPENAI_CATEGORIES),
};
