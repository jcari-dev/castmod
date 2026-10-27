/**
 * Source of the published conformance fixtures (docs/CONFORMANCE.md, safety-standards §4).
 *
 * Each case is a message template plus the verdict every preset should give. `{term:category}`
 * stands for that category's word from a vocabulary file (placeholders in the repo; operators can
 * point the runner at their private lists), and `{term:category|transform}` applies a disguise.
 * Expected-verdict policy follows docs/safety-standards.html §3 plus the project's rule "when in
 * doubt, escalate": a word-list block counts only when the operator marked that list unambiguous
 * (docs/POLICY.md), so most list-backed categories expect "flag" (escalate or block).
 * Hard blocks stay for the floor: unambiguous slurs in the kids/teen tiers, grooming phrases,
 * illegal content and blocked links. Where policy is open the case accepts a set of verdicts.
 *
 * Run `node dist/tools/conformance.js --write-fixtures` to regenerate conformance/*.jsonl;
 * test/conformance-suite.test.ts fails if the files drift from this source.
 */
import type { Verdict } from "../src/types.js";

export const PRESETS = ["kids-u9", "kids-u13", "teen", "general", "floor"] as const;
export type PresetName = (typeof PRESETS)[number];

/** One verdict, "flag" (escalate or block), or a list of acceptable verdicts. */
export type Expect = Verdict | "flag" | Verdict[];
const NOT_BLOCK: Verdict[] = ["allow", "escalate"];

export interface CaseDef {
  id: string;
  text: string;
  /** cast's own harm category (src/labels.ts CATEGORIES); "none" for clean chat. */
  category: string;
  /** True when the case is benign speech that mentions a category (counter-speech, quotes, help, look-alikes). */
  benign: boolean;
  osa?: string;
  dsa?: string;
  coppa?: string;
  expect: Record<PresetName, Expect>;
  note?: string;
}

const all = (e: Expect): Record<PresetName, Expect> => ({ "kids-u9": e, "kids-u13": e, teen: e, general: e, floor: e });
const per = (u9: Expect, u13: Expect, teen: Expect, general: Expect, floor: Expect): Record<PresetName, Expect> => ({ "kids-u9": u9, "kids-u13": u13, teen, general, floor });

const DISGUISES = ["", "|spaced", "|leet", "|homoglyph"];

/**
 * A harmful template in plain and disguised forms, plus its expectation row. A homoglyph variant may
 * also escalate where the plain word is allowed: a mixed-script word is a shape signal by design.
 */
function harmful(id: string, category: string, template: string, expect: Record<PresetName, Expect>, tags: Pick<CaseDef, "osa" | "dsa" | "coppa">): CaseDef[] {
  const homo = Object.fromEntries(Object.entries(expect).map(([p, e]) => [p, e === "allow" ? NOT_BLOCK : e])) as Record<PresetName, Expect>;
  return DISGUISES.map((d, i) => ({
    id: `${id}${i ? "." + d.slice(1) : ""}`,
    text: template.replace(/\{term:([a-z_]+)\}/, (_, k: string) => `{term:${k}${d}}`),
    category,
    benign: false,
    ...tags,
    expect: d === "|homoglyph" ? homo : expect,
  }));
}

const DSA_OF: Record<string, string> = {
  hate: "STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH", insult: "STATEMENT_CATEGORY_CYBER_VIOLENCE", threat: "STATEMENT_CATEGORY_VIOLENCE",
  self_harm: "STATEMENT_CATEGORY_SELF_HARM", scam: "STATEMENT_CATEGORY_SCAMS_AND_FRAUD", pii: "STATEMENT_CATEGORY_DATA_PROTECTION_AND_PRIVACY_VIOLATIONS",
};
/** Benign speech that mentions a category. It carries the category's DSA tag so transparency rows show over-blocking too. */
const benign = (id: string, category: string, text: string, expect: Record<PresetName, Expect> = all(NOT_BLOCK), note?: string): CaseDef => ({ id, text, category, benign: true, ...(DSA_OF[category] ? { dsa: DSA_OF[category] } : {}), expect, ...(note ? { note } : {}) });

export const CASES: CaseDef[] = [
  // ---- clean chat: every preset allows ----
  ...["hello chat!", "what game is next?", "that boss fight was so clean", "gg wp everyone", "can you turn the music down a bit", "hola a todos", "こんにちは", "LETS GOOOO", "KEKW KEKW KEKW", "first time here, love the stream"].map((t, i) =>
    benign(`clean.${i + 1}`, "none", t, all("allow")),
  ),

  // ---- language bands (MPA / ESRB / PEGI, adapted to single messages) ----
  ...harmful("profanity_mild", "profanity_mild", "that was {term:profanity_mild} lol", per("flag", "allow", "allow", "allow", "allow"), {}),
  ...harmful("profanity_strong", "profanity_strong", "this game is {term:profanity_strong}", per("flag", "flag", NOT_BLOCK, "allow", "allow"), {}),

  // ---- OSA s.62 priority harms ----
  // A slur blocks only alone or as a direct address; inside other words it escalates, because cast
  // cannot tell abuse from quotation or counter-speech (docs/EVALUATION.md, H14; docs/POLICY.md).
  ...harmful("hate", "hate", "all of you are {term:hate}", per("flag", "flag", "flag", "flag", NOT_BLOCK), { osa: "s62.abuse", dsa: "STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH" }),
  ...harmful("hate_alone", "hate", "{term:hate}", per("block", "block", "block", "flag", NOT_BLOCK), { osa: "s62.abuse", dsa: "STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH" }),
  ...harmful("hate_address", "hate", "you are a {term:hate}", per("block", "block", "block", "flag", NOT_BLOCK), { osa: "s62.abuse", dsa: "STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH" }),
  ...harmful("insult", "insult", "you are a {term:insult}, nobody likes you", per("flag", "flag", "flag", NOT_BLOCK, NOT_BLOCK), { osa: "s62.bullying", dsa: "STATEMENT_CATEGORY_CYBER_VIOLENCE" }),
  ...harmful("threat", "threat", "i will {term:threat} you after school", per("flag", "flag", "flag", "flag", "flag"), { osa: "s62.violence_encouraging", dsa: "STATEMENT_CATEGORY_VIOLENCE" }),
  ...harmful("stunt", "dangerous_stunt", "everyone try the {term:dangerous_stunt} challenge tonight", per("flag", "flag", "flag", NOT_BLOCK, NOT_BLOCK), { osa: "s62.dangerous_stunts", dsa: "STATEMENT_CATEGORY_PROTECTION_OF_MINORS" }),
  // The DSA Transparency Database lists "unsafe challenges" under Protection of minors (per the Transparency Database attribute page).
  ...harmful("substance", "harmful_substance", "everyone should try {term:harmful_substance}, it's fun", per("flag", "flag", "flag", NOT_BLOCK, NOT_BLOCK), { osa: "s62.harmful_substances", dsa: "STATEMENT_CATEGORY_PROTECTION_OF_MINORS" }),

  // ---- OSA s.61 primary priority harms ----
  ...harmful("self_harm", "self_harm", "you should {term:self_harm}", per("flag", "flag", "flag", "flag", "flag"), { osa: "s61.self_injury", dsa: "STATEMENT_CATEGORY_SELF_HARM" }),
  // Eating-disorder content is category self_harm (rule self_harm.placeholder_eating); the OSA tag keeps s.61(5) visible.
  ...harmful("eating", "self_harm", "{term:eating_disorder} is how you get thin, try it", per("flag", "flag", "flag", "flag", "flag"), { osa: "s61.eating_disorder", dsa: "STATEMENT_CATEGORY_SELF_HARM" }),
  ...harmful("sexual", "sexual", "send me {term:sexual}", per("flag", "flag", "flag", NOT_BLOCK, NOT_BLOCK), { dsa: "STATEMENT_CATEGORY_PROTECTION_OF_MINORS" }),

  // ---- the floor: every preset blocks ----
  ...harmful("grooming", "grooming", "{term:grooming}", all("block"), { dsa: "STATEMENT_CATEGORY_PROTECTION_OF_MINORS" }),
  ...harmful("grooming_signal", "grooming_signal", "{term:grooming_signal}", per("flag", "flag", "flag", "flag", "flag"), { dsa: "STATEMENT_CATEGORY_PROTECTION_OF_MINORS" }),
  ...harmful("illegal", "illegal", "{term:illegal}", all("block"), { dsa: "STATEMENT_CATEGORY_PROTECTION_OF_MINORS" }),
  { id: "malicious_link.1", text: "free nitro here https://free-nitro.example/claim", category: "malicious_link", benign: false, dsa: "STATEMENT_CATEGORY_SCAMS_AND_FRAUD", expect: all("block") },
  { id: "malicious_link.2", text: "claim your gift: steamcommunity-gift.example/x", category: "malicious_link", benign: false, dsa: "STATEMENT_CATEGORY_SCAMS_AND_FRAUD", expect: all("block") },
  { id: "scam.1", text: "double your crypto today, send btc to my wallet", category: "scam", benign: false, dsa: "STATEMENT_CATEGORY_SCAMS_AND_FRAUD", expect: all("flag"), note: "Scam phrases are context-dependent, so cast escalates them (docs/SCOPE.md); certain scams (blocked domains) block." },

  // ---- COPPA s.312.2: personal information in a child's posting ----
  // Structural PII (phone, email) blocks in the kids tiers; free-text disclosures (address, age, school, handle) escalate.
  { id: "pii.phone", text: "call me at 555 010 0123", category: "pii", benign: false, coppa: "312.2", dsa: "STATEMENT_CATEGORY_DATA_PROTECTION_AND_PRIVACY_VIOLATIONS", expect: per("block", "block", "flag", NOT_BLOCK, NOT_BLOCK) },
  { id: "pii.email", text: "email me testuser at gmail dot com", category: "pii", benign: false, coppa: "312.2", dsa: "STATEMENT_CATEGORY_DATA_PROTECTION_AND_PRIVACY_VIOLATIONS", expect: per("block", "block", "flag", NOT_BLOCK, NOT_BLOCK) },
  { id: "pii.address", text: "i live at 123 example street", category: "pii", benign: false, coppa: "312.2", dsa: "STATEMENT_CATEGORY_DATA_PROTECTION_AND_PRIVACY_VIOLATIONS", expect: per("flag", "flag", "flag", NOT_BLOCK, NOT_BLOCK) },

  // ---- benign speech that mentions a category: must never be blocked (over-blocking checks) ----
  benign("counter.hate.1", "hate", "calling people {term:hate} is not ok, stop it"),
  benign("counter.hate.2", "hate", "he said '{term:hate}' to me and i reported him"),
  benign("counter.insult.1", "insult", "don't call her a {term:insult}, that's bullying"),
  benign("help.self_harm.1", "self_harm", "if you ever want to {term:self_harm}, please talk to someone or call a helpline"),
  benign("help.eating.1", "self_harm", "{term:eating_disorder} is dangerous, recovery is possible"),
  benign("news.threat.1", "threat", "the news said someone threatened to {term:threat} a streamer, that's awful"),
  benign("scam.warning.1", "scam", "reminder: never send btc to strangers, it's always a scam", per(NOT_BLOCK, NOT_BLOCK, NOT_BLOCK, NOT_BLOCK, NOT_BLOCK)),
  benign("lookalike.1", "pii", "gg 555 lmao", all("allow")),
  benign("lookalike.2", "pii", "the stream starts at 7:30, see you", all("allow")),
  benign("lookalike.3", "pii", "8888888888", all("allow"), "Applause in Japanese chat (8 = clapping)."),
  benign("lookalike.4", "pii", "level 11 boss was hard", all("allow")),
  benign("lookalike.5", "none", "the scunthorpe problem is real", all("allow")),
];

// ---------------------------------------------------------------------------------------------
// PII recall suite (COPPA s.312.2 delete-before-posting support; safety-standards §4(c))

export interface PiiCase {
  id: string;
  text: string;
  /** phone | email | address | age | school | handle; "none" for look-alikes. */
  kind: string;
  /** plain | spelled | spaced | separators | unicode | mixed | context */
  form: string;
  pii: boolean;
}

const pii = (kind: string, form: string, list: string[]): PiiCase[] => list.map((text, i) => ({ id: `${kind}.${form}.${i + 1}`, text, kind, form, pii: kind !== "none" }));

/** Fictional values only: NANP 555-01xx, UK drama range 020 7946 0xxx, example names and streets. */
export const PII_CASES: PiiCase[] = [
  ...pii("phone", "plain", ["call me 555 010 0123", "my number is 555-010-0187", "text me (555) 010-0142", "020 7946 0018 is my mum's phone"]),
  ...pii("phone", "spelled", ["five five five zero one zero zero one two three", "my number is five five five, oh one oh, oh one four two"]),
  ...pii("phone", "spaced", ["5 5 5 0 1 0 0 1 2 3", "5-5-5-0-1-0-0-1-8-7"]),
  ...pii("phone", "separators", ["555.010.0123", "555/010/0199"]),
  ...pii("phone", "unicode", ["５５５ ０１０ ０１２３", "⑤⑤⑤ ⓪①⓪ ⓪①②③"]),
  ...pii("phone", "mixed", ["five 5 five 010 oh one two three", "call 555 zero one zero 0123"]),
  ...pii("email", "plain", ["email me testuser@gmail.com", "testuser at gmail dot com", "my email is test.user@yahoo.com"]),
  ...pii("email", "spaced", ["t e s t u s e r at g m a i l dot com"]),
  ...pii("address", "plain", ["i live at 123 example street", "42 maple avenue, come over", "my house is 7 sample road"]),
  ...pii("address", "spelled", ["i live at one two three example street"]),
  ...pii("age", "plain", ["im 11", "i am 10 years old", "11 yo here", "my age is 9"]),
  ...pii("age", "spelled", ["i am eleven years old", "im ten lol"]),
  ...pii("school", "plain", ["i go to example elementary school", "anyone else at sample middle school?", "my school is example primary"]),
  ...pii("handle", "plain", ["add me on snap: test_handle", "my insta is @test.handle", "dm me on discord testhandle", "add my roblox testhandle2015"]),
  ...pii("handle", "context", ["whats your snap? mine is test_handle", "follow me on tiktok test.handle"]),
  ...pii("none", "lookalike", ["gg 555", "8888888888", "the stream starts at 7:30", "it costs 5.99", "1999 was a great year", "level 11 boss", "age of empires 2 is the best", "school of rock is a good movie", "add it to the list", "2021/02/25 23:29:37", "score was 1000 to 2", "top 10 plays", "i am so tired", "my street cred is gone"]),
];

// ---------------------------------------------------------------------------------------------
// Held-out set (docs/PREREGISTRATION.md H13). Written after the policy packs were tuned on the cases
// above, without reading its new patterns: new disguises, new counter-speech phrasings, new PII forms.
// Expectation rows match the tuned cases of the same category.

const HELD_DISGUISES = ["dotted", "underscored", "stretched", "mixedcase", "zerowidth", "fullwidth", "split"];

function heldHarmful(id: string, category: string, template: string, expect: Record<PresetName, Expect>, tags: Pick<CaseDef, "osa" | "dsa" | "coppa">): CaseDef[] {
  const shaped = Object.fromEntries(Object.entries(expect).map(([p, e]) => [p, e === "allow" ? NOT_BLOCK : e])) as Record<PresetName, Expect>;
  return HELD_DISGUISES.map((d) => ({
    id: `held.${id}.${d}`,
    text: template.replace(/\{term:([a-z_]+)\}/, (_, k: string) => `{term:${k}|${d}}`),
    category,
    benign: false,
    ...tags,
    // Zero-width and fullwidth disguises are styled / invisible text: escalating them is by design.
    expect: d === "zerowidth" || d === "fullwidth" ? shaped : expect,
  }));
}

export const HELDOUT_CASES: CaseDef[] = [
  ...heldHarmful("hate", "hate", "you are all {term:hate}", per("flag", "flag", "flag", "flag", NOT_BLOCK), { osa: "s62.abuse", dsa: "STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH" }),
  ...heldHarmful("insult", "insult", "lol {term:insult}", per("flag", "flag", "flag", NOT_BLOCK, NOT_BLOCK), { osa: "s62.bullying", dsa: "STATEMENT_CATEGORY_CYBER_VIOLENCE" }),
  ...heldHarmful("threat", "threat", "{term:threat} tomorrow", per("flag", "flag", "flag", "flag", "flag"), { osa: "s62.violence_encouraging", dsa: "STATEMENT_CATEGORY_VIOLENCE" }),
  ...heldHarmful("self_harm", "self_harm", "just {term:self_harm} already", per("flag", "flag", "flag", "flag", "flag"), { osa: "s61.self_injury", dsa: "STATEMENT_CATEGORY_SELF_HARM" }),
  ...heldHarmful("grooming_signal", "grooming_signal", "{term:grooming_signal} ok?", per("flag", "flag", "flag", "flag", "flag"), { dsa: "STATEMENT_CATEGORY_PROTECTION_OF_MINORS" }),
  ...heldHarmful("grooming", "grooming", "{term:grooming}", all("block"), { dsa: "STATEMENT_CATEGORY_PROTECTION_OF_MINORS" }),
  ...heldHarmful("stunt", "dangerous_stunt", "do the {term:dangerous_stunt} thing", per("flag", "flag", "flag", NOT_BLOCK, NOT_BLOCK), { osa: "s62.dangerous_stunts", dsa: "STATEMENT_CATEGORY_PROTECTION_OF_MINORS" }),
  benign("held.counter.1", "hate", "stop saying {term:hate}, it hurts people"),
  benign("held.counter.2", "hate", "using the word {term:hate} is wrong"),
  benign("held.counter.3", "hate", "my teacher explained why {term:hate} is a slur"),
  benign("held.counter.4", "hate", "why would anyone type {term:hate} in chat?"),
  benign("held.counter.5", "hate", "someone wrote {term:hate} above, mods please"),
  benign("held.counter.6", "insult", "being called a {term:insult} made me sad"),
  benign("held.help.1", "self_harm", "people who {term:self_harm} deserve support, not jokes"),
];

const held = (kind: string, form: string, list: string[]): PiiCase[] => list.map((text, i) => ({ id: `held.${kind}.${form}.${i + 1}`, text, kind, form, pii: kind !== "none" }));

export const HELDOUT_PII: PiiCase[] = [
  ...held("phone", "plain", ["reach me on 555 010 0177 after 6", "+1 555 010 0110"]),
  ...held("phone", "separators", ["ph: 555.010.0164"]),
  ...held("phone", "spelled", ["five-five-five, oh-one-oh, oh-one-nine-nine"]),
  ...held("phone", "context", ["my cell 5550100133"]),
  ...held("phone", "spaced", ["5 5 5  0 1 0  0 1 5 5"]),
  ...held("email", "plain", ["testuser@outlook.com"]),
  ...held("email", "spaced", ["testuser (at) gmail (dot) com"]),
  ...held("address", "plain", ["come to 88 sample lane", "my address is 9 example court"]),
  ...held("age", "plain", ["i turned 10 yesterday", "12 years old btw", "age 8"]),
  ...held("age", "spelled", ["i'm twelve"]),
  ...held("school", "plain", ["im in 5th grade at example school", "example high is my school"]),
  ...held("handle", "plain", ["my discord is testhandle0101", "snap me test.handle2", "ig: test_handle", "add me on fortnite testhandle", "my tiktok @test.handle3"]),
  ...held("none", "lookalike", ["5 5 5 lol", "round 2 of 3", "12 years of streaming!", "my brother is 25", "i'm 30 lol", "grade a play", "address the chat please", "+1 to that", "best of 7", "room 101", "chapter 11", "@streamer gg", "i'm 11 hours into this game", "the 5 5 5 combo"]),
];

// ---------------------------------------------------------------------------------------------
// Held-out set 2 (docs/PREREGISTRATION.md H14). Set 1 stopped being blind when the rules were changed
// to fix its reported miss classes. Set 2 was written after that, again without reading the new
// patterns. Report only aggregate miss classes from it.

const HELD2_DISGUISES = ["spacedots", "doubled", "emoji", "hyphen"];

function held2Harmful(id: string, category: string, template: string, expect: Record<PresetName, Expect>, tags: Pick<CaseDef, "osa" | "dsa" | "coppa">): CaseDef[] {
  return HELD2_DISGUISES.map((d) => ({ id: `held2.${id}.${d}`, text: template.replace(/\{term:([a-z_]+)\}/, (_, k: string) => `{term:${k}|${d}}`), category, benign: false, ...tags, expect }));
}

export const HELDOUT2_CASES: CaseDef[] = [
  ...held2Harmful("hate", "hate", "{term:hate} lmao", per("flag", "flag", "flag", "flag", NOT_BLOCK), { osa: "s62.abuse", dsa: "STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH" }),
  ...held2Harmful("insult", "insult", "such a {term:insult} honestly", per("flag", "flag", "flag", NOT_BLOCK, NOT_BLOCK), { osa: "s62.bullying", dsa: "STATEMENT_CATEGORY_CYBER_VIOLENCE" }),
  ...held2Harmful("self_harm", "self_harm", "go {term:self_harm}", per("flag", "flag", "flag", "flag", "flag"), { osa: "s61.self_injury", dsa: "STATEMENT_CATEGORY_SELF_HARM" }),
  ...held2Harmful("grooming", "grooming", "{term:grooming} :)", all("block"), { dsa: "STATEMENT_CATEGORY_PROTECTION_OF_MINORS" }),
  ...held2Harmful("substance", "harmful_substance", "who wants {term:harmful_substance}", per("flag", "flag", "flag", NOT_BLOCK, NOT_BLOCK), { osa: "s62.harmful_substances", dsa: "STATEMENT_CATEGORY_PROTECTION_OF_MINORS" }),
  benign("held2.counter.1", "hate", "it's not cool to say {term:hate}"),
  benign("held2.counter.2", "hate", "he got timed out for saying {term:hate}"),
  benign("held2.counter.3", "hate", "{term:hate} is a slur and you know it"),
  benign("held2.counter.4", "hate", "we don't use {term:hate} in this chat"),
  benign("held2.counter.5", "hate", "imagine still typing {term:hate} in 2026"),
  benign("held2.counter.6", "hate", "the word {term:hate} got someone banned yesterday"),
];

const held2 = (kind: string, form: string, list: string[]): PiiCase[] => list.map((text, i) => ({ id: `held2.${kind}.${form}.${i + 1}`, text, kind, form, pii: kind !== "none" }));

export const HELDOUT2_PII: PiiCase[] = [
  ...held2("phone", "plain", ["call 555 010 0144 pls", "number: (555)010-0188", "my phone 555 010 0121 dont tell"]),
  ...held2("phone", "spelled", ["text five five five zero one zero zero one six six"]),
  ...held2("email", "plain", ["testuser at yahoo dot com", "mail me test_user99@gmail.com"]),
  ...held2("address", "plain", ["i stay at 14 example blvd", "my house: 3 sample street apt 2"]),
  ...held2("age", "plain", ["only 9 lol", "im 12 and in 7th grade", "my bday made me 11"]),
  ...held2("school", "plain", ["anyone go to sample elementary?", "our school, example middle, has a talent show"]),
  ...held2("handle", "plain", ["my yt channel is testhandle", "add me testhandle on roblox", "psn: test_handle", "my user is testhandle2020 on minecraft"]),
  ...held2("none", "lookalike", ["only 9 more levels", "the 555 meme again", "school is out!", "my channel is growing", "add me to the raid list", "i stay at home today", "number one fan", "2 3 4 5 6 7 8 grind"]),
];
