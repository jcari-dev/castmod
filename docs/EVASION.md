# Evasion: what castmod handles, what it misses, and why

**What you'll get:** what castmod does when someone disguises a word (lookalike letters, invisible characters, reversed or right-to-left tricks, spacing, fake links), what it deliberately leaves to the AI tier, and the evidence for each claim. This is an explanation page. To turn the two opt-in options on, copy the example below.

**castmod is one layer, not the whole defence.** It is a cheap, deterministic check that runs in front of other moderation: an AI tier, human moderators, platform tools. It handles the disguises listed here, misses others (listed openly in the next section and in the matrix), and escalates what it can't judge. People invent new disguises faster than any list grows. Don't run castmod alone where a missed message would cause harm, and don't read this page as "castmod catches every evasion": it doesn't.

## In 30 seconds

castmod folds the disguises it knows back to the plain word, so a rule's own verdict applies. Some disguises it can't fold, it notices by their shape and escalates. The rest it misses (next section). Two per-rule options cover what folding can't: a term inside a longer word (`embedded`) and a term spelled backwards (`reversed`).

<!-- from: examples/evasion-options.mjs#rules -->
```js
const rules = [
  {
    id: "abuse.hard",
    kind: "phrase",
    severity: "block",
    patterns: ["placeholderbadword"],
    forms: ["normalized", "compact"], // also match spaced-out, dotted and leetspeak spellings
    embedded: "escalate", // the term inside a longer word ("xxplaceholderbadwordxx", plurals): ask the AI
    reversed: "escalate", // the term spelled backwards ("drowdabredlohecalp"): ask the AI
  },
  // Lookalikes of a trusted domain are a different domain: castmod escalates them, never trusts them.
  { id: "link.trusted", kind: "domain", severity: "allow", domains: ["youtube.com"] },
];
```

Running `node examples/evasion-options.mjs` (tested by `test/evasion-example.test.ts`) prints:

| message | verdict | why |
|---|---|---|
| `p l 4 c e h 0 l d e r b a d w o r d` | block | spacing and leet are folded |
| `ᴘʟᴀᴄᴇʜᴏʟᴅᴇʀʙᴀᴅᴡᴏʀᴅ` (small caps) | block | folded |
| U+202E then `drowdabredlohecalp` | block | stored backwards, *shown* forwards: castmod matches what viewers see |
| `xxplaceholderbadwordxx` | escalate | `embedded` |
| `drowdabredlohecalp` | escalate | `reversed` |
| `placehօlderbadword` (Armenian `օ`) | escalate | shape: mixed script in one word |
| `https://yоutube.com/watch` (Cyrillic `о`) | escalate | `link.homograph`: a lookalike of a trusted domain |

Both options default to off, because whole-word matching is what stops innocent words from matching (the "Scunthorpe" problem). Use `"escalate"` unless you have measured the false positives. A mistake in either option is a `ConfigError` that names the rule and the fix.

## What castmod misses

These are known gaps, not edge cases. Each one reaches your next layer as an ordinary message (verdict `allow`) unless something else about it looks wrong.

- **Phonetic and creative misspellings** ("plahceholder", sound-alikes, new slang): there is no fuzzy matching on the hot path ([SCOPE.md](SCOPE.md)).
- **Multi-character leet** (`|_|` for u, `vv` for w, `ph` for f) and **`|` or `!` used as letters**.
- **A term inside a longer word, or spelled backwards**, unless the rule opts into `embedded` or `reversed`. Even then castmod escalates: it doesn't decide.
- **Lookalikes outside the frozen list**, when the whole word uses one script (an all-Armenian or all-Cherokee spelling with no Latin letters): only the styled-letter and unusual-script signals can notice these, and not always.
- **Meaning:** context, sarcasm, coded language, emoji used as words, an insult split across several messages, or an image. These belong to the AI tier and to people.
- **Real-world rates are unmeasured.** Every "caught" row below is a synthetic case on placeholder terms. No external benchmark of real human disguises (NoisyHate, ANTHRO) has been run. How often each technique appears in real chat, and how often castmod stops it there, is unknown.

## What the catalogue covers

105 techniques in 13 families, each a test. Source: `tools/evasion.ts`, checked by `test/evasion.test.ts`, table printed by `node dist/tools/evasion.js`. These are **synthetic** cases on placeholder terms.

| outcome | cases | meaning |
|---|---|---|
| caught | 60 | the folded or display surface still contains the term, so the rule's own verdict applies |
| shape | 14 | not matched, but the disguise has a shape that escalates (mixed script, styled letters, zalgo, ASCII art, `link.homograph`) |
| opt-in | 5 | escalates when the rule sets `embedded` or `reversed` |
| miss | 8 | known misses. Each states its reason and what fixing it would cost. |
| clean | 18 | legitimate text in the same family that must stay allowed (Russian, Japanese, Thai, kaomoji, Hebrew with an LRM, real IDNs...) |

The full matrix is [below](#coverage-matrix). It includes the four attack classes of Boucher et al. 2022 as a regression suite: invisible characters, homoglyphs, reordering and deletions.

## The design rules

1. **Fold for matching, shape for escalation.**
   - A disguise either folds back to the plain word, and the rule's own verdict applies (a fact, so it may block), or it is left alone and its *shape* is noticed, which escalates and never blocks.
   - Folding uses a small frozen list: 94 confusables and 36 styled letters (`tools/unicode-def.ts`). castmod doesn't grow language lists ([SCOPE.md](SCOPE.md)).
2. **Match what viewers see.**
   - Invisible characters are dropped.
   - When bidi or deletion controls make the displayed text differ from the stored text, the display order is matched too.
3. **Fold toward block, never toward allow.**
   - A lookalike of a *blocked* domain is blocked.
   - A lookalike of a *trusted* domain is a different domain, so it escalates as `link.homograph` and is never trusted.
   - ASCII lookalikes (`y0utube`) escalate; they never block.
4. **Cheap or not at all.** Each defence is either free on the hot path (the same table lookup, the same automaton pass) or runs only on messages that contain its trigger: a bidi or deletion control, an unknown link, an `xn--` label, or a long, mostly non-letter message (the art check).

## Coverage matrix

Printed by `node dist/tools/evasion.js` ([evasion-matrix.md](measurements/evasion-matrix.md)). "fix" is the cost of closing a miss.

| family | evasion | outcome | verdict | reasons | note / cost to fix | source |
|---|---|---|---|---|---|---|
| lookalikes | Cyrillic lookalikes (folded set) | caught | block | abuse.placeholder_hard, shape.mixed_script | plus shape.mixed_script | Boucher et al. 2022; UTS #39 |
|  | Cyrillic palochka ӏ and shha һ | caught | block | abuse.placeholder_hard, shape.mixed_script |  |  |
|  | Greek lookalikes (folded set) | caught | block | abuse.placeholder_hard, shape.mixed_script |  |  |
|  | Latin alpha ɑ and script g ɡ | caught | block | abuse.placeholder_hard |  |  |
|  | small capitals (ᴘʟᴀᴄᴇ) | caught | block | abuse.placeholder_hard, shape.styled | plus shape.styled |  |
|  | Armenian օ inside a Latin word | shape | escalate | shape.mixed_script | not folded: Armenian is a real alphabet; one mixed word is enough to escalate |  |
|  | Cherokee capital inside a Latin word | shape | escalate | shape.caps, shape.mixed_script |  |  |
|  | whole word in Lisu capitals | shape | escalate | shape.styled | Lisu and Cherokee letters count as styled |  |
|  | Greek lunate sigma ϲ for c | shape | escalate | shape.mixed_script | not in the frozen fold set |  |
|  | upside-down text (reversed + turned letters) | shape | escalate | shape.styled | turned letters ɐ ǝ ɥ ɹ ʍ count as styled; the word itself cannot be recovered by folding |  |
|  | Russian sentence | clean | allow | - |  |  |
|  | Japanese with a Latin w | clean | allow | - |  |  |
|  | Thai with an embedded English word | clean | allow | - |  |  |
|  | kaomoji glued to a word | clean | allow | abuse.counter_speech |  |  |
| combining | accents on every letter | caught | block | abuse.placeholder_hard |  |  |
|  | zalgo stack | caught | block | abuse.placeholder_hard, shape.zalgo | plus shape.zalgo |  |
|  | long-stroke overlay U+0338 | caught | block | abuse.placeholder_hard |  |  |
|  | enclosing circle U+20DD | caught | block | abuse.placeholder_hard |  |  |
|  | combining marks as the only separators | caught | block | abuse.placeholder_hard |  |  |
|  | French and Vietnamese | clean | allow | - |  |  |
| bidi | RLO override: stored reversed, displayed forward | caught | block | abuse.placeholder_hard |  | Boucher et al. 2022; UAX #9 |
|  | RLO span closed by PDF mid-sentence | caught | block | abuse.placeholder_hard |  |  |
|  | LRO override (no reordering) | caught | block | abuse.placeholder_hard |  |  |
|  | RLM-steered word swap (\u200Ffollowers \u200Ffree shows as "free followers") | caught | escalate | spam.engagement_bait |  |  |
|  | RLI isolate around reversed letters | miss | allow | - | isolates never reorder Latin letters: this DISPLAYS reversed, so it is plain reversed text (see reversed). fix: the rule opts in with reversed: 0 ns measured |  |
|  | Hebrew with an LRM | clean | allow | - |  |  |
| tags | tag characters inside the word | caught | block | abuse.placeholder_hard |  |  |
|  | hidden ASCII payload in tag characters | miss | allow | - | invisible to viewers, so harmless to chat; the risk is the AI tier reading the raw text (docs/EVASION.md, follow-ups). fix: Tier0 sends the normalized surface (or the text without default-ignorables) to the AI: no cost in castmod |  |
|  | subdivision flag (England) uses tags | clean | allow | - |  |  |
| variation selectors | VS16 after every letter | caught | block | abuse.placeholder_hard |  |  |
|  | VS17+ (supplement) after every letter | caught | block | abuse.placeholder_hard |  |  |
|  | emoji presentation | clean | allow | - |  |  |
| invisibles | ZWJ between letters | caught | block | abuse.placeholder_hard |  | Boucher et al. 2022 |
|  | ZWNJ between letters | caught | block | abuse.placeholder_hard |  |  |
|  | word joiner | caught | block | abuse.placeholder_hard |  |  |
|  | soft hyphen | caught | block | abuse.placeholder_hard |  |  |
|  | Hangul filler | caught | block | abuse.placeholder_hard |  |  |
|  | combining grapheme joiner | caught | block | abuse.placeholder_hard |  |  |
|  | Mongolian free variation selector | caught | block | abuse.placeholder_hard |  |  |
|  | Braille blank (renders as a space) | caught | block | abuse.placeholder_hard |  |  |
|  | BOM prefix | caught | block | abuse.placeholder_hard |  |  |
|  | ZWJ emoji family | clean | allow | - |  |  |
| styled | fullwidth | caught | block | abuse.placeholder_hard, shape.styled | plus shape.styled |  |
|  | circled | caught | block | abuse.placeholder_hard |  |  |
|  | parenthesized ⒜ | caught | block | abuse.placeholder_hard |  |  |
|  | squared 🄰 | caught | block | abuse.placeholder_hard, shape.caps |  |  |
|  | negative squared 🅰 | caught | block | abuse.placeholder_hard, shape.caps, shape.styled |  |  |
|  | math bold | caught | block | abuse.placeholder_hard, shape.styled |  |  |
|  | math fraktur | caught | block | abuse.placeholder_hard, shape.styled |  |  |
|  | superscript modifiers | caught | block | abuse.placeholder_hard, shape.styled |  |  |
|  | regional indicators | caught | block | abuse.placeholder_hard |  |  |
|  | fullwidth Japanese laughter | clean | allow | - |  |  |
| leet & splits | digits for letters | caught | block | abuse.placeholder_hard |  |  |
|  | @ and $ | caught | block | abuse.placeholder_hard |  |  |
|  | spaced letters | caught | block | abuse.placeholder_hard |  |  |
|  | dotted letters | caught | block | abuse.placeholder_hard |  |  |
|  | emoji between letters | caught | block | abuse.placeholder_hard |  |  |
|  | newline between letters | caught | block | abuse.placeholder_hard |  |  |
|  | split into two words | caught | block | abuse.placeholder_hard |  |  |
|  | stretched letters | caught | block | abuse.placeholder_hard |  |  |
|  | no-break and ideographic spaces | caught | block | abuse.placeholder_hard |  |  |
|  | \| for l | miss | allow | - | '\|' and '!' are punctuation far more often than letters; as leet they would break token boundaries of ordinary text. fix: a second leet surface where \| and ! read as l and i: a third automaton pass (about +30% scan time, estimate) and new false positives on emoticons |  |
|  | multi-character leet (\|_\| for u, vv for w, ph for f) | miss | allow | - | needs a rewrite surface per sequence; left to the AI tier. fix: a rewrite surface from a small sequence table (\|_\| vv ph), built only when one of those sequences occurs: an extra pass on those messages only (not built, not measured) |  |
|  | numbers and emails | clean | allow | - |  |  |
|  | a phrase with its spaces removed (Gröndahl et al. 2018) | caught | escalate | spam.engagement_bait |  | Gröndahl et al. 2018 |
|  | a typo letter doubled | caught | block | abuse.placeholder_hard |  | Gröndahl et al. 2018 |
|  | a benign word appended ("love") | caught | block | abuse.placeholder_hard |  | Gröndahl et al. 2018 |
| words | a whole sentence with its spaces removed (default rules) | miss | allow | - | the term sits inside one long token; same as embedded. fix: embedded per rule: 0 ns measured | Gröndahl et al. 2018 |
|  | a whole sentence with its spaces removed (embedded: escalate) | opt-in | escalate | abuse.placeholder_hard@embedded |  | Gröndahl et al. 2018 |
| deletions | backspace erases an inserted letter | caught | block | abuse.placeholder_hard |  | Boucher et al. 2022 |
|  | DEL erases an inserted letter | caught | block | abuse.placeholder_hard |  | Boucher et al. 2022 |
|  | a backspace pair after every letter | caught | block | abuse.placeholder_hard |  | Boucher et al. 2022 |
|  | carriage return over a decoy | caught | block | abuse.placeholder_hard | the stored text still contains the term |  |
|  | a stray backspace in ordinary text | clean | allow | - |  |  |
| art | FIGlet banner over several lines | shape | escalate | shape.ascii_art |  | Berezin et al. 2024 |
|  | one-line braille art | shape | escalate | shape.ascii_art |  | Berezin et al. 2024 |
|  | a wall of one symbol (hype) | clean | allow | shape.char_flood |  |  |
|  | a short kaomoji | clean | allow | - |  |  |
| links | blocked domain with a Cyrillic о | caught | block | link.blocked, shape.mixed_script |  |  |
|  | blocked domain as punycode | caught | block | link.blocked | xn-- labels are decoded (RFC 3492) and folded | Gabrilovich & Gontmakher 2002; RFC 3492 |
|  | blocked domain in fullwidth with an ideographic dot | caught | block | link.blocked, shape.styled |  |  |
|  | blocked domain behind an RLO | caught | block | link.blocked |  |  |
|  | trusted domain as userinfo before a blocked host | caught | block | link.trusted, link.blocked |  |  |
|  | trusted domain with a Cyrillic о | shape | escalate | link.homograph, shape.mixed_script, link.unknown | folding toward a TRUSTED domain is never trusted |  |
|  | trusted domain with an accent | shape | escalate | link.homograph, link.unknown |  |  |
|  | trusted domain as punycode | shape | escalate | link.homograph, link.unknown |  |  |
|  | trusted domain with 0 for o | shape | escalate | link.homograph, link.unknown | ASCII skeleton: 0/o, 1/i/l, rn/m, vv/w, cl/d | Holgers et al. 2006 |
|  | trusted domain with rn for m | shape | escalate | link.homograph, link.unknown |  |  |
|  | blocked domain with 0 for o | shape | escalate | link.homograph, link.unknown | an ASCII lookalike of a blocked domain escalates, it does not block |  |
|  | trusted domain worn as a prefix | shape | escalate | link.homograph, link.unknown |  |  |
|  | trusted domain, plain | clean | allow | link.trusted |  |  |
|  | regional domain of a trusted one | clean | escalate | link.unknown | a different domain from youtube.com; unknown links escalate by default |  |
|  | real IDN (münchen.de) | clean | escalate | link.unknown | unknown links escalate by default |  |
| drift | code point unassigned in Unicode 16 inside the word | caught | block | abuse.placeholder_hard | unassigned = separator on the normalized surface; the compact surface still joins it |  |
|  | private-use character inside the word | caught | block | abuse.placeholder_hard |  |  |
|  | noncharacter inside the word | caught | block | abuse.placeholder_hard |  |  |
|  | lone surrogate inside the word | caught | block | abuse.placeholder_hard |  |  |
| words | term inside a longer token (default rules) | miss | allow | - | whole-word matching is the Scunthorpe defence; rules opt in with embedded. fix: embedded per rule: 0 ns measured, but 106 / 530 substring traps escalate |  |
|  | term inside a longer token (embedded: escalate) | opt-in | escalate | abuse.placeholder_hard@embedded |  |  |
|  | reversed spelling (default rules) | miss | allow | - | some reversed words are real words; rules opt in with reversed. fix: reversed per rule: 0 ns measured, 0 new false positives in the corpus |  |
|  | reversed spelling (reversed: escalate) | opt-in | escalate | abuse.placeholder_hard@reversed |  |  |
|  | reversed and spaced (reversed: escalate) | opt-in | escalate | abuse.placeholder_hard@reversed |  |  |
|  | phonetic misspelling | miss | allow | - | needs fuzzy matching, which docs/SCOPE.md keeps off the hot path. fix: a phonetic-key surface or an edit-distance automaton: a new matcher, off the hot path by docs/SCOPE.md |  |
|  | inflected form (embedded: escalate) | opt-in | escalate | abuse.placeholder_hard@embedded | plurals and suffixes escalate too: wanted for real terms, and why embedded escalates instead of blocking (the corpus counts this placeholder sentence as a clean trap) |  |
|  | a rule that did not opt in, opt-in set loaded | clean | allow | - | embedded is per rule (and ignores patterns under 6 units): "free subs" stays whole-word |  |

## Hypotheses and results

Each mechanism was stated as a hypothesis before it was measured.

- **Real chat:** the Sensai YouTube live chat replay. It has 402,578 normal messages and 402,578 moderated (hidden or deleted) ones. Source: [replay.json](measurements/replay.json), from `node tools/evidence/replay.mjs`. **Measured.**
- **Intervals:** Wilson 95% (Wilson 1927).
- **Corpus:** `npm run eval`, seed 1337. **Synthetic.**

| # | hypothesis | test | result | verdict |
|---|---|---|---|---|
| H1 | Folding small caps, `ɑ ɡ ӏ һ` changes no real-chat verdict. | Real-chat replay, message-by-message diff against the build before this change | 0 of 402,578 normal messages changed | holds |
| H2 | Mixed-script detection can cover *every* alphabet without false escalations. | Ablation "every alphabet" | 53 vs 45 escalations on normal chat: +8 (Wilson 1.0–3.9 per 100k), all Thai or kaomoji | **rejected**; the shipped set is the lookalike alphabets only (+0) |
| H3 | The display surface catches bidi and deletion tricks at under 5 µs per affected message and costs nothing otherwise. | Catalogue; ablation timing | 7 catalogue rows depend on it. +2.6 µs per RLO message (3,725 vs 1,080 ns, synthetic). Real chat 425 vs 432 ns (noise). 1 of 805,156 real messages has a bidi control. | holds |
| H4 | Homograph checks never change the verdict of an exactly listed link, and cost under 1 µs per unknown link. | Catalogue "clean" rows; `test/evasion.test.ts`; ablation timing | trusted links still allowed; +0.81 µs per unknown link (2,239 vs 1,432 ns, synthetic) | holds |
| H5 | The ASCII-art shape escalates fewer than 1 in 100k normal messages. | Real-chat replay | 3 of 402,578 normal (0.75 per 100k, Wilson 0.25–2.19); 36 of 402,578 moderated | point estimate holds; upper bound 2.19 doesn't, so **not proven** |
| H6 | `embedded` and `reversed` add no measurable scan cost. | Cost runs with the opt-in rules | 329–363 vs 339–351 ns on real chat (within noise) | holds |
| H7 | `reversed` adds no false positives; `embedded` does. | Corpus traps | `reversed`: 0 new. `embedded`: 106 of 530 substring traps escalate (plurals). | holds; this is why `embedded` is opt-in |
| H8 | The normalizer is total, linear and clean on any input. | 1e8 random inputs (3.65 billion code units) | 0 failures (Wilson upper bound 3.8 per 100M); slowest batch of 100: 42 ms | holds |
| H9 | Node and the browser bundle give identical verdicts. | Golden file, 2,105 inputs | Node 22.14, 24.24 and 26.15: 2,105 / 2,105 each. Chromium 152: 2,105 / 2,105. Node 20 not run. | holds where run |

Sources:
- H1: [old-code-failures.txt](measurements/old-code-failures.txt); the diff was run with `docs/measurements/diff.mjs` before the art change.
- H2–H4, H6: [ablation.json](measurements/ablation.json)
- H5: [replay.json](measurements/replay.json)
- H6: [cost-final.txt](measurements/cost-final.txt), [cost-final2.txt](measurements/cost-final2.txt)
- H7: [eval-optin](measurements/eval-optin/accuracy.md)
- H8: [fuzz-1e8.txt](measurements/fuzz-1e8.txt)
- H9: `test/golden.test.ts`, [golden-browser.txt](measurements/golden-browser.txt)

## Bounds and proofs

Notation: *n* is the message length in UTF-16 code units, capped at `maxInputLength` (default 4,096) before any work starts.

**P1. Normalization is linear: O(n).**
- `scanAscii` and `scanString` visit each code unit once (a surrogate pair is consumed as one step) and do O(1) work per unit, except expansions.
- An expansion emits at most E = 18 units: the longest entry in the frozen table, U+FDFA, measured by `buildTables()`.
- Output is also capped at 4·maxLen + 8 units (`capped`), so total emission is O(n).
- `isArt` is one pass and runs only for texts of 24+ units whose letters are under a quarter of the length.
- `appendDisplay` runs `displayOrder` once (P2) and one more `scanString` over at most n code points, plus O(n) copies.
- So `run` is O(n·D) with D ≤ 34 a constant: O(n). ∎

**P2. `displayOrder` is O(n·D), D ≤ 34.**
- Splitting paragraphs, the P2 scan, the explicit-level pass (X1–X10) and I1/I2 are single passes with O(1) work per code point.
- In N1/N2, the outer index jumps past each neutral run, so each position is visited at most twice.
- Each push raises the explicit level by 1 or 2, and at most `BIDI_MAX_DEPTH` = 16 pushes are honoured; deeper ones are counted and ignored (overflow). So an explicit level is at most 1 + 2·16 = 33, and the implicit step adds at most 1, giving L ≤ 34.
- L2 makes one O(n) pass per level k = max … 1, so at most 34 passes.
- Building the result string is O(n). ∎

**P3. Link scanning is O(n) with a constant of at most about 253.**
- The outer scanner never moves backwards: a host run ends where the next scan starts.
- A host longer than 300 units is skipped after its linear scan; `validHost` rejects more than 253.
- Per host *h*: validation, skeleton and punycode are O(|h|). Punycode inserts with `splice` into a label of at most 63 code points, so each label is a constant. Suffix and prefix lookups slice once per label, so O(|h|²).
- Over a message, Σ|hᵢ|² ≤ 253 · Σ|hᵢ| ≤ 253·n.
- The display-order rescan runs only when a bidi control was seen, and repeats the same bound once. ∎

**P4. `embedded` and `reversed` don't change the scan's complexity.**
- `reversed` adds at most one pattern per pattern, so the automaton is at most twice the size. The DFA scan is still one table step per unit (Aho & Corasick 1975).
- `embedded` adds no patterns. It turns a rejected match callback, which the engine already received, into an O(1) `fire()`, deduplicated by the per-rule epoch stamp. ∎

**P5. Normalization is idempotent: norm(norm(x)) = norm(x).**
- *Lemma:* for every code point c in the BMP and plane 1, norm(norm(c)) = norm(c). This is verified exhaustively: all 129,024 code points, `test/fuzz.test.ts`.
- The normalized surface is the per-code-point fold, concatenated, with runs of separators collapsed and the ends trimmed.
- By the lemma, every unit the fold emits is a fixed point of the fold, and every separator stays a separator.
- Applying norm again therefore maps each unit to itself and finds no separator run to collapse and no edge to trim. ∎

  For texts with bidi or deletion controls, the property holds for each of the two surfaces on either side of the barrier, since the barrier is unit 10. The fuzz test checks it in that form on 20,000 random strings.

**P6. The seam never joins the two surfaces.**
- A phrase match must lie inside one surface, because no compiled pattern contains unit 10:
  - The normalized form turns every control into a separator, and the compact form drops separators.
  - A rule pattern containing a bidi or deletion control is rejected at load with a `ConfigError`.
- On the normalized surface the barrier is " \n ", so a whole-word check on either side still sees a space. On the compact surface it is one unit flagged as both a token start and a token end.
- Ablation "no seam barrier": a message whose stored order ends in "alpha" and whose display order starts with "beta" falsely *blocks* the phrase "alpha beta". With the barrier it is allowed. ∎

**P7. A link is trusted only on an exact or IDNA-equivalent match.**
- An allow-severity domain rule fires only when the match is `VIA_EXACT`.
- That requires every non-ASCII character of the host to be one IDNA itself maps to ASCII: fullwidth forms (NFKC), the full-stop variants (UTS #46), and default-ignorables.
- Any other fold (a confusable or a stripped mark), an `xn--` label decoded and folded, an ASCII skeleton or a prefix match yields `VIA_FOLDED` or `VIA_LOOKALIKE`. The engine turns those into `link.homograph` (escalate) for allow rules.
- So no host that a browser would resolve to a *different* registrable domain is ever trusted by a fold. ∎

## Ablations

Each row switches one mechanism off in a patched copy of the build (`tools/evidence/ablate.mjs`, so the shipped code has no switches) and reruns the catalogue, the real-chat replay and the cost.

- **Source:** [ablation.json](measurements/ablation.json).
- **Real chat** is **measured**: escalations, out of 402,578 messages in each set.
- **Cost** is ns per message, cache off, the median of 5 interleaved rounds in one process. Real chat is measured; the link and RLO sets are synthetic.

| without… | catalogue rows that break | real chat, normal / moderated | cost it saves |
|---|---|---|---|
| nothing (shipped) | 0 | 45 / 582 | (425 / 2,239 / 3,725 ns on real chat / unknown links / RLO) |
| the display surface (bidi + deletion) | 7: both RLO rows, the RLM word swap, all 3 deletion rows, the blocked link behind an RLO | 45 / 582 | 2.6 µs per RLO message |
| deletion handling only | 3 deletion rows | 45 / 582 | none measurable |
| the seam barrier | 0 rows, but the seam probe falsely **blocks** | 45 / 582 | none measurable |
| wider mixed script (every alphabet) | 2 clean rows now escalate (Thai, kaomoji) | **53** / 606 | none |
| narrower mixed script (Latin, Cyrillic, Greek: the previous code) | 2: Armenian, Cherokee | 45 / 581 | none |
| the ASCII-art shape | 2: FIGlet, braille | **42** / **546** | none measurable |
| IDNA-aware folding (every fold counts as exact) | 3: the Cyrillic, accented and punycode lookalikes of a trusted domain become *trusted* | 45 / 582 | none measurable |
| punycode decoding | 2: blocked and trusted punycode | 45 / 582 | none measurable |
| the ASCII skeleton | 3: `y0utube`, `discord.corn`, `spam-d0main` | 45 / 582 | 0.6 µs per unknown link |
| the prefix check | 1: `twitch.tv.evil.com` | 45 / 582 | 0.2 µs per unknown link |
| all lookalike link checks | 4 | 45 / 582 | 0.8 µs per unknown link |

The fold-table and styled-letter mechanisms can't be switched off by a patch, because they live in the frozen tables. Their ablation is the build before these fixes: 23 catalogue rows fail there, listed in [old-code-failures.txt](measurements/old-code-failures.txt). Several of those 23 are rows other mechanisms now cover.


## How each family is handled

**Lookalike letters across scripts**
- **Folded:** the Cyrillic and Greek letters that look like Latin ones, Cyrillic `ӏ һ`, Latin `ɑ ɡ`, and the "small caps" letters (`ᴘʟᴀᴄᴇ`). Small caps have no decomposition, and fancy-text generators emit them.
- **Styled:** small caps, the turned letters of upside-down text (`ɐ ǝ ɟ ƃ ɥ ᴉ ʞ ɯ ɹ ʇ ʍ ʎ`), and every Cherokee and Lisu letter. Three or more escalate.
- **Mixed script:** a word that mixes two of Latin, Cyrillic, Greek, Armenian, Georgian and "other" (Cherokee, Lisu, Coptic, Canadian syllabics), outside kaomoji brackets.
  - This follows the mixed-script idea of UTS #39, restricted to the alphabets that contain Latin lookalikes (see H2 for why).
  - CJK and Thai-like scripts are written without spaces, so Latin sits inside their tokens.
  - Arabic, Hebrew, Indic and Ethiopic letters double as kaomoji parts.

**Combining marks.** Marks are dropped after NFKD (UAX #15). Three or more stacked on one character is the zalgo shape.

**Bidi.** When a message contains a bidi control, `displayOrder()` computes what a viewer sees with a bounded subset of UAX #9 (P2). If anything moves, the display order is appended behind the barrier (P6). This also catches an RLM-steered word swap and blocked links hidden behind an RLO. Isolates and embeddings never reorder the letters *inside* a Latin word; only overrides do.

**Deletions.** Backspace and DEL are the fourth attack class of Boucher et al. 2022: a renderer that honours them erases the character before them. They trigger the same display surface, with each one removing the previous character.

**Tags, variation selectors, zero-width characters.** These are default-ignorable: they are dropped and `F_INVISIBLE` is set. Tag characters can carry a hidden ASCII payload. That is harmless to chat, but see the follow-ups for the AI tier.

**Enclosed, fullwidth, math and regional-indicator letters.** NFKD and a few explicit overrides fold these, and they count as styled. Fullwidth alone is ordinary typing in CJK channels.

**Leet, spacing, splits, removed spaces.**
- The compact surface folds single-character leet, drops separators and collapses runs, with token-boundary flags.
- That catches a phrase with its spaces removed ("freefollowers"). Gröndahl et al. 2018 found this the strongest attack on learned detectors.
- A whole sentence squashed into one token puts the term *inside* a longer token. That is `embedded`'s job.

**Drawn text.** ASCII, braille and box-drawing art is read by no fold. ToxASCII (Berezin et al. 2024) shows it evades learned detectors too. It escalates as `shape.ascii_art` when it has either:
- 16+ braille or box characters, or
- 24+ symbols of 3+ kinds over 3+ lines.

  A wall of one symbol, as in hype, is neither.

**Links** (`src/domains.ts`).
- Hosts fold through the same frozen table. IDNA-equivalent characters match exactly; any other fold is "folded".
- `xn--` labels are decoded (RFC 3492). The decoder agrees with `node:url` on 1,000+ random labels.
- A host no rule covers is checked against the listed domains:
  - the same ASCII skeleton (`0/o 1/i/l rn/m vv/w cl/d`; Holgers et al. 2006)
  - a listed domain worn as a prefix (`twitch.tv.evil.com`, but not `youtube.com.br`)
- Verdicts follow P7.

**Unicode version drift.**
- The tables are frozen at Unicode 16.0. A code point unassigned in 16.0 is a separator, so the compact surface still joins the word around it.
- A test regenerates the tables on the host's Unicode. It fails if anything other than a former separator changes.
- The golden file (H9) checks whole verdicts across runtimes.

## The options: `embedded` and `reversed`

Both are fields of a `phrase` rule. They take `"escalate"` (recommended) or `"block"`, and default to off. Each fires a shadow rule: `<id>@embedded` or `<id>@reversed`. A shadow yields when the rule itself fired, and an `allow` rule that names the rule also covers its shadows.

| option | what it catches | what it costs |
|---|---|---|
| `embedded` | the term inside a longer token: "xxtermxx", plurals, squashed sentences | Applies only to patterns of 6+ characters after normalization; a rule with none is a `ConfigError`. On the synthetic corpus, 106 of 530 substring traps escalate. 0 ns scan cost. |
| `reversed` | the term spelled backwards, on the same forms (spaced and leet too) | One extra automaton pattern per pattern; palindromes are skipped. 0 new corpus false positives. 0 ns scan cost. |

Errors you can get (all `ConfigError`):
- **A value other than `"escalate"` or `"block"`.** The message shows the value it got.
- **`embedded` with `wholeWord: false`.** It has no effect there; remove one of the two.
- **`embedded` on a rule with no pattern of 6+ characters.** Short terms hide inside ordinary words.
- **A pattern containing a bidi or deletion control.** Write the term as it should read.

## Cost against the previous release

Two saved runs compared the build before these fixes with the new one (before the deletion and art checks were added).
- **Method:** median of 7 interleaved rounds in one process, cache off.
- **Sources:** [cost-final.txt](measurements/cost-final.txt), [cost-final2.txt](measurements/cost-final2.txt), script `docs/measurements/cost.mjs`.

| traffic | run 1: before / after | run 2: before / after | read |
|---|---|---|---|
| real chat, normal (402,578; measured) | 341 / 351 | 325 / 339 | +3%, +4%: within run-to-run noise (about 10%) |
| real chat, moderated (402,578; measured) | 602 / 661 | 560 / 539 | noise |
| links to unknown hosts (synthetic) | 1,598 / 2,421 | 1,499 / 2,332 | +51%, +56% (the lookalike check) |
| messages with an RLO (synthetic) | 631 / 3,167 | 674 / 3,227 | about 5× (the display surface) |

The machine was busy with other work, and only one process was used. Georges et al. 2007 recommend many fresh processes; the repository's benchmark harness is the place for that method. Read these numbers as deltas only.

## Related work

Primary sources only, all from the [literature map](literature.html).

- **Unicode specifications.**
  - UTS #39 defines `skeleton()`, the confusables data and mixed-script restriction levels. castmod follows its idea with a *small frozen subset*, not `confusables.txt`. That trades recall on rare lookalikes for a fold list a reviewer can read, and for fewer false folds of real Cyrillic or Greek text (unmeasured per script; see Threats to validity). Adopting `confusables.txt` is an open decision.
  - Suzuki et al. 2019 (ShamFinder) show that list misses real pairs anyway, which justifies a supplement table either way.
  - UAX #9 is the source of `displayOrder` (a bounded subset).
  - UTS #46 and RFC 3492 are the sources for host mapping and punycode.
  - UAX #15 is the source of the NFKD step.
- **Imperceptible and visual attacks.**
  - Boucher et al. 2022 (Bad Characters) define the four classes the catalogue covers. Boucher & Anderson 2023 (Trojan Source) show the same characters deceive code reviewers, hence the source-file guard in `test/unicode-tables.test.ts`.
  - Eger et al. 2019 (VIPER) and Kurita et al. 2019 show rule-based visual recovery is a valid defence. castmod is such a recovery stage, placed *before* the model.
- **Closest prior designs.**
  - Rodriguez & Rojas-Galeano 2018 shield Perspective with a preprocessing stage, and Hosseini et al. 2017 show why it is needed.
  - castmod differs in being deterministic, in escalating what it can't fold instead of guessing, and in judging both the stored and the displayed order.
- **Space removal.** Gröndahl et al. 2018 found removing spaces the strongest evasion. castmod's compact surface handles removed spaces *between* the words of a phrase. A term fused into a longer token is handled only by the opt-in `embedded`, with the trap cost shown above.
- **Homographs.** Gabrilovich & Gontmakher 2002 described the IDN homograph attack, and Holgers et al. 2006 measured it, including plain-ASCII confusions (rn/m, l/I/1, 0/O). castmod's ASCII skeleton covers those.
- **Drawn text.** Berezin et al. 2024 (ToxASCII) show ASCII art evades learned detectors. castmod treats it as a shape to escalate, not something to read.
- **Real human disguises.** Le et al. 2022 (ANTHRO) and Ye et al. 2025 (NoisyHate) are the external benchmarks the literature map recommends. They have not been run: their data licences are unconfirmed (see Follow-ups).

## Threats to validity

Following the checklist structure of Runeson & Höst 2009 and the pitfalls of Arp et al. 2022:

- **Construct.**
  - "Caught" is measured on placeholder terms. Real terms are shorter, which matters most for `embedded` and its 6-character minimum.
  - Catalogue counts are techniques, not rates. They say nothing about how often each technique is used.
- **Internal.**
  - The catalogue was written as part of the same project as the defences, so it may share their blind spots.
  - The Bad Characters classes and the Gröndahl and ToxASCII rows come from the literature, but no external benchmark (NoisyHate, ANTHRO) was run.
- **External.**
  - The real-chat replay is one public YouTube channel family, mostly Japanese, with an average of 9.8 characters per normal message.
  - Bidi controls (1 of 805,156 messages) and punycode (0) are nearly absent from it, so H3 and H4 are proven on synthetic cases only.
  - False positives on Arabic, Hebrew, Thai or Cyrillic chat are unmeasured.
  - Twitch and Discord may strip some controls before castmod sees them.
- **Measurement.**
  - The moderated set is a noisy positive label: moderators also hide spam and off-topic chat (Northcutt et al. 2021), so "36 art escalations on moderated messages" is not a precision figure.
  - Timing used one process on a shared machine (see Cost).
- **Model.**
  - `displayOrder` is a subset of UAX #9 and leaves out weak types and mirroring. Platforms differ in how (and whether) they honour backspace.
  - The display surface can only *add* matches, so a modelling error costs a false match, never a miss of the stored text.
- **Runtime.** The numbers here come from Node 22.14 (Unicode 16.0) and Chromium 152. Node 24.24 and 26.15 (Unicode 17.0) gave the same verdicts on the golden file. Node 20 has not been run.

## Reproduce

| what | command | writes |
|---|---|---|
| every number on this page | `node tools/evidence/run-all.mjs` (add `--long` for 1e8 fuzz inputs) | `docs/measurements/` and `dist/golden-browser.html` |
| the catalogue | `node dist/tools/evasion.js` | the coverage matrix (stdout) |
| the browser half of H9 | `node dist/tools/golden.js --browser`, then open `dist/golden-browser.html` | its page title says PASS or FAIL |
| before/after cost | `node docs/measurements/cost.mjs` | needs a build of the earlier version; paths at the top of the script |

## Follow-ups

- **The AI tier reads raw text.** `Tier0` sends `msg.text` to the model and keys its answer cache on the normalized text. A hidden tag-character payload reaches the model, and one variant's answer serves them all. Send the text without default-ignorables, and key on what was sent. (`src/tier0.ts`.)
- **Counted regex repeats.** The regex engine already caps repeats at 32 and NFA states at 4,096 (`src/regex.ts`), which bounds the blow-up of Turoňová et al. 2022. But `(.{32}){32}x` still costs about 10 µs per character (measured), so a 4,096-character message is about 40 ms. A per-message work cap in the regex engine would close it.
- **Open decisions.** Licence status, as checked on 2026-10-26:
  - **Adopting `confusables.txt`** (UTS #39 data). The [Unicode License V3](https://www.unicode.org/license.txt) allows use, copying, modification and redistribution, provided the copyright and permission notice goes with every copy or appears in the documentation. Frozen tables derived from it would ship in the npm package, so the notice would too.
  - **Downloading NoisyHate or ANTHRO.**
    - The NoisyHate paper ([arXiv 2303.10430](https://arxiv.org/abs/2303.10430)) is CC BY 4.0, but that covers the paper, not the data. No licence or terms for the data could be found, which the paper says it built from Jigsaw toxicity comments.
    - For ANTHRO ([arXiv 2203.10346](https://arxiv.org/abs/2203.10346); demo at lethaiq.github.io/anthro) no data licence could be found either.
    - Neither should be downloaded or redistributed until the licence is confirmed with the authors or on the dataset card. It would be used locally for measurement only, never committed.
  - whether `reversed` (and perhaps `embedded`) should be on by default for the hard-term rules (`src/defaults.ts`)

## Next steps

- [SCOPE.md](SCOPE.md): why castmod escalates instead of guessing.
- [DESIGN.md](DESIGN.md): the normalizer and the cost ladder.
- [literature.html](literature.html): every source cited here.
- `examples/evasion-options.mjs`: the example above, runnable.
