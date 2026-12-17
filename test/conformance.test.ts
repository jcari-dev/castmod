import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ageTiers, builtinPacks, compilePolicy, ConfigError, loadPrivateLists, PolicyEngine, type AgeTier, type Verdict } from "../src/index.js";

// The example private lists: harassment/hard, grooming/explicit, illegal/csea, links/blocked are marked "#! unambiguous".
const lists = loadPrivateLists([...builtinPacks], { dir: "rules/private-example" });

interface Case { text: string; clause: string; list?: string; expect: Record<AgeTier, Verdict> }
const suite = JSON.parse(readFileSync("rules/conformance.json", "utf8")) as { tiers: AgeTier[]; cases: Case[] };

for (const tier of suite.tiers) {
  test(`conformance: ${tier} (${suite.cases.length} cases from rules/conformance.json)`, () => {
    const pe = new PolicyEngine({ lists, ageTier: tier });
    const bad: string[] = [];
    for (const c of suite.cases) {
      const r = pe.check({ text: c.text });
      if (r.verdict !== c.expect[tier]) bad.push(`${JSON.stringify(c.text)} [${c.clause}]: expected ${c.expect[tier]}, got ${r.verdict} (${r.reasons.join(", ")})`);
    }
    assert.deepEqual(bad, []);
  });
}

test("the tier is the same whether set globally or per channel", () => {
  const pe = new PolicyEngine({ lists, channels: { kids: { ageTier: "kids-u13" } } });
  const g = new PolicyEngine({ lists, ageTier: "kids-u13" });
  assert.equal(pe.policyFor("kids").fingerprint, g.policyFor().fingerprint);
  // A channel tier replaces the global tier's categories instead of stacking on them.
  const mixed = new PolicyEngine({ lists, unambiguous: ["language/mild"], ageTier: "kids-u9", channels: { adults: { ageTier: "general" } } });
  assert.equal(mixed.check({ text: "fakemildswear", channelId: "adults" }).verdict, "allow");
  assert.equal(mixed.check({ text: "fakemildswear", channelId: "kids" }).verdict, "block");
});

test("per-category overrides beat the tier; blocks stay inside pack ceilings", () => {
  const pe = new PolicyEngine({ lists, unambiguous: ["language/strong"], channels: { c: { ageTier: "teen", categories: { profanity_strong: "block", pii: "block" } } } });
  assert.equal(pe.check({ text: "fakestrongswear", channelId: "c" }).verdict, "block");
  // The same override on a list nobody marked unambiguous escalates: castmod can't read context.
  const unmarked = new PolicyEngine({ lists, channels: { c: { ageTier: "teen", categories: { profanity_strong: "block" } } } });
  assert.equal(unmarked.check({ text: "fakestrongswear", channelId: "c" }).verdict, "escalate");
  assert.ok(unmarked.policyFor("c").packs.find((p) => p.pack === "cast.language")!.overridden.some((o) => /not marked unambiguous/.test(o)));
  assert.equal(pe.check({ text: "call me 555-123-4567", channelId: "c" }).verdict, "block");
  assert.throws(() => compilePolicy({}, { categories: { scam: "block" } }), /ceiling "escalate"/);
  assert.throws(() => compilePolicy({}, { categories: { spicy: "block" } as never }), /unknown category "spicy"/);
  assert.throws(() => compilePolicy({}, { ageTier: "pg13" as never }), /ageTier must be one of/);
  assert.equal(compilePolicy({}, { categories: { counter_speech: "block" } }).config.rules.find((r) => r.id === "abuse.counter_speech")!.severity, "log", "a demoting marker only switches on or off");
  // Locked packs: a channel tier may tighten them but not loosen them.
  assert.throws(() => compilePolicy({ locked: ["cast.harassment"] }, { ageTier: "floor" }), /locked/);
  compilePolicy({ locked: ["cast.harassment"] }, { ageTier: "kids-u13" });
});

test("strangers overlay: stricter policy for messages from strangers (explicit or newUser)", () => {
  const pe = new PolicyEngine({ lists, channels: { t: { ageTier: "teen", strangers: { categories: { pii: "block", grooming_signal: "block" } } } } });
  const text = "call me 555-123-4567";
  assert.equal(pe.check({ text, channelId: "t" }).verdict, "escalate");
  assert.equal(pe.check({ text, channelId: "t" }, { relation: "stranger" }).verdict, "block");
  assert.equal(pe.check({ text, channelId: "t", newUser: true }).verdict, "block");
  assert.equal(pe.check({ text, channelId: "t", newUser: true }, { relation: "known" }).verdict, "escalate");
  assert.equal(pe.policyFor("t", "stranger").categories.pii, "block");
  assert.equal(pe.policies, 3);
  pe.setChannel("t", undefined);
  assert.equal(pe.policies, 1);
  assert.throws(() => compilePolicy({}, { strangers: { emoteHeavy: true } as never }), /strangers: unknown field "emoteHeavy"/);
});

test("COPPA tiers: no message text is kept or shown", () => {
  const pe = new PolicyEngine({ lists, ageTier: "kids-u13" });
  const p = pe.policyFor();
  assert.equal(p.privacy, "coppa");
  assert.equal(p.config.cacheSize, 0, "the content cache would keep raw texts in memory");
  const secret = "call me 555-123-4567";
  const e = pe.explain({ text: secret });
  assert.equal(e.verdict, "block");
  const dump = JSON.stringify(e);
  for (const piece of ["555", "call me", "123 4567"]) assert.ok(!dump.includes(piece), `explain leaked ${piece}`);
  assert.equal(e.policy.privacy, "coppa");
  const audit = JSON.stringify(pe.audit({ text: secret, messageId: "m" }, pe.check({ text: secret })));
  assert.ok(!audit.includes("555"));
  // Teen is not a COPPA tier: explain shows the surfaces.
  assert.match(new PolicyEngine({ lists, ageTier: "teen" }).explain({ text: secret }).surfaces.normalized, /555/);
});

test("audit records carry rule ids, categories, labels, detection method and human-review flags", () => {
  const pe = new PolicyEngine({ lists, ageTier: "teen" });
  const msg = { text: "fakeselfharmterm", messageId: "m1", timestamp: 1_700_000_000_000 };
  const a = pe.audit(msg, pe.check(msg));
  assert.equal(a.verdict, "escalate", "self_harm/terms is not marked unambiguous in the example lists");
  assert.deepEqual(a.ruleIds, ["self_harm.placeholder"]);
  assert.deepEqual(a.categories, ["self_harm"]);
  assert.deepEqual(a.labels, { osa: ["s61.self_injury"], dsa: ["STATEMENT_CATEGORY_SELF_HARM"], llamaGuard: ["S11"], openai: ["self-harm"] });
  assert.equal(a.detection, "automated");
  assert.equal(a.humanReview, true);
  assert.equal(pe.audit({ text: "fakestrongswear" }, pe.check({ text: "fakestrongswear" })).humanReview, false);
  // Counter-speech: the demoted rule and the marker both appear as rule ids.
  const cs = pe.audit({ text: "stop saying placeholderbadword" }, pe.check({ text: "stop saying placeholderbadword" }));
  assert.deepEqual(cs.ruleIds.sort(), ["abuse.counter_speech", "abuse.placeholder_hard"]);
});

test("DSA statement of reasons: fields and enum values of the Transparency Database API", () => {
  const pe = new PolicyEngine({ lists, ageTier: "general" });
  const msg = { text: "you are a placeholderbadword", messageId: "msg:42", timestamp: Date.UTC(2026, 9, 26) };
  const s = pe.statementOfReasons(msg, pe.check(msg), { appeal: "Reply /appeal within 14 days." })!;
  assert.deepEqual(s.decision_visibility, ["DECISION_VISIBILITY_CONTENT_REMOVED"]);
  assert.equal(s.decision_ground, "DECISION_GROUND_INCOMPATIBLE_CONTENT");
  assert.equal(s.category, "STATEMENT_CATEGORY_ILLEGAL_OR_HARMFUL_SPEECH");
  assert.equal(s.automated_detection, "Yes");
  assert.equal(s.automated_decision, "AUTOMATED_DECISION_FULLY");
  assert.deepEqual(s.content_type, ["CONTENT_TYPE_TEXT"]);
  assert.equal(s.source_type, "SOURCE_VOLUNTARY");
  assert.equal(s.puid, "msg_42");
  assert.equal(s.application_date, "2026-10-26");
  assert.equal(s.territorial_scope.length, 30);
  assert.match(s.incompatible_content_ground!, /abuse\.placeholder_hard/);
  assert.match(s.incompatible_content_explanation!, /appeal within 14 days/);
  assert.ok(!JSON.stringify(s).includes("placeholderbadword is"), "the statement names the rule, not the text");
  // Escalated, then removed by a person: partially automated. Not removed: no statement.
  const t = { text: "you fakeinsult", messageId: "m2", timestamp: 0 };
  const r = pe.check(t);
  assert.equal(r.verdict, "escalate");
  assert.equal(pe.statementOfReasons(t, r), null);
  assert.equal(pe.statementOfReasons(t, r, { final: { verdict: "block", by: "human" } })!.automated_decision, "AUTOMATED_DECISION_PARTIALLY");
  assert.equal(pe.statementOfReasons(t, r, { final: { verdict: "block", by: "ai" } })!.automated_decision, "AUTOMATED_DECISION_FULLY");
  const il = pe.statementOfReasons(msg, pe.check(msg), { illegalContentLegalGround: "Example Act s.1" })!;
  assert.equal(il.decision_ground, "DECISION_GROUND_ILLEGAL_CONTENT");
  assert.equal(il.illegal_content_legal_ground, "Example Act s.1");
  assert.equal(il.incompatible_content_ground, undefined);
  assert.throws(() => pe.statementOfReasons({ text: "you are a placeholderbadword" }, pe.check(msg)), /needs a puid/);
  assert.throws(() => pe.statementOfReasons(msg, pe.check(msg), { territorialScope: ["US"] }), ConfigError);
});

test("every tier compiles with every built-in pack, and the tier table is complete", () => {
  for (const t of Object.keys(ageTiers) as AgeTier[]) {
    const p = compilePolicy({ ageTier: t, lists });
    assert.equal(p.ageTier, t);
    assert.ok(ageTiers[t].modelledOn.length > 0);
  }
});

test("Safety bar: every block under every tier traces to a block-severity content rule or a throttle", async () => {
  const { generateCorpus } = await import("../tools/corpus.js");
  const { cases } = JSON.parse(readFileSync("rules/functional.json", "utf8")) as { cases: { text: string }[] };
  const texts = [...generateCorpus(1337, 0.2).map((s) => s.text), ...cases.map((c) => c.text), ...suite.cases.map((c) => c.text)];
  for (const tier of [...suite.tiers, null]) {
    const pe = new PolicyEngine(tier ? { ageTier: tier, lists } : { lists });
    const rules = new Map(pe.policyFor().config.rules.map((r) => [r.id, r]));
    for (const text of texts) {
      const r = pe.check({ text });
      if (r.verdict !== "block") continue;
      const ok = r.reasons.some((x) => rules.get(x)?.severity === "block" || (x.endsWith("@compact") && rules.has(x.slice(0, -8))) || x === "behavior.rate" || x === "behavior.repeat")
        || (pe.policyFor().config.thresholds!.block < 1_000_000 && r.reasons.some((x) => rules.has(x)));
      assert.ok(ok, `${tier ?? "standard"}: ${JSON.stringify(text)} blocked by ${r.reasons}`);
      assert.match(pe.explain({ text }).decision, /^block: /);
    }
  }
});

test("every block carries a human-readable explanation and a notice with a way to reach a person", () => {
  const pe = new PolicyEngine({ lists, ageTier: "general" });
  const msg = { text: "you are a placeholderbadword", messageId: "m" };
  const a = pe.audit(msg, pe.check(msg));
  assert.equal(a.verdict, "block");
  assert.match(a.explanation, /^block: rule abuse\.placeholder_hard \(hateful slurs\), a rule the operator set to block$/);
  assert.match(a.notice!, /hidden automatically.*hateful slurs.*ask a moderator to review it/);
  const esc = pe.audit({ text: "you fakeinsult" }, pe.check({ text: "you fakeinsult" }));
  assert.match(esc.notice!, /waiting for review/);
  assert.equal(pe.audit({ text: "gg" }, pe.check({ text: "gg" })).notice, null);
  assert.ok(!a.notice!.includes("placeholderbadword is"), "notices never repeat the message");
});
