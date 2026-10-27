<!--
Title: a plain sentence saying what changed, with an optional short tag in parentheses.
  Example: Spaced-out domains are matched by the link scanner (links)
One change per PR. Run npm run check before pushing (there is no hosted CI). Placeholder terms only, never real slurs or real word lists.
Security or evasion findings go to SECURITY.md (private reporting), not to a PR description.
-->

One-line summary of what changed and why.

- What changed, naming files, functions, config fields or rule ids.
- Numbers where they exist: verdict counts, ns per message, memory, test counts.
- What did NOT change: verdicts, public API, config fields, fingerprint, defaults.
- Verdict changes, if any: what flips, why, and the new entry in docs/TRANSPARENCY.md.
- Docs touched: API.md for new exports, config.schema.json for new config fields.

Checks: paste the line printed by `npm run check`; add other runs if relevant (npm run eval, a full npm run bench, the real-chat replay) with their numbers. Reviewer: who reviewed, and how findings were resolved.
