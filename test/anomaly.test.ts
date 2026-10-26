import { test } from "node:test";
import assert from "node:assert/strict";
import { Cast, defaultRules } from "../src/index.js";

const T0 = 1_700_000_000_000;
const content = (extra = {}) => new Cast({ rules: defaultRules, rate: false, repeat: false, anomaly: { unusualScript: "off" }, ...extra });

test("weird shape escalates (never blocks): mixed script, styled, zalgo", () => {
  const c = content();
  const cases: [string, string][] = [
    ["frее stuff here", "shape.mixed_script"], // Cyrillic е inside a Latin word
    ["log in to pαypal now", "shape.mixed_script"], // Greek α
    ["𝐟𝐫𝐞𝐞 𝐬𝐭𝐮𝐟𝐟", "shape.styled"],
    ["ｈｅｌｌｏ ｃｈａｔ", "shape.styled"],
    ["z̷̢͎a̵̡l̴̢g̸̡o̶̢ text", "shape.zalgo"],
  ];
  for (const [text, reason] of cases) {
    const r = c.check({ text });
    assert.equal(r.verdict, "escalate", text);
    assert.ok(r.reasons.includes(reason), `${text}: ${r.reasons}`);
  }
});

test("normal multilingual and accented text is not weird", () => {
  const c = content();
  for (const text of ["привет как дела", "Москва передает привет", "naïve café façade", "今日は良い天気ですね", "안녕하세요 여러분", "hola ¿qué tal?", "καλησπέρα σας", "ok ™ ©"]) {
    const r = c.check({ text });
    assert.equal(r.verdict, "allow", `${text}: ${r.reasons}`);
  }
});

test("weird-shape actions are configurable (log / off)", () => {
  assert.deepEqual(content({ anomaly: { mixedScript: "log", unusualScript: "off" } }).check({ text: "frее stuff" }).verdict, "allow");
  assert.ok(content({ anomaly: { mixedScript: "log", unusualScript: "off" } }).check({ text: "frее stuff" }).reasons.includes("shape.mixed_script"));
  assert.deepEqual(content({ anomaly: { mixedScript: "off", unusualScript: "off" } }).check({ text: "frее stuff" }).reasons, []);
});

test("weird shape never blocks on its own, even combined", () => {
  const r = content().check({ text: "𝐟𝐫𝐞𝐞 frее z̷̢͎a̵̡l̴̢g̸̡o̶̢" });
  assert.equal(r.verdict, "escalate");
});

test("unusual script: Cyrillic in an English channel escalates; a bilingual channel learns it", () => {
  const mk = () => new Cast({ rules: [], rate: false, repeat: false });
  const english = mk();
  for (let t = 0; t < 60_000; t += 300) english.verdictOf({ text: `english chat line ${t}`, userId: `u${t % 50}`, channelId: "en", timestamp: T0 + t });
  const r = english.check({ text: "привет всем как дела", userId: "x", channelId: "en", timestamp: T0 + 60_000 });
  assert.equal(r.verdict, "escalate");
  assert.ok(r.reasons.includes("behavior.unusual_script"));

  const mixed = mk();
  for (let t = 0; t < 60_000; t += 300) {
    const text = (t / 300) % 3 === 0 ? `привет это чат ${t}` : `english chat line ${t}`;
    mixed.verdictOf({ text, userId: `u${t % 50}`, channelId: "bi", timestamp: T0 + t });
  }
  assert.equal(mixed.check({ text: "привет всем как дела", userId: "x", channelId: "bi", timestamp: T0 + 60_000 }).verdict, "allow");
});

test("unusual script needs a warm channel and enough foreign letters", () => {
  const c = new Cast({ rules: [], rate: false, repeat: false });
  assert.equal(c.verdictOf({ text: "привет всем", userId: "a", channelId: "new", timestamp: T0 }), "allow"); // cold start
  for (let t = 0; t < 60_000; t += 300) c.verdictOf({ text: `english chat ${t}`, userId: `u${t % 9}`, channelId: "new", timestamp: T0 + t });
  assert.equal(c.verdictOf({ text: "ok да", userId: "a", channelId: "new", timestamp: T0 + 60_000 }), "allow"); // 2 letters < 3
});
