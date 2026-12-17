// npm run check: everything a change needs before a push or a PR, run locally (there is no hosted CI).
//   npm run check            build + all tests + playground freshness + package contents + quick bench + 1-minute tiny soak
//   npm run check -- --fast  skip the bench and the soak
// Ends with a "Checks:" line to paste into the PR description.
import { spawnSync } from "node:child_process";

const fast = process.argv.includes("--fast");
const results = [];
let failed = false;

function run(label, cmd, { capture = false } = {}) {
  process.stdout.write(`\n== ${label}: ${cmd}\n`);
  const t0 = Date.now();
  const r = spawnSync(cmd, { shell: true, encoding: "utf8", stdio: capture ? ["inherit", "pipe", "pipe"] : "inherit", maxBuffer: 256 * 1024 * 1024 });
  if (capture) process.stdout.write((r.stdout ?? "").split("\n").slice(-12).join("\n") + "\n");
  const ok = r.status === 0;
  if (!ok) failed = true;
  return { ok, out: (r.stdout ?? "") + (r.stderr ?? ""), s: ((Date.now() - t0) / 1000).toFixed(0) };
}

// 1. Build and every test suite (unit, property, fuzz, examples, doc snippets, fresh adopter, API drift, claims lint).
const t = run("tests", "npm test", { capture: true });
const pass = /# pass (\d+)/.exec(t.out)?.[1], total = /# tests (\d+)/.exec(t.out)?.[1];
results.push(t.ok ? `npm test ${pass}/${total}` : `npm test FAILED (${pass ?? "?"}/${total ?? "?"})`);

// 2. The committed playground matches the current engine.
const p = run("playground", "npm run build:playground");
const diff = spawnSync("git", ["diff", "--quiet", "--", "playground/", "docs/index.html"]);
if (!p.ok || diff.status !== 0) { failed = true; results.push("playground STALE (commit the rebuilt playground/castmod-playground.html and docs/index.html)"); }
else results.push("playground up to date");

// 3. The package contains what users and tools need.
const pk = spawnSync("npm pack --dry-run --json", { shell: true, encoding: "utf8" });
let files = [];
try { files = JSON.parse(pk.stdout)[0].files.map((f) => f.path); } catch { /* reported below */ }
const need = ["LICENSE", "README.md", "SECURITY.md", "AGENTS.md", "llms.txt", "docs/llms-full.txt", "docs/config.schema.json", "dist/src/index.js", "dist/src/web.js"];
const missing = need.filter((f) => !files.includes(f));
if (missing.length || files.length === 0) { failed = true; results.push(`package MISSING ${missing.join(", ") || "(npm pack failed)"}`); }
else results.push(`package ${files.length} files`);

// 4. A quick benchmark and a 1-minute soak under a 64 MB heap.
if (!fast) {
  const b = run("bench", "npm run bench -- --quick --out bench-out");
  results.push(b.ok ? "bench --quick ok" : "bench FAILED");
  const s = run("soak", "node --expose-gc --max-old-space-size=64 dist/tools/soak.js --minutes 1 --preset tiny --out bench-out");
  results.push(s.ok ? "soak 1 min tiny ok" : "soak FAILED");
}

const line = `Checks: ${results.join("; ")} (npm run check${fast ? " -- --fast" : ""}, Node ${process.version}, ${process.platform}).`;
console.log(`\n${line}`);
process.exit(failed ? 1 : 0);
