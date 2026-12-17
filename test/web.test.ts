/**
 * Same verdicts everywhere, the browser half:
 *  - castmod/web imports no Node-only module (walks the compiled import graph)
 *  - the browser recipe (examples/browser/app.mjs) works
 *  - the playground's compiled browser bundle (playground/castmod-playground.html) gives the same
 *    verdicts, scores, reasons and fingerprint as the Node engine on a mixed corpus
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { Cast, defaultRules } from "../src/index.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

test("castmod/web has no Node-only imports anywhere in its graph", () => {
  const seen = new Set<string>();
  const bad: string[] = [];
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)[^"';]*?from\s+["']([^"']+)["']/g)) {
      const spec = m[1];
      if (spec.startsWith("node:") || /^(http|net|fs|buffer|child_process|crypto|os|path)$/.test(spec)) bad.push(`${file.slice(root.length)} -> ${spec}`);
      else if (spec.startsWith(".")) walk(resolve(dirname(file), spec));
    }
  };
  walk(resolve(root, "dist/src/web.js"));
  assert.ok(seen.size > 5, "import graph not walked");
  assert.deepEqual(bad, []);
});

test("examples/browser/app.mjs: chat filter hints per verdict", async () => {
  const { createChatFilter } = await import(pathToFileURL(resolve(root, "examples/browser/app.mjs")).href);
  const check = createChatFilter();
  assert.deepEqual(check("hello"), { verdict: "allow", reasons: [], hint: "" });
  assert.equal(check("FR33 f.o.l.l.o.w.e.r.s").verdict, "escalate");
  assert.equal(check("p l a c e h o l d e r b a d w o r d").hint, "This message can't be sent.");
});

const CORPUS = [
  "hello chat!", "gg that clutch was insane", "LETS GOOOOOOOOOOOOO", "FR33 f.o.l.l.o.w.e.r.s at my channel",
  "p l a c e h o l d e r b a d w o r d", "you plаcеholdеrbаdword", "ｐｌａｃｅｈｏｌｄｅｒｂａｄｗｏｒｄ", "placeholder\u200bbad\u2060word",
  "log in to pαypal now", "𝐟𝐫𝐞𝐞 𝐬𝐭𝐮𝐟𝐟 𝐡𝐞𝐫𝐞", "z̷̢͎a̵̡l̴̢g̸̡o̶̢ is here", "never send btc to strangers", "new video https://bit.ly/3xmpl",
  "free nitro https://gift.free-nitro.example/claim", "claim at spam-dоmain.example", "clip: https://clips.twitch.tv/FunnyClip",
  "こんにちは ｗｗｗ ８８８", "(ФωФ) nice", "🇫🇷🇪🇪 🇫🇴🇱🇱🇴🇼🇪🇷🇸", "x".repeat(5000), "", "dm me for promo",
];

test("playground browser bundle gives byte-identical results to the Node engine", () => {
  const html = readFileSync(resolve(root, "playground/castmod-playground.html"), "utf8");
  const start = html.indexOf("function __req(id) {");
  const end = html.indexOf('const castLib = __req("src/browser");');
  assert.ok(start > 0 && end > start, "bundle markers not found; rebuild with npm run build:playground");
  const loader = "const __defs = {};\nfunction define(id, deps, f) { __defs[id] = { deps, f, exports: null }; }\n";
  const ctx = vm.createContext({ TextEncoder, TextDecoder, atob, btoa, console });
  vm.runInContext(loader + html.slice(start, end) + '\nglobalThis.castLib = __req("src/browser");', ctx);
  const lib = (ctx as unknown as { castLib: { Cast: new (c: unknown) => Cast; defaultRules: unknown } }).castLib;
  const web = new lib.Cast({ rules: lib.defaultRules });
  const node = new Cast({ rules: defaultRules });
  assert.equal(web.fingerprint, node.fingerprint, "bundle is stale or differs: npm run build:playground");
  CORPUS.forEach((text, i) => {
    const msg = { text, userId: `u${i % 5}`, channelId: "golden", timestamp: 1767225600000 + i * 700 };
    assert.deepEqual(JSON.stringify(web.check(msg)), JSON.stringify(node.check(msg)), `differs on ${JSON.stringify(text.slice(0, 40))}`);
  });
});
