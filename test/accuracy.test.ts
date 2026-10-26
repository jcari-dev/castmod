import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultRules } from "../src/index.js";
import { runAccuracy } from "../tools/eval.js";

// Quality gates. If a change drops below these, the test fails and the report says why.
// Run `npm run eval` for the full report with examples.
test("accuracy gates on the synthetic corpus", () => {
  const r = runAccuracy({ rules: defaultRules }, 1337, 0.5);
  const cat = (c: string) => r.categories[c];
  const rate = (c: string) => cat(c).exact / cat(c).n;

  assert.equal(r.blockPrecision, 1, "a clean message was blocked");
  assert.ok(rate("clean") >= 0.999, `clean exact ${rate("clean")}`);
  for (const tag of ["substring", "linklike", "shape", "leetish"]) {
    const b = cat("trap").tags[tag];
    assert.equal(b.flagged, 0, `trap/${tag} flagged ${b.flagged}`);
  }
  assert.ok(rate("abuse") >= 0.99, `abuse ${rate("abuse")}`);
  assert.ok(rate("spam") >= 0.98, `spam ${rate("spam")}`);
  assert.ok(rate("link") >= 0.99, `link ${rate("link")}`);

  // Tier-0 contract: never let a known-bad message through as allow, never block a clean one,
  // and decide the vast majority of production-like traffic without the AI.
  assert.equal(r.tier0.corpus.missedBad, 0, "a known-bad message was allowed");
  assert.equal(r.tier0.corpus.wrongBlock, 0, "a clean message was blocked");
  assert.ok(r.tier0.stream.decided >= 0.95, `only ${(r.tier0.stream.decided * 100).toFixed(1)}% decided without AI`);

  const b = r.behavior;
  assert.ok(b.normal.flagged / b.normal.n <= 0.001, `normal viewers flagged ${b.normal.flagged}`);
  for (const legit of ["hype", "friendly", "giveaway", "thanks", "combo"] as const) {
    assert.ok(b[legit].flagged / b[legit].n <= 0.01, `${legit} flagged ${b[legit].flagged} of ${b[legit].n}`);
  }
  assert.ok(b.flooder.flagged / b.flooder.n >= 0.8, "flood detection regressed");
  assert.ok(b.repeater.flagged / b.repeater.n >= 0.65, "repeat detection regressed");
  assert.ok(b.raid.flagged / b.raid.n >= 0.7, "raid detection regressed");
});
