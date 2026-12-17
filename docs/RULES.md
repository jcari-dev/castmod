# Rules, packs and channel policy

**What you'll get:** a working moderation policy in a few lines: an audience preset (age tier), per-channel settings, your own private word lists and your own rules. castmod is a **helper**: one layer you use together with an AI moderator, human moderators and your platform's own features. It can't read sarcasm, context or intent, so by default it **escalates when in doubt**. This page shows how to set each piece up; [POLICY.md](POLICY.md) explains why.

```js
import { PolicyEngine } from "castmod";

const policy = new PolicyEngine({
  ageTier: "teen",                                   // audience preset for every channel
  unambiguous: ["harassment/hard"],                  // lists you vouch for: only these may block
  channels: {
    kids_art: { ageTier: "kids-u13" },               // a younger audience in one channel
    speedrun: { links: { allow: ["speedrun.com"] }, emoteHeavy: true },
  },
});

policy.check({ text: "gg wp", channelId: "speedrun" });
// { verdict: "allow" }
policy.check({ text: "you are a placeholderbadword", channelId: "speedrun" });
// { verdict: "block" }
policy.check({ text: "stop saying placeholderbadword", channelId: "speedrun" });
// { verdict: "escalate" }
policy.check({ text: "you fakeinsult", channelId: "speedrun" });
// { verdict: "escalate" }
policy.check({ text: "call me 555-123-4567", channelId: "kids_art" });
// { verdict: "block" }
```

What each line shows:
- `placeholderbadword` stands for a term on your private tier-1 list. It blocks only because you marked that list unambiguous (§4).
- Quoting a term to denounce it escalates.
- An insult escalates, because castmod can't tell banter from abuse.
- In the kids channel, a phone number is removed before posting (COPPA mode). Free-text details such as an age, a school or a handle escalate instead.
- A tier-1 slur blocks only when it stands alone or addresses someone ("you are a X"). In a longer sentence it escalates, because quotes, reports and jokes use the same words.

**Offer every user a way to reach a person.** Every blocked message comes with a plain-language notice and the rule that matched (§7). Automated checks make mistakes, and an appeal to a human moderator is how they get fixed.

## 1. Choose an audience: age tiers

An **age tier** is a preset that helps you configure castmod for an audience. It sets:
- the strictness;
- an action for each harm category;
- extra packs;
- COPPA mode.

The names are neutral on purpose: no rating body rates chat filters ([POLICY.md §7](POLICY.md#7-how-to-describe-castmod-and-how-not-to)).

Two rules apply to every tier:
- **A category set to `block` blocks only through lists you marked unambiguous.** Every other list-backed hit escalates instead.
- **No tier blocks on a score.** Only rules block; scores decide escalation.

### `kids-u9`: helps with under-9 audiences

- **Blocks:**
  - profanity, slurs, insults, sexual, self-harm and dangerous-challenge terms, where you marked those lists unambiguous;
  - structural personal information: phone numbers (also spelled out, spaced or mixed), emails, SSN- and card-shaped numbers (COPPA delete-before-posting);
  - shortened links and known-bad links.
- **Escalates:** threats, counter-speech, a slur inside a sentence, ages, grades, schools, handles and addresses written in words, unknown links and self-promotion.
- **Keeps no message text** (COPPA mode).
- **Note:** for this age, turning chat off or offering preset phrases works better than any free-text filter.

Combine with: an AI moderator for escalations, human moderators who review flagged and appealed messages, age assurance, block/mute/report features, parental controls.

### `kids-u13`: helps with 9 to 12 year olds

Like `kids-u9`, except that mild language is allowed.

COPPA mode is on.

Combine with: an AI moderator for escalations, human moderators who review flagged and appealed messages, age assurance, block/mute/report features, parental controls.

### `teen`: helps with 13 to 17 year olds

- **Escalate:** strong language, insults, threats, grooming indicators and personal information.
- **Block:** slurs, sexual and self-harm terms, where you marked those lists unambiguous.
- **Messages from strangers** can get stricter settings (see "Stricter rules for strangers" below).

Combine with: an AI moderator for escalations, human moderators who review flagged and appealed messages, age assurance, block/mute/report features, per-user friends-only or DM settings.

### `general`: helps with adult audiences

- Adult language is allowed.
- Slurs, grooming, illegal content and known-bad links block where you marked those lists unambiguous.
- Insults, threats, sexual and self-harm terms escalate.

Combine with: an AI moderator for escalations, human moderators and an appeal path, block/mute/report features.

### `floor`: supports opt-in adult spaces with only a minimum

- **Block:** grooming, illegal content and known-bad links, from your unambiguous lists.
- **Still escalate for human review:** threats and self-harm.

Combine with: an AI moderator for escalations, human moderators and an appeal path, block/mute/report features.

[POLICY.md §5](POLICY.md#5-age-tiers-how-each-maps-to-public-guidance) has the full category table and what each tier is modelled on. Set a tier globally with `{ ageTier }`, or per channel with `channels: { id: { ageTier } }`. A channel's tier replaces the global tier; the two don't stack.

### Override single categories

Like Twitch AutoMod, you can set an overall level and then adjust single categories. The actions are `block`, `escalate`, `log` (adds score only) and `off`:

```js
import { PolicyEngine } from "castmod";

const policy = new PolicyEngine({ unambiguous: ["language/strong"], channels: { c: { ageTier: "teen", categories: { profanity_strong: "block", pii: "block" } } } });
policy.check({ text: "fakestrongswear", channelId: "c" });
// { verdict: "block" }
```

The categories:
- language: `profanity_mild`, `profanity_strong`
- harassment: `hate`, `counter_speech`, `insult`, `threat`
- harm to people: `sexual`, `self_harm`, `dangerous_stunt`, `harmful_substance`, `grooming`, `grooming_signal`, `illegal`
- links and spam: `pii`, `pii_disclosure`, `scam`, `malicious_link`, `link_shortener`, `spam`, `promo`
- other: `shape`, `impersonation`

What a category override can't do:
- exceed a pack's ceiling: `{ scam: "block" }` is an error, because scam phrases are also how people warn each other;
- touch allow rules;
- make a counter-speech marker block or allow (markers only switch on or off);
- block through a list you didn't mark unambiguous.

### Stricter rules for strangers

Following Xbox and Discord, a channel can apply stricter settings to messages from strangers:

```js
import { PolicyEngine } from "castmod";

const policy = new PolicyEngine({ channels: { t: { ageTier: "teen", strangers: { categories: { pii: "block" } } } } });
policy.check({ text: "call me 555-123-4567", channelId: "t" });
// { verdict: "escalate" }
policy.check({ text: "call me 555-123-4567", channelId: "t" }, { relation: "stranger" });
// { verdict: "block" }
```

- Pass `{ relation: "stranger" }` when you know the sender is a stranger. When you don't pass one, `msg.newUser: true` counts as a stranger.
- In the overlay, `ageTier`, `strictness`, `thresholds` and `links` replace the channel's values; `categories` merge with them.

## 2. Rules

A rule has an `id`, a `kind`, a `severity` and an optional integer `score`.

| severity | effect |
|---|---|
| `block` | the verdict is at least block (only in packs whose ceiling is `block`; list-backed rules also need an unambiguous list) |
| `escalate` | the verdict is at least escalate |
| `log` | adds `score` only (default 0); together with other signals it can reach the escalate threshold |
| `allow` | suppresses the rules it names in `overrides` (never a block rule through a wildcard) |

**Demotion** (`demotes`, allowed on log or escalate rules) names block rules that this rule turns into **escalate** when both fire. `abuse.counter_speech` uses it for phrases like "is a slur" and "stop saying", so a quoted term goes to the AI instead of being blocked. Demotion never allows: appending a marker to real abuse only buys an AI review. Use exact ids; wildcards are rejected.

### Surfaces

Rules match against castmod's **surfaces**, never the raw text:
- **normalized:** lowercase, Unicode-folded, punctuation turned into single spaces. `"Call (555) 123-4567!"` becomes `call 555 123 4567`.
- **compact:** the normalized surface with leetspeak folded, separators removed and repeated characters collapsed. `"f r 3 3  f.o.l.l.o.w.e.r.s"` becomes `freefolowers`. A compact match must start and end on an original token boundary.

### Kinds

| kind | fields | notes |
|---|---|---|
| `phrase` | `patterns`, `forms` (`["normalized"]` default; add `"compact"` for obfuscation), `wholeWord` (default true), `compactSeverity` | Aho-Corasick; rule count barely changes cost |
| `regex` | `pattern`, `gate` (`auto` / `digits` / `warm` / `always`), `minDigits` | castmod's linear-time engine on the normalized surface; no backreferences or lookaround; repeat counts at most 32 |
| `domain` | `domains` | suffix match on the folded host; the most specific entry wins; ASCII or punycode only |
| `shape` | `maxRepeatedRun`, `maxCapsRatio`, `maxLength`, `maxPhraseRepeats` | `maxPhraseRepeats: 4` fires on surfaces of 40+ units that are 5+ whole copies of one phrase of 3+ units (copy-paste walls) |

### Regex gates keep the regex tier off the hot path

- **`auto`** (default): runs the regex only when Aho-Corasick finds one of its required literals. A regex that runs this way gets the same result as running it on every message. A pattern with no literal of 3+ characters is rejected.
- **`digits`** with `minDigits: n`: runs only when the surface has at least n ASCII digits and is at least as long as the shortest possible match. Use it for number shapes with no literal, such as phones, cards and wallets. You are claiming that every match contains n digits, so test that claim, as `test/detectors.test.ts` does for the built-in rules.
- **`warm`**: runs only when something else already looked suspicious. This can change results, so it's opt-in.
- **`always`**: runs on every message. Measure before you use it.

How often the regex tier runs on 402,578 real normal messages (measured; [reports/trust-safety.md](../reports/trust-safety.md), A5 and A6):
- 1,041 times with the default packs;
- 101,804 times with `gate: "always"` on the digit rules;
- 10,409 and 2,452 times with the first drafts of the email and address rules. Their gate literals (` me`, ` co`, and `ave`, which sits inside *have*) were too common.

Keep gate literals and short phrase patterns rare. A surface shorter than every pattern skips the automaton entirely. A 3-character phrase removes that shortcut; a 3-character regex literal doesn't, because castmod uses the regex's shortest possible match instead.

## 3. Packs

A **pack** is a versioned JSON file of rules. The built-in packs live in `rules/` and are generated from `src/defaults.ts` by `node dist/tools/gen-packs.js`. A test fails if the two drift apart.

```json
{
  "format": "cast-pack/1",
  "pack": "acme.giveaways",
  "version": "1.2.0",
  "description": "Fake giveaway lines seen in our channels.",
  "namespaces": ["giveaway"],
  "maxSeverity": "escalate",
  "rules": [
    { "id": "giveaway.claim", "kind": "phrase", "severity": "escalate", "score": 50,
      "patterns": ["claim your prize", "you have been selected"], "forms": ["normalized", "compact"],
      "category": "scam", "labels": { "dsa": "STATEMENT_CATEGORY_SCAMS_AND_FRAUD", "llamaGuard": "S2" },
      "note": "Seen 2026-10 in raids on partner channels." },
    { "id": "giveaway.ok", "kind": "phrase", "severity": "allow", "patterns": ["claim your prize at the booth"],
      "overrides": ["giveaway.claim"] }
  ]
}
```

| field | rule |
|---|---|
| `pack` | dotted lowercase id; use your org prefix (`acme.*`), since `cast.*` is built-in |
| `version` | semver. **patch:** notes and tests. **minor:** new terms or rules, labels, a stricter score. **major:** a severity change, a removed rule, a rename, new demotions. The version appears in every audit record. |
| `namespaces` | rule-id prefixes the pack owns; two packs can't share one, so every reason names exactly one pack |
| `maxSeverity` | the ceiling for every rule in the pack and every override of it |
| `category` | the castmod harm category that tiers and category overrides act on |
| `labels` | the same rule in external schemes (`osa`, `dsa`, `llamaGuard`, `openai`). Only real category strings are accepted (`src/labels.ts`). |
| `note` | free text for operators; never changes a verdict |
| `list` | a private term list that replaces the placeholder terms (§4) |
| `blockOnly` | `"standalone"` (phrase block rules): under `PolicyEngine` the rule blocks only when the term stands alone or addresses someone; in a longer sentence it escalates. `abuse.placeholder_hard` uses it. |

**Fingerprints.** Each composed pack gets `<pack>@<version>#<16 hex>`: a hash of its effective rules, categories and labels. A different private list, or a different unambiguous mark, gives a different fingerprint. Audit records and DSA statements name it.

### Built-in packs

| pack | default | contents |
|---|---|---|
| `cast.harassment` | on | tiers `abuse.placeholder_hard`, `_soft`, `_mild`; `abuse.placeholder_violent`; `abuse.threat_location`; `abuse.counter_speech` (demotes tier 1) |
| `cast.language` | on, no effect until a tier acts | `language.placeholder_mild`, `language.placeholder_strong` |
| `cast.sexual` | on | `sexual.placeholder_explicit` |
| `cast.self_harm` | on | `self_harm.placeholder`, `self_harm.placeholder_eating` (always flagged for human review) |
| `cast.dangerous` | on | `dangerous.placeholder_stunt`, `dangerous.placeholder_substance` (OSA s.62(8)/(9)) |
| `cast.grooming` | on | `grooming.placeholder_explicit`, `grooming.placeholder_signal` |
| `cast.illegal` | on | `illegal.placeholder_csea` |
| `cast.spam` | on | `spam.engagement_bait`, `spam.phrase_url` |
| `cast.scams` | on | `scam.crypto_phrase`, `scam.wallet_btc`, `scam.wallet_eth`, `scam.account_threat` (all escalate) |
| `cast.links` | on | `link.trusted` (allow), `link.shortener`, `link.blocked` |
| `cast.shape` | on | `shape.char_flood`, `shape.caps`, `shape.wall_of_text` (score only); `shape.repeated_phrase` (escalate) |
| `cast.pii` | on | `pii.phone`, `pii.phone_context`, `pii.ssn`, `pii.card`, `pii.email`, `pii.address` (escalate; the kids tiers block) |
| `cast.coppa` | kids tiers | structural (block in kids tiers): `coppa.spelled_number`, `coppa.mixed_number`, `coppa.spaced_digits`, `coppa.email_spaced`; disclosures and soft cues (escalate): `coppa.age`, `coppa.grade`, `coppa.school`, `coppa.handle`, `coppa.address`, `coppa.platform_mention`, `coppa.first_person_number`, `coppa.place_cue` (broad cues); `coppa.counting` (allow) |
| `cast.promo` | kids tiers | `promo.self`, `promo.invite` |
| `cast.names` | display names | `name.staff_claim` (used by `checkName`) |

`defaultRules`, the plain rule array used by the engine's tests and demos, keeps each pack's severities as written: its placeholder tier-1 terms block. To deploy, use `PolicyEngine`.

## 4. Private term lists, and the lists you vouch for

Real abuse lists never go in the repo. A rule with `"list": "harassment/hard"` takes its terms from `<dir>/harassment/hard.txt`:
- `<dir>` is `CASTMOD_PRIVATE_LISTS`, `privateLists.dir` in a policy file, or `loadPrivateLists(packs, { dir })`.
- The file has one term per line. Lines starting with `#` are comments. Blank lines and duplicates are skipped.

**Mark a list unambiguous** only if every term on it is unacceptable in your community whatever the context: in a quote, a joke or a username. Do it with a first line `#! unambiguous`, or with `unambiguous: ["harassment/hard"]` in the policy. Under `PolicyEngine`:
- only rules backed by a marked list may block;
- every other list-backed hit escalates, and the manifest says so: `block -> escalate (list "…" not marked unambiguous)`.

The evidence for being this careful: on HateCheck, a naive block list of slur and profanity words blocked **25.2% [22.8, 27.8] of the legitimate cases** and caught only 13.5% of the hateful ones. That is measured on HateCheck's synthetic English cases; the source is `reports/hatecheck-naive-lexicon.md`.

```
#! unambiguous
# harassment/hard.txt: tier 1. Every term here blocks, obfuscated or not.
term one
term two
```

```js
import { defaultPacks, loadPrivateLists, PolicyEngine } from "castmod";

const lists = loadPrivateLists(defaultPacks, { dir: "rules/private-example" }); // use your own folder outside the repo
const policy = new PolicyEngine({ lists });
policy.check({ text: "e x a m p l e h a r d t e r m" });
// { verdict: "block" }
policy.check({ text: "fakeexplicitterm" });
// { verdict: "escalate" }
```

- **Fail loudly.** If a directory is configured, a missing list is an error, and so is an empty list. A missing slur list must not quietly fall back to placeholders. `missing: "placeholder"` is for development and CI.
- **No leaks.** Manifests and audit records hold each list's term count, digest and unambiguous mark, never the terms.
- **Example.** `rules/private-example/` shows every list with placeholder terms. Four lists there are marked unambiguous: hard slurs, explicit grooming, illegal content, and the threat feed.

## 5. Overrides

Overrides change a pack's rules without forking the pack. They're keyed by pack id, then rule id:

```js
import { PolicyEngine } from "castmod";

const policy = new PolicyEngine({
  overrides: { "cast.spam": { rules: { "spam.engagement_bait": { addPatterns: ["follower boost"] } } } },
  channels: { creators: { packs: { "cast.promo": { enabled: true } } } },
});
policy.check({ text: "get a follower boost here" });
// { verdict: "escalate" }
policy.check({ text: "check out my channel", channelId: "creators" });
// { verdict: "escalate" }
```

| field | effect |
|---|---|
| `enabled` | `false` drops the rule, or the whole pack at pack level |
| `severity`, `score` | stay within the pack ceiling; an allow rule stays an allow rule |
| `compactSeverity` | `"escalate"`, `"block"` or `null` |
| `addPatterns` / `removePatterns` | phrase rules. Removing a missing term is an error, and so is removing every term (disable the rule instead). |
| `addDomains` / `removeDomains` | domain rules |

## 6. Channel settings and precedence

| field | effect |
|---|---|
| `ageTier`, `categories`, `strangers` | see §1 |
| `strictness` | `relaxed` (escalate at score 40, unknown-link score 10), `standard` (30 / 30), `strict` (20 / 30). None of them blocks on a score. |
| `thresholds` | explicit `{ escalate, block }`. Use this only if you deliberately want score-based blocks. |
| `links.allow` | the channel's own domains; removed from non-locked flagging rules |
| `links.block` | domains blocked in this channel; removed from allow and escalate rules |
| `links.unknown` | `escalate` (score set to the final escalate threshold) or `ignore` (score 0) |
| `languages` | `multilingual`: a script that is rare in this channel is only logged |
| `emoteHeavy` | `shape.caps` off; floods score 5; walls only logged, score 15 |
| `packs` | per-pack overrides (§5), including `enabled` |
| `protectedNames` | names `checkName` protects: substring match on both surfaces, 4+ characters |

**Precedence.** Each setting comes from the most specific layer that sets it:

| # | layer | sets |
|---|---|---|
| 1 | engine defaults | everything |
| 2 | global `ageTier` | strictness preset |
| 3 | global `strictness` | thresholds, unknown-link score |
| 4 | global `config` | any engine setting |
| 5 | channel `ageTier` | strictness preset |
| 6 | channel `strictness` | thresholds, unknown-link score |
| 7 | channel `thresholds` | thresholds |
| 8 | `links.unknown`, `languages`, COPPA | unknown-link score (from the final threshold), anomaly settings, cache off |

Rules are layered in this order, each layer over the one before:
1. pack defaults
2. the global tier's categories (dropped when the channel has its own tier)
3. global `categories`
4. global overrides
5. the channel tier's categories
6. channel `categories`
7. `emoteHeavy`
8. channel `packs` overrides
9. channel link lists

The unambiguous-list rule is applied last.

**Locked packs** (`locked: [...]`) can only be tightened by a channel. `compilePolicy(global, channel).layers` reports which layer set each setting.

**Policy files.** A policy file is JSON (see `rules/policy.example.json`), loaded with `loadPolicyFile(path)`:
- `packs`: `"builtin:<id>"` or paths;
- `privateLists`: `{ dir, missing }`;
- `unambiguous`, `enabled`, `locked`, `overrides`, `ageTier`, `strictness`, `categories`, `config`, `channels`, `maxPolicies`.

**Engines.** Channels with identical policies share one engine. Each distinct policy costs about 2.7 MB of heap, or 0.85 MB with `presets.tiny` (measured). `maxPolicies` (default 64) caps the number of distinct policies.

## 7. Records for moderators, appeals and regulators

```js
import { builtinPacks, loadPrivateLists, PolicyEngine } from "castmod";

const policy = new PolicyEngine({ ageTier: "general", lists: loadPrivateLists([...builtinPacks], { dir: "rules/private-example" }) });
const msg = { text: "you are a placeholderbadword", channelId: "c", userId: "u1", messageId: "m1", timestamp: Date.UTC(2026, 9, 26) };
const result = policy.check(msg);
const record = policy.audit(msg, result);           // log this, never the text
record.explanation;
// "block: rule abuse.placeholder_hard (hateful slurs), a rule the operator set to block"
policy.statementOfReasons(msg, result).automated_decision;
// "AUTOMATED_DECISION_FULLY"
```

- **`audit()`** returns:
  - the rule ids, categories and external labels;
  - `detection: "automated"`;
  - a `humanReview` flag for self-harm, threats, grooming and illegal content;
  - the pack fingerprints;
  - `explanation` for moderators, and `notice` for the sender. The notice is plain language and ends by telling the sender how to reach a person.

  It never contains the message text.
- **`statementOfReasons()`** fills the fields of an EU DSA Art. 17 statement of reasons.
- **`explain()`** shows every match and how the verdict was reached. In the kids tiers it's redacted.
- **Show the notice and offer an appeal to a human moderator** for every block. [POLICY.md §6](POLICY.md#6-appeals-auditability-and-statements-of-reasons) explains how to handle the appeal.

## 8. Show a message with the matched words hidden

`mask(text, options)` returns the text with every match of a phrase or regex rule replaced. Use it to show a message to viewers while a person reviews it, or to hide words in names and titles.

```js
import { Cast } from "castmod";

const cast = new Cast({ rules: [{ id: "abuse.placeholder", kind: "phrase", severity: "block", patterns: ["placeholderbadword"], forms: ["normalized", "compact"] }] });
cast.mask("you are a placeholderbadword");
// "you are a ******************"
cast.mask("p.l.a.c.e.h.o.l.d.e.r.b.a.d.w.o.r.d!", { keep: "first" });
// "p**********************************!"
```

How it works:
- **Disguises are masked in place.** castmod finds the match on its folded text, then maps it back to the original characters. Dotted, fullwidth, stretched and zero-width spellings are masked where they sit.
- **Nothing outside a match changes.** Spaces inside a match stay. Invisible characters and accent marks inside a match are removed, so they can't leak the word.
- **Only words are masked.** Shape rules (caps, floods, length), links and behaviour signals describe the whole message, so they never mask anything. A link rule blocks the message but leaves its text alone.
- **Allow rules still apply.** An allow rule that matches cancels the rules it names, as it does in `check()`.
- **Regex matches are masked by whole words.**

Options:

| Option | Default | Meaning |
| --- | --- | --- |
| `char` | `"*"` | The replacement. Exactly one visible character (emoji are fine). |
| `keep` | `"none"` | `"first"` keeps the first letter of each masked word (2+ letters); `"first-last"` also keeps the last (3+ letters). |
| `rules` | every escalate or block rule | Mask only these rules: exact ids, or prefixes like `"cast.language.*"`. |

Bad options throw a `ConfigError` that names the option and the value received. `PolicyEngine` has `mask(msg, options)` too, using the rules of the message's channel.

Limits:
- Text past `maxInputLength` isn't scanned, so it isn't masked.
- If bidi controls hide a match that only shows in the order viewers see, the whole text is masked. The stored text has no clean span to mask in that case.

## 9. Test a pack before you ship it

1. Load it with `loadPackFile`. It validates the pack and names the bad field.
2. Run `explain({ text })` on your positive cases and your near-misses.
3. Add cases to `rules/conformance.json` (per tier) or `rules/functional.json` (HateCheck-style), then run `npm test`.
4. Run `npm run evidence:policy` before and after your change, and read every new escalation and block in `reports/trust-safety.md`.

## Next steps

- [POLICY.md](POLICY.md): what castmod may block alone, the properties the code enforces (with proofs), related work and threats to validity.
- [reports/trust-safety.md](../reports/trust-safety.md): every number on this page, regenerated by `npm run evidence:policy`.
- [rules/policy.example.json](../rules/policy.example.json): a complete policy file.
