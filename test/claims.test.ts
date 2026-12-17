/**
 * Claims lint (docs/STYLE.md section 6): castmod is a helper, one layer, with no guarantees. Fails when a
 * banned word is used as a claim in README, AGENTS, llms.txt, SECURITY, the docs hub or any docs/*.md.
 * Allowed: the word inside `code` or "quotes" (citing what not to say), or in a sentence that negates
 * it ("no library can be compliant", "makes no guarantees"), or rating names in "modelled on" phrasing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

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

// Engineering properties (determinism, replay, linear time) are facts about the code, not safety claims.
const TECHNICAL = /determinis|replay|linear|ordering|fingerprint/i;

function docsToCheck(): string[] {
  const files = ["README.md", "AGENTS.md", "llms.txt", "SECURITY.md", "CONTRIBUTING.md", "CODE_OF_CONDUCT.md", "CHANGELOG.md", "examples/README.md", "docs/index.html", ".github/PULL_REQUEST_TEMPLATE.md"];
  for (const f of readdirSync(resolve(root, ".github/ISSUE_TEMPLATE"))) files.push(`.github/ISSUE_TEMPLATE/${f}`);
  for (const f of readdirSync(resolve(root, "docs"))) if (f.endsWith(".md")) files.push(`docs/${f}`);
  return files.filter((f) => existsSync(resolve(root, f)));
}

export function claimViolations(text: string): string[] {
  const out: string[] = [];
  const prose = text
    .replace(/```[\s\S]*?```/g, " ")          // code blocks
    .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ")                  // html tags
    .replace(/`[^`\n]*`/g, " ")                // inline code
    .replace(/"[^"\n]*"|“[^”\n]*”/g, " ")     // quoted phrases
    .replace(/\]\([^)]*\)/g, "]");             // link targets
  for (const sentence of prose.split(/(?<=[.!?;:])\s+|\n+|\|/)) {
    for (const [name, re] of BANNED) {
      if (!re.test(sentence)) continue;
      if (NEGATION.test(sentence) || /\?\s*\]?\s*$/.test(sentence.trim())) continue; // negated, or a question
      if (name === "guarantee" && TECHNICAL.test(sentence)) continue;
      if (name === "rating mark as branding" && RATING_OK.test(sentence)) continue;
      out.push(`${name}: ${sentence.trim().slice(0, 140)}`);
    }
  }
  return out;
}

test("the claims lint catches claims and allows negations and quotes", () => {
  assert.equal(claimViolations("castmod is COPPA compliant.").length, 1);
  assert.equal(claimViolations("castmod keeps your chat safe.").length, 1);
  assert.equal(claimViolations("It guarantees zero abuse.").length, 1);
  assert.equal(claimViolations("PG-13 approved chat.").length, 1);
  assert.equal(claimViolations("No library can be compliant.").length, 0);
  assert.equal(claimViolations('Never say "safe for kids".').length, 0);
  assert.equal(claimViolations("It makes no guarantees.").length, 0);
  assert.equal(claimViolations("Language levels modelled on MPA PG-13 guidance.").length, 0);
  assert.equal(claimViolations("Is castmod PG-13 or COPPA compliant?").length, 0);
  assert.equal(claimViolations("a fail-safe batch client and type-safe options").length, 0);
});

/** Every published text file: docs, root files, .github, examples, playground source, src, tools, bench. Not test/ (it holds these patterns). */
function publishedFiles(): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    const abs = resolve(root, rel);
    if (!existsSync(abs)) return;
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const p = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(p);
      else if (/\.(md|txt|html|ya?ml|json|mjs|ts|log|jsonl)$/.test(e.name) && e.name !== "castmod-playground.html") out.push(p);
    }
  };
  for (const f of readdirSync(root)) if (/\.(md|txt)$/.test(f) || f === "LICENSE") out.push(f);
  for (const d of ["docs", ".github", "examples", "playground", "site", "src", "tools", "bench"]) walk(d);
  return out;
}

test("no em dashes or writing-tool mentions in any published file", () => {
  const found: string[] = [];
  const ai = /\b(?:Claude|Anthropic|ChatGPT)\b|\bAI-generated\b|\bas an AI\b/i;
  for (const f of publishedFiles()) {
    readFileSync(resolve(root, f), "utf8").split("\n").forEach((line, i) => {
      if (line.includes("—")) found.push(`${f}:${i + 1}: em dash`);
      if (ai.test(line)) found.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`);
    });
  }
  assert.ok(publishedFiles().length > 50, "file walk found too little");
  assert.deepEqual(found, []);
});

test("the product is called castmod everywhere people read it (docs/STYLE.md section 5)", () => {
  // CAST_TOKEN and CAST_PRIVATE_LISTS still work and may be named; `cast` alone is the usual variable.
  const old = /\bCAST\b|\bnpx cast\b|(?<![\w.$/-])cast (?:serve|explain|stdin|is|checks|can't)\b/;
  const found: string[] = [];
  for (const f of publishedFiles()) {
    if (f === "CHANGELOG.md" || f.startsWith("docs/measurements/")) continue;
    readFileSync(resolve(root, f), "utf8").split("\n").forEach((line, i) => { if (old.test(line)) found.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`); });
  }
  assert.deepEqual(found, []);
});

test("no banned claim words in the docs (docs/STYLE.md section 6)", () => {
  const found: string[] = [];
  for (const f of docsToCheck()) for (const v of claimViolations(readFileSync(resolve(root, f), "utf8"))) found.push(`${f}: ${v}`);
  assert.deepEqual(found, []);
});
