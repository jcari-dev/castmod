/**
 * The claims lint from docs/STYLE.md section 6 (test/claims.test.ts applies it to every doc), applied
 * here to docs/RULES.md, docs/POLICY.md and the preset descriptions. castmod is a helper: no claims of
 * being compliant, certified, guaranteed or safe; rating marks only as "modelled on" guidance.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const BANNED: [string, RegExp][] = [
  ["compliant", /\bcompliant\b/i],
  ["certified", /\bcertif(?:ied|ies|y|ication)\b/i],
  ["guarantee", /\bguarantee[sd]?\b/i],
  ["safe for kids", /\b(?:safe for (?:kids|children|minors)|kid-?safe|child-?safe)\b/i],
  ["safe (as a claim)", /\b(?:is|are|keeps?|makes?|stays?|be|totally|completely|100%)\s+(?:\w+\s+){0,2}safe\b(?!-)/i],
  ["catches everything", /\bcatch(?:es)? (?:everything|all abuse|all harmful)\b/i],
  ["replaces moderators", /\breplac(?:es?|ing) (?:human )?moderat(?:ors|ion)\b/i],
  ["rating mark as branding", /\b(?:PG-13|ESRB|PEGI|kidSAFE)\b/],
];
const NEGATION = /\b(?:no|not|never|nor|without|neither|cannot|can't|don't|doesn't|isn't|aren't|won't|wouldn't|mustn't|must not|avoid)\b|n't\b/i;
const RATING_OK = /\b(?:modell?ed on|guidance|language|rating bod|endorse|ratings? (?:rate|don't|explicitly)|mark)/i;
const TECHNICAL = /determinis|replay|linear|ordering|fingerprint/i;

function violations(text: string): string[] {
  const out: string[] = [];
  const prose = text.replace(/```[\s\S]*?```/g, " ").replace(/<[^>]+>/g, " ").replace(/`[^`\n]*`/g, " ").replace(/"[^"\n]*"|“[^”\n]*”/g, " ").replace(/\]\([^)]*\)/g, "]");
  for (const sentence of prose.split(/(?<=[.!?;:])\s+|\n+|\|/)) {
    for (const [name, re] of BANNED) {
      if (!re.test(sentence)) continue;
      if (NEGATION.test(sentence) || /\?\s*\]?\s*$/.test(sentence.trim())) continue;
      if (name === "guarantee" && TECHNICAL.test(sentence)) continue;
      if (name === "rating mark as branding" && RATING_OK.test(sentence)) continue;
      out.push(`${name}: ${sentence.trim().slice(0, 140)}`);
    }
  }
  return out;
}

for (const doc of ["docs/RULES.md", "docs/POLICY.md"]) {
  test(`${doc} makes no claims a helper can't make (STYLE.md section 6)`, () => {
    assert.deepEqual(violations(readFileSync(doc, "utf8")), []);
  });
}

test("preset descriptions say help / support and list what to combine with", async () => {
  const { ageTiers } = await import("../src/index.js");
  for (const [name, t] of Object.entries(ageTiers)) {
    assert.match(t.modelledOn, /\b(Helps|Supports|helps|supports)\b/, name);
    assert.ok(t.combineWith.length >= 3 && t.combineWith.some((c) => /AI moderator/.test(c)) && t.combineWith.some((c) => /human/.test(c)), name);
    assert.deepEqual(violations(t.modelledOn), [], name);
  }
});
