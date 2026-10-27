import { test } from "node:test";
import assert from "node:assert/strict";
import { CompiledRegex, RegexSyntaxError } from "../src/regex.js";
import { Rng } from "../tools/rng.js";

// CompiledRegex.minLength (shortest match) must be sound for the lazy DFA: any input the DFA
// matches has length >= minLength, and DFA == NFA everywhere.
test("compat: lazy DFA + minLength", () => {
  const r = new Rng(77);
  const atoms = ["a", "b", " ", "\\d", "\\w", "[ab]", ".", "\\b", "^", "$"];
  let checked = 0;
  for (let i = 0; i < 2000; i++) {
    let p = "";
    for (let k = 1 + r.int(5); k > 0; k--) {
      const a = r.pick(atoms);
      p += a === "\\b" ? a : a + r.pick(["", "", "*", "+", "?", "{2}", "{1,3}"]);
    }
    let re: CompiledRegex;
    try { re = new CompiledRegex(p); } catch (e) { if (e instanceof RegexSyntaxError) continue; throw e; }
    assert.equal(typeof re.minLength, "number");
    for (let j = 0; j < 20; j++) {
      const s = Array.from({ length: r.int(14) }, () => r.pick(["a", "b", " ", "1", "x"])).join("");
      const d = re.testString(s), n = re.testString(s, "nfa");
      assert.equal(d, n, `/${p}/ ${JSON.stringify(s)}`);
      if (d) {
        // Some substring of s matches; the whole input must be at least that long.
        assert.ok(s.length >= re.minLength, `/${p}/ matched ${JSON.stringify(s)} shorter than minLength ${re.minLength}`);
      }
      checked++;
    }
  }
  assert.ok(checked > 20_000);
});
