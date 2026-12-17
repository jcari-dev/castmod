# castmod docs style guide

**What you'll get:** the rules every castmod doc follows, so a reader, or an AI assistant, always knows what kind of page they're on and can trust what it says. One page. Read it before writing or editing anything in `docs/`.

## 1. Pick one Diátaxis type per page

castmod's docs follow Diátaxis (Procida, [diataxis.fr](https://diataxis.fr/)). It splits documentation by what the reader needs right now:

| type | the reader is… | the page… | castmod pages |
|---|---|---|---|
| **Tutorial** | learning, by doing | walks one path start to finish; every step works | [GETTING_STARTED.md](GETTING_STARTED.md) |
| **How-to** | working on a real goal | gives steps for one task, assuming competence | [INTEGRATIONS.md](INTEGRATIONS.md), [OPERATIONS.md](OPERATIONS.md), [RULES.md](RULES.md), [examples/](../examples/) |
| **Reference** | looking something up | states facts completely and neutrally | [API.md](API.md), [config.schema.json](config.schema.json), [llms-full.txt](llms-full.txt) |
| **Explanation** | trying to understand why | gives context, trade-offs, evidence | [SCOPE.md](SCOPE.md), [DESIGN.md](DESIGN.md), [RATIONALE.md](RATIONALE.md), [LIMITATIONS.md](LIMITATIONS.md), [FAQ.md](FAQ.md), [POLICY.md](POLICY.md), [EVASION.md](EVASION.md), [PERFORMANCE.md](PERFORMANCE.md), [EVALUATION.md](EVALUATION.md) |

Don't mix types. If a how-to starts explaining why, link to the explanation page instead. If a reference page needs a walkthrough, put it in a tutorial.

## 2. Every page has the same frame

- **First line after the title:** `**What you'll get:**` followed by one or two sentences on what the reader can do or will know after reading.
- **Last section:** `## Next steps`, with 2–4 links to the logical next pages.
- Register the page in the docs hub ([docs.html](docs.html)) under its Diátaxis type.

## 3. Every claim links to its evidence

- Each number links to the report or file that produced it, such as [numbers.html](numbers.html), [real-chat.html](real-chat.html), `reports/*.md` or a test file. Say whether it's **measured**, **synthetic** or an **estimate**.
- A rate needs its denominator ("82 of 402,578"). A synthetic result must say it is synthetic.
- Cite research only from the literature map ([literature.html](literature.html)), or a source you checked yourself: authors, year, venue, and a DOI or URL. Never cite from memory.
- State limits as plainly as strengths. If something hasn't been measured, say so.

## 4. Code blocks must run

`test/docs-snippets.test.ts` checks the code blocks in the developer docs:

- **`js` / `ts` blocks** are executed as standalone ES modules (TypeScript is type-stripped first). Include the imports, so the block works when copy-pasted.
  - Reference pages only may declare `<!-- snippet-prelude: … -->` for shared setup. Show that setup to readers in a `ts signature` block.
- **Tutorial blocks** use `bash cwd=<folder>` for commands and `js file=<name>` for files, followed by a `text output` block. `test/fresh-adopter.test.ts` runs them in order from an empty folder and compares the output exactly.
- **`// { verdict: "..." }` comments** directly under an expression are checked against the real result.
- **Excerpts:** a block that is part of a larger program (it needs a client, a socket or a token) must come from a tested file. Put `<!-- from: examples/file.mjs#region -->` on the line above the block, and mark the region in that file with `// #region name` … `// #endregion`. The test checks the block matches the file exactly.
- **Type signatures** in reference pages use the info string `ts signature`. They aren't run; the API drift test checks the names exist.
- **`json` blocks** must parse. Config examples must also pass [config.schema.json](config.schema.json) and the engine's validator.
- **Shell blocks:** `bash` blocks are commands. Keep them to one command each, and prefer commands the fresh-adopter test runs.

## 5. Plain language

- Short sentences, active voice, second person ("you").
- The product is called **castmod**, in lower case, also at the start of a sentence. The code names `Cast`, `CastClient` and the `cast_` metrics keep their names.
- Define a term the first time you use it, then use it consistently:
  - **verdict:** `allow`, `escalate` or `block`
  - **escalate:** send the message to the AI tier or a human
  - **surface:** the normalized or compact form of the text that rules match against
  - **fingerprint:** the id of everything that can change a verdict
- No marketing words ("blazing", "revolutionary"). Use numbers with sources instead.
- Abuse terms in examples are placeholders only (`placeholderbadword`, `fakeinsult`). Never put a real slur in the repo.

## 6. Claims castmod may and may not make

castmod is a **helper**: one layer, designed to be combined with AI moderation, human moderators and the platform's own safety features. It makes no guarantees.

- **Say:** "helps", "supports", "designed to support", "one layer of", "designed to be combined with". Name a regulation only as something castmod helps operators meet: "designed to support DSA Art. 17", "helps operators meet COPPA §312.2".
- **Never say:**
  - "compliant", "certified", "approved", "guarantees", "safe" (as a claim about castmod or chat), "safe for kids", "kid-safe", "catches everything", "replaces moderators"
  - rating marks as branding (`PG-13`, `ESRB`, `PEGI`, `kidSAFE`). "Modelled on MPA guidance" is fine.
- **Also banned in every published file:** em dashes, and mentions of writing tools or vendors (model or vendor names, or phrases saying text was machine written; the exact list is in test/claims.test.ts). Commit messages and PR text follow the same plain style, with no attribution trailers.
- **Enforcement:** `test/claims.test.ts` fails when one of those words appears as a claim. Quoting a banned phrase, or negating it ("no library can be compliant"), is allowed.
- **Source:** [safety-standards.html](safety-standards.html) §1.

## 7. Files and names

- One topic per file, with an UPPER_CASE.md name in `docs/`.
- Link with relative paths. The link checker in `test/docs-api.test.ts` fails on broken links.
- When a public API changes, update [API.md](API.md) (the drift test enforces this) and [llms-full.txt](llms-full.txt) (regenerated with `node tools/build-llms-full.mjs`).

## Next steps

- [docs.html](docs.html): the docs hub, organised by Diátaxis type.
- [RATIONALE.md](RATIONALE.md): an example of an explanation page with sourced citations.
- [GETTING_STARTED.md](GETTING_STARTED.md): an example of a tutorial.
