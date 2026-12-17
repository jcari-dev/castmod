/**
 * The "five-minute" claim, measured: follow docs/GETTING_STARTED.md literally, from an empty folder.
 * Every ```bash cwd=...``` block is run, every ```js|json file=...``` block is written, and the
 * output of each `node` command must equal the ```text output``` block that follows it.
 *
 * Two commands are not re-run here, because `npm test` has just run them in this checkout:
 * `npm ci` (it would also replace the shared node_modules) and `npm run build`. `npm install` gets
 * --offline --no-audit --no-fund so the test never touches the network (the package has no deps).
 * Timing and step counts go to dist/fresh-adopter.json.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

interface Step { kind: "cmd" | "file" | "output"; cwd?: string; text: string; file?: string }

function stepsOf(doc: string): Step[] {
  const src = readFileSync(resolve(root, doc), "utf8");
  const steps: Step[] = [];
  for (const m of src.matchAll(/^```(\w+)([^\n]*)\n([\s\S]*?)^```$/gm)) {
    const [, lang, info, code] = m;
    const cwd = /cwd=(\S+)/.exec(info)?.[1];
    const file = /file=(\S+)/.exec(info)?.[1];
    if (lang === "bash" && cwd) steps.push({ kind: "cmd", cwd, text: code.trim() });
    else if (file) steps.push({ kind: "file", file, text: code });
    else if (lang === "text" && info.trim() === "output") steps.push({ kind: "output", text: code });
  }
  return steps;
}

test("a fresh adopter can follow GETTING_STARTED.md literally and gets the documented output", () => {
  const steps = stepsOf("docs/GETTING_STARTED.md");
  assert.ok(steps.filter((s) => s.kind === "cmd").length >= 6, "tutorial lost its commands");
  const base = mkdtempSync(join(tmpdir(), "cast-fresh-"));
  symlinkSync(root, join(base, "castmod"), "junction");
  const tgz = join(root, "castmod-0.1.1.tgz");
  const report = { commands: 0, files: 0, runs: 0, skipped: [] as string[], ms: 0, outputs: [] as string[] };
  const t0 = performance.now();
  try {
    let lastOut: string | null = null;
    for (const s of steps) {
      if (s.kind === "file") {
        mkdirSync(join(base, "my-bot"), { recursive: true });
        writeFileSync(join(base, "my-bot", s.file!), s.text);
        report.files++;
        continue;
      }
      if (s.kind === "output") {
        assert.notEqual(lastOut, null, "an output block with no command before it");
        const tidy = (t: string) => t.replace(/\r\n/g, "\n").split("\n").map((l) => l.trimEnd()).join("\n").trimEnd();
        assert.equal(tidy(lastOut!), tidy(s.text), "program output differs from the tutorial");
        report.outputs.push(s.text.trim().split("\n")[0]);
        lastOut = null;
        continue;
      }
      const cwd = join(base, s.cwd!);
      mkdirSync(cwd, { recursive: true });
      if (s.text === "npm ci" || s.text === "npm run build") {
        report.skipped.push(s.text);
        continue;
      }
      let r;
      if (s.text.startsWith("node ")) {
        r = spawnSync(process.execPath, s.text.slice(5).split(" "), { cwd, encoding: "utf8", timeout: 30_000, env: { ...process.env, DISCORD_TOKEN: "", OPENAI_API_KEY: "" } });
        report.runs++;
        lastOut = r.stdout;
      } else {
        const cmd = s.text.startsWith("npm install") ? `${s.text} --offline --no-audit --no-fund` : s.text;
        r = spawnSync(cmd, { cwd, encoding: "utf8", shell: true, timeout: 120_000 });
        report.commands++;
      }
      assert.equal(r.status, 0, `"${s.text}" failed in ${s.cwd}: ${r.stderr || r.stdout}`);
    }
    report.ms = Math.round(performance.now() - t0);
    assert.ok(report.runs >= 4, "tutorial lost its runs");
  } finally {
    if (existsSync(tgz)) rmSync(tgz);
    rmSync(join(base, "castmod"), { recursive: false, force: true }); // the junction only
    rmSync(base, { recursive: true, force: true });
  }
  mkdirSync(resolve(root, "dist"), { recursive: true });
  writeFileSync(resolve(root, "dist/fresh-adopter.json"), JSON.stringify({ ...report, node: process.version, platform: process.platform, date: new Date().toISOString() }, null, 2));
  console.log(`fresh adopter: ${report.commands} commands, ${report.files} files, ${report.runs} runs in ${(report.ms / 1000).toFixed(1)} s (skipped: ${report.skipped.join(", ")})`);
});
