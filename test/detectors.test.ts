import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, ConfigError, CompiledRegex, defaultRules, RegexSyntaxError, type Rule } from "../src/index.js";
import { Rng } from "../tools/rng.js";

const content = (rules: Rule[] = defaultRules) => new Cast({ rules, rate: false, repeat: false });

test("regex minLength is a lower bound on every match (differential vs V8)", () => {
  const r = new Rng(4242);
  const atoms = ["a", "b", " ", "\\d", "[ab]", "\\b", "1", "x"];
  const quant = ["", "", "*", "+", "?", "{2}", "{1,3}", "{0,2}"];
  let checked = 0;
  for (let i = 0; i < 3000; i++) {
    let p = "";
    for (let k = 1 + r.int(5); k > 0; k--) {
      const a = r.pick(atoms);
      p += a === "\\b" ? a : r.chance(0.2) ? `(?:${a}|${r.pick(atoms)}${r.pick(atoms)})${r.pick(quant)}` : a + r.pick(quant);
    }
    let re: CompiledRegex;
    try {
      re = new CompiledRegex(p);
    } catch (e) {
      if (e instanceof RegexSyntaxError) continue;
      throw e;
    }
    const js = new RegExp(p, "g");
    for (let j = 0; j < 10; j++) {
      const s = Array.from({ length: r.int(14) }, () => r.pick(["a", "b", " ", "1", "x", "2"])).join("");
      for (const m of s.matchAll(js)) {
        assert.ok(m[0].length >= re.minLength, `/${p}/ matched ${JSON.stringify(m[0])} shorter than minLength ${re.minLength}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 5000, `only ${checked} matches checked`);
  assert.equal(new CompiledRegex("\\bbc1[a-z0-9]{25,32}\\b").minLength, 28);
  assert.equal(new CompiledRegex("ab|c").minLength, 1);
});

test('gate "digits": validated, runs only with enough digits, explained', () => {
  const rule = (extra: object): Rule => ({ id: "x.num", kind: "regex", severity: "escalate", pattern: "\\b\\d{3} \\d{4}\\b", ...extra }) as Rule;
  assert.throws(() => content([rule({ gate: "digits" })]), ConfigError);
  assert.throws(() => content([rule({ gate: "digits", minDigits: 0 })]), ConfigError);
  assert.throws(() => content([rule({ minDigits: 7 })]), /only valid with gate "digits"/);
  const c = content([rule({ gate: "digits", minDigits: 7 })]);
  assert.equal(c.check({ text: "call 555-1234 now" }).verdict, "escalate");
  assert.equal(c.check({ text: "gg 12 34" }).verdict, "allow");
  const e = c.explain({ text: "room 12 at 3" });
  assert.match(e.ladder.find((s) => s.name === "regex: x.num")!.why, /fewer than 7 digits/);
});

test("early exit uses a gated regex's shortest match, not its 3-char literal", () => {
  // Gate literal "zq1" is 3 chars but every match is 13+ chars: short chat must not scan the DFA.
  const c = content([{ id: "x.tok", kind: "regex", severity: "escalate", pattern: "\\bzq1[a-z]{10}\\b" }]);
  const e = c.explain({ text: "hello" });
  assert.equal(e.ladder.find((s) => s.level === 5)!.ran, false, e.ladder.find((s) => s.level === 5)!.why);
  assert.equal(c.check({ text: "token zq1abcdefghij here" }).verdict, "escalate");
  assert.equal(c.check({ text: "zq1abc" }).verdict, "allow");
});

test("pii / scam detectors escalate (never block) on the shapes they target", () => {
  const c = content();
  const hits: [string, string][] = [
    ["call me 555-123-4567", "pii.phone"],
    ["+1 (555) 123-4567", "pii.phone"],
    ["ring 020 7946 0958", "pii.phone"],
    ["06 39 98 12 34", "pii.phone"],
    ["text me 4155550123", "pii.phone_context"],
    ["my email is Test.User@gmail.com", "pii.email"],
    ["testuser at gmail dot com", "pii.email"],
    ["she lives at 1234 Elm Street", "pii.address"],
    ["ssn 123-45-6789", "pii.ssn"],
    ["4111 1111 1111 1111", "pii.card"],
    ["send to bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", "scam.wallet_btc"],
    ["0x52908400098527886E0F7030069857D2E4169EE7", "scam.wallet_eth"],
    ["i know where you live", "abuse.threat_location"],
    ["verify your account or it gets deleted", "scam.account_threat"],
  ];
  for (const [text, id] of hits) {
    const r = c.check({ text });
    assert.equal(r.verdict, "escalate", `${text}: ${r.verdict} ${r.reasons}`);
    assert.ok(r.reasons.includes(id), `${text}: ${r.reasons}`);
  }
});

test("pii detectors stay quiet on real-chat number shapes (replay false positives)", () => {
  const c = content();
  // Each of these was escalated by an earlier draft of the pii pack on the Sensai replay or is a
  // common chat shape: thousands-grouped money, 8888 (applause), titles with a number, scores, times.
  for (const text of ["it's for 900,000,000,000", "なう(2021/02/25 23:29:37)", "最大震度 2021/02/13 23:07:50発生 M7.2", "$9,999,999,999,999", "Splatoon 3 : Fury Road", "8888888888888888", "5555555555", "score 3-2 at 1:23:45 in 2024", "1 hour drive", "2024 2025 2026", "1000000000 iq", "100 200 300 400", "gg 1v1 me"]) {
    const r = c.check({ text });
    assert.ok(!r.reasons.some((x) => x.startsWith("pii.") || x.startsWith("scam.wallet")), `${text}: ${r.reasons}`);
  }
});

test("digits-gated default rules: every V8 match has at least minDigits digits", () => {
  const r = new Rng(77);
  for (const rule of defaultRules) {
    if (rule.kind !== "regex" || rule.gate !== "digits") continue;
    const js = new RegExp(rule.pattern, "g");
    let seen = 0;
    for (let i = 0; i < 20000 && seen < 200; i++) {
      const s = Array.from({ length: 10 + r.int(40) }, () => r.pick(["1", "2", "5", "0", "9", " ", " ", "x", "a", "b", "c", "f"])).join("");
      for (const m of s.matchAll(js)) {
        assert.ok((m[0].match(/\d/g) ?? []).length >= rule.minDigits!, `${rule.id} matched ${JSON.stringify(m[0])}`);
        seen++;
      }
    }
  }
});

test("shape.repeated_phrase: copy-paste walls escalate; laughter, floods and short chants don't", () => {
  const c = content();
  for (const text of ["SKOOMASKOOMASKOOMASKOOMASKOOMASKOOMASKOOMASKOOMA", "HI YOUTUBE HI YOUTUBE HI YOUTUBE HI YOUTUBE HI YOUTUBE", "初見です初見です初見です初見です初見です初見です初見です初見です初見です初見です"]) {
    const r = c.check({ text });
    assert.equal(r.verdict, "escalate", `${text}: ${r.reasons}`);
    assert.ok(r.reasons.includes("shape.repeated_phrase"), `${text}: ${r.reasons}`);
  }
  // Period < 3 (laughter, char floods), under 40 units, or fewer than 5 repetitions: not a wall.
  for (const text of ["草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草草", "hahahahahahahahahahahahahahahahahahahahahahahaha", "yabe yabe yabe yabe", "this is a normal long message about the boss fight and the music", "one two three one two three one two three one two three"])
    assert.ok(!c.check({ text }).reasons.includes("shape.repeated_phrase"), text);
  const e = c.explain({ text: "HI YOUTUBE HI YOUTUBE HI YOUTUBE HI YOUTUBE HI YOUTUBE" });
  assert.match(e.matches.find((m) => m.rule === "shape.repeated_phrase")!.why, /5 repetitions of one phrase > 4/);
});

test("coppa.age is first person only (real-chat false positives of a draft)", async () => {
  const { PolicyEngine } = await import("../src/index.js");
  const pe = new PolicyEngine({ ageTier: "kids-u13" });
  for (const text of ["The game is 5+ yrs old lol", "this is 10 years old?!", "That's 35 years old", "13 years old? as in Sam? no way", "cute 5 years old baby"])
    assert.ok(!pe.check({ text }).reasons.includes("coppa.age"), text);
  for (const text of ["im only eleven years old", "i am 9 years old", "my age is 12", "Im 10 yo"]) assert.ok(pe.check({ text }).reasons.includes("coppa.age"), text);
});
