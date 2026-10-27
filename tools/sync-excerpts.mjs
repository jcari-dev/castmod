// Refreshes every <!-- from: file#region --> code block in the docs from the tested source file.
//   node tools/sync-excerpts.mjs        rewrite the docs
//   node tools/sync-excerpts.mjs --check exit 1 if any excerpt is stale (test/docs-snippets.test.ts checks this too)
import { readFileSync, writeFileSync } from "node:fs";

const DOCS = ["README.md", "AGENTS.md", "docs/GETTING_STARTED.md", "docs/INTEGRATIONS.md", "docs/FAQ.md", "docs/API.md", "docs/RATIONALE.md", "docs/LIMITATIONS.md", "docs/MIGRATING.md"];
const check = process.argv.includes("--check");
let stale = 0;

function region(spec) {
  const [file, name] = spec.split("#");
  const m = new RegExp(`// #region ${name}\\n([\\s\\S]*?)\\n\\s*// #endregion`).exec(readFileSync(file, "utf8"));
  if (!m) throw new Error(`region ${spec} not found`);
  return m[1];
}

for (const doc of DOCS) {
  let src;
  try { src = readFileSync(doc, "utf8"); } catch { continue; }
  const next = src.replace(/(<!-- from: ([^ ]+) -->\n```(\w+)[^\n]*\n)([\s\S]*?)(^```$)/gm, (_, head, spec, _lang, _body, fence) => `${head}${region(spec)}\n${fence}`);
  if (next !== src) {
    stale++;
    if (!check) writeFileSync(doc, next);
    console.log(`${check ? "stale" : "updated"}: ${doc}`);
  }
}
if (check && stale) process.exit(1);
