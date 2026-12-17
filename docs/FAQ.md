# FAQ

**What you'll get:** short answers to the questions people ask before using castmod. Each answer links to its evidence, and says when that evidence is synthetic (generated test data) or not measured yet. To try it step by step, see the [tutorial](GETTING_STARTED.md).

- [Why not just use AI for everything?](#why-not-just-use-ai-for-everything)
- [Will it ban my viewers?](#will-it-ban-my-viewers)
- [Does it work in other languages?](#does-it-work-in-other-languages)
- [What does it cost?](#what-does-it-cost)
- [How accurate is it?](#how-accurate-is-it)
- [Where do I put my word list?](#where-do-i-put-my-word-list)
- [It flagged something it shouldn't have. How do I fix that?](#it-flagged-something-it-shouldnt-have-how-do-i-fix-that)
- [What can people do to get around it?](#what-can-people-do-to-get-around-it)
- [Does it send my chat anywhere?](#does-it-send-my-chat-anywhere)
- [What happens if the AI is down or too expensive?](#what-happens-if-the-ai-is-down-or-too-expensive)
- [Why does determinism matter?](#why-does-determinism-matter)
- [Does it learn from my chat?](#does-it-learn-from-my-chat)
- [Can it handle a huge channel?](#can-it-handle-a-huge-channel)
- [Can I use it from Python / Go / Rust?](#can-i-use-it-from-python--go--rust)
- [Does it run in the browser?](#does-it-run-in-the-browser)
- [Is castmod PG-13 or COPPA compliant?](#is-castmod-pg-13-or-coppa-compliant)

### Why not just use AI for everything?

You can. castmod just makes it cheaper and faster, and keeps the obvious cases out of the AI's hands.

- **Cost.** Most chat is "gg", "W", emotes and greetings, and asking a model about each costs money and latency. On a simulated busy stream, castmod decided 98.11% of messages alone, which is 53× fewer AI calls ([numbers.html](numbers.html) §1). On 402,578 real YouTube messages it sent 82 of them to the AI, with a channel profile ([reports/real-sensai.md](../reports/real-sensai.md)). With your own word lists that number will be higher, but still a small fraction.
- **Latency.** castmod answers in about a microsecond, synchronously, so blocked messages can be removed before most viewers see them. An AI round trip takes hundreds of milliseconds.
- **Predictability.** A banned word is banned whatever the phrasing, mood or model version. castmod gives the same answer every time and names the rule that fired. An AI can drift between versions or be talked around.
- **Spam waves.** A raid of 500 bots posting the same line is one decision for castmod. Through `Tier0` it's also only one AI call, because identical texts are deduped.

What castmod deliberately leaves to the AI: anything where meaning depends on context ([SCOPE.md](SCOPE.md)). How this compares with published cascades, LLM routers and moderation APIs, with citations: [RATIONALE.md](RATIONALE.md).

### Will it ban my viewers?

**castmod never bans anyone.** It returns a verdict, and what happens next is your code. The adapters delete blocked messages by default, and time a user out only if you set `timeoutMs` / `timeoutSeconds`.

It's also built to be cautious about blocking:
- **Only a content rule you wrote can block** a message: a banned term or a blocked domain. The one exception is flood throttling, and you can switch that to `escalate`.
- **Fuzzy signals never block on their own.** Odd formatting, mixed scripts and raid-like waves can at most escalate.
- **Hype isn't punished.** Hype trains, friendly raids, `!enter` giveaways and emote combos were 0% flagged in the simulated stream ([numbers.html](numbers.html) §2, synthetic). "NOOOOOOO" stays under the escalate threshold ([real-chat.html](real-chat.html) §3). On real chat, castmod blocked **0 of 402,578** normal messages ([real-chat.html](real-chat.html)).
- **But your block list decides.** Word lists over-block reclaimed and educational uses: an audit found Twitch AutoMod blocked up to 89.5% of benign examples that use sensitive words in pedagogical or empowering contexts. Put ambiguous terms on `escalate`, not `block` ([LIMITATIONS.md](LIMITATIONS.md) §5).
- **Mods skip some checks.** Mark mods and VIPs `trusted`, and they skip the flood and repeat checks.

Before turning on deletes, replay your own chat logs and read what would have happened ([REPLAY.md](REPLAY.md)).

### Does it work in other languages?

**Partly, and by design.** castmod matches the words *you* give it in any script: Japanese, Arabic, Cyrillic, whatever your rules contain. It doesn't understand language, so it can't tell an insult from a compliment in a language you wrote no rules for. Those cases go to the AI if anything else looks off.

What it does in every language:
- Folds styled and lookalike letters (`ｆｒｅｅ`, `𝐟𝐫𝐞𝐞`, Cyrillic `е` in a Latin word) back to plain text before matching.
- Strips zero-width characters and combining-mark storms.
- Learns each channel's usual script. A Japanese channel's fullwidth `ｗｗｗ` is normal there, but suspicious in an English channel.

On real, mostly Japanese YouTube chat, the first replay sent 1,494 normal messages to the AI. After the fullwidth and kaomoji fixes, the current count is 82, with a channel profile ([real-chat.html](real-chat.html), [reports/real-sensai.md](../reports/real-sensai.md)). The details are in [EVASION.md](EVASION.md).

There are no growing language lists inside castmod. Folding is a small fixed table, frozen so results are identical everywhere.

### What does it cost?

**castmod itself: effectively nothing.** It's MIT licensed, has no runtime dependencies and no service to pay for. One core handles about 2 to 6 million messages per second, depending on the message mix and how many repeats the cache absorbs ([numbers.html](numbers.html) §3). A 10,000 msgs/s chat, which is very large, uses a fraction of one percent of a core. Memory is bounded at about 237 bytes per tracked user ([PERFORMANCE.md](PERFORMANCE.md) §5.3). The `tiny` preset runs inside a 64 MB heap.

**Your AI bill** is (messages × escalation rate × your provider's price). Worked example from [numbers.html](numbers.html) §1, using a made-up price of $1 per 1,000 AI calls:

| setup | AI calls per 1M messages | cost per 1M messages |
|---|---|---|
| every message to the AI | 1,000,000 | $1,000 |
| castmod first, simulated stream (1.89% escalated) | 18,900 | $18.91 |
| castmod first, real normal chat with placeholder rules (0.020%) | ~204 | ~$0.20 |

Put in your provider's real price; no live AI call has been priced in this repo yet ([LIMITATIONS.md](LIMITATIONS.md) §8). Real word lists escalate more than placeholders, so measure on your own logs with `node dist/tools/replay.js`. `Tier0`'s per-channel budget caps the worst case.

### How accurate is it?

**Speed numbers are solid. Accuracy numbers come with caveats.** Each claim's source and trust level is in [numbers.html](numbers.html):

- **Synthetic corpus (35,550 lines):** 0 of 13,000 known-bad messages allowed, 0 of 22,000 clean messages blocked, all 17 disguise styles caught. But the corpus targets the same placeholder terms the rules use, so this proves the mechanics, not real-world recall.
- **Real chat:** 0 normal messages blocked and 82 escalated (0.020%, with a channel profile). With placeholder rules it flagged only 1.3% of messages real moderators removed, mostly through shape signals, because the rules don't contain the real words.

Real catch rates need your real word lists. How to measure that yourself: [EVALUATION.md](EVALUATION.md).

### Where do I put my word list?

In a private JSON config, loaded at startup. Never commit it to a public repo. See [GETTING_STARTED.md](GETTING_STARTED.md#step-6-use-your-own-rules) and [RULES.md](RULES.md).

For live updates, `castmod serve --watch` reloads when the file changes. An invalid file is rejected and the old rules keep running. In code, `cast.reload(rules)` does the same.

### It flagged something it shouldn't have. How do I fix that?

1. Run `cast.explain(msg)` (or `npx castmod explain "<text>"`) to see exactly which rule matched, on which surface, and why.
2. Then pick a fix:
   - **A known phrase is fine** (a game term that contains a soft word): add an `allow` rule with `overrides: ["the.rule.id"]`. Allow rules can lift escalations, and named block rules; wildcards never lift blocks.
   - **The term is ambiguous:** move it from `block` to `escalate`, so the AI decides.
   - **It matched the obfuscated (compact) form only:** set `compactSeverity: "escalate"` on that rule.
   - **Hype or caps:** shape rules are `log` severity by default and only add score. Lower their score, or raise `thresholds.escalate`.
3. Check the change on your logs with `replay --diff` before shipping it.

### What can people do to get around it?

castmod undoes:
- spacing (`p l a c e`)
- punctuation (`f.o.l.l.o.w`)
- leet (`fr33`, `@`, `$`)
- lookalike letters from Cyrillic and Greek
- styled Unicode (fullwidth, math bold, circled, regional indicators)
- invisible characters
- accents and combining marks
- stretched letters

Adversarial long inputs don't slow it down: scan time is linear in length, and its regex engine can't be hit by ReDoS.

Opt-in per phrase rule: a term buried inside a longer word (`embedded`) and reversed text (`reversed`). Both usually escalate.

Known gaps, deliberately left to the AI tier:
- phonetic misspellings
- new coded language

Weird-looking text (mixed scripts, zalgo, styled letters) escalates even when no word matches. Details and measurements: [EVASION.md](EVASION.md).

### Does it send my chat anywhere?

**No.** castmod is a library: it makes no network calls, collects no telemetry and needs no account. Messages leave your process only through code you add:
- the platform adapters talking to Discord, Twitch or YouTube
- `Tier0` calling the AI you configured
- `castmod serve` answering the clients you point at it

`perspectiveModerator` sends `doNotStore: true`. Check each AI provider's data policy yourself.

### What happens if the AI is down or too expensive?

`Tier0` falls back to `onError` / `overBudget`, both `"escalate"` by default: unresolved, for a human or a queue. It never silently allows.

The same holds elsewhere. `CastClient` and the HTTP example fail toward `escalate` if the sidecar is unreachable. castmod's own allow and block decisions keep working with no AI at all.

### Why does determinism matter?

So every decision can be explained and reproduced:
- **Fingerprint:** `cast.fingerprint` identifies the version, the Unicode tables and your config.
- **Replays:** the same fingerprint and the same messages (with timestamps) give the same verdicts on any machine, Node version or day.
- **Appeals:** when a viewer appeals, you can replay their message and show exactly which rule fired.
- **Rule changes:** a rule change can be diffed against last week's chat before it ships.
- **Shards:** shards agree with a single engine.

The cache never changes a result, and the runtime never calls ICU or anything else that could differ between machines. Tests enforce both.

### Does it learn from my chat?

**No.** There's no ML, no model and no training, by design. The only memory is short-lived behaviour state: per-user rate and repeats, per-channel raids and script mix. It's bounded in size and depends only on the messages and their timestamps. If you want learning, it belongs in the AI tier.

### Can it handle a huge channel?

Yes, many times over. Measured on one core of an i9-13900K:
- **One core:** millions of messages per second.
- **Shards:** with `castmod serve --shards 8`, 8.3M msgs/s over HTTP.
- **Memory:** hard-bounded.
- **Long runs:** 361M messages over 10 minutes, with a flat heap ([numbers.html](numbers.html) §4–5).

Expect a cheap VPS core to be several times slower, which is still far more than any single chat produces. Tuning and capacity planning: [PERFORMANCE.md](PERFORMANCE.md) and [OPERATIONS.md](OPERATIONS.md).

### Can I use it from Python / Go / Rust?

Yes. Run `npx castmod serve` as a sidecar and POST JSON to `http://127.0.0.1:8787/v1/check` or `/v1/batch`. There's a Python example in [INTEGRATIONS.md](INTEGRATIONS.md#http-sidecar-any-language).

For high volume, use `/v1/tsv` or a persistent stream connection (`--stream-port`). The wire format is documented in [API.md](API.md#encodetsv).

### Does it run in the browser?

Yes. `import { Cast } from "castmod/web"` has no Node-only imports. `test/web.test.ts` checks that it gives byte-identical results to Node. There's a tested recipe in [examples/browser/](../examples/browser/), and [playground/castmod-playground.html](../playground/castmod-playground.html) is the real engine compiled into one offline page.

### Is castmod PG-13 or COPPA compliant?

**No, and no library can be.** "PG-13" is a film rating: it rates whole films and doesn't cover user chat, and no body certifies chat filters against it. COPPA, the UK Online Safety Act and the EU Digital Services Act put their duties on the **platform operator**, not on a component. Calling a library "compliant" would mislead you about who is responsible ([safety-standards.html](safety-standards.html) §1).

What castmod provides, as one layer you combine with human moderators, an AI tier and your platform's own controls:
- **Age-tier presets** (`kids-u9`, `kids-u13`, `teen`, `general`, `floor`). Their language levels are modelled on public rating guidance (MPA, ESRB, PEGI). This is guidance they were modelled on, not an endorsement ([AGE_TIERS.md](AGE_TIERS.md)).
- **A delete-before-posting mode for personal information.** It's designed to support COPPA 16 CFR §312.2's "reasonable measures to delete" personal information from a child's postings ([safety-standards.html](safety-standards.html) §2). It is `coppa: true` in the kids tiers ([AGE_TIERS.md](AGE_TIERS.md)).
- **Decision records** that carry the fields a DSA Art. 17 statement of reasons asks for: whether automated means were used, and the rule that applied ([safety-standards.html](safety-standards.html) §2; `explain()` in [API.md](API.md)).
- **Category labels** aligned to UK OSA s.61/62 harm categories and the DSA statement-of-reasons categories ([POLICY.md](POLICY.md)).
- **Published, re-runnable results** with their gaps ([TRANSPARENCY.md](TRANSPARENCY.md)).

Whether your service meets its obligations depends on your whole system and policies, so get your own legal review.

## Next steps

- [GETTING_STARTED.md](GETTING_STARTED.md): try it in five minutes.
- [LIMITATIONS.md](LIMITATIONS.md): everything castmod can't do, in one place.
- [RATIONALE.md](RATIONALE.md): the design and the research behind it.
