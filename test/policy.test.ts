import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, compilePolicy, ConfigError, defaultRules, PolicyEngine, UNREACHABLE_SCORE, type ChatMessage } from "../src/index.js";

const WARNING = "never send btc to anyone, free followers sites are scams";

test("standard policy: two escalate-only rules never add up to a block (warnings go to the AI)", () => {
  // Engine defaults still sum 50 + 45 = 95 >= 80; the policy layer makes score-only blocks unreachable.
  assert.equal(new Cast({ rules: defaultRules, rate: false, repeat: false }).check({ text: WARNING }).verdict, "block");
  const pe = new PolicyEngine();
  const r = pe.check({ text: WARNING });
  assert.equal(r.verdict, "escalate");
  assert.deepEqual(r.reasons, ["spam.engagement_bait", "scam.crypto_phrase"]);
  // Lists the operator marked unambiguous still block; unmarked (here: placeholder) lists escalate.
  assert.equal(pe.check({ text: "p l a c e h o l d e r b a d w o r d" }).verdict, "escalate");
  const marked = new PolicyEngine({ unambiguous: ["harassment/hard", "links/blocked"] });
  assert.equal(marked.check({ text: "p l a c e h o l d e r b a d w o r d" }).verdict, "block");
  assert.equal(marked.check({ text: "free nitro at free-nitro.example" }).verdict, "block");
  // No shipped preset blocks on a score: strict escalates more, it never blocks more.
  pe.setChannel("c", { strictness: "strict" });
  assert.equal(pe.check({ text: WARNING, channelId: "c" }).verdict, "escalate");
  // An operator who wants score blocks sets explicit thresholds.
  pe.setChannel("d", { thresholds: { escalate: 30, block: 80 } });
  assert.equal(pe.check({ text: WARNING, channelId: "d" }).verdict, "block");
});

test("precedence: global strictness < global config < channel strictness < channel thresholds < features", () => {
  const g = { strictness: "relaxed" as const, config: { thresholds: { escalate: 35, block: 90 } } };
  const base = compilePolicy(g);
  assert.deepEqual(base.config.thresholds, { escalate: 35, block: 90 });
  assert.equal(base.layers.thresholds, "global.config");
  assert.equal(base.config.unknownLinkScore, 10);
  assert.equal(base.layers.unknownLinkScore, "global.strictness(relaxed)");
  const strict = compilePolicy(g, { strictness: "strict" });
  assert.deepEqual(strict.config.thresholds, { escalate: 20, block: UNREACHABLE_SCORE });
  assert.equal(strict.layers.thresholds, "channel.strictness(strict)");
  const explicit = compilePolicy(g, { strictness: "strict", thresholds: { escalate: 25, block: 85 }, links: { unknown: "escalate" } });
  assert.deepEqual(explicit.config.thresholds, { escalate: 25, block: 85 });
  // links.unknown "escalate" derives from the FINAL escalate threshold.
  assert.equal(explicit.config.unknownLinkScore, 30);
  assert.equal(compilePolicy({}, { thresholds: { escalate: 50, block: 99 }, links: { unknown: "escalate" } }).config.unknownLinkScore, 50);
  assert.equal(compilePolicy({}).config.thresholds!.block, UNREACHABLE_SCORE);
});

test("channel links: allow and block lists apply to that channel only", () => {
  const pe = new PolicyEngine({ channels: { merch: { links: { allow: ["bit.ly", "shop.example"], block: ["github.com"] } } } });
  const m = (text: string, channelId?: string): ChatMessage => ({ text, channelId, userId: "u", timestamp: 1 });
  assert.equal(pe.check(m("grab it bit.ly/abc", "merch")).verdict, "allow");
  assert.equal(pe.check(m("grab it bit.ly/abc", "other")).verdict, "escalate");
  assert.deepEqual(pe.check(m("shop.example/hoodie", "merch")).reasons, ["channel.links_allow"]);
  assert.equal(pe.check(m("see github.com/x/y", "merch")).verdict, "block");
  assert.equal(pe.check(m("see github.com/x/y", "other")).verdict, "allow");
  assert.throws(() => compilePolicy({}, { links: { allow: ["a.example"], block: ["a.example"] } }), /both links.allow and links.block/);
});

test("locked packs: a channel may tighten them, never loosen them", () => {
  const g = { locked: ["cast.harassment", "cast.links"] };
  assert.throws(() => compilePolicy(g, { packs: { "cast.harassment": { enabled: false } } }), /locked/);
  assert.throws(() => compilePolicy(g, { packs: { "cast.harassment": { rules: { "abuse.placeholder_hard": { severity: "escalate" } } } } }), /can't lower/);
  assert.throws(() => compilePolicy(g, { packs: { "cast.harassment": { rules: { "abuse.placeholder_hard": { removePatterns: ["fakeslurone"] } } } } }), /can't remove/);
  assert.throws(() => compilePolicy(g, { packs: { "cast.harassment": { rules: { "abuse.placeholder_hard": { compactSeverity: "escalate" } } } } }), /compactSeverity/);
  assert.throws(() => compilePolicy(g, { links: { allow: ["spam-domain.example"] } }), /locked rule "link.blocked"/);
  const tight = compilePolicy(g, { packs: { "cast.harassment": { rules: { "abuse.placeholder_soft": { addPatterns: ["channelinsult"] }, "abuse.placeholder_mild": { score: 35 } } } } });
  const pe = new PolicyEngine({ ...g, channels: { c: { packs: { "cast.harassment": { rules: { "abuse.placeholder_soft": { addPatterns: ["channelinsult"] } } } } } } });
  assert.equal(pe.check({ text: "you channelinsult", channelId: "c" }).verdict, "escalate");
  assert.equal(pe.check({ text: "you channelinsult", channelId: "d" }).verdict, "allow");
  assert.equal(tight.packs.find((p) => p.pack === "cast.harassment")!.overridden.filter((o) => !/not marked unambiguous/.test(o)).length, 2);
  // Unlocked packs can be turned off per channel.
  assert.equal(compilePolicy(g, { packs: { "cast.pii": { enabled: false } } }).packs.some((p) => p.pack === "cast.pii"), false);
});

test("emoteHeavy, languages and links.unknown change only what they say", () => {
  const hype = "LETS GOOOOOOOOOOOOOOOOO POGGERS CHAT";
  const pe = new PolicyEngine({ channels: { emotes: { emoteHeavy: true }, multi: { languages: "multilingual" }, strict: { links: { unknown: "ignore" } } } });
  assert.ok(pe.check({ text: hype }).reasons.includes("shape.caps"));
  assert.ok(!pe.check({ text: hype, channelId: "emotes" }).reasons.includes("shape.caps"));
  assert.equal(pe.policyFor("multi").config.anomaly!.unusualScript, "log");
  assert.equal(pe.check({ text: "look at example-site.com", channelId: "strict", userId: "u", timestamp: 1 }).verdict, "allow");
  assert.equal(pe.check({ text: "look at example-site.com", userId: "u", timestamp: 1 }).verdict, "escalate");
});

test("engines are shared by identical policies, freed when unused, and capped", () => {
  const pe = new PolicyEngine({ maxPolicies: 3 });
  assert.equal(pe.policies, 1);
  pe.setChannel("a", { strictness: "strict" });
  pe.setChannel("b", { strictness: "strict" });
  assert.equal(pe.policies, 2);
  assert.equal(pe.policyFor("a").fingerprint, pe.policyFor("b").fingerprint);
  pe.setChannel("c", { strictness: "relaxed" });
  assert.throws(() => pe.setChannel("d", { emoteHeavy: true }), /maxPolicies/);
  assert.equal(pe.policyFor("d").fingerprint, pe.policyFor().fingerprint, "a refused channel keeps the default policy");
  pe.setChannel("c", undefined);
  assert.equal(pe.policies, 2);
  pe.setChannel("d", { emoteHeavy: true });
  assert.equal(pe.policies, 3);
  assert.throws(() => pe.setChannel("a", { strictnes: "strict" } as never), /unknown field "strictnes"/);
  assert.equal(pe.policyFor("a").strictness, "strict", "an invalid update keeps the old policy");
});

test("explain and audit: reasons trace to pack fingerprints; audit records are reproducible", () => {
  const msgs: ChatMessage[] = [
    { text: WARNING, channelId: "c", userId: "u1", messageId: "m1", timestamp: 1000 },
    ...Array.from({ length: 12 }, (_, i) => ({ text: `spam line number ${i % 2}`, channelId: "c", userId: "u2", messageId: `s${i}`, timestamp: 2000 + i })),
  ];
  const run = () => {
    const pe = new PolicyEngine();
    return msgs.map((m) => pe.audit(m, pe.check(m)));
  };
  const a = run();
  assert.deepEqual(a, run());
  assert.equal(a[0].basis, "content");
  assert.equal(a[0].packs.length, 2);
  assert.ok(a[0].packs.every((p) => /^cast\.(spam|scams)@1\.1\.0#/.test(p)));
  assert.ok(a.some((r) => r.basis === "behaviour" && r.verdict === "block"), "rate limit blocks are marked behaviour-based");
  const e = new PolicyEngine().explain({ text: WARNING });
  assert.equal(e.verdict, "escalate");
  assert.match(e.policy.provenance["scam.crypto_phrase"], /^cast\.scams@/);
  assert.equal(e.policy.layers.thresholds, "global.strictness(standard)");
  assert.match(e.decision, /escalate/);
});

test("checkName: protected names and staff claims, obfuscated or not; ordinary names pass", () => {
  const pe = new PolicyEngine({ channels: { c: { protectedNames: ["CreatorLounge"] } } });
  for (const n of ["CreatorLounge_", "Creator.Lounge", "CreatorLоunge" /* Cyrillic о */, "xX_cr3at0rl0unge_Xx", "TwitchSupport", "Official Moderator"]) {
    const r = pe.checkName("c", n);
    assert.equal(r.verdict, "escalate", `${n}: ${r.reasons}`);
  }
  for (const n of ["lounge_lizard", "creator_fan_99", "supportive_viewer", "KappaKing"]) assert.equal(pe.checkName("c", n).verdict, "allow", n);
  assert.equal(pe.checkName("other", "CreatorLounge_").verdict, "allow");
  pe.setChannel("x", { protectedNames: ["abc"] });
  assert.throws(() => pe.checkName("x", "abc"), /shorter than 4/);
});

test("policy validation names the bad field", () => {
  assert.throws(() => compilePolicy({ strictness: "lenient" as never }), /strictness must be/);
  assert.throws(() => compilePolicy({}, { links: { allow: ["not a domain"] } }), /not an ASCII domain/);
  assert.throws(() => compilePolicy({}, { packs: { "cast.spam": { rules: { "spam.engagement_bait": { severty: "log" } as never } } } }), /unknown field "severty"/);
  assert.throws(() => compilePolicy({ config: { rules: [] } as never }), /without rules/);
  assert.throws(() => compilePolicy({ enabled: ["cast.nope"] }), ConfigError);
});

test("policy errors name the policy location, not a rule", () => {
  assert.throws(() => compilePolicy({}, { links: { allow: "a.example" as never } }), /^ConfigError: castmod config: channel policy: links\.allow must be an array of strings$/);
  assert.throws(() => compilePolicy({ locked: [""] }), /^ConfigError: castmod config: policy: locked must contain non-empty strings$/);
  assert.equal(new PolicyEngine().audit({ text: "hi" }, { verdict: "allow", score: 0, reasons: [], features: 0 }).ts, null);
});

test("G1 is enforced: a policy whose scores could reach the unreachable threshold is rejected", () => {
  const big = { "cast.spam": { rules: { "spam.engagement_bait": { score: 10_000 } } } };
  compilePolicy({ overrides: big });
  assert.throws(() => compilePolicy({ config: { rate: { burst: 8, perSecond: 1, score: 2_000_000 } } }), /reaching the "unreachable" block threshold/);
  compilePolicy({ config: { rate: { burst: 8, perSecond: 1, score: 2_000_000 }, thresholds: { escalate: 30, block: 80 } } });
});

test("validation messages name the rule index and show the value received", () => {
  assert.throws(() => new Cast({ rules: [{ id: "a", kind: "phrase", severity: "block", patterns: ["x1x"] }, { kind: "phrase" }] as never }), /rules\[1\]: every rule needs a non-empty string id \(got undefined\)/);
  assert.throws(() => new Cast({ rules: [], thresholds: { escalate: 90, block: 80 } }), /\(got \{"escalate":90,"block":80\}\)/);
  assert.throws(() => new Cast({ rules: [], rate: { burst: 0, perSecond: 1, score: 1 } }), /rate\.burst must be a positive integer \(got 0\)/);
  assert.throws(() => new Cast({ rules: [], cacheSize: -1 }), /cacheSize must be a non-negative integer \(got -1\)/);
});

test("lists marked '#! unambiguous' in their file may block; everything else escalates", async () => {
  const { isUnambiguous, loadPrivateLists, builtinPacks } = await import("../src/index.js");
  assert.equal(isUnambiguous("\n#! unambiguous\nterm"), true);
  assert.equal(isUnambiguous("# comment\n#! unambiguous\nterm"), false, "the marker must be the first non-blank line");
  const lists = loadPrivateLists([...builtinPacks], { dir: "rules/private-example" });
  assert.deepEqual([...lists.unambiguous!].sort(), ["grooming/explicit", "harassment/hard", "illegal/csea", "links/blocked"]);
  const pe = new PolicyEngine({ lists });
  assert.equal(pe.check({ text: "you are a placeholderbadword" }).verdict, "block");
  assert.equal(pe.check({ text: "fakeexplicitterm" }).verdict, "escalate");
  const status = pe.policyFor().packs.flatMap((p) => p.lists);
  assert.equal(status.find((l) => l.list === "harassment/hard")!.unambiguous, true);
  assert.equal(status.find((l) => l.list === "sexual/explicit")!.unambiguous, false);
});
