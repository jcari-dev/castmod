# Datasheets for cast's evaluation data

**What you'll get:** for each dataset cast is evaluated on, what it is, how it was made, what it can and cannot show, and where it lives. The format follows the datasheets proposal of Gebru et al. (2021, CACM, [doi:10.1145/3458723](https://doi.org/10.1145/3458723)), shortened to the questions that matter for a tier-0 filter.

This is a reference page. For how the data is used, see [EVALUATION.md](EVALUATION.md).

## 1. Synthetic labelled corpus (`tools/corpus.ts`)

| | |
|---|---|
| **Motivation** | Test that every rule and every disguise transform does what it claims, and catch regressions. It is not meant to estimate accuracy on real chat. |
| **Composition** | 35,550 lines at scale 1 (seed 1337): 20,000 clean, 2,000 traps, 7,200 obfuscated abuse lines, 1,500 soft, 3,000 spam or scam, 1,300 blocked links, and 550 known-hard evasions (reported, not gated). Many lines repeat: the 2,000 traps come from 38 distinct strings, and the other-language lines from 30. `reports/accuracy.md` gives the unique-text count for every row. |
| **Labels** | The expected verdict, chosen by the same author who wrote the rules. That makes the labels circular by construction ([EVALUATION.md](EVALUATION.md) §6, threat 4). |
| **Collection** | Deterministic templates with mulberry32 (`tools/rng.ts`). The same seed produces the same corpus on every machine. |
| **Sensitive content** | None. Every abuse term is a placeholder (`placeholderbadword`, `fakeinsult`, and so on) that matches `src/defaults.ts`. |
| **Known gaps** | No real slang, sarcasm, code-switching or emerging evasions. Category sizes are fixed, so seed sweeps show zero variance on content metrics. |
| **Maintenance** | Lives in the repo. Changing it changes the gated numbers, so every change to it is reviewed. |

## 2. Simulated live stream (`tools/simulate.ts`)

| | |
|---|---|
| **Motivation** | Exercise the behaviour checks (rate, repeat, raid) and the legitimate crowd patterns they must not punish, without real users. |
| **Composition** | A virtual 10-minute stream (seed 1337) with 22,319 messages: 1,500 viewers, 3 hype waves, 10 flooders, 15 repeaters, 2 bot raids, a friendly raid announced by the platform, a giveaway, a thank-you chain, and an emote combo. `tools/eval.ts` replaces 3% of messages with bad corpus lines. |
| **Labels** | The actor type. Flooder, repeater and raid should be flagged. Everything else should not. |
| **Known gaps** | Viewers reuse a list of 30 phrases, so its cache hit rates (81–83%) are far above real chat. Arrival times are exponential, which real chat may not follow. Some repeaters draw lines shorter than 6 characters, and cast exempts those by design (see "trackable repeaters"). |

## 3. Sensai, February 2021 slice (real)

| | |
|---|---|
| **Source** | Uechi, Y. (2021), *Sensai: Toxic Chat Dataset*, [huggingface.co/datasets/holodata/sensai](https://huggingface.co/datasets/holodata/sensai), ODC-PDDL (public domain). Downloaded: `chats_flagged_2021-02.parquet` (5.0 MB) and `chats_nonflag_2021-02.parquet` (6.4 MB). |
| **Composition** | 402,578 messages removed by moderators (27,837 "deleted", 374,741 "hidden") and 402,578 random normal messages. YouTube live chat from Hololive VTuber streams. Mostly Japanese, with English, Indonesian, Chinese and others. |
| **Fields** | `body` and `label` only. There are **no** user IDs, timestamps, channel IDs or stream IDs. |
| **Labels** | "Deleted" means a moderator removed that message. "Hidden" means the author was banned or hidden, so *all* of their messages are hidden, harmless ones included. In a hand audit, 89.5% of hidden messages looked harmless ([EVALUATION.md](EVALUATION.md) §5). The labels are noisy and local: they reflect each channel's rules and its moderators' attention, not a universal policy (Northcutt et al. 2021; Chandrasekharan et al. 2018). |
| **Sampling** | The split is 50/50 by design. It does not represent the live base rate, so precision computed on it is inflated (EVALUATION §9, H10). The removal files appear to be grouped by author (64% of deleted rows equal their neighbour, against 1.8% of normal rows), but the dataset does not document this. |
| **Period** | February 2021 included a coordinated troll wave against one channel. 20.5% of deletions are walls of one phrase repeated many times. That share is probably not typical. |
| **Leakage** | Cast's shape-signal defaults were **tuned on this slice** (two changes cut false escalations from 1,494 to 42). Its normal-chat numbers are in-sample (EVALUATION §14). |
| **Location** | `<data-dir>/sensai/`, outside the repo. It is never committed. Reports in the repo contain aggregates only. |
| **Hand labels** | `sample-labels.txt` (400 rows, round 1), `labels-h7.txt` (200, blind), `labels-h8.txt` (100, blind re-label). Categories are W/S/X/C/B (EVALUATION §5). The files hold IDs and categories only, no text. |

## 4. VTuber 1B (real)

| | |
|---|---|
| **Source** | Kaggle `uetchy/vtuber-livechat`, ODC-PDDL. Downloaded as single files (no login needed): `chats_2021-01.parquet` (67 MB), `ban_events.parquet` (27 MB), `deletion_events.parquet` (239 MB), into `<data-dir>/vtuber1b/`. Never committed. |
| **Fields** (checked in the files) | Chats: `timestamp`, hashed `authorChannelId`, `videoId`, `channelId`, `isMember`, `bodyLength`. **No message text.** Bans: `timestamp`, `authorChannelId`, `videoId`, `channelId`. Deletions: `timestamp`, `id`, `retracted`, `videoId`, `channelId`. The deletion `id` does not join to chats. |
| **What January holds** | Only January 15–25, 2021: 1,998,144 messages on 55 streams, of which the 52 with at least 1,000 messages are analysed ([PREREGISTRATION.md](PREREGISTRATION.md), deviations for H12). Ban events on those streams have **no timestamps** (ban times start in February 2021). Deletion events start after this window. |
| **Use** | The rate check against real bans (H12), and the natural removal base rate, measured as deletions divided by chats. Repeat, raid and content checks can't run, because there is no text. |
| **Conversion** | `node tools/data/convert-vtuber.mjs <data-dir>/vtuber1b` samples 200 videos with at least 1,000 messages (seed 7). It writes `behavior.jsonl`, `bans.jsonl` and `summary.json`. If a column is missing, the converter exits with its name and the columns it found. |

## Next steps

- [EVALUATION.md](EVALUATION.md): how each dataset is used, and the threats to validity.
- [PREREGISTRATION.md](PREREGISTRATION.md): the hypotheses registered before each analysis.
- [REPLAY.md](REPLAY.md): run your own logs, which make the best dataset of all for your community.
