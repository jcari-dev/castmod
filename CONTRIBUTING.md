# Contributing to castmod

**What you'll get:** what a change needs before it can be merged. Short version: one change per PR, placeholder terms only, `npm test` green.

## Before you open a PR

- **One change per PR.** A rule fix, an adapter fix or a doc page, not all three. Split refactors from behaviour changes.
- **Placeholder terms only.** Use `placeholderbadword`, `fakeslurone` and `fakeinsult` in rules, tests, fixtures, examples and descriptions. Never commit real slurs or real word lists.
- **Security and evasion findings are private.** Report them through [SECURITY.md](SECURITY.md), not in an issue or a PR.
- **Verdict changes are listed.** If the same input and config now give a different verdict, add an entry to the verdict changelog in [docs/TRANSPARENCY.md](docs/TRANSPARENCY.md) and say so in the PR.

## Run the checks

```bash
npm ci
```

```bash
npm run check
```

Run it before every push or PR. There is no hosted CI, so this command is the gate. It builds, runs every test suite, checks that the playground and the package contents are up to date, runs a quick benchmark and a 1-minute soak (`npm run check -- --fast` skips those two), and ends with a `Checks:` line. Paste that line into your PR. The test suites include:

| suite | what fails it |
|---|---|
| `test/docs-api.test.ts` | a public export missing from [docs/API.md](docs/API.md), or a broken doc link |
| `test/config-schema.test.ts` | a config field missing from [docs/config.schema.json](docs/config.schema.json) |
| `test/docs-snippets.test.ts` | a doc code block that doesn't run, or an excerpt that no longer matches its example |
| `test/fresh-adopter.test.ts` | the tutorial no longer working from an empty folder |
| `test/claims.test.ts` | the claims lint (below) |
| `test/llms.test.ts` | a stale `docs/llms-full.txt` (`node tools/build-llms-full.mjs`) |

For engine changes, also run `npm run eval` and a full `npm run bench`, and put the numbers in the PR.

## The claims lint

castmod is one layer of a moderation setup and makes no guarantees. Docs, examples, issue templates and the README must not:
- call castmod "compliant", "certified", "safe", "safe for kids" or "guaranteed"
- use rating marks (`PG-13`, `ESRB`, `PEGI`) as branding

Em dashes and mentions of writing tools are also flagged. The rules are section 6 of [docs/STYLE.md](docs/STYLE.md).

## Writing docs

Follow [docs/STYLE.md](docs/STYLE.md): one Diátaxis type per page, "What you'll get" at the top, "Next steps" at the end, every number linked to its source, every code block runnable.

## Pull requests and commits

Use the [PR template](.github/PULL_REQUEST_TEMPLATE.md):
- **Title:** a plain sentence saying what changed.
- **Body:** a one-line summary, then bullets naming files and numbers, and what did not change.
- **Last line:** the `Checks:` line printed by `npm run check`.

Commit messages follow the same plain style.

By contributing, you agree that your work is released under the [MIT licence](LICENSE), and you agree to the [code of conduct](CODE_OF_CONDUCT.md).

## Next steps

- [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md): run castmod yourself first.
- [docs/RELEASING.md](docs/RELEASING.md): what happens after merge.
