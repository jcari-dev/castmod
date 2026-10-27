/**
 * LLM-facing files:
 *  - llms.txt follows the llmstxt.org structure: one H1 first, then a blockquote summary, then
 *    non-heading detail, then H2 sections whose items are "- [name](url)" (optionally ": notes").
 *  - docs/llms-full.txt is exactly what tools/build-llms-full.mjs generates (never stale).
 *  - AGENTS.md exists and covers each verdict.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

test("llms.txt follows the llmstxt.org structure", () => {
  const lines = read("llms.txt").replace(/\r\n/g, "\n").split("\n");
  assert.match(lines[0], /^# \S/, "first line must be the H1 project name");
  const firstContent = lines.slice(1).find((l) => l.trim() !== "");
  assert.match(firstContent!, /^> \S/, "an H1 must be followed by a blockquote summary");
  assert.equal(lines.filter((l) => /^# /.test(l)).length, 1, "exactly one H1");
  assert.ok(!lines.some((l) => /^#{3,} /.test(l)), "only H1 and H2 headings");
  let inSection = false;
  for (const l of lines) {
    if (/^## /.test(l)) { inSection = true; continue; }
    if (inSection && l.trim() !== "") assert.match(l, /^- \[[^\]]+\]\([^)]+\)(: .+)?$/, `file-list item: ${l}`);
  }
  assert.ok(lines.includes("## Optional"), 'has the conventional "## Optional" section');
});

test("docs/llms-full.txt is up to date (node tools/build-llms-full.mjs)", async () => {
  const cwd = process.cwd();
  process.chdir(root);
  try {
    const { build } = await import(pathToFileURL(resolve(root, "tools/build-llms-full.mjs")).href);
    assert.equal(read("docs/llms-full.txt").replace(/\r\n/g, "\n"), build(), "stale: run node tools/build-llms-full.mjs");
  } finally {
    process.chdir(cwd);
  }
});

test("AGENTS.md covers every verdict and the canonical calls", () => {
  const a = read("AGENTS.md");
  for (const s of ["`allow`", "`block`", "`escalate`", "new Cast()", "cast.check(", "Tier0", "timestamp", "ConfigError"]) assert.ok(a.includes(s), `AGENTS.md lacks ${s}`);
});
