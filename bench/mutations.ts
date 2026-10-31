/**
 * Mutation check for the fast paths: each one is broken on purpose in a copy of dist/, and
 * test/perf-fastpath must then fail. A skip whose breakage no test notices is not covered.
 *
 *   npm run build && node dist/bench/mutations.js
 *
 * Every patch must match exactly once (as in bench/ablate.ts), so a stale pattern stops the run
 * instead of silently testing nothing. Exit 1 if any mutation survives.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MUTATIONS: { name: string; file: string; from: string; to: string }[] = [
  { name: "ASCII skip: leetspeak symbols not counted", file: "src/normalize.js", from: "if ((lo | cp) !== 0)\n                        asciiUnits++;", to: "if (lo !== 0)\n                        asciiUnits++;" },
  { name: "ASCII skip: display pass overwrites the count", file: "src/normalize.js", from: "this.asciiUnits += asciiUnits;", to: "this.asciiUnits = this.asciiUnits;" },
  { name: "ASCII skip: alphabet not checked", file: "src/engine.js", from: "(nz.asciiUnits !== 0 || !c.normAc.asciiOnly)", to: "(nz.asciiUnits !== 0)" },
  { name: "shape skip: length clause dropped", file: "src/engine.js", from: "text.length > c.minShapeLength ||", to: "" },
  { name: "shape skip: run clause dropped", file: "src/engine.js", from: "nz.maxRun > c.minShapeRun ||", to: "" },
  { name: "shape skip: caps clause dropped", file: "src/engine.js", from: "(nz.letters >= 12 && nz.upper / nz.letters > c.minShapeCaps) ||", to: "" },
  { name: "probe routing: probe trusted alone", file: "src/normalize.js", from: "if (ascii && len > probe) {", to: "if (false) {" },
  { name: "script buckets not cleared", file: "src/normalize.js", from: "counts[b] = 0;", to: "" },
  { name: "bidi runs: reversed runs not flipped", file: "src/normalize.js", from: "flip[order[x]] ^= 1;", to: "" },
];

let survived = 0;
for (const m of MUTATIONS) {
  const dir = mkdtempSync(join(tmpdir(), "cast-mut-"));
  try {
    cpSync(dist, dir, { recursive: true });
    const p = join(dir, m.file);
    const src = readFileSync(p, "utf8");
    const at = src.indexOf(m.from);
    if (at < 0 || src.indexOf(m.from, at + 1) >= 0) throw new Error(`mutation "${m.name}": pattern must occur exactly once in ${m.file}`);
    writeFileSync(p, src.slice(0, at) + m.to + src.slice(at + m.from.length));
    const r = spawnSync(process.execPath, ["--test", join(dir, "test/perf-fastpath.test.js")], { encoding: "utf8" });
    const failed = (r.stdout.match(/^not ok \d+ - .*$/gm) ?? []).map((l) => l.replace(/^not ok \d+ - /, ""));
    if (failed.length === 0) survived++;
    console.log(`${failed.length ? "caught  " : "SURVIVED"} ${m.name}${failed.length ? `  (${failed.join("; ")})` : ""}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log(`${MUTATIONS.length - survived}/${MUTATIONS.length} mutations caught`);
process.exit(survived ? 1 : 0);
