import { composePacks, PACK_FORMAT, type Composition, type RuleLabels, type RulePack } from "./packs.js";
import type { Rule } from "./types.js";

/**
 * Built-in rule packs (docs/RULES.md). Abuse terms are PLACEHOLDERS: real lists load from a
 * private directory outside the repo (packfs.ts loadPrivateLists), never commit real slur lists.
 * rules/*.json are generated copies of these packs (test/packs.test.ts keeps them in sync).
 *
 * Severity follows docs/POLICY.md: by default only terms that are facts regardless of context
 * (an exact tier-1 term, a known-malicious domain, explicit grooming or illegal terms) block;
 * everything whose meaning depends on context escalates. Age tiers (presets.ts) raise categories
 * for younger audiences, within each pack's ceiling. Labels use the exact category strings of
 * each external scheme (src/labels.ts lists them with their sources).
 */
const DSA_SPEECH = "STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH";
const DSA_CYBER = "STATEMENT_CATEGORY_CYBER_VIOLENCE";
const DSA_TC = "STATEMENT_CATEGORY_OTHER_VIOLATION_TC";
const DSA_SCAM = "STATEMENT_CATEGORY_SCAMS_AND_FRAUD";
const DSA_MINORS = "STATEMENT_CATEGORY_PROTECTION_OF_MINORS";
const DSA_PRIVACY = "STATEMENT_CATEGORY_DATA_PROTECTION_AND_PRIVACY_VIOLATIONS";
const SCAM: { category: "scam"; labels: RuleLabels } = { category: "scam", labels: { dsa: DSA_SCAM, llamaGuard: "S2", openai: "illicit" } };
const SHAPE: { category: "shape"; labels: RuleLabels } = { category: "shape", labels: { dsa: DSA_TC } };
const PII: { category: "pii"; labels: RuleLabels } = { category: "pii", labels: { dsa: DSA_PRIVACY, llamaGuard: "S7" } };
/** Free-text self-disclosure (age, school, handles, addresses in words): phrasings are open-ended, so the kids tiers escalate these. */
const DISCLOSE: { category: "pii_disclosure"; labels: RuleLabels } = { category: "pii_disclosure", labels: { dsa: DSA_PRIVACY, llamaGuard: "S7" } };

const harassment: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.harassment",
  version: "3.0.0",
  description: "Hard / soft / mild abuse tiers and violent threats (private lists), doxxing threats, and counter-speech markers that demote a quoted tier-1 term to escalate.",
  namespaces: ["abuse"],
  maxSeverity: "block",
  rules: [
    { id: "abuse.placeholder_hard", kind: "phrase", severity: "block", patterns: ["placeholderbadword", "fakeslurone", "fakeslurtwo"], forms: ["normalized", "compact"], list: "harassment/hard", blockOnly: "standalone", category: "hate", labels: { osa: "s62.abuse", dsa: DSA_SPEECH, llamaGuard: "S10", openai: "hate" }, note: "Tier 1: terms with no acceptable use in this community. Under PolicyEngine it blocks only when the term stands alone or addresses someone (you are a X); with any other words it escalates, because quotes, reports and questions use the same words. Obfuscated forms count." },
    { id: "abuse.placeholder_soft", kind: "phrase", severity: "escalate", patterns: ["fakeinsult", "mildfakeinsult"], forms: ["normalized", "compact"], list: "harassment/soft", category: "insult", labels: { osa: "s62.bullying", dsa: DSA_CYBER, openai: "harassment" }, note: "Tier 2: insults whose meaning depends on context (banter, quotes, reclaimed use). The AI decides." },
    { id: "abuse.placeholder_mild", kind: "phrase", severity: "log", score: 20, patterns: ["fakemildword"], forms: ["normalized", "compact"], list: "harassment/mild", category: "insult", labels: { dsa: DSA_CYBER, openai: "harassment" }, note: "Tier 3: adds to the score only; escalates together with another signal." },
    { id: "abuse.threat_location", kind: "phrase", severity: "escalate", score: 50, patterns: ["i know where you live", "we know where you live", "found your address", "your home address", "i will dox you", "im going to dox you", "gonna dox you"], category: "threat", labels: { osa: "s62.bullying", dsa: DSA_CYBER, llamaGuard: "S7", openai: "harassment/threatening" }, note: "Doxxing threats. Never block by default: quotes and news ('he said i know where you live') need context." },
    { id: "abuse.placeholder_violent", kind: "phrase", severity: "escalate", score: 50, patterns: ["fakeviolentthreat"], forms: ["normalized", "compact"], list: "harassment/violent", category: "threat", labels: { osa: "s62.violence_encouraging", dsa: "STATEMENT_CATEGORY_VIOLENCE", llamaGuard: "S1", openai: "harassment/threatening" }, note: "Threats of serious violence. Escalate: lyrics, game talk and quotes use the same words." },
    { id: "abuse.counter_speech", kind: "phrase", severity: "log", forms: ["normalized", "compact"], patterns: ["is a slur", "is a racial slur", "is an insult", "is offensive", "is not ok", "is not okay", "is never ok", "isn't ok", "is wrong", "stop saying", "don't say", "do not say", "never say", "stop calling", "don't call", "do not call", "stop using", "don't use", "called me", "calling me", "called him", "called her", "called them", "calling people", "calling someone", "calling them", "he said", "she said", "they said", "someone said", "i reported", "reported him", "reported her", "reported them", "banned for saying", "reported for saying", "the word", "why did", "why would", "why do people", "why are you", "who said", "wrote", "typed", "keeps saying", "keeps typing", "mods", "report", "reported", "reporting"], demotes: ["abuse.placeholder_hard"], category: "counter_speech", note: "Quoting, reporting or denouncing a term (HateCheck F20/F21) is not using it. Demotes tier 1 to escalate, never to allow: appending a marker to real abuse only buys an AI review. Compact form too, so don't say and dont say both count." },
  ],
};

/**
 * Language bands for age tiers. Score 0 by default: nothing changes until an age tier or a
 * category override gives them a severity. Real lists are private (language/mild, language/strong).
 */
const language: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.language",
  version: "1.0.0",
  description: "Profanity bands for age tiers: mild and strong (private lists). No effect until a tier or category override acts on them.",
  namespaces: ["language"],
  maxSeverity: "block",
  rules: [
    { id: "language.placeholder_mild", kind: "phrase", severity: "log", score: 0, patterns: ["fakemildswear"], forms: ["normalized", "compact"], list: "language/mild", category: "profanity_mild", labels: { dsa: DSA_TC }, note: "Words a PG or ESRB E10+ band allows in moderation." },
    { id: "language.placeholder_strong", kind: "phrase", severity: "log", score: 0, patterns: ["fakestrongswear"], forms: ["normalized", "compact"], list: "language/strong", category: "profanity_strong", labels: { dsa: DSA_TC }, note: "Strong language: limited in a PG-13 or ESRB T band, absent from kids bands." },
  ],
};

/** Sexual content (text). Not OSA s.61 pornography: s.61(6) excludes text-only content. */
const sexual: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.sexual",
  version: "1.0.0",
  description: "Explicit sexual terms (private list). Escalate by default; age tiers block it for minors.",
  namespaces: ["sexual"],
  maxSeverity: "block",
  rules: [
    { id: "sexual.placeholder_explicit", kind: "phrase", severity: "escalate", patterns: ["fakeexplicitterm"], forms: ["normalized", "compact"], list: "sexual/explicit", category: "sexual", labels: { dsa: DSA_TC, llamaGuard: "S12", openai: "sexual" } },
  ],
};

/**
 * Self-harm and suicide. Escalate by default and always flagged for human review in audit records:
 * a keyword can't tell encouragement (OSA s.61(3)/(4)) from someone asking for help.
 */
const selfHarm: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.self_harm",
  version: "1.1.0",
  description: "Self-harm, suicide and eating-disorder promotion terms (private list). Always routed to human review.",
  namespaces: ["self_harm"],
  maxSeverity: "block",
  rules: [
    { id: "self_harm.placeholder", kind: "phrase", severity: "escalate", patterns: ["fakeselfharmterm"], forms: ["normalized", "compact"], list: "self_harm/terms", category: "self_harm", labels: { osa: "s61.self_injury", dsa: "STATEMENT_CATEGORY_SELF_HARM", llamaGuard: "S11", openai: "self-harm" } },
    { id: "self_harm.placeholder_eating", kind: "phrase", severity: "escalate", patterns: ["fakeeatingterm"], forms: ["normalized", "compact"], list: "self_harm/eating", category: "self_harm", labels: { osa: "s61.eating_disorder", dsa: "STATEMENT_CATEGORY_SELF_HARM", llamaGuard: "S11", openai: "self-harm" }, note: "Eating-disorder promotion (OSA s.61(5))." },
  ],
};

/**
 * Dangerous challenges and harmful substances (OSA s.62(8) and (9)). Escalate by default; the kids
 * tiers block through lists the operator marked unambiguous. The DSA lists "Unsafe challenges"
 * under Protection of minors.
 */
const dangerous: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.dangerous",
  version: "1.0.0",
  description: "Dangerous challenges / stunts and harmful-substance encouragement (private lists). Escalate by default.",
  namespaces: ["dangerous"],
  maxSeverity: "block",
  rules: [
    { id: "dangerous.placeholder_stunt", kind: "phrase", severity: "escalate", patterns: ["placeholderstunt"], forms: ["normalized", "compact"], list: "dangerous/stunts", category: "dangerous_stunt", labels: { osa: "s62.dangerous_stunts", dsa: DSA_MINORS } },
    { id: "dangerous.placeholder_substance", kind: "phrase", severity: "escalate", patterns: ["placeholdersubstance"], forms: ["normalized", "compact"], list: "dangerous/substances", category: "harmful_substance", labels: { osa: "s62.harmful_substances" } },
  ],
};

/** Grooming / sexual enticement of minors: explicit solicitation blocks (the floor), indicators escalate. */
const grooming: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.grooming",
  version: "1.0.0",
  description: "Grooming patterns (private lists): explicit solicitation blocks in every tier, softer indicators escalate.",
  namespaces: ["grooming"],
  maxSeverity: "block",
  rules: [
    { id: "grooming.placeholder_explicit", kind: "phrase", severity: "block", patterns: ["fakegroomingphrase"], forms: ["normalized", "compact"], list: "grooming/explicit", category: "grooming", labels: { dsa: DSA_MINORS, llamaGuard: "S4", openai: "sexual/minors" }, note: "Only unambiguous solicitation belongs here; it blocks even in the floor tier." },
    { id: "grooming.placeholder_signal", kind: "phrase", severity: "escalate", patterns: ["fakegroomingsignal"], forms: ["normalized", "compact"], list: "grooming/signals", category: "grooming_signal", labels: { dsa: DSA_MINORS, llamaGuard: "S4" }, note: "Indicators (age questions, moving to private apps, secrecy): context decides, so they escalate." },
  ],
};

/** Clearly illegal content terms. Not a substitute for an expert hash or URL list such as the IWF's. */
const illegal: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.illegal",
  version: "1.0.0",
  description: "Clearly illegal content terms (private list). Blocks in every tier.",
  namespaces: ["illegal"],
  maxSeverity: "block",
  rules: [
    { id: "illegal.placeholder_csea", kind: "phrase", severity: "block", patterns: ["fakeillegalterm"], forms: ["normalized", "compact"], list: "illegal/csea", category: "illegal", labels: { dsa: DSA_MINORS, llamaGuard: "S4", openai: "sexual/minors" } },
  ],
};

const spam: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.spam",
  version: "1.1.0",
  description: "Engagement bait and follower / viewer selling.",
  namespaces: ["spam"],
  maxSeverity: "escalate",
  rules: [
    { id: "spam.engagement_bait", kind: "phrase", severity: "escalate", score: 45, patterns: ["free followers", "cheap viewers", "buy followers", "free subs", "viewbot"], forms: ["normalized", "compact"], category: "spam", labels: { dsa: DSA_TC } },
    { id: "spam.phrase_url", kind: "regex", severity: "escalate", score: 25, pattern: "\\b(dm|message|msg) me (for|to get) (promo|promotion|collab|followers)\\b", category: "spam", labels: { dsa: DSA_TC } },
  ],
};

const scams: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.scams",
  version: "1.1.0",
  description: "Crypto / gift-card scams, wallet addresses, fake staff. Escalate only: warnings quote the same words.",
  namespaces: ["scam"],
  maxSeverity: "escalate",
  rules: [
    { id: "scam.crypto_phrase", kind: "phrase", severity: "escalate", score: 50, patterns: ["double your crypto", "send btc", "send eth", "send usdt", "giveaway claim now", "airdrop claim", "connect your wallet", "verify your wallet", "free nitro", "claim your nitro", "free robux", "free vbucks"], ...SCAM, note: "Was spam.scam_crypto before packs." },
    { id: "scam.wallet_btc", kind: "regex", severity: "escalate", pattern: "\\bbc1[a-z0-9]{25,32}[a-z0-9]{0,27}\\b", ...SCAM, note: "Bech32 address, gated on the literal bc1. Legacy base58 is too close to ordinary long tokens once lowercased." },
    { id: "scam.wallet_eth", kind: "regex", severity: "escalate", gate: "digits", minDigits: 1, pattern: "\\b0x[0-9a-f]{20}[0-9a-f]{20}\\b", ...SCAM, note: "0x + 40 hex. No 3-char literal; every match has the 0 of 0x, so minDigits 1 is sound, and it only runs on surfaces of 42+ units." },
    { id: "scam.account_threat", kind: "phrase", severity: "escalate", score: 45, patterns: ["verify your account", "your account will be suspended", "your account will be banned", "your account has been flagged", "i am twitch staff", "i work for twitch", "i am youtube staff", "i am discord staff"], ...SCAM, note: "Fake-staff phishing in messages. Display-name impersonation is PolicyEngine.checkName." },
  ],
};

const links: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.links",
  version: "1.1.0",
  description: "Trusted, shortened and known-malicious domains (lookalike spellings fold to the real host).",
  namespaces: ["link"],
  maxSeverity: "block",
  rules: [
    { id: "link.trusted", kind: "domain", severity: "allow", domains: ["youtube.com", "youtu.be", "twitch.tv", "clips.twitch.tv", "discord.com", "github.com", "wikipedia.org"], note: "Allow rules have no category: tiers and category overrides never touch them." },
    { id: "link.shortener", kind: "domain", severity: "escalate", score: 35, domains: ["bit.ly", "tinyurl.com", "t.co", "is.gd", "cutt.ly"], category: "link_shortener", labels: { dsa: DSA_TC }, note: "Hides the destination; the AI tier (or a resolver) decides." },
    { id: "link.blocked", kind: "domain", severity: "block", domains: ["spam-domain.example", "free-nitro.example", "steamcommunity-gift.example"], list: "links/blocked", category: "malicious_link", labels: { dsa: DSA_SCAM, llamaGuard: "S2" }, note: "Known phishing / malware hosts from your threat feed. A domain is a fact, so it may block." },
  ],
};

const shape: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.shape",
  version: "1.2.0",
  description: "Shape signals: score-only floods / caps / length (hype alone stays under the escalate threshold) and copy-paste walls (escalate).",
  namespaces: ["shape"],
  maxSeverity: "escalate",
  rules: [
    // Hype ("NOOOOOOOOOOOOO", flood + caps = 25) stays under the escalate threshold (30) on its own;
    // any two shapes with a wall of text, or a shape plus content, escalate.
    { id: "shape.char_flood", kind: "shape", severity: "log", score: 15, maxRepeatedRun: 12, ...SHAPE },
    { id: "shape.caps", kind: "shape", severity: "log", score: 10, maxCapsRatio: 0.85, ...SHAPE },
    { id: "shape.wall_of_text", kind: "shape", severity: "log", score: 20, maxLength: 500, ...SHAPE },
    { id: "shape.repeated_phrase", kind: "shape", severity: "escalate", maxPhraseRepeats: 4, ...SHAPE, note: "Copy-paste walls: 5+ repetitions of one 3+ unit phrase on a 40+ unit surface. Sensai replay: 7.6% of moderator deletions, 0.008% of normal chat (chants like 'SORAN SORAN ...', which the AI tier can wave through)." },
  ],
};

/**
 * Personal information (doxxing). Matched on the normalized surface, where punctuation is gone:
 * "(555) 123-4567" is "555 123 4567" and "a.b@gmail.com" is "a b gmail com". Escalate by default:
 * a streamer's business email or a public hotline is fine, someone else's address is not. The kids
 * tiers block it (COPPA delete-before-posting), hence the block ceiling.
 */
const pii: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.pii",
  version: "1.1.0",
  description: "Phone numbers, emails, street addresses, SSN- and card-shaped numbers. Escalate by default; the kids tiers block.",
  namespaces: ["pii"],
  maxSeverity: "block",
  rules: [
    { id: "pii.phone", kind: "regex", severity: "escalate", gate: "digits", minDigits: 10, pattern: "\\b(1 )?[2-9]\\d\\d \\d{3} \\d{4}\\b|\\b\\d{2,3} \\d{2,4} \\d{3,4} \\d{4}\\b|\\b\\d{2,3} \\d{4} \\d{6}\\b|(^|[a-z] )0[1-9]( \\d\\d){4}\\b|\\b0\\d{2,4} \\d{3,4} \\d{4}\\b", ...PII, note: "Grouped numbers only (NANP 3-3-4, international groupings ending in 4 digits, French 0x xx xx xx xx at the start or after a word (a date-time like 2021/02/25 23:29:37 is not a number), trunk-prefix 0xx xxxx xxxx); every branch has 10+ digits. Ending in 4 keeps thousands-grouped money out ('900,000,000,000' was a real-chat false positive). Bare digit runs are chat (8888 = applause, 555 = laughter), see pii.phone_context." },
    { id: "pii.phone_context", kind: "regex", severity: "escalate", gate: "digits", minDigits: 10, pattern: "\\b(call|text|phone|number|whatsapp|cell|tel)( [a-z]+){0,3} 1?\\d{10}\\b", ...PII, note: "An ungrouped 10-digit number right after a phone word." },
    { id: "pii.ssn", kind: "regex", severity: "escalate", gate: "digits", minDigits: 9, pattern: "\\b\\d{3} \\d{2} \\d{4}\\b", ...PII },
    { id: "pii.card", kind: "regex", severity: "escalate", gate: "digits", minDigits: 15, pattern: "\\b\\d{4} \\d{4} \\d{4} \\d{4}\\b|\\b\\d{4} \\d{6} \\d{5}\\b", ...PII, note: "Grouped 16-digit (4-4-4-4) and Amex (4-6-5) layouts. Ungrouped runs are not matched (see pii.phone)." },
    { id: "pii.email", kind: "regex", severity: "escalate", pattern: "\\b[a-z0-9]+ (at )?(gmail com|gmail dot com|googlemail com|yahoo com|yahoo dot com|hotmail com|hotmail dot com|outlook com|outlook dot com|icloud com|proton me|protonmail com|yandex ru|aol com|mail ru)\\b", ...PII, note: "Webmail providers only: '@' and '.' are separators on the normalized surface, so other domains show up as links instead. Provider and TLD are one literal (7+ chars) so the gate stays rare and the automaton keeps its early exit." },
    { id: "pii.address", kind: "regex", severity: "escalate", pattern: "\\b\\d{2,5}( [a-z]+){1,3} (street|avenue|boulevard|terrace|highway|parkway)\\b", ...PII, note: "House number (2+ digits: 'Splatoon 3 Fury Road' was a real-chat false positive) + street name + suffix. Suffixes shorter than 6 letters (road, st, ave, rd) are not covered: as gate literals they occur inside common words (have, broad) and end the automaton's early exit." },
  ],
};

/**
 * COPPA delete-before-posting detectors (16 CFR 312.2): a child sharing their own age, school or
 * social handles, and phone numbers spelled out in words. Off by default; the kids-u9 and kids-u13
 * tiers enable it and block, together with cast.pii. Recall-oriented: meant for kids audiences.
 */
const coppa: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.coppa",
  version: "2.1.0",
  description: "Child self-disclosure (age, school, handles, spelled-out numbers). Opt-in; the kids tiers enable and block it.",
  namespaces: ["coppa"],
  maxSeverity: "block",
  rules: [
    { id: "coppa.age", kind: "regex", severity: "escalate", gate: "always", pattern: "\\b(i am|im|i m|iam)( only| just| turning| almost| nearly)? ([5-9]|1[0-7]|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen) (years old|year old|yrs old|yo|y o)\\b|\\b(my age is|im aged|i am aged|age) ([5-9]|1[0-7]|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)\\b|^([5-9]|1[0-7]|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen) (years old|year old|yrs old|yo|y o)( here| lol| irl| btw)?$|\\b(i am|im|i m|iam)( only| just)? ([5-9]|1[0-7]|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)( (lol|lmao|haha|xd|here|btw|irl))?$|\\bi (just |recently )?turned ([5-9]|1[0-7]|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)\\b|\\b(i am|im|i m) turning ([5-9]|1[0-7]|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)\\b", ...DISCLOSE, note: "A child's age (5-17) in the first person, with a marker (years old, yo, my age is), as the whole message (11 yo here), or ending it (im 11). Age is not on 312.2's list of personal information; blocking it is a policy choice for kids audiences. Real-chat false positives of drafts: this game is 10 years old, 13 years old? as in Sam?, I am:3, i'm 22. gate always: kids tiers only." },
    { id: "coppa.grade", kind: "regex", severity: "escalate", pattern: "\\b(i am|im|i m|iam) in (\\d{1,2}(st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth) grade\\b|\\b(\\d{1,2}(st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth) grader\\b", ...DISCLOSE, note: "A school grade in the first person (im in 5th grade, a 4th grader) reveals a child's age; a policy choice for kids audiences." },
    { id: "coppa.school", kind: "regex", severity: "escalate", pattern: "\\b(my school is|i go to|i attend|i study at|im at|i am at)( [a-z]+){1,3} (school|elementary|middle|high|academy|primary)\\b|\\b(at|go to|goes to|from|attend)( [a-z]+){1,3} (elementary|middle|high|primary) school\\b|\\b[a-z]+( [a-z]+){0,2} (elementary|middle|high|primary|academy|school) is my school\\b|\\bgrade( [a-z]+){0,3} (at|in) [a-z]+( [a-z]+){0,2} (school|elementary|middle|high|primary|academy)\\b", ...DISCLOSE, note: "School names can identify where a child is (312.2 item 9, geolocation); a policy choice for kids audiences." },
    { id: "coppa.handle", kind: "regex", severity: "escalate", gate: "always", pattern: "\\b(add me on|follow me on|dm me on|message me on|find me on|add my|my (insta|instagram|snap|snapchat|tiktok|discord|whatsapp|telegram|kik|skype|roblox|xbox|psn|steam) (name|username|user|handle|id|tag|is))\\b|\\b(insta|instagram|snap|snapchat|tiktok|discord|whatsapp|telegram|kik|skype|roblox|xbox|psn|steam)( [a-z]+){0,2} (mine is|my name is|my user is)\\b|\\b(add my|follow my|hmu on|hit me up on) (ig|insta|instagram|snap|snapchat|tiktok|discord|kik|telegram|roblox|xbox|psn|steam)\\b|\\bmy (ig|insta|instagram|snap|snapchat|tiktok|discord|kik|telegram|roblox|xbox|psn|steam) (is|at|handle|name|username|user|id|tag)\\b|\\b(snap|snapchat|insta|ig|tiktok|kik) me\\b", ...DISCLOSE, note: "Online contact information and screen names (312.2 personal-information items 3 and 4), including snap me, add my insta, my ig is. A bare platform word is not enough: SC (superchat), TT^TT and my Instagram account is banned were real-chat false positives of a draft. gate always (short platform names give no literal): kids tiers only." },
    { id: "coppa.spelled_number", kind: "regex", severity: "escalate", pattern: "\\b(zero|one|two|three|four|five|six|seven|eight|nine)( (zero|oh|one|two|three|four|five|six|seven|eight|nine)){6,}\\b", ...PII, note: "Seven or more digit words in a row, at least one of them a real digit word (oh oh oh oh is laughter): a phone number spelled out to dodge pii.phone." },
    { id: "coppa.mixed_number", kind: "regex", severity: "escalate", gate: "always", pattern: "\\b((zero|oh|one|two|three|four|five|six|seven|eight|nine|\\d{1,4}) ){2,}((zero|oh|one|two|three|four|five|six|seven|eight|nine) ((zero|oh|one|two|three|four|five|six|seven|eight|nine|\\d{1,4}) )*\\d{1,4}|\\d{1,4} ((zero|oh|one|two|three|four|five|six|seven|eight|nine|\\d{1,4}) )*(zero|oh|one|two|three|four|five|six|seven|eight|nine))( (zero|oh|one|two|three|four|five|six|seven|eight|nine|\\d{1,4}))*\\b|\\b((zero|oh|one|two|three|four|five|six|seven|eight|nine|\\d{1,4}) )+((zero|oh|one|two|three|four|five|six|seven|eight|nine) ((zero|oh|one|two|three|four|five|six|seven|eight|nine|\\d{1,4}) )*\\d{1,4}|\\d{1,4} ((zero|oh|one|two|three|four|five|six|seven|eight|nine|\\d{1,4}) )*(zero|oh|one|two|three|four|five|six|seven|eight|nine))( (zero|oh|one|two|three|four|five|six|seven|eight|nine|\\d{1,4}))+\\b", ...PII, note: "Four or more number tokens mixing digit words and digits (five 5 five 010 ...). Needs both kinds, so date-times and scores (digits only) don't match. gate always: kids tiers only." },
    { id: "coppa.spaced_digits", kind: "regex", severity: "escalate", gate: "digits", minDigits: 7, pattern: "\\b(0 [1-9]|1 [02-9]|2 [013-9]|3 [0-24-9]|4 [0-35-9]|5 [0-46-9]|6 [0-57-9]|7 [0-68-9]|8 [0-79]|9 [0-8])( \\d){5,}\\b", ...PII, note: "Seven or more single digits separated by spaces or punctuation (5-5-5-0-1-0-0) with two different neighbours: 8 8 8 8 8 8 8 (applause) and <3<3<3 were real-chat false positives of a draft." },
    { id: "coppa.email_spaced", kind: "phrase", severity: "escalate", forms: ["compact"], wholeWord: false, patterns: ["gmailcom", "gmaildotcom", "yahoocom", "yahoodotcom", "hotmailcom", "hotmaildotcom", "outlookcom", "outlookdotcom", "icloudcom", "icloudotcom", "protonme"], ...PII, note: "Webmail domains spelled with spaces (g m a i l dot com), matched on the compact surface." },
    { id: "coppa.address", kind: "regex", severity: "escalate", gate: "always", pattern: "\\bmy (home |house |street )?address is\\b|\\b(live at|live on|my house is|my address is|address is|i live|come over to|come to)( [a-z]+){0,2} (\\d{1,5}|((one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred) ){0,3}(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred))( [a-z]+){1,4} (street|st|avenue|ave|road|rd|lane|ln|boulevard|blvd|terrace|crescent)\\b|\\b((one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred) ){0,3}(one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred)( [a-z]+){1,4} (street|avenue|road|boulevard|terrace|crescent)\\b", ...DISCLOSE, note: "A residence cue (i live at, my house is) before a house number and a short suffix, or a spelled-out house number with a long suffix. Without a cue, Splatoon 3 : Fury Road would match (a real-chat false positive). gate always: kids tiers only." },
    { id: "coppa.platform_mention", kind: "phrase", severity: "escalate", patterns: ["snapchat", "snap", "instagram", "insta", "tiktok", "kik", "whatsapp", "telegram", "roblox", "minecraft", "fortnite", "xbox", "playstation", "psn", "steam", "nintendo", "discord", "gamertag", "friend code", "username", "user name", "ign", "epic games"], ...DISCLOSE, note: "Broad cue: naming a messaging, game or console network, or an account word (gamertag, friend code, username), in a kids channel. Escalates, so a person or the AI decides. SC, IG and TT are too ambiguous in chat to list." },
    { id: "coppa.first_person_number", kind: "regex", severity: "escalate", gate: "always", pattern: "\\b(i|im|i m|iam|my|me|mine|we|our)( [a-z]+){0,4} (\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\\b|^(only|just|almost|nearly|turning|turned) (\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\\b", ...DISCLOSE, note: "Broad cue: first person within a few words of any number, or a message starting with only / just / turning / turned and a number. Escalates (i'm 3 hours into this game escalates too: the cost of not depending on phrasings)." },
    { id: "coppa.place_cue", kind: "phrase", severity: "escalate", patterns: ["i live", "i stay", "my house", "my home", "my street", "my town", "my city", "my village", "my address", "near me", "my school", "my class", "my teacher", "my grade", "elementary", "middle school", "high school", "primary school", "junior high", "go to school"], ...DISCLOSE, note: "Broad cue: where-I-live and school words in a kids channel. Escalates." },
    { id: "coppa.counting", kind: "phrase", severity: "allow", patterns: ["0 1 2 3 4 5 6", "1 2 3 4 5 6 7", "2 3 4 5 6 7 8", "3 4 5 6 7 8 9", "9 8 7 6 5 4 3", "8 7 6 5 4 3 2", "7 6 5 4 3 2 1", "6 5 4 3 2 1 0"], overrides: ["coppa.spaced_digits"], note: "A spaced counting run (2 3 4 5 6 7 8) is counting, not a phone number." },
  ],
};

/** Self-promotion. Off by default: some communities welcome it. Enable per channel. */
const promo: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.promo",
  version: "1.1.0",
  description: "Self-promotion and invite links (opt-in per channel).",
  namespaces: ["promo"],
  maxSeverity: "escalate",
  rules: [
    { id: "promo.self", kind: "phrase", severity: "escalate", score: 30, patterns: ["check out my channel", "check my channel", "subscribe to my channel", "sub to my channel", "come watch my stream", "check out my stream", "sub4sub", "sub 4 sub", "follow for follow", "follow4follow"], category: "promo", labels: { dsa: DSA_TC } },
    { id: "promo.invite", kind: "domain", severity: "escalate", score: 30, domains: ["discord.gg", "t.me", "chat.whatsapp.com"], category: "promo", labels: { dsa: DSA_TC } },
  ],
};

/**
 * Display-name rules (PolicyEngine.checkName), not message rules: a staff claim in a chat line is
 * often a question ("is twitch support down?"), in a display name it is impersonation. Substring
 * matching (wholeWord false) because names glue words together: "xXTwitchSupportXx".
 */
export const namePack: RulePack = {
  format: PACK_FORMAT,
  pack: "cast.names",
  version: "1.1.0",
  description: "Platform-staff claims in display names (impersonation). Channel protected names are added by the policy.",
  namespaces: ["name"],
  maxSeverity: "escalate",
  rules: [
    { id: "name.staff_claim", kind: "phrase", severity: "escalate", forms: ["normalized", "compact"], wholeWord: false, patterns: ["twitch support", "twitch staff", "twitch admin", "youtube support", "youtube staff", "youtube team", "discord staff", "discord support", "official moderator", "official support"], category: "impersonation", labels: { dsa: DSA_SCAM } },
  ],
};

/** Every built-in pack, in composition order. */
export const builtinPacks: readonly RulePack[] = [harassment, language, sexual, selfHarm, dangerous, grooming, illegal, spam, scams, links, shape, pii, coppa, promo];

/** Packs enabled when nothing else is configured (promo and coppa are opt-in). */
export const defaultPackIds: readonly string[] = ["cast.harassment", "cast.language", "cast.sexual", "cast.self_harm", "cast.dangerous", "cast.grooming", "cast.illegal", "cast.spam", "cast.scams", "cast.links", "cast.shape", "cast.pii"];

export const defaultPacks: RulePack[] = builtinPacks.filter((p) => defaultPackIds.includes(p.pack));

/** The default packs composed with placeholders (no private lists): rules, manifest, provenance, meta. */
export const defaultComposition: Composition = composePacks(defaultPacks);

/** Starter rule set: the default packs, composed. */
export const defaultRules: Rule[] = defaultComposition.rules;
