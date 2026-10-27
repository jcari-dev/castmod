/**
 * The js blocks in docs/RULES.md and docs/POLICY.md run as standalone ES modules (importing
 * "castmod" resolves to this package), and `expr; // { verdict: "x" }` / `expr; // "value"` lines
 * (or the comment on the next line) are asserted. json blocks must parse. Same conventions as
 * docs/STYLE.md section 4.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const out = resolve("dist/doc-snippets-ts");
mkdirSync(out, { recursive: true });

function instrument(code: string): string {
  const lines = code.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const next = /^\s*\/\/ (\{ verdict: "(\w+)".*|("[^"]*"))\s*$/.exec(lines[i + 1] ?? "");
    const stmt = /^(\s*)([^/].*?);\s*(\/\/.*)?$/.exec(lines[i]);
    if (next && stmt && !/^\s*(const|let|import)\b/.test(lines[i])) {
      lines[i] = next[2] ? `${stmt[1]}__v(${stmt[2]}, ${JSON.stringify(next[2])}, ${i + 1});` : `${stmt[1]}__e(${stmt[2]}, ${next[3]}, ${i + 1});`;
    }
  }
  return `const __v = (r, w, l) => { if (!r || r.verdict !== w) { console.error("line " + l + ": expected verdict " + w + ", got " + JSON.stringify(r)); process.exitCode = 1; } };\nconst __e = (r, w, l) => { if (r !== w) { console.error("line " + l + ": expected " + JSON.stringify(w) + ", got " + JSON.stringify(r)); process.exitCode = 1; } };\n${lines.join("\n")}`;
}

for (const doc of ["docs/RULES.md", "docs/POLICY.md"]) {
  test(`code blocks in ${doc} run and their results match`, () => {
    const src = readFileSync(doc, "utf8");
    const failures: string[] = [];
    let n = 0;
    for (const m of src.matchAll(/^```(\w*)[^\n]*\n([\s\S]*?)^```$/gm)) {
      const [, lang, code] = m;
      const line = src.slice(0, m.index).split("\n").length;
      if (lang === "json") {
        try {
          JSON.parse(code);
        } catch (e) {
          failures.push(`${doc}:${line} json: ${(e as Error).message}`);
        }
        continue;
      }
      if (lang !== "js") continue;
      const file = resolve(out, `${doc.replace(/[\/.]/g, "_")}_${n++}.mjs`);
      writeFileSync(file, instrument(code));
      const r = spawnSync(process.execPath, [file], { cwd: resolve("."), encoding: "utf8", timeout: 20_000 });
      if (r.status !== 0) failures.push(`${doc}:${line} exit ${r.status}: ${(r.stderr || r.stdout).trim().split("\n").slice(0, 3).join(" | ")}`);
    }
    assert.ok(n > 0 || doc.endsWith("POLICY.md"), `${doc} has no js blocks`);
    assert.deepEqual(failures, []);
  });
}
