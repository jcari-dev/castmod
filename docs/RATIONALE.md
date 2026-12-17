# Design rationale and related work

**What you'll get:** why castmod is a deterministic first stage in front of an AI rather than another classifier. How the design maps onto published work on cascades, reject options, adversarial text and transparent moderation. How it compares with the approaches teams actually use: keyword lists, platform AutoMod, moderation APIs and LLM cascades. This is an explanation page (Diátaxis). For the limits of the design, read [LIMITATIONS.md](LIMITATIONS.md) next.

Every citation below links to its publisher, DOI record, arXiv, ACL Anthology or USENIX page. Most come from the project's literature map ([literature.html](literature.html)). Numbers about castmod link to the report that measured them.

## 1. The problem castmod is built for

Live chat is high volume and mostly harmless. Sending every message to an AI moderator costs money and adds latency. On 402,578 real, normal YouTube live-chat messages, castmod's default rules, with a channel profile, let all but 82 through without any AI call ([reports/real-sensai.md](../reports/real-sensai.md), a real dataset, but with placeholder abuse lists). That measured fact drives the design: decide the obvious majority cheaply, and spend judgement only where it's needed.

## 2. A cascade, in the Viola–Jones sense

Viola and Jones arranged classifiers in a cascade so that cheap early stages discard most inputs and expensive stages see only the hard ones [1]. castmod applies the same idea to moderation:

- **Stage 0 (castmod):** deterministic, about a microsecond per message on one core ([numbers.html](numbers.html) §3). It decides `allow` or `block` when the case is a fact.
- **Stage 1 (your AI, through `Tier0`):** called only on `escalate`, with batching and dedupe (`src/tier0.ts`).

Within castmod, the stages are also ordered cheapest first: an exact cache, then one normalisation pass, then one automaton pass, then regex only when its literals occur ([DESIGN.md](DESIGN.md)).

Viola and Jones tuned each stage for a very low miss rate. castmod's equivalent is a hard gate in `npm test`: zero known-bad messages allowed on the labelled corpus ([numbers.html](numbers.html) §2, synthetic).

## 3. Escalate is a reject option

Chow formalised the trade-off between error and rejection: a classifier may abstain, and pays a cost for doing so, to cut its error rate [2]. In castmod, `escalate` is that abstention, and the AI or a human pays its cost.

The selective-classification literature adds an important warning: the share of inputs a model answers (its **coverage**) means nothing without its error rate on those inputs (the **selective risk**) [3, 4]. "98% decided without AI" ([numbers.html](numbers.html) §1) is a coverage figure, so it has to be read with the false-allow and false-block rates beside it. Producing risk-coverage curves on real data is the evaluation work described in [EVALUATION.md](EVALUATION.md).

## 4. Learned cascades and routers: how castmod differs

Recent work cuts AI cost by learning which model to call:
- **FrugalGPT** chains LLMs of increasing cost and stops when an answer is reliable enough [5].
- **RouteLLM** trains a router on preference data to choose between a strong and a weak model [6].
- **IDK cascades** let each stage answer or say "I don't know" and pass the input on [7], which is structurally closest to castmod's allow / block / escalate.

castmod makes a different trade:

| | learned cascade or router [5–7] | castmod |
|---|---|---|
| first-stage decision | a learned score and a threshold | explicit rules, plus fixed Unicode folding |
| training data needed | yes | no |
| same input, same output | depends on model and version | yes, pinned by `fingerprint` and tested |
| explains a decision | a score | rule ids, matched text, every engine step (`explain()`) |
| handles context and intent | partly | no, by design: it escalates |
| cost per message, stage 0 | a model call, or a small model | about 0.2–0.5 µs on one core ([numbers.html](numbers.html) §3) |

castmod can be put *in front of* a learned router: the router then sees only escalations.

## 5. Clean the text before anyone judges it

Small character tricks fool learned toxicity models:
- Hosseini et al. showed that misspellings and punctuation lower Perspective's scores [8].
- Rodriguez and Rojas-Galeano showed that cleaning the text first restores them [9].
- Boucher et al. describe imperceptible attacks: invisible characters, homoglyphs, reordering and deletion characters [10].
- Gröndahl et al. found hate-speech detectors brittle to attacks that insert typos, add innocuous words or change word boundaries [11].

castmod does the cleaning deterministically, once, before any decision. It folds lookalikes, styled letters and invisibles, and builds a **compact** surface with separators removed, which catches word-boundary tricks. That folded text (`normalized` in `AiRequest`) is what `Tier0` hands to the AI along with the original. What's folded and what still gets through is in [EVASION.md](EVASION.md).

## 6. Rule engines that can't be stalled

- **Literal phrases:** matched with an Aho–Corasick automaton [12]. Scan time doesn't grow with the number of phrases; 10 to 50,000 phrases cost about 8% more per message ([numbers.html](numbers.html) §3, measured).
- **Regex:** castmod's own Thompson-style NFA [13], run in time linear in the input. Node runs on one thread, so one catastrophic backtracking match stalls the whole server. Staicu and Pradel found such ReDoS vulnerabilities across JavaScript web servers [14].
- **Prefiltering:** the regex runs only when a literal it requires occurs. That's the same idea industrial matchers such as Hyperscan use [15].

## 7. Where castmod sits among real deployments

| approach | examples | strength | weakness that castmod addresses, or doesn't |
|---|---|---|---|
| keyword or block lists | bot word filters, platform blocked terms | cheap, predictable | easy to evade with spacing and lookalikes. castmod folds those (§5). Lists over-block reclaimed and educational uses; castmod doesn't fix that (see [LIMITATIONS.md](LIMITATIONS.md)) |
| platform AutoMod | Twitch AutoMod | built in, no setup | an ACL 2025 audit found it blocked up to 89.5% of benign examples that use sensitive words in pedagogical or empowering contexts [16] |
| moderation APIs | OpenAI moderation [17], Google Perspective | understands more context than lists | a network call per message, cost, fooled by character tricks [8, 10], not reproducible across versions |
| LLM cascades and routers | [5–7] | cost-aware use of strong models | still a model at every stage; no deterministic audit trail |
| **castmod + any of the above** | this repo | deterministic, auditable, about a microsecond per message, escalates the rest | no understanding of meaning; only as good as your rules |

## 8. Explanations and appeal

- **Santa Clara Principles 2.0** ask platforms to tell users which rule was broken, whether automation was involved, and how to appeal to a human [18].
- **Jhaver et al.** studied Reddit's AutoModerator [19], and found that explaining removals was associated with fewer future violations [20].

castmod attaches the rule ids to every result, and `explain()` reproduces the full decision for any message, so a moderator can show a user exactly why. The fingerprint makes that explanation replayable later. Notice and appeal workflows are the operator's responsibility ([POLICY.md](POLICY.md)).

## References

1. P. Viola, M. Jones. *Rapid object detection using a boosted cascade of simple features.* CVPR 2001. [doi:10.1109/CVPR.2001.990517](https://doi.org/10.1109/CVPR.2001.990517)
2. C. Chow. *On optimum recognition error and reject tradeoff.* IEEE Transactions on Information Theory 16(1), 1970. [doi:10.1109/TIT.1970.1054406](https://doi.org/10.1109/TIT.1970.1054406)
3. R. El-Yaniv, Y. Wiener. *On the Foundations of Noise-free Selective Classification.* JMLR 11, 2010. [jmlr.org](https://jmlr.org/papers/v11/el-yaniv10a.html)
4. Y. Geifman, R. El-Yaniv. *Selective Classification for Deep Neural Networks.* NeurIPS 2017. [arXiv:1705.08500](https://arxiv.org/abs/1705.08500)
5. L. Chen, M. Zaharia, J. Zou. *FrugalGPT: How to Use Large Language Models While Reducing Cost and Improving Performance.* TMLR 2024. [arXiv:2305.05176](https://arxiv.org/abs/2305.05176)
6. I. Ong, A. Almahairi, V. Wu, W.-L. Chiang, T. Wu, J. E. Gonzalez, M. W. Kadous, I. Stoica. *RouteLLM: Learning to Route LLMs with Preference Data.* ICLR 2025. [arXiv:2406.18665](https://arxiv.org/abs/2406.18665)
7. X. Wang, Y. Luo, D. Crankshaw, A. Tumanov, F. Yu, J. E. Gonzalez. *IDK Cascades: Fast Deep Learning by Learning not to Overthink.* UAI 2018, PMLR R16. [proceedings.mlr.press](https://proceedings.mlr.press/r16/wang18c.html)
8. H. Hosseini, S. Kannan, B. Zhang, R. Poovendran. *Deceiving Google's Perspective API Built for Detecting Toxic Comments.* 2017. [arXiv:1702.08138](https://arxiv.org/abs/1702.08138)
9. N. Rodriguez, S. Rojas-Galeano. *Shielding Google's language toxicity model against adversarial attacks.* 2018. [arXiv:1801.01828](https://arxiv.org/abs/1801.01828)
10. N. Boucher, I. Shumailov, R. Anderson, N. Papernot. *Bad Characters: Imperceptible NLP Attacks.* IEEE S&P 2022. [arXiv:2106.09898](https://arxiv.org/abs/2106.09898)
11. T. Gröndahl, L. Pajola, M. Juuti, M. Conti, N. Asokan. *All You Need is "Love": Evading Hate-speech Detection.* ACM AISec 2018. [arXiv:1808.09115](https://arxiv.org/abs/1808.09115)
12. A. V. Aho, M. J. Corasick. *Efficient string matching: an aid to bibliographic search.* CACM 18(6), 1975. [doi:10.1145/360825.360855](https://doi.org/10.1145/360825.360855)
13. K. Thompson. *Regular expression search algorithm.* CACM 11(6), 1968. [doi:10.1145/363347.363387](https://doi.org/10.1145/363347.363387)
14. C.-A. Staicu, M. Pradel. *Freezing the Web: A Study of ReDoS Vulnerabilities in JavaScript-based Web Servers.* USENIX Security 2018. [usenix.org](https://www.usenix.org/conference/usenixsecurity18/presentation/staicu)
15. X. Wang, Y. Hong, H. Chang, K. Park, G. Langdale, J. Hu, H. Zhu. *Hyperscan: A Fast Multi-pattern Regex Matcher for Modern CPUs.* NSDI 2019. [usenix.org](https://www.usenix.org/conference/nsdi19/presentation/wang-xiang)
16. P. Shukla, W. Y. Chong, Y. Patel, B. Schaffner, D. Pruthi, A. Bhagoji. *Silencing Empowerment, Allowing Bigotry: Auditing the Moderation of Hate Speech on Twitch.* ACL 2025. [arXiv:2506.07667](https://arxiv.org/abs/2506.07667)
17. T. Markov, C. Zhang, S. Agarwal, et al. *A Holistic Approach to Undesired Content Detection in the Real World.* AAAI 2023. [doi:10.1609/aaai.v37i12.26752](https://doi.org/10.1609/aaai.v37i12.26752)
18. *The Santa Clara Principles on Transparency and Accountability in Content Moderation, 2.0.* 2021. [santaclaraprinciples.org](https://santaclaraprinciples.org/)
19. S. Jhaver, I. Birman, E. Gilbert, A. Bruckman. *Human-Machine Collaboration for Content Regulation: The Case of Reddit Automoderator.* ACM TOCHI 26(5), 2019. [doi:10.1145/3338243](https://doi.org/10.1145/3338243)
20. S. Jhaver, A. Bruckman, E. Gilbert. *Does Transparency in Moderation Really Matter? User Behavior After Content Removal Explanations on Reddit.* PACM HCI 3(CSCW), 2019. [doi:10.1145/3359252](https://doi.org/10.1145/3359252)

## Next steps

- [LIMITATIONS.md](LIMITATIONS.md): what this design can't do, stated as plainly as the above.
- [SCOPE.md](SCOPE.md): the exact split between what castmod decides and what it escalates.
- [DESIGN.md](DESIGN.md): every engine stage and the measurements behind it.
- [literature.html](literature.html): the full literature map, about 130 sources.
