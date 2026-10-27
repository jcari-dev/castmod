/**
 * Writes the built-in packs to rules/<pack>.json (the operator-facing copies of src/defaults.ts).
 *   node dist/tools/gen-packs.js
 * test/packs.test.ts fails if a file is stale, so the JSON and the code never drift.
 */
import { writeFileSync } from "node:fs";
import { builtinPacks, namePack } from "../src/defaults.js";
import type { RulePack } from "../src/packs.js";

export const packFile = (p: RulePack) => `rules/${p.pack}.json`;
export const packJson = (p: RulePack) => JSON.stringify(p, null, 2) + "\n";

if (process.argv[1]?.endsWith("gen-packs.js")) {
  for (const p of [...builtinPacks, namePack]) {
    writeFileSync(packFile(p), packJson(p));
    console.log(`wrote ${packFile(p)}`);
  }
}
