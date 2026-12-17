# Releasing castmod

**What you'll get:** the checklist a maintainer follows to cut a release, so that the docs, the transparency card and the security setup ship with the code. This is a how-to guide (Diátaxis).

## Release checklist

1. `npm run check` passes on `main`. There is no hosted CI, so run it yourself on each supported Node version you can (20, 22, 24) and note which ones in the release.
2. Run `npm run eval`, the real-chat replay and `npm run bench` on the same code. Update [numbers.html](numbers.html) and [real-chat.html](real-chat.html) if the numbers moved.
3. Update [TRANSPARENCY.md](TRANSPARENCY.md):
   - the version and fingerprint
   - the measured results and intervals
   - one verdict-changelog entry for every rule or default change that alters verdicts
4. Regenerate the derived files, and commit any change (`npm run check` fails if the playground is stale):
   - `npm run build:playground`
   - `node tools/sync-excerpts.mjs`
   - `node tools/build-llms-full.mjs`
5. Bump `version` in `package.json` and `VERSION` in `src/engine.ts` together, since the fingerprint includes it.
6. `npm run check` verifies the package file list; still read `npm pack --dry-run` once. It must include `LICENSE`, `SECURITY.md`, `README.md`, `AGENTS.md`, `llms.txt`, `docs/llms-full.txt` and `docs/config.schema.json`.
7. Make sure no real word lists are in the package or the repository; placeholders only.
8. **Enable private vulnerability reporting in the repository settings** (GitHub → Settings → Security → Private vulnerability reporting). [SECURITY.md](../SECURITY.md) sends reporters there. Confirm the repository URL in `.github/ISSUE_TEMPLATE/config.yml`.
9. Apply `.github/labels.yml` (optional), and move the Unreleased section of `CHANGELOG.md` under the new version. The repository uses no GitHub Actions, Codespaces or bots; GitHub Pages serves `docs/` (next step).
10. GitHub Pages serves `docs/` from `main`: `docs/index.html` is the live demo (built from `site/` by `npm run build:playground`) and `docs/docs.html` is the docs hub.
11. Publishing to npm and pushing tags need the maintainer's approval.

## Next steps

- [TRANSPARENCY.md](TRANSPARENCY.md): the card to update for each release.
- [OPERATIONS.md](OPERATIONS.md): deploying a release.
