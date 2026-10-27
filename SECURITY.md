# Security and evasion reports

**What you'll get:** how to report a vulnerability or an evasion technique privately, what to include, and what happens next.

## Report privately, not in a public issue

Some reports are a recipe for getting abuse past every cast deployment:
- a new way to disguise a banned word
- a lookalike link that isn't caught
- input that makes cast slow or crash

Please don't post these publicly until a fix is released.

**Where to send it:** report privately through GitHub's private vulnerability reporting: the "Report a vulnerability" button on the repository's Security tab (`<REPOSITORY URL>/security`). Please don't open a public issue.

Report privately through the repository's security advisories.

## What to include

- **The input:** the exact text, as UTF-8, or as code points if it uses invisible or unusual characters. Use placeholder words (`placeholderbadword`) rather than real slurs where you can.
- **The outcome:** what you expected and what cast returned. Include the output of `cast.explain({ text })` and `cast.fingerprint`, which pins the version, Unicode tables and config.
- **Your setup:** your config, or the rule that should have matched, with real word lists removed.
- **For slowdowns or crashes:** the input length, the time taken, and your Node version.

## What counts

| report | example | handled as |
|---|---|---|
| evasion | a spelling trick that gets a listed term past `block` | added to the evasion catalogue ([EVASION.md](docs/EVASION.md)): caught, escalated by shape, or a documented miss with its cost to fix |
| denial of service | input that takes far longer than linear time, or memory that grows without bound | security fix plus a regression test |
| fail-open | any path where an error leads to `allow` instead of `escalate` | security fix plus a regression test |
| false positive | harmless text that gets blocked | a normal bug report, which can be public (don't include personal data) |

## What to expect

- **Acknowledgement:** reports are acknowledged and fixed on a best-effort basis.
- **Credit:** fixes ship with a regression test, and an entry in the verdict changelog in [TRANSPARENCY.md](docs/TRANSPARENCY.md) when they change verdicts. You'll be credited unless you'd rather not be.
- **No warranty:** cast comes with no warranty ([LICENSE](LICENSE)). It's one layer of a moderation setup, not a security boundary on its own ([LIMITATIONS.md](docs/LIMITATIONS.md)).

## Next steps

- [docs/EVASION.md](docs/EVASION.md): techniques already known and how they're handled.
- [docs/LIMITATIONS.md](docs/LIMITATIONS.md): what cast doesn't try to do.
