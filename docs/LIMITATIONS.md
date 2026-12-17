# Known limitations

**What you'll get:** what castmod can't do, what hasn't been measured, and where a deterministic filter can cause harm, stated as plainly as the strengths in the [README](../README.md). This is an explanation page (Diátaxis). Read it before you turn on automatic deletes.

> **Not a guarantee.** castmod is one cheap layer of a moderation setup, designed to be combined with AI moderation, human moderators and your platform's own safety features. It reduces load and cost. It will miss harmful messages and will sometimes flag harmless ones. You, the operator, remain responsible for moderation decisions and for legal compliance, so get your own legal review. The software is provided "as is", without warranty of any kind ([LICENSE](../LICENSE)).

## 1. It doesn't understand meaning

castmod matches the text against rules. It has no model of intent, sarcasm, quotation, reclaimed words, counter-speech or warnings. "never send btc to strangers" contains the same words as a scam, so it escalates ([numbers.html](numbers.html) §2: all 159 synthetic false flags are of this kind, and none were blocked). This is by design ([SCOPE.md](SCOPE.md)), but it means:
- Every `block` rule you write blocks that phrase **in every context**.
- Anything that needs context costs an AI call or a human's time.

## 2. It only reads text

No images, voice, video, files, embeds, or the content behind links. A link is judged only by its domain against your lists. Usernames and titles can be checked as text with `cast.checkText`.

## 3. Most non-English text is handled by shape only

castmod matches the words in your rules in any script, and folds lookalike letters. It doesn't understand any language. For text in languages your rules don't cover, it reacts only to shape: mixed scripts in one word, styled letters, zalgo, or a script that is rare for the channel. Those escalate, they never block ([EVASION.md](EVASION.md)). The one real dataset is mostly Japanese, so other languages haven't been measured ([real-chat.html](real-chat.html)).

## 4. The word lists are placeholders

The shipped abuse terms (`placeholderbadword`, `fakeslurone`, `fakeinsult`) aren't real words. Operators bring their own lists, kept private ([RULES.md](RULES.md)). Every real-world catch rate depends on those lists.

## 5. Word lists over-block, and castmod inherits that

Lexicon filters harm the people they're meant to protect:
- **Twitch's AutoMod:** an ACL 2025 audit found it blocked up to 89.5% of benign examples that use sensitive words in pedagogical or empowering contexts [1].
- **Classifiers:** earlier work showed that identity terms and dialect drive false positives in learned classifiers [2, 3].

castmod is a lexicon filter with better evasion handling. **If you put identity terms or reclaimed slurs on a `block` list, castmod will block those uses too, deterministically, every time.**

What to do:
- Use `escalate`, not `block`, for any term with legitimate uses.
- Test your lists against functional suites such as HateCheck [4] before going live.
- Read [POLICY.md](POLICY.md).

On HateCheck's 1,165 non-hateful cases [4], castmod's default rules with the placeholder lists block 0. A naive block list of slur and profanity words blocks **25.2% [22.8, 27.8]** of them ([CONFORMANCE.md](CONFORMANCE.md) section 5, synthetic cases). With a public profanity list as one rule, castmod flags (escalates or blocks) 81.5% of the reclaimed-slur cases and 23.1% of the counter-speech cases ([COMPARISON.md](COMPARISON.md)). With your own lists, the rate is yours to measure.

## 6. "Deterministic" doesn't mean "neutral"

Gorwa, Binns and Katzenbach argue that even well-optimised automated moderation can increase opacity, complicate questions of fairness, and "re-obscure the fundamentally political nature of speech decisions" [5]. castmod makes every decision reproducible and explainable: a fingerprint, rule ids, `explain()`. But the choices inside the rules are still choices: which words, which severities, which channels. Reproducibility makes a bad rule *consistently* bad. Someone accountable must own the rule set, and users need a route to appeal to a human ([RATIONALE.md](RATIONALE.md) §8).

## 7. Norms are local; default rules are not

Moderation norms differ widely between communities. A few are near-universal and many are local [6]. `defaultRules` is a placeholder starter set, not a policy. Per-channel policy layering is in `PolicyEngine` ([POLICY.md](POLICY.md)); use it if your channels disagree.

## 8. Accuracy on real abuse is unproven

All rates with 95% intervals, and their data sources and gaps, are in [TRANSPARENCY.md](TRANSPARENCY.md). Methodology is in [EVALUATION.md](EVALUATION.md).

| what | status | source |
|---|---|---|
| Normal real chat wrongly blocked | 0 of 402,578 (real YouTube data, placeholder lists) | [real-sensai.md](../reports/real-sensai.md) |
| Real removed messages caught | **1.3%** with placeholder lists (0.16% from the word lists, the rest shape signals), so effectively no real catch rate yet | [real-sensai.md](../reports/real-sensai.md) |
| Labelled corpus: bad allowed / clean blocked | 0 / 0, but the corpus is **synthetic** and targets the same placeholder words | [numbers.html](numbers.html) §2 |
| Behaviour checks (flood, repeat, raid) on real traffic | **one real dataset, flood check only**: 0 flags on 1,997,014 messages from 52 YouTube streams, and none of the 2,735 banned (user, channel) pairs caught (the default limit never fires there). Repeat and raid checks are validated only on synthetic data. | [reports/behavior-vtuber.md](../reports/behavior-vtuber.md), [EVALUATION.md](EVALUATION.md) |
| Real AI cost | **not measured**: no live AI provider has been called; cost figures are estimates with stated prices | [numbers.html](numbers.html) §1 |

## 9. Known evasions it misses

These get through unless something else looks odd:
- a banned word buried inside a longer token, and reversed text, unless the phrase rule opts in with `embedded` or `reversed` (both usually escalate)
- phonetic respellings
- brand-new coded language

The full catalogue, with the status of each technique, is in [EVASION.md](EVASION.md).

## 10. Engineering limits

- **Single-threaded per instance.** To use more cores, run shard processes (`castmod serve --shards N`); there are no threads.
- **Measured on one machine.** All speed numbers come from one i9-13900K core ([numbers.html](numbers.html) §7). Expect a small VPS core to be several times slower.
- **Cross-runtime.** The test suite passes on Node 22.23, 24.24 and 26.15, on Windows 11. Node 20 is allowed but hasn't been checked, and it stopped getting security fixes in April 2026. There is no hosted CI. The browser bundle is checked byte-identical to Node in `test/web.test.ts`.
- **Discord edits** are re-checked only with `checkEdits: true`, and only for messages discord.js still holds in memory. In a mostly Japanese or other CJK channel, fullwidth-only styling in an edit escalates, though it wouldn't in a new message. **YouTube Super Chat** comments aren't checked by the poller ([INTEGRATIONS.md](INTEGRATIONS.md)).
- **Platform fixtures** are hand-written in each platform's documented shape. No adapter has run against a live platform in this repo.

## References

1. P. Shukla, W. Y. Chong, Y. Patel, B. Schaffner, D. Pruthi, A. Bhagoji. *Silencing Empowerment, Allowing Bigotry: Auditing the Moderation of Hate Speech on Twitch.* ACL 2025. [arXiv:2506.07667](https://arxiv.org/abs/2506.07667)
2. L. Dixon, J. Li, J. Sorensen, N. Thain, L. Vasserman. *Measuring and Mitigating Unintended Bias in Text Classification.* AIES 2018. [doi:10.1145/3278721.3278729](https://doi.org/10.1145/3278721.3278729)
3. M. Sap, D. Card, S. Gabriel, Y. Choi, N. A. Smith. *The Risk of Racial Bias in Hate Speech Detection.* ACL 2019. [aclanthology.org/P19-1163](https://aclanthology.org/P19-1163)
4. P. Röttger, B. Vidgen, D. Nguyen, Z. Waseem, H. Margetts, J. Pierrehumbert. *HateCheck: Functional Tests for Hate Speech Detection Models.* ACL-IJCNLP 2021. [aclanthology.org/2021.acl-long.4](https://aclanthology.org/2021.acl-long.4)
5. R. Gorwa, R. Binns, C. Katzenbach. *Algorithmic content moderation: Technical and political challenges in the automation of platform governance.* Big Data & Society 7(1), 2020. [doi:10.1177/2053951719897945](https://doi.org/10.1177/2053951719897945)
6. E. Chandrasekharan, M. Samory, S. Jhaver, H. Charvat, A. Bruckman, C. Lampe, J. Eisenstein, E. Gilbert. *The Internet's Hidden Rules: An Empirical Study of Reddit Norm Violations at Micro, Meso, and Macro Scales.* PACM HCI 2(CSCW), 2018. [doi:10.1145/3274301](https://doi.org/10.1145/3274301)

## Next steps

- [RATIONALE.md](RATIONALE.md): why the design accepts these limits.
- [POLICY.md](POLICY.md): how to choose block versus escalate defensibly.
- [EVALUATION.md](EVALUATION.md): how the open measurements above will be closed.
