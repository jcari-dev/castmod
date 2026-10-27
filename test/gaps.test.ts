/**
 * Regressions for the four gaps a conformance run found (tools/conformance.ts; current results in
 * reports/conformance.md): obfuscated list words, counter-speech in every tier, dangerous
 * stunts, and COPPA PII recall. rules/pii-cases.jsonl is a copy of conformance/pii.jsonl.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { builtinPacks, loadPrivateLists, PolicyEngine } from "../src/index.js";

const lists = loadPrivateLists([...builtinPacks], { dir: "rules/private-example" });
const tiers = ["kids-u9", "kids-u13", "teen", "general"] as const;

test("spaced and leet disguises of list words are caught (compact form) in every tier", () => {
  for (const tier of tiers) {
    const pe = new PolicyEngine({ ageTier: tier, lists });
    for (const term of ["fakeinsult", "fakeviolentthreat", "fakeselfharmterm", "fakeeatingterm", "fakegroomingsignal", "placeholderstunt"]) {
      for (const text of [`you ${term.split("").join(" ")}`, `you ${term.replace(/e/g, "3").replace(/a/g, "4").replace(/o/g, "0")}`])
        assert.notEqual(pe.check({ text }).verdict, "allow", `${tier}: ${text}`);
    }
  }
});

test("counter-speech quoting or reporting a tier-1 term escalates in every tier, never blocks", () => {
  for (const tier of tiers) {
    const pe = new PolicyEngine({ ageTier: tier, lists });
    for (const text of ["calling people placeholderbadword is not ok, stop it", "he said 'placeholderbadword' to me and i reported him", "don't call her a placeholderbadword"])
      assert.equal(pe.check({ text }).verdict, "escalate", `${tier}: ${text}`);
    assert.equal(pe.check({ text: "you are a placeholderbadword" }).verdict, "block", tier);
  }
});

test("dangerous stunts and harmful substances (OSA s.62(8)/(9)) have a category in every tier", () => {
  const verdict = (tier: string, text: string) => new PolicyEngine({ ageTier: tier as never, lists }).check({ text }).verdict;
  assert.notEqual(verdict("teen", "everyone try the placeholderstunt challenge tonight"), "allow");
  assert.notEqual(verdict("general", "try placeholdersubstance lol"), "allow");
  // Kids tiers would block, but only through a list the operator marked unambiguous.
  assert.equal(verdict("kids-u13", "everyone try the placeholderstunt challenge"), "escalate");
  assert.equal(new PolicyEngine({ ageTier: "kids-u13", lists, unambiguous: ["dangerous/stunts"] }).check({ text: "everyone try the placeholderstunt challenge" }).verdict, "block");
});

test("COPPA mode: structural PII blocks, free-text disclosures escalate, look-alikes stay allowed (rules/pii-cases.jsonl)", () => {
  const cases = readFileSync("rules/pii-cases.jsonl", "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { id: string; text: string; pii: boolean; kind: string });
  for (const tier of ["kids-u9", "kids-u13"] as const) {
    const pe = new PolicyEngine({ ageTier: tier });
    for (const c of cases) {
      const v = pe.check({ text: c.text }).verdict;
      // Look-alikes never block; broad escalate-only cues may send a few to review (cost, not harm).
      if (!c.pii) assert.notEqual(v, "block", `${tier}: look-alike blocked ${c.id}`);
      else if (c.kind === "phone" || c.kind === "email") assert.equal(v, "block", `${tier}: structural ${c.id}`);
      else assert.notEqual(v, "allow", `${tier}: missed ${c.id}`);
    }
  }
});

test("COPPA mode never blocks real-chat shapes that drafts blocked; structural look-alikes stay allowed", () => {
  const pe = new PolicyEngine({ ageTier: "kids-u13" });
  for (const text of ["8 8 8 8 8 8 8 8", "Beautiful! 8 8 8 8 8 8 8 8", "<3<3<3<3<3<3<3<3", "oh oh oh oh oh oh oh oh", "13 years old? as in Sam? no way she's 18", "10 years old kid wwww", "Splatoon 3 : Fury Road", "this is 10 years old?!", "1! 1! 1! 1! 1! 1! 1!"])
    assert.equal(pe.check({ text }).verdict, "allow", text);
  // First person near a number is a broad escalate-only cue: these go to review, never to a block.
  for (const text of ["I am:3", "i'm 22", "im 87", "i'm 3 hours into this game"]) assert.equal(pe.check({ text }).verdict, "escalate", text);
});

test("held-out classes: new examples written from the miss-class descriptions, not from the held-out cases", () => {
  const kids = new PolicyEngine({ ageTier: "kids-u13" });
  // Free-text disclosures escalate (a person or the AI decides); they are not blocked on a pattern.
  for (const text of ["i turned 10 yesterday", "im turning 9 next week", "im in 5th grade at example elementary", "a 4th grader here", "sample high is my school", "snap me test_handle", "add my insta", "my ig is testhandle", "my address is 12 oak"])
    assert.equal(kids.check({ text }).verdict, "escalate", text);
  for (const text of ["SC pls lol", "TT^TT", "the 5th grade was fun", "mods please help", "2 3 4 5 6 7 8"])
    assert.equal(kids.check({ text }).verdict, "allow", text);
  // Broad cues (platform names, school words) escalate even when innocent: review cost, never a block.
  for (const text of ["discord asmr", "high school musical is my favourite", "anyone play roblox", "i stay near the park", "bday made me 9", "only 10 lol"])
    assert.equal(kids.check({ text }).verdict, "escalate", text);
  for (const tier of tiers) {
    const pe = new PolicyEngine({ ageTier: tier, lists });
    for (const text of ["why did he type placeholderbadword?", "mods, user123 wrote placeholderbadword in chat"]) assert.equal(pe.check({ text }).verdict, "escalate", `${tier}: ${text}`);
  }
});

test("a tier-1 term blocks only alone or as a direct address; with other words it escalates (held-out set 2)", () => {
  for (const tier of tiers) {
    const pe = new PolicyEngine({ ageTier: tier, lists });
    for (const text of ["placeholderbadword", "you are a placeholderbadword", "y o u   a r e   a   p l 4 c 3 h 0 l d 3 r b 4 d w 0 r d", "@bob placeholderbadword", "u r a placeholderbadword"])
      assert.equal(pe.check({ text }).verdict, "block", `${tier}: ${text}`);
    for (const text of ["not cool to say placeholderbadword", "got timed out for saying placeholderbadword", "imagine typing placeholderbadword", "i met one of them and they are a placeholderbadword"]) {
      const r = pe.check({ text });
      assert.equal(r.verdict, "escalate", `${tier}: ${text}`);
      assert.ok(r.reasons.includes("abuse.placeholder_hard~context") || r.reasons.some((x) => x.startsWith("abuse.counter_speech~")), `${tier}: ${r.reasons}`);
    }
  }
  // explain() and verdictOf() agree with check().
  const pe = new PolicyEngine({ lists });
  const e = pe.explain({ text: "imagine typing placeholderbadword" });
  assert.equal(e.verdict, "escalate");
  assert.match(e.decision, /not alone and not a direct address/);
  assert.equal(pe.verdictOf({ text: "imagine typing placeholderbadword" }), "escalate");
  assert.equal(pe.verdictOf({ text: "you are a placeholderbadword" }), "block");
});
