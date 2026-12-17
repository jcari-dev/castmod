// Turns an existing profanity word list into castmod rules. Used by the migrate-*.mjs examples.
// Tested in test/examples.test.ts.

// #region wordlist
/**
 * One phrase rule for your list, matched on both surfaces (so spaced-out and leet spellings match),
 * plus an allow rule for your whitelist, if any. Whole words by default, like most word filters.
 *   severity "block": a listed word is never OK (the closest match to isProfane / exists / check)
 *   severity "escalate": hand listed words to your AI tier or a moderator instead
 */
export function rulesFromWordList(words, { id = "wordlist", severity = "block", whitelist = [] } = {}) {
  // Entries with no letter or digit ("@$" in bad-words' list) fold to nothing and would make the rule invalid.
  const usable = (w) => /[\p{L}\p{N}]/u.test(w);
  const patterns = [...new Set(words.map((w) => String(w).trim()).filter(usable))];
  const rules = [];
  if (patterns.length) rules.push({ id, kind: "phrase", severity, forms: ["normalized", "compact"], patterns });
  const allowed = [...new Set(whitelist.map((w) => String(w).trim()).filter(usable))];
  if (allowed.length && patterns.length) rules.push({ id: `${id}.allow`, kind: "phrase", severity: "allow", patterns: allowed, overrides: [id] });
  return rules;
}
// #endregion
