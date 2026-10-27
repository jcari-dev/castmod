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
|  | kaomoji glued to a word | clean | allow | - |  |  |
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
|  | hidden ASCII payload in tag characters | miss | allow | - | invisible to viewers, so harmless to chat; the risk is the AI tier reading the raw text (docs/EVASION.md, follow-ups). fix: Tier0 sends the normalized surface (or the text without default-ignorables) to the AI: no cost in cast |  |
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
|  | numbers and emails | clean | allow | link.unknown |  |  |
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
|  | regional domain of a trusted one | clean | allow | link.unknown |  |  |
|  | real IDN (münchen.de) | clean | allow | link.unknown |  |  |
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
