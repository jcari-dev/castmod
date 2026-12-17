# Datasheets for castmod's evaluation data

**What you'll get:** for each dataset castmod is evaluated on, what it is, how it was made, what it can and cannot show, and where it lives. The format follows the datasheets proposal of Gebru et al. (2021, CACM, [doi:10.1145/3458723](https://doi.org/10.1145/3458723)), shortened to the questions that matter for a tier-0 filter.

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
| **Known gaps** | Viewers reuse a list of 30 phrases, so its cache hit rates (81–83%) are far above real chat. Arrival times are exponential, which real chat may not follow. Some repeaters draw lines shorter than 6 characters, and castmod exempts those by design (see "trackable repeaters"). |

## 3. Sensai, February 2021 slice (real)

| | |
|---|---|
| **Source** | Uechi, Y. (2021), *Sensai: Toxic Chat Dataset*, [huggingface.co/datasets/holodata/sensai](https://huggingface.co/datasets/holodata/sensai), ODC-PDDL (public domain). Downloaded: `chats_flagged_2021-02.parquet` (5.0 MB) and `chats_nonflag_2021-02.parquet` (6.4 MB). |
| **Composition** | 402,578 messages removed by moderators (27,837 "deleted", 374,741 "hidden") and 402,578 random normal messages. YouTube live chat from Hololive VTuber streams. Mostly Japanese, with English, Indonesian, Chinese and others. |
| **Fields** | `body` and `label` only. There are **no** user IDs, timestamps, channel IDs or stream IDs. |
| **Labels** | "Deleted" means a moderator removed that message. "Hidden" means the author was banned or hidden, so *all* of their messages are hidden, harmless ones included. In a hand audit, 89.5% of hidden messages looked harmless ([EVALUATION.md](EVALUATION.md) §5). The labels are noisy and local: they reflect each channel's rules and its moderators' attention, not a universal policy (Northcutt et al. 2021; Chandrasekharan et al. 2018). |
| **Sampling** | The split is 50/50 by design. It does not represent the live base rate, so precision computed on it is inflated (EVALUATION §9, H10). The removal files appear to be grouped by author (64% of deleted rows equal their neighbour, against 1.8% of normal rows), but the dataset does not document this. |
| **Period** | February 2021 included a coordinated troll wave against one channel. 20.5% of deletions are walls of one phrase repeated many times. That share is probably not typical. |
| **Leakage** | castmod's shape-signal defaults were **tuned on this slice** (two rounds of fixes cut false escalations on its normal chat from 1,494 in the first replay; the current count is 82 of 402,578, `reports/real-sensai.md`). Its normal-chat numbers are in-sample (EVALUATION §14). |
| **Location** | `<data-dir>/sensai/`, outside the repo. A few short messages (public domain, ODC-PDDL) are quoted in tests and rule notes; reports contain aggregates only. |
| **Hand labels** | `sample-labels.txt` (400 rows, round 1), `labels-h7.txt` (200, blind), `labels-h8.txt` (100, blind re-label). Categories are W/S/X/C/B (EVALUATION §5). The files hold IDs and categories only, no text. |

## 4. VTuber 1B (real)

| | |
|---|---|
| **Source** | Kaggle `uetchy/vtuber-livechat`, ODC-PDDL. Downloaded as single files (no login needed): `chats_2021-01.parquet` (67 MB), `ban_events.parquet` (27 MB), `deletion_events.parquet` (239 MB), into `<data-dir>/vtuber1b/`. Never committed. |
| **Fields** (checked in the files) | Chats: `timestamp`, hashed `authorChannelId`, `videoId`, `channelId`, `isMember`, `bodyLength`. **No message text.** Bans: `timestamp`, `authorChannelId`, `videoId`, `channelId`. Deletions: `timestamp`, `id`, `retracted`, `videoId`, `channelId`. The deletion `id` does not join to chats. |
| **What January holds** | Only January 15–25, 2021: 1,998,144 messages on 55 streams, of which the 52 with at least 1,000 messages are analysed ([PREREGISTRATION.md](PREREGISTRATION.md), deviations for H12). Ban events on those streams have **no timestamps** (ban times start in February 2021). Deletion events start after this window. |
| **Use** | The rate check against real bans (H12), and the natural removal base rate, measured as deletions divided by chats. Repeat, raid and content checks can't run, because there is no text. |
| **February 2021** | `chats_2021-02.parquet` (1.3 GB), in `<data-dir>/vtuber1b-2021-02/`: 31,059,431 messages on 2,384 streams. Ban and deletion events start on February 11 (first deletion 09:03 UTC, first ban 09:52 UTC), so H17 and H18 use only streams that start at or after 12:00 UTC that day. 61% of banned users in the sample kept chatting after the ban event, so most events are timeouts. |
| **Conversion** | `node tools/data/convert-vtuber.mjs <data-dir>/vtuber1b` samples 200 videos with at least 1,000 messages (seed 7). It writes `behavior.jsonl` (with each message's length), `bans.jsonl`, `deletions.jsonl` (moderator or author deletion, per stream and time) and `summary.json`. `--from <ISO time>` keeps only streams that start at or after that time. If a column is missing, the converter exits with its name and the columns it found. |

## 5. Five public datasets used for H19 (real)

All five are kept in `<data-dir>/<dataset>/` with a `SOURCE.txt` recording the source and licence. They are never committed. Reports hold counts and rule ids only. Licences were checked against the Kaggle and Hugging Face APIs on Oct 26, 2026.

| dataset | source and licence | fields | caveats |
|---|---|---|---|
| Discord phishing and scam | Kaggle `shibe123/discord-phishing-scam`, MIT | `msg_content`, `label` (1 = scam): 1,831 rows, 201 scams | One server. Some scams were added by hand. Links, mentions and invites are replaced by placeholders, so link rules can't fire. |
| Telegram spam or ham | Kaggle `mexwell/telegram-spam-or-ham`, CC0 (re-host of a Hugging Face set under WTFPL) | `text_type` (spam or ham), `text`: 20,348 rows | Collection method undocumented. "Ham" includes messages with phone numbers and addresses. |
| Multilingual HateCheck | Hugging Face `Paul/hatecheck-<language>`, CC BY 4.0 (Röttger et al. 2022) | `functionality`, `test_case`, `label_gold`, and more: 36,582 cases in 10 languages | Synthetic functional tests, not live chat. Contains real slurs: never printed. |
| Turkish offensive language | Kaggle `toygarr/turkish-offensive-language-detection`, CC BY-SA 4.0 | `text`, `label` (1 = offensive): test split, 8,851 rows | Twitter posts, merged from earlier studies. Only offensive posts keep `t.co` links, so a link marks the label. |
| Dota 2 match chat | Kaggle `devinanzelmo/dota-2-matches` (`chat.csv` only), CC BY-SA 4.0, from OpenDota | `match_id`, `key` (text), `slot`, `time` (seconds from the start), `unit` (player name, not used): 1,439,488 rows | No labels. 50k ranked matches; languages undocumented (Latin and Cyrillic script both appear). Player = (match, slot). |

## Next steps

- [EVALUATION.md](EVALUATION.md): how each dataset is used, and the threats to validity.
- [PREREGISTRATION.md](PREREGISTRATION.md): the hypotheses registered before each analysis.
- [REPLAY.md](REPLAY.md): run your own logs, which make the best dataset of all for your community.
