// Every number in docs/EVASION.md, from one command:
//   node tools/evidence/run-all.mjs [--data <dir with nonflag.jsonl / flagged.jsonl>] [--long]
// The replay data is the public-domain Sensai YouTube chat set (ODC-PDDL); without it the
// replay and real-chat rows are skipped.
// Writes docs/measurements/: npm-test.txt, evasion-matrix.md, eval-default/, eval-optin/,
// replay.json (needs the Sensai files), ablation.json, fuzz.txt (1e6 inputs; 1e8 with --long),
// and builds dist/golden-browser.html (open it in a browser: the title says PASS or FAIL).
// The before/after cost table also needs a build of the previous commit; see docs/EVASION.md.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

const data = process.argv.includes("--data") ? process.argv[process.argv.indexOf("--data") + 1] : process.env.CAST_REPLAY_DIR ?? "data/sensai";
const long = process.argv.includes("--long");
const M = "docs/measurements";
mkdirSync(M, { recursive: true });
const node = (args, opts = {}) => execFileSync(process.execPath, args, { encoding: "utf8", maxBuffer: 1 << 28, ...opts });
const step = (name, f) => {
  const t0 = Date.now();
  process.stderr.write(`${name}... `);
  f();
  process.stderr.write(`${((Date.now() - t0) / 1000).toFixed(0)} s\n`);
};

step("build", () => node(["node_modules/typescript/bin/tsc", "-p", "tsconfig.json"]));
step("tests", () => {
  let out;
  try {
    out = node(["--expose-gc", "--test", "--test-reporter=spec", ...["dist/test"].map((d) => `${d}/*.test.js`)], { shell: false });
  } catch (e) {
    out = e.stdout + e.stderr;
    writeFileSync(`${M}/npm-test.txt`, out);
    throw new Error("tests failed: see docs/measurements/npm-test.txt");
  }
  writeFileSync(`${M}/npm-test.txt`, out);
});
step("evasion matrix", () => writeFileSync(`${M}/evasion-matrix.md`, node(["dist/tools/evasion.js"])));
step("eval (default rules)", () => node(["dist/tools/eval.js", "--out", `${M}/eval-default`]));
step("eval (opt-in rules)", () => {
  node(["-e", `import("./dist/tools/evasion.js").then((m) => require("fs").writeFileSync("${M}/optin-config.json", JSON.stringify({ rules: m.OPT_IN_RULES }, null, 1)))`]);
  node(["dist/tools/eval.js", "--config", `${M}/optin-config.json`, "--out", `${M}/eval-optin`]);
});
step("real-chat replay", () => writeFileSync(`${M}/replay.json`, node(["tools/evidence/replay.mjs", data])));
step("ablations", () => writeFileSync(`${M}/ablation.json`, node(["tools/evidence/ablate.mjs", "--data", data])));
step(`fuzz (${long ? "1e8" : "1e6"} inputs)`, () => writeFileSync(`${M}/fuzz.txt`, node(["dist/tools/fuzz-long.js", "--n", long ? "100000000" : "1000000", "--workers", "8"])));
step("golden browser page", () => node(["dist/tools/golden.js", "--browser"]));
process.stderr.write(`done: ${M}/ and dist/golden-browser.html\n`);
