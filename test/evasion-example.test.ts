import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("examples/evasion-options.mjs gives the verdicts its comments promise", async () => {
  const { cases, results } = await import(pathToFileURL(resolve(root, "examples/evasion-options.mjs")).href);
  for (let i = 0; i < cases.length; i++) assert.equal(results[i].verdict, cases[i][1], JSON.stringify(cases[i][0]));
  assert.ok(results[3].reasons.includes("abuse.hard@embedded"));
  assert.ok(results[4].reasons.includes("abuse.hard@reversed"));
  assert.ok(results[6].reasons.includes("link.homograph"));
});

test("embedded / reversed config mistakes fail loudly, naming the rule and the fix", async () => {
  const { Cast } = await import("../src/index.js");
  const rule = (extra: object) => ({ rules: [{ id: "t", kind: "phrase" as const, severity: "block" as const, patterns: ["placeholderbadword"], ...extra }] });
  assert.throws(() => new Cast(rule({ embedded: "blok" })), /rule "t": embedded must be "escalate" or "block" \(got "blok"\)/);
  assert.throws(() => new Cast(rule({ reversed: true })), /rule "t": reversed must be "escalate" or "block"/);
  assert.throws(() => new Cast(rule({ embedded: "escalate", wholeWord: false })), /no effect with wholeWord: false/);
  assert.throws(() => new Cast(rule({ embedded: "escalate", patterns: ["abc"] })), /6\+ characters/);
  assert.doesNotThrow(() => new Cast(rule({ embedded: "escalate", reversed: "block" })));
});

test("a pattern with a bidi or deletion control is a config error", async () => {
  const { Cast } = await import("../src/index.js");
  assert.throws(() => new Cast({ rules: [{ id: "t", kind: "phrase", severity: "block", patterns: [String.fromCharCode(0x202e) + "drowdab"] }] }), /rule "t": pattern .* contains a bidi or deletion control/);
});

test("a list with a few very short entries still loads: those match as whole words only", async () => {
  const { Cast } = await import("../src/index.js");
  const c = new Cast({ rules: [{ id: "l", kind: "phrase", severity: "block", patterns: ["placeholderbadword", "zq"], forms: ["normalized", "compact"] }], rate: false, repeat: false });
  assert.equal(c.check({ text: "you zq" }).verdict, "block");
  assert.equal(c.check({ text: "z q" }).verdict, "allow"); // no compact form for a 2-letter entry
  assert.equal(c.check({ text: "p l a c e h o l d e r b a d w o r d" }).verdict, "block");
  assert.throws(() => new Cast({ rules: [{ id: "l", kind: "phrase", severity: "block", patterns: ["zq"], forms: ["compact"] }] }), /too short for the compact form .* Add "normalized" to forms/);
});
