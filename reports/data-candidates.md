# Datasets that would close castmod's evaluation gaps (candidates; the five recommended ones were used, see datasets.md)

Checked Oct 26, 2026 from the Kaggle and Hugging Face APIs (metadata only). Licences are quoted as the API returns them. The top five were checked twice. Sizes are in bytes. At the time nothing had been downloaded; the five recommended sets were downloaded later, after a licence check, and the results are in [datasets.md](datasets.md).

**The gaps** (see [EVALUATION.md](../docs/EVALUATION.md) §7):
1. labelled abusive chat in languages other than English;
2. chat from platforms other than YouTube (game chat, Discord, Twitch);
3. user IDs plus timestamps plus text, so the repeat and raid checks can run on real users;
4. labelled spam and scams in chat.

## Recommended (licence allows evaluation and published aggregates, no account agreement)

| dataset | file(s) to fetch | bytes | licence | what it has | gaps |
|---|---|---|---|---|---|
| Kaggle `devinanzelmo/dota-2-matches` | `chat.csv` only (whole set 1.41 GB) | 52,701,508 | CC BY-SA 4.0 (source: OpenDota, credit required) | in-game chat of 50k ranked matches: match, player slot, time, text. No labels | 2, 3 |
| Hugging Face `Paul/hatecheck-<language>` (Multilingual HateCheck, Röttger et al. 2022, [WOAH](https://aclanthology.org/2022.woah-1.15/)) | `test.csv` per language | about 0.7 to 1.1 MB each | cc-by-4.0, not gated | the HateCheck functional tests in 10 languages (Spanish, Portuguese, German, French, Arabic, Hindi, Italian, Mandarin, Polish, Dutch) | 1 |
| Kaggle `shibe123/discord-phishing-scam` | `discord-phishing-scam-detection.csv` | 122,427 | MIT | under 20k Discord messages labelled scam or not; links and mentions replaced by placeholders | 2, 4 |
| Kaggle `toygarr/turkish-offensive-language-detection` | `test.csv` (8,851 rows) | 1,180,122 | CC BY-SA 4.0 | Turkish posts, binary offensive label. The text comes from Twitter: aggregates only | 1 |
| Kaggle `mexwell/telegram-spam-or-ham` | `dataset.csv` | 6,758,439 | CC0: Public Domain | Telegram messages labelled spam or ham | 4 |

## Possible, with a caveat

| dataset | bytes | licence | caveat |
|---|---|---|---|
| Kaggle `alexandersemiletov/toxic-russian-comments` | 39,268,580 | CC BY-NC-SA 4.0 | Russian, 4 labels. Non-commercial: evaluation and aggregates are fine |
| Kaggle `haithemhermessi/arabic-levantine-hate-speech-detection` | 723,079 | CC0: Public Domain | Levantine Arabic (L-HSAB). Twitter text |
| Kaggle `simshengxue/league-of-legends-tribunal-chatlogs` | 734,983,843 | Unknown | game chat with report counts, but the licence is unknown |
| Kaggle `brandonbenton/botezlive-chat-classification` | 282,746,141 | CC0: Public Domain | Twitch chat with labels, but what the labels mean is undocumented |

## Skipped

- `jef1056/discord-data` (22.7 GB, AGPL-3.0): toxic and spam messages were removed, so it has nothing to detect.
- Machine-translated Jigsaw sets: not native text.
- Jigsaw competition data itself: it needs a competition-rules agreement.
- Unknown-provenance or "Unknown"-licence uploads, unless a source licence can be found.

## What none of these provide

None has raid or flood labels. The game-chat and live-chat sets can test the repeat and raid checks only against labels derived from the data itself (exact copies counted by hand), or with synthetic raids injected. That is a weaker test than VTuber 1B's real moderator actions.
