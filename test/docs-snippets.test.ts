/**
 * Every code block in the developer docs is either run or checked (docs/STYLE.md section 4):
 *  - js / ts blocks run as standalone ES modules (TypeScript type-stripped by the compiler).
 *    A page may declare <!-- snippet-prelude: ... --> (reference pages only) that is prepended.
 *    `expr; // { verdict: "x" ... }` (same line or the next line) and `expr; // "value"` are asserted.
 *  - <!-- from: path#region --> blocks must equal that region of a tested file.
 *  - `ts signature` blocks are type declarations (names are checked by docs-api.test.ts).
 *  - json blocks must parse; config-shaped ones must pass the schema and the engine validator.
 *  - python blocks run if a Python interpreter is on PATH (otherwise reported as skipped).
 * Network: fetch is stubbed in every child process (OpenAI-shaped answers), so nothing leaves.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { Cast } from "../src/index.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(root, "dist/doc-snippets");
mkdirSync(out, { recursive: true });

export const DOCS = ["README.md", "AGENTS.md", "docs/GETTING_STARTED.md", "docs/INTEGRATIONS.md", "docs/FAQ.md", "docs/API.md", "docs/RATIONALE.md", "docs/LIMITATIONS.md", "docs/STYLE.md", "docs/TRANSPARENCY.md", "docs/AGE_TIERS.md", "docs/MIGRATING.md", "SECURITY.md", "examples/README.md"];

interface Block { doc: string; line: number; lang: string; info: string; code: string; from?: string }

export function blocksOf(doc: string): { blocks: Block[]; prelude: string } {
  const src = readFileSync(resolve(root, doc), "utf8");
  const prelude = /<!-- snippet-prelude: ([\s\S]*?) -->/.exec(src)?.[1] ?? "";
  const blocks: Block[] = [];
  const re = /^```(\w*)([^\n]*)\n([\s\S]*?)^```$/gm;
  for (let m; (m = re.exec(src)); ) {
    const before = src.slice(0, m.index).replace(/\s+$/, "");
    const from = /<!-- from: ([^ ]+) -->$/.exec(before)?.[1];
    blocks.push({ doc, line: src.slice(0, m.index).split("\n").length, lang: m[1], info: m[2].trim(), code: m[3], from });
  }
  return { blocks, prelude };
}

function region(spec: string): string {
  const [file, name] = spec.split("#");
  const src = readFileSync(resolve(root, file), "utf8");
  const m = new RegExp(`// #region ${name}\\n([\\s\\S]*?)\\n\\s*// #endregion`).exec(src);
  assert.ok(m, `region ${spec} not found`);
  return m[1];
}

/** Turns `expr; // { verdict: "x"` and `expr; // "v"` into assertions. */
function instrument(code: string): string {
  const lines = code.split("\n");
  const skip = /^\s*(const|let|var|import|export|if|for|while|return|await\s+\w+\s*=|\/\/|\}|\{)/;
  for (let i = 0; i < lines.length; i++) {
    const same = /^(\s*)(.+?);\s*\/\/\s*(?:(\{ verdict: "(\w+)".*)|("[^"]*")\s*)$/.exec(lines[i]);
    if (same && !skip.test(lines[i])) {
      const [, ind, expr, , verdict, literal] = same;
      lines[i] = verdict ? `${ind}__expectVerdict(${expr}, ${JSON.stringify(verdict)}, ${i + 1});` : `${ind}__expectEqual(${expr}, ${literal}, ${i + 1});`;
      continue;
    }
    const next = /^\s*\/\/ \{ verdict: "(\w+)"/.exec(lines[i + 1] ?? "");
    const stmt = /^(\s*)(.+?);\s*$/.exec(lines[i]);
    if (next && stmt && !skip.test(lines[i])) lines[i] = `${stmt[1]}__expectVerdict(${stmt[2]}, ${JSON.stringify(next[1])}, ${i + 1});`;
  }
  return lines.join("\n");
}

const HARNESS = `
globalThis.__expectVerdict = async (v, want, line) => {
  const r = await v;
  if (!r || r.verdict !== want) { console.error("line " + line + ": expected verdict " + want + ", got " + JSON.stringify(r)); process.exitCode = 1; }
};
globalThis.__expectEqual = async (v, want, line) => {
  const r = await v;
  if (r !== want) { console.error("line " + line + ": expected " + JSON.stringify(want) + ", got " + JSON.stringify(r)); process.exitCode = 1; }
};
// No network from docs: OpenAI-shaped moderation answers, flagged when the text contains "fakeinsult".
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes("/moderations")) {
    const { input } = JSON.parse(init.body);
    return Response.json({ results: input.map((t) => ({ flagged: /fakeinsult/.test(t), categories: { harassment: /fakeinsult/.test(t) } })) });
  }
  if (u.startsWith("http://127.0.0.1") || u.startsWith("http://localhost")) throw new TypeError("fetch failed (docs harness: no server)");
  throw new Error("docs harness: network call to " + u);
};
process.env.OPENAI_API_KEY ??= "docs-test-key";
`;
writeFileSync(resolve(out, "harness.mjs"), HARNESS);

const hasPython = (() => {
  for (const exe of ["python3", "python"]) {
    const r = spawnSync(exe, ["--version"], { encoding: "utf8" });
    if (r.status === 0 && /Python 3/.test(r.stdout + r.stderr)) return exe;
  }
  return null;
})();

for (const doc of DOCS) {
  test(`code blocks in ${doc} run or match their source`, () => {
    if (!existsSync(resolve(root, doc))) assert.fail(`${doc} is missing`);
    const { blocks, prelude } = blocksOf(doc);
    const failures: string[] = [];
    blocks.forEach((b, n) => {
      const where = `${doc}:${b.line}`;
      if (/(^|\s)(file|cwd)=/.test(b.info)) return; // tutorial steps: run by test/fresh-adopter.test.ts
      if (b.from) {
        if (b.code.trimEnd() !== region(b.from).trimEnd()) failures.push(`${where} differs from ${b.from}`);
        return;
      }
      if ((b.lang === "ts" || b.lang === "js") && b.info !== "signature") {
        const js = ts.transpileModule(prelude + "\n" + instrument(b.code), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
        const file = resolve(out, `${doc.replace(/[\\/.]/g, "_")}_${n}.mjs`);
        writeFileSync(file, js);
        const r = spawnSync(process.execPath, ["--import", "./harness.mjs", file], { cwd: out, encoding: "utf8", timeout: 20_000 });
        if (r.status !== 0) failures.push(`${where} (${b.lang}) exit ${r.status}: ${(r.stderr || r.stdout).trim().split("\n").slice(0, 4).join(" | ")}`);
        return;
      }
      if (b.lang === "json") {
        let v: unknown;
        try { v = JSON.parse(b.code); } catch (e) { failures.push(`${where} invalid JSON: ${(e as Error).message}`); return; }
        if (v && typeof v === "object" && "rules" in v) {
          try { new Cast(v as never); } catch (e) { failures.push(`${where} config rejected: ${(e as Error).message}`); }
        }
        return;
      }
      if (b.lang === "python" && hasPython) {
        const r = spawnSync(hasPython, ["-c", b.code], { encoding: "utf8", timeout: 20_000 });
        if (r.status !== 0) failures.push(`${where} (python) exit ${r.status}: ${r.stderr.trim().split("\n").slice(-2).join(" | ")}`);
      }
    });
    assert.deepEqual(failures, []);
  });
}

test("docs snippet coverage: every js/ts block is run, excerpted or a declared signature", () => {
  let run = 0, excerpt = 0, sig = 0, json = 0, py = 0, shell = 0, other = 0;
  for (const doc of DOCS) {
    if (!existsSync(resolve(root, doc))) continue;
    for (const b of blocksOf(doc).blocks) {
      if (/(^|\s)(file|cwd)=/.test(b.info)) run++;
      else if (b.from) excerpt++;
      else if (b.lang === "ts" || b.lang === "js") b.info === "signature" ? sig++ : run++;
      else if (b.lang === "json") json++;
      else if (b.lang === "python") py++;
      else if (b.lang === "bash") shell++;
      else other++;
    }
  }
  const summary = { run, excerpt, signature: sig, json, python: hasPython ? py : `${py} (skipped: no python)`, bash: shell, diagrams: other };
  writeFileSync(resolve(out, "coverage.json"), JSON.stringify(summary, null, 2));
  assert.ok(run + excerpt > 20, JSON.stringify(summary));

});
