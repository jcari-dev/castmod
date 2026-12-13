# Changelog

**What you'll get:** what changed for people using cast, release by release. Verdict changes, with their measured effect, are also listed in [docs/TRANSPARENCY.md](docs/TRANSPARENCY.md).

## Unreleased (0.1.0)

### New
- `cast.mask(text)` hides matched words instead of removing the whole message, including disguised spellings, with options for the mask character and keeping the first letter.
- `new Cast()` works with no options. Every setting has a default, and the starter rules (with placeholder abuse words) are used when you don't pass `rules`.
- Twitch: raw IRC lines (`handleTwitchIrcLine`) and EventSub webhooks or WebSocket frames (`handleEventSub`) are supported alongside tmi.js. Friendly raids from any of the three are noted automatically.
- `castmod/web`: the engine for browsers, Deno, Bun and edge workers, with the same verdicts as Node.
- A JSON Schema for the config (`docs/config.schema.json`), so editors flag mistakes as you type.
- Tested recipes: Discord, Twitch (three ways), YouTube Live, an HTTP sidecar, Express and Fastify middleware, a browser chat box, and the AI cascade.
- Docs: a five-minute tutorial checked on every test run, an API reference, integrations, FAQ, design rationale, known limitations, a transparency card, an age-tier guide, and `AGENTS.md` / `llms.txt` for AI coding assistants.

### Changed
- The YouTube poller takes optional `fetch` and `sleep` functions. It no longer polls in a tight loop when the API omits the polling interval.
- tmi.js chatters on their first message (`first-msg`) are passed to cast as new users, which only affects raid scoring.
- Japanese and other CJK chat: fullwidth letters and repeated styled characters no longer escalate on their own, and hype like "NOOOOOO" stays allowed. On a real YouTube sample, false escalations went from 1,494 to 42 at the time (82 with the rule packs added since).

### Fixed
- Short disguised words next to a word that ends or starts with the same letter ("bus s.c.a.m", "s.c.a.m me") are matched and masked.
- Regex rules no longer match across the bidi display seam, and `^` / `$` anchor in both reading orders.
- Styled letters outside the BMP (math bold and similar) fold into link hosts like other lookalikes.
- `mask()` with a `$`-anchored regex masks only the match at the end of the text.
- Servers: `/v1/batch` never half-applies; NDJSON lines are parsed one by one; TSV stream errors reach the client; `CastClient` no longer marks a healthy shard down after a 400 and encodes non-ASCII ids; the shard supervisor stays up while shards restart; `cast serve` and `cast stdin` reject bad input with a message instead of looping or crashing.

### Not changed
- Verdicts for any config that was valid before, apart from the CJK, hype and Fixed changes above.
- The HTTP API and the wire formats.
- There are still no runtime dependencies.

## Next steps

- [docs/TRANSPARENCY.md](docs/TRANSPARENCY.md): measured results and the verdict changelog.
- [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md): try it.
