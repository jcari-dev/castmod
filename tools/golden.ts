/**
 * Golden verdicts: the same answer on every runtime. A fixed set of inputs
 * (every evasion-catalogue text plus seeded random Unicode) with the verdict, score, reasons,
 * feature bits and normalized surface castmod gives for each, under the default rules and the
 * opt-in rules. test/golden.test.ts replays it on whatever Node runs the tests; the browser page
 * replays it on the browser bundle.
 *
 *   node dist/tools/golden.js --write     regenerate test/golden/verdicts.json (review the diff!)
 *   node dist/tools/golden.js --browser   build dist/golden-browser.html (open it in any browser)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { Rule } from "../src/types.js";
import { EVASIONS, OPT_IN_RULES } from "./evasion.js";
import { Rng } from "./rng.js";

export interface GoldenRow {
  text: string;
  optIn: boolean;
  verdict: string;
  score: number;
  reasons: string[];
  features: number;
  normalized: string;
}
export interface Golden {
  /** Engine fingerprints (version + Unicode table digest + config) for the two rule sets. */
  fingerprints: { default: string; optIn: string };
  rows: GoldenRow[];
}

const POOLS: [number, number][] = [
  [0x20, 0x7e], [0x00, 0x1f], [0x300, 0x36f], [0x400, 0x4ff], [0x370, 0x3ff], [0x530, 0x58f], [0x5d0, 0x5ea], [0x250, 0x2af],
  [0x13a0, 0x13ff], [0xa4d0, 0xa4ff], [0x200b, 0x200f], [0x202a, 0x202e], [0x2066, 0x2069], [0x2500, 0x25ff], [0x2800, 0x28ff],
  [0x3040, 0x30ff], [0x4e00, 0x4fff], [0xac00, 0xac40], [0xff00, 0xffef], [0xfb00, 0xfdff], [0xd800, 0xdfff],
  [0x1d400, 0x1d7ff], [0x1f100, 0x1f1ff], [0x1f300, 0x1faff], [0xe0000, 0xe007f], [0xe0100, 0xe01ef],
];
const WORDS = ["placeholderbadword", "fakeslurone", "free followers", "send btc", "https://spam-domain.example", "youtube.com", "gg", "LUL", "hello"];

/** The inputs: catalogue texts first, then 2,000 seeded random strings (same on every runtime). */
export function goldenInputs(): { text: string; optIn: boolean }[] {
  const out = EVASIONS.map((e) => ({ text: e.text, optIn: e.optIn === true }));
  const r = new Rng(2026);
  for (let i = 0; i < 2000; i++) {
    let s = "";
    for (let k = r.int(40); k > 0; k--) {
      if (r.chance(0.1)) s += r.pick(WORDS);
      else {
        const [lo, hi] = r.pick(POOLS);
        s += String.fromCodePoint(lo + r.int(hi - lo + 1));
      }
    }
    out.push({ text: s, optIn: i % 4 === 0 });
  }
  return out;
}

/** Runs the inputs through a Cast class (the Node build or the browser bundle's). */
export function goldenRun(CastClass: typeof Cast, def: Rule[], opt: Rule[], inputs: { text: string; optIn: boolean }[]): Golden {
  const mk = (rules: Rule[]) => new CastClass({ rules, rate: false, repeat: false, cacheSize: 0 });
  const a = mk(def);
  const b = mk(opt);
  const rows = inputs.map(({ text, optIn }) => {
    const c = optIn ? b : a;
    const r = c.check({ text });
    return { text, optIn, verdict: r.verdict, score: r.score, reasons: r.reasons, features: r.features, normalized: c.surface(text) };
  });
  return { fingerprints: { default: a.fingerprint, optIn: b.fingerprint }, rows };
}

/** JSON with every non-ASCII code unit escaped, so the file has no raw bidi or invisible characters. */
export function asciiJson(v: unknown): string {
  return JSON.stringify(v, null, 1).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

export const GOLDEN_PATH = "test/golden/verdicts.json";

if (process.argv[1]?.endsWith("golden.js")) {
  if (process.argv.includes("--write")) {
    const g = goldenRun(Cast, defaultRules, OPT_IN_RULES, goldenInputs());
    mkdirSync("test/golden", { recursive: true });
    writeFileSync(GOLDEN_PATH, asciiJson(g) + "\n");
    console.log(`wrote ${GOLDEN_PATH}: ${g.rows.length} rows (Node ${process.versions.node}, Unicode ${process.versions.unicode})`);
  }
  if (process.argv.includes("--browser")) {
    // The same AMD bundle the playground ships (tools/build-playground.ts), plus a checker page.
    execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "src/browser.ts", "--module", "amd", "--outFile", "dist/browser/cast.amd.js", "--target", "ES2022", "--moduleResolution", "node10", "--skipLibCheck", "--lib", "ES2022,DOM"], { stdio: "inherit" });
    const bundle = readFileSync("dist/browser/cast.amd.js", "utf8").replace(/<\/script/gi, "<\\/script");
    const golden = readFileSync(GOLDEN_PATH, "utf8");
    const page = `<!doctype html><meta charset="utf-8"><title>golden: running</title><pre id="out">running</pre>
<script>
const __defs = {};
function define(id, deps, f) { __defs[id] = { deps, f, exports: null }; }
function __req(id) { const d = __defs[id]; if (d.exports) return d.exports; const exports = (d.exports = {}); d.f(...d.deps.map((x) => (x === "require" ? __req : x === "exports" ? exports : __req(x)))); return exports; }
${bundle}
const { Cast, defaultRules } = __req("src/browser");
const golden = ${golden};
const opt = defaultRules.map((r) => (r.id === "abuse.placeholder_hard" ? { ...r, embedded: "escalate", reversed: "escalate" } : r));
const mk = (rules) => new Cast({ rules, rate: false, repeat: false, cacheSize: 0 });
const a = mk(defaultRules), b = mk(opt);
const bad = [];
for (const g of golden.rows) {
  const c = g.optIn ? b : a;
  const r = c.check({ text: g.text });
  const got = JSON.stringify([r.verdict, r.score, r.reasons, r.features, c.surface(g.text)]);
  const want = JSON.stringify([g.verdict, g.score, g.reasons, g.features, g.normalized]);
  if (got !== want) bad.push({ text: g.text, got, want });
}
const fp = a.fingerprint === golden.fingerprints.default && b.fingerprint === golden.fingerprints.optIn;
const pass = bad.length === 0 && fp;
document.title = "golden: " + (pass ? "PASS" : "FAIL") + " " + (golden.rows.length - bad.length) + "/" + golden.rows.length;
document.getElementById("out").textContent = JSON.stringify({ pass, rows: golden.rows.length, mismatches: bad.length, fingerprintsMatch: fp, userAgent: navigator.userAgent, first: bad.slice(0, 5) }, null, 1);
</script>`;
    writeFileSync("dist/golden-browser.html", page);
    console.log(`wrote dist/golden-browser.html (${(page.length / 1024).toFixed(0)} KB)`);
  }
}
