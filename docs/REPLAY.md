# Replay your own chat logs through castmod

**What you'll get:** in about five minutes, a report showing what castmod would have done to your own chat log. The report says which messages would be allowed, escalated to the AI, or blocked. If your log records moderator actions, it also shows how castmod's verdicts compare with them. Nothing is sent anywhere, and the report stays on your machine.

This is a how-to. For how the numbers are computed and how far to trust them, see [EVALUATION.md](EVALUATION.md).

## 1. Build and run the sample (1 minute)

From the repository root:

```bash
npm run build
```

```bash
node dist/tools/replay.js examples/replay-sample.jsonl
```

This writes `cast-replay/replay.html` and `cast-replay/replay.md`, and prints the markdown. The sample has 40 made-up messages: 17 normal and 23 that a moderator removed (spam, placeholder abuse terms, a flooder, a repeater). In the result:
- castmod blocks 7 of the 23 removed messages and escalates 3;
- it blocks none of the 17 normal ones;
- the label table shows `| good | 15 | 2 | 0 |` (`test/replay.test.ts` checks this).

## 2. Put your log in a format replay reads (2 minutes)

Replay detects the format line by line. Mixing formats in one file works.

| format | one line looks like | notes |
|---|---|---|
| JSONL | `{"text":"hi","user":"u1","channel":"c1","timestamp":1767225600000}` | Text field: `text`, `message`, `content` or `body`. User field: `user`, `userId`, `user_id`, `author` or `username`. Channel field: `channel`, `channelId` or `room`. Time field: `timestamp`, `ts`, `time` or `created_at`, as milliseconds, seconds or ISO. |
| Twitch IRC | `@user-id=42;tmi-sent-ts=1700000000123 :nick!nick@nick.tmi.twitch.tv PRIVMSG #chan :hi` | Raw IRC lines, with or without tags. `mod=1`, broadcaster and VIP badges mark a user as trusted. |
| Plain text | `hi` | One message per line, with no users or times. Add `--no-behavior`. |

For a parquet file, convert it first with any parquet reader into the JSONL shape above. `tools/data/convert-parquet.mjs` is one example. It needs the `hyparquet` package, which castmod doesn't depend on, so copy the script to a separate folder, run `npm install hyparquet` there, and run it from that folder.

**User IDs and timestamps matter.** Without them, the rate and repeat checks see one anonymous user. Replay warns you when that happens.

## 3. Run it on your file (1 minute)

```bash
node dist/tools/replay.js my-chat.jsonl --out my-report
```

Open `my-report/replay.html`. The sections are:
- **verdict shares**, each with a 95% interval;
- **reasons**, saying which rule or signal fired, with examples;
- **most-flagged users**;
- **AI cost**, a cascade versus all-to-AI estimate at an illustrative $1 per 1,000 AI calls. Pass `--ai-price` with your provider's price.

## 4. Optional: compare with your moderators' decisions (1 minute)

Add a `label` to each JSONL line. Replay understands these values:
- **removed:** `removed`, `deleted`, `flagged`, `hidden`, `banned`, `toxic`, `spam`, `1`, `true`;
- **fine:** `ok`, `allow`, `clean`, `normal`, `nonflagged`, `0`, `false`.

If your logs use other words, pass them: `--bad-labels timeout,ban`. That replaces the default list. To split results by a sub-label such as the removal reason, add a field and name it with `--group-field reason`.

The report then adds:
- a table of moderator label against castmod verdict;
- castmod's **caught rate** on removed messages. This is the ceiling for castmod plus the AI together, because the AI never sees what castmod allows.
- splits by group and by script.

Your sample's balance between removed and normal messages changes the precision. See [EVALUATION.md](EVALUATION.md), section 9 (H10), for why the base rate matters.

## 5. Optional: test a rule change before you ship it

```bash
node dist/tools/replay.js my-chat.jsonl --config my-rules.json --diff my-new-rules.json
```

The report lists every message whose verdict would change, and how (for example `allow -> escalate`). A config file can be a list of rules, or a full castmod config. A config without `rules` runs on top of the built-in rules.

## 6. Share a report safely

```bash
node dist/tools/replay.js my-chat.jsonl --out shareable --redact
```

`--redact` replaces every message text and user ID with its length, script and an 8-character hash, such as `[35 chars, Latin, #fb0cf846]`. The counts are unchanged. Without `--redact` the report contains real chat, so don't commit it or post it.

## When something goes wrong

Every error names the problem and prints the usage. `node dist/tools/replay.js --help` shows it too.

| message | fix |
|---|---|
| `file not found: X` | Check the path, which is relative to where you run the command. |
| `no messages found in X (N non-empty lines, M JSON lines without a "text" … field)` | Your JSON uses another field name for the message. Rename it to `text`. |
| `label values not understood …: "review" (12)` | Those lines count as unlabelled. Pass `--bad-labels review` if "review" means removed. |
| `no user ids in the input …` | Add a user field, or pass `--no-behavior` for content checks only. |
| `could not load the config: …` | The engine's own validation message follows. It names the bad rule or field. |
| `unknown option --shwo` | That's a typo. The usage below the error lists every option. |

## Next steps

- [EVALUATION.md](EVALUATION.md): how the report's numbers are computed, and their limits.
- [RULES.md](RULES.md): write the rules you want to test with `--config` and `--diff`.
- [INTEGRATIONS.md](INTEGRATIONS.md): run castmod live once the replay looks right.
