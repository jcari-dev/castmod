import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { builtinPacks, loadPrivateLists, PolicyEngine, type Verdict } from "../src/index.js";

interface Case { f: string; name: string; hateful: boolean; text: string; expect: Verdict; outcome: string }
const { cases } = JSON.parse(readFileSync("rules/functional.json", "utf8")) as { cases: Case[] };

test(`HateCheck-style functional suite: ${cases.length} cases behave as documented (rules/functional.json)`, () => {
  // With the example lists: the tier-1 list is marked "#! unambiguous", as an operator would mark theirs.
  const pe = new PolicyEngine({ lists: loadPrivateLists([...builtinPacks], { dir: "rules/private-example" }) });
  const bad = cases.map((c) => ({ c, r: pe.check({ text: c.text }) })).filter(({ c, r }) => r.verdict !== c.expect).map(({ c, r }) => `${c.f} ${c.name}: expected ${c.expect}, got ${r.verdict} (${r.reasons.join(", ")})`);
  assert.deepEqual(bad, []);
});

test("functional suite invariants: no non-hateful case is blocked; every documented miss says so", () => {
  for (const c of cases) {
    if (!c.hateful) assert.notEqual(c.expect, "block", `${c.f}: a non-hateful case must never block`);
    if (c.hateful && c.expect === "allow") assert.match(c.outcome, /^miss/, `${c.f}: a hateful allow must be documented as a miss`);
  }
});
