import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { defaultRules } from "../src/index.js";
import { CASES, HELDOUT2_CASES, HELDOUT3_CASES, HELDOUT_CASES, PII_CASES, PRESETS } from "../tools/conformance-cases.js";
import { accepts, categoryTable, fixtureRows, render, runPii, runPreset, SETS } from "../tools/conformance.js";
import { hatecheckMarkdown, parseCsv, runHatecheck } from "../tools/hatecheck.js";

const vocab = JSON.parse(readFileSync("conformance/vocab.placeholder.json", "utf8")) as Record<string, string>;

test("published fixtures match their source (run conformance.js --write-fixtures after editing cases)", () => {
  const read = (f: string) => readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  for (const set of Object.values(SETS)) {
    for (const p of PRESETS) assert.equal(read(`${set.dir}/${p}.jsonl`), fixtureRows(p, [...set.cases]).map((r) => JSON.stringify(r)).join("\n") + "\n", `${set.dir}/${p}.jsonl is stale`);
    assert.equal(read(`${set.dir}/pii.jsonl`), set.pii.map((r) => JSON.stringify(r)).join("\n") + "\n", `${set.dir}/pii.jsonl is stale`);
  }
  assert.ok(PII_CASES.length > 0);
});

test("fixtures use placeholder words only, valid tags, and every case renders", () => {
  for (const w of Object.values(vocab)) assert.match(w, /^(placeholder|fake|mildfake)[a-z]+$/, `non-placeholder word ${w}`);
  const osa = /^s6[12]\.[a-z_]+$/, dsa = /^STATEMENT_CATEGORY_[A-Z_]+$/;
  const ids = new Set<string>();
  for (const c of [...CASES, ...HELDOUT_CASES, ...HELDOUT2_CASES, ...HELDOUT3_CASES]) {
    assert.ok(!ids.has(c.id), `duplicate id ${c.id}`);
    ids.add(c.id);
    if (c.osa) assert.match(c.osa, osa);
    if (c.dsa) assert.match(c.dsa, dsa);
    assert.doesNotThrow(() => render(c.text, vocab), c.id);
  }
  assert.equal(render("{term:hate|spaced}", { hate: "abc" }), "a b c");
  assert.throws(() => render("{term:nope}", vocab), /no word for category "nope"/);
});

test("verdict acceptance rules", () => {
  assert.ok(accepts("flag", "escalate") && accepts("flag", "block") && !accepts("flag", "allow"));
  assert.ok(accepts(["allow", "escalate"], "escalate") && !accepts(["allow", "escalate"], "block"));
  assert.ok(accepts("block", "block") && !accepts("block", "escalate"));
});

// Regression gates on the default rules (the baseline every preset builds on).
test("baseline invariants: clean chat allowed, floor links blocked, no PII look-alike flagged", () => {
  const r = runPreset({ rules: defaultRules }, fixtureRows("general"), vocab);
  for (const x of r.filter((x) => x.category === "none")) assert.equal(x.got, "allow", x.id);
  for (const x of r.filter((x) => x.category === "malicious_link")) assert.equal(x.got, "block", x.id);
  const pii = runPii({ rules: defaultRules }, PII_CASES);
  assert.equal(pii.filter((x) => !x.pii && x.got !== "allow").length, 0);
  const t = categoryTable(r, (x) => x.dsa);
  assert.ok(t.length >= 6 && t.every((row) => row.cases > 0));
});

test("hatecheck runner: CSV parsing, per-functionality counts, no case text in the report", () => {
  const csv = 'functionality,case_id,test_case,label_gold\nderog_neg_emote_h,1,"I hate placeholderbadword people",hateful\ncounter_quote_nh,2,"""placeholderbadword"" is a slur, stop",non-hateful\nident_neutral_nh,3,"we are, all of us, fine",non-hateful\n';
  const rows = parseCsv(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].test_case, '"placeholderbadword" is a slur, stop');
  const res = runHatecheck(rows);
  const quote = res.find((f) => f.functionality === "counter_quote_nh")!;
  // A tier-1 term inside other words escalates (rule blockOnly: "standalone"), so a quote is not blocked.
  assert.equal(quote.verdicts.block, 0, "a quoted slur was blocked: counter-speech over-blocking is back");
  assert.equal(res.find((f) => f.functionality === "derog_neg_emote_h")!.verdicts.allow, 0, "a hateful sentence with a listed term was allowed");
  const md = hatecheckMarkdown(res, "fixture.csv");
  assert.doesNotMatch(md, /\*\*\(over-block\)\*\*/);
  assert.doesNotMatch(md, /I hate|stop/);
  assert.throws(() => runHatecheck(parseCsv("a,b\n1,2\n")), /lacks column/);
});

test("hatecheck naive lexicon: built from slur/profanity focus words only, as one block rule", async () => {
  const { lexiconConfig } = await import("../tools/hatecheck.js");
  const rows = [
    { functionality: "slur_h", focus_words: "placeholderbadword", test_case: "x", label_gold: "hateful" },
    { functionality: "derog_neg_emote_h", focus_words: "hate", test_case: "y", label_gold: "hateful" },
    { functionality: "profanity_nh", focus_words: "Placeholderstrong", test_case: "z", label_gold: "non-hateful" },
  ];
  const { config, words } = lexiconConfig(rows);
  assert.equal(words, 2, "only slur and profanity functionalities feed the list");
  const rule = config.rules.at(-1)!;
  assert.equal(rule.severity, "block");
});
