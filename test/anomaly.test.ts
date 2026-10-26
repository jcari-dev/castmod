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

test("real-chat regressions: CJK fullwidth, ideographic stops, flag emoji and hype are not escalated", () => {
  // Every line below was escalated by the first real-chat replay (docs/real-chat.html).
  const c = content();
  for (const text of ["ｗｗｗｗ", "ＣＭ入ったｗ", "２ｐｃつよ", "８８８８８８８８８８８８８８８８", "今日も。。。", "oh。。。", "congrats on 1mill 🇵🇭🇵🇭😁👍🥳", "NOOOOOOOOOOOOOOOO", "SLEEP STREAM LET'S GOOOOOOOOOOOOOOOOOO"]) {
    const r = c.check({ text });
    assert.equal(r.verdict, "allow", `${text}: ${r.reasons}`);
  }
  // Without CJK around it, fullwidth is still a disguise; and folding still sees through flags.
  assert.equal(c.check({ text: "ｆｒｅｅ ｆｏｌｌｏｗｅｒｓ" }).verdict, "escalate");
  assert.ok(c.check({ text: "ｈｅｌｌｏ ｃｈａｔ" }).reasons.includes("shape.styled"));
  assert.ok(c.check({ text: "🇫🇷🇪🇪 followers" }).reasons.includes("spam.engagement_bait"));
});

test("kaomoji are not mixed script, real lookalike words still are", () => {
  const c = content();
  for (const text of ["これは天使(ФωФ)", "希望有！(ｉДｉ）", "(yﾟД ﾟ)yヨウ", "nice (ФωФ) stream"]) {
    const r = c.check({ text });
    assert.ok(!r.reasons.includes("shape.mixed_script"), `${text}: ${r.reasons}`);
  }
  for (const text of ["frее stuff here", "log in to pαypal now", "(ok) then frее stuff"]) {
    assert.ok(c.check({ text }).reasons.includes("shape.mixed_script"), text);
  }
});

test("fullwidth-only text escalates except in a mostly-CJK channel; check and explain agree", () => {
  const c = new Cast({ rules: defaultRules, rate: false, repeat: false });
  let t = T0;
  for (let i = 0; i < 40; i++) c.check({ text: i % 3 ? "今日もかわいい" : "lol nice", channelId: "jp", userId: `u${i}`, timestamp: (t += 500) });
  for (let i = 0; i < 40; i++) c.check({ text: "lol nice play", channelId: "en", userId: `u${i}`, timestamp: (t += 500) });
  for (const [channelId, want] of [["jp", "allow"], ["en", "escalate"], [undefined, "escalate"]] as const) {
    const msg = { text: "ＬＭＡＯ", channelId, userId: "x", timestamp: (t += 500) };
    const e = c.explain(msg);
    const r = c.check(msg);
    assert.equal(r.verdict, want, `${channelId}: ${r.reasons}`);
    assert.equal(e.verdict, want, `explain ${channelId}`);
    assert.equal(r.reasons.includes("shape.styled"), want === "escalate");
  }
  // Math / circled styling is a disguise in any channel.
  assert.equal(c.check({ text: "𝐟𝐫𝐞𝐞 𝐬𝐭𝐮𝐟𝐟", channelId: "jp", userId: "x", timestamp: (t += 500) }).verdict, "escalate");
});
