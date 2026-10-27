import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Cast, defaultRules } from "../src/index.js";
import { GOLDEN_PATH, goldenInputs, goldenRun, type Golden } from "../tools/golden.js";
import { OPT_IN_RULES } from "../tools/evasion.js";

// The same answer on every runtime: the verdict, score, reasons, features and
// normalized surface of every golden input must match the frozen file, on whatever Node runs this.
// The browser bundle is checked by `node dist/tools/golden.js --browser` (docs/EVASION.md).
test(`golden verdicts match on Node ${process.versions.node}`, () => {
  const want = JSON.parse(readFileSync(GOLDEN_PATH, "utf8")) as Golden;
  const inputs = goldenInputs();
  assert.equal(inputs.length, want.rows.length, "the golden inputs changed: regenerate with node dist/tools/golden.js --write and review the diff");
  const got = goldenRun(Cast, defaultRules, OPT_IN_RULES, inputs);
  assert.deepEqual(got.fingerprints, want.fingerprints, "fingerprint differs: version, Unicode tables or rule config changed");
  let bad = 0;
  for (let i = 0; i < want.rows.length; i++) {
    if (JSON.stringify(got.rows[i]) !== JSON.stringify(want.rows[i])) {
      if (bad++ < 5) assert.deepEqual(got.rows[i], want.rows[i], `golden row ${i}`);
    }
  }
  assert.equal(bad, 0);
});
