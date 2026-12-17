# Examples

**What you'll get:** copy-paste recipes, each a complete integration you can drop into your project, and each tested.
- Each one exports the wiring as a function, and only connects to a real platform when run directly.
- That lets [test/examples.test.ts](../test/examples.test.ts) run every example against the fixtures in [fixtures/](fixtures/), with no network and no platform SDK installed.

| file | what it shows | run it for real | fixture |
|---|---|---|---|
| [quickstart.mjs](quickstart.mjs) | three messages, three verdicts | `node examples/quickstart.mjs` | none |
| [discord-bot.mjs](discord-bot.mjs) | discord.js bot: delete + timeout on block, escalations to you | `npm i discord.js`, `DISCORD_TOKEN=… node examples/discord-bot.mjs` | [discord-messages.json](fixtures/discord-messages.json) |
| [twitch-bot.mjs](twitch-bot.mjs) | tmi.js bot with friendly-raid handling | `npm i tmi.js`, `TWITCH_BOT_USER=… TWITCH_OAUTH=… TWITCH_CHANNEL=… node examples/twitch-bot.mjs` | [twitch-irc.log](fixtures/twitch-irc.log) |
| [twitch-irc.mjs](twitch-irc.mjs) | raw Twitch IRC over WebSocket, no tmi.js; deletes through Helix | Node 22+, same env plus `TWITCH_CLIENT_ID`, `TWITCH_MODERATOR_ID` | [twitch-irc.log](fixtures/twitch-irc.log) |
| [twitch-eventsub.mjs](twitch-eventsub.mjs) | EventSub webhook: challenge, HMAC signature, retries, raids, Helix delete | `EVENTSUB_SECRET=… TWITCH_CLIENT_ID=… TWITCH_TOKEN=… TWITCH_MODERATOR_ID=… node examples/twitch-eventsub.mjs` | [twitch-eventsub.json](fixtures/twitch-eventsub.json) |
| [youtube-live.mjs](youtube-live.mjs) | YouTube Live chat polling with deletes | `YT_LIVE_CHAT_ID=… YT_ACCESS_TOKEN=… node examples/youtube-live.mjs` | [youtube-pages.json](fixtures/youtube-pages.json) |
| [http-sidecar.mjs](http-sidecar.mjs) | castmod as a local HTTP service, plus a batch client that fails toward escalate | `node examples/http-sidecar.mjs [config.json]` | [http-batch.json](fixtures/http-batch.json) |
| [ai-cascade.mjs](ai-cascade.mjs) | `Tier0`: only escalations reach the AI, batched, deduped and budgeted | `OPENAI_API_KEY=… node examples/ai-cascade.mjs` | [openai-moderation.json](fixtures/openai-moderation.json) |
| [web-middleware.mjs](web-middleware.mjs) | Express middleware and Fastify hook for user-submitted text | `npm i express`, `node examples/web-middleware.mjs` | inline in the test |
| [browser/](browser/) | `castmod/web` chat filter wired to a form | serve the repo root, open `/examples/browser/` | inline in `test/web.test.ts` |
| [evasion-options.mjs](evasion-options.mjs) | catching disguised words: what castmod folds for you, and the two opt-in options for the rest | `node examples/evasion-options.mjs` | inline in `test/evasion-example.test.ts` |
| [migrate-wordlist.mjs](migrate-wordlist.mjs) | turns an existing profanity word list into castmod rules; used by the migrate-*.mjs examples | imported by the migrate-*.mjs examples | inline in the test |
| [migrate-*.mjs](migrate-bad-words.mjs) | shims with the bad-words, obscenity, @2toad/profanity, leo-profanity and glin-profanity method names, backed by castmod | see [docs/MIGRATING.md](../docs/MIGRATING.md) | inline in the test |
| [config.json](config.json) | a full config: thresholds, rate, repeat, every rule kind | `npx castmod serve --config examples/config.json` | |
| [sample-chat.jsonl](sample-chat.jsonl) | a tiny labelled chat log | `node dist/tools/replay.js examples/sample-chat.jsonl` | |

Inside this repo, `import … from "castmod"` resolves to the local build through the package's own `exports`. Run `npm run build` first.

**About the fixtures:** they're hand-written in the payload shapes documented by each platform (discord.js v14, Twitch IRC and EventSub, YouTube Data API v3, OpenAI moderation). The ids are made up, and every abuse term is a placeholder. They aren't captures of live traffic: this repo has no platform credentials. They pin the field mapping and the control flow (signature checks, paging, dedupe), so a change that breaks an integration fails `npm test`.

## Next steps

- [docs/INTEGRATIONS.md](../docs/INTEGRATIONS.md): the same recipes, with permissions and gotchas.
- [docs/GETTING_STARTED.md](../docs/GETTING_STARTED.md): the tutorial, if you are new.
