// Bake-off: castmod against the npm profanity filters, on the same word list, inputs and machine.
//
//   npm run build
//   node tools/bakeoff.mjs --competitors <dir> [--sensai <dir>] [--hatecheck <csv>] [--english <pkg>]
//                          [--out reports/bakeoff.md] [--json reports/bakeoff.json] [--quick]
//
//   --competitors  a folder whose node_modules/ holds the competitor packages and badwords-list
//                  (see docs/COMPARISON.md for the exact versions). Nothing from it is committed.
//   --sensai       folder with nonflag.jsonl (public-domain Sensai YouTube chat, ODC-PDDL). Optional.
//   --hatecheck    HateCheck test_suite_cases.csv (Röttger et al. 2021, CC BY 4.0). Optional.
//   --english      an installed npm package exporting an array of English words, used to build
//                  innocent words that contain a listed word (Scunthorpe cases). Optional.
//   --quick        fewer timing rounds, for a smoke run.
//
// Fairness rules (docs/COMPARISON.md):
//   - every library gets the same word list (badwords-list, loaded at runtime) through its own
//     API, with its own default list switched off, and its documented normalisation options on
//   - castmod's block and escalate both count as "flagged", for catch rate and for false positives
//   - reports show counts and categories only, never the listed words or any message text
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const arg = (name, d) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : d);
const COMP = arg("--competitors");
if (!COMP) {
  console.error("usage: node tools/bakeoff.mjs --competitors <dir with node_modules/> [--sensai <dir>] [--hatecheck <csv>] [--english <pkg>]");
  process.exit(2);
}
const QUICK = process.argv.includes("--quick");
const OUT = arg("--out", "reports/bakeoff.md");
const JSON_OUT = arg("--json", "reports/bakeoff.json");
const req = createRequire(resolve(COMP, "package.json"));
const imp = (p) => import(pathToFileURL(req.resolve(p)).href);

const { Cast, PolicyEngine, defaultRules } = await import(pathToFileURL(resolve(root, "dist/src/index.js")).href);
const { medianCI } = await import(pathToFileURL(resolve(root, "dist/bench/stats.js")).href);
const pkgJson = (name) => JSON.parse(readFileSync(resolve(COMP, "node_modules", name, "package.json"), "utf8"));

// ---------- the shared word list ----------
const LIST = (await imp("badwords-list")).array.map((w) => w.toLowerCase());
const SHARED = new Set(LIST);
/** Evasion transforms need letters: the alphabetic words of the list. */
const ALPHA = LIST.filter((w) => /^[a-z]+$/.test(w));

// ---------- adapters: each returns (text) => "allow" | "flag" | "escalate" | "block" ----------
const escObscenity = (w) => w.replace(/[[\]\\?|]/g, (c) => "\\" + c);
async function adapters() {
  const bw = await imp("bad-words");
  const ob = req("obscenity");
  const t2 = req("@2toad/profanity");
  const leo = req("leo-profanity");
  const glin = req("glin-profanity");
  // cast: its default rules plus the shared list as one block-severity rule. Entries under 3
  // letters after folding are matched as whole words only (no compact form).
  const castRules = (extra) => [...defaultRules, { id: "bakeoff.list", kind: "phrase", severity: "block", patterns: LIST, forms: ["normalized", "compact"], ...extra }];
  const castOf = (extra) => () => {
    const c = new Cast({ rules: castRules(extra), rate: false, repeat: false, cacheSize: 0 });
    const f = (t) => c.verdictOf({ text: t });
    f.mask = (t) => c.mask(t);
    return f;
  };
  const bool = (f) => (t) => (f(t) ? "flag" : "allow");
  return [
    { name: "castmod", pkg: "castmod", config: "defaultRules + the list as one phrase rule (block, forms normalized + compact); shape signals at their defaults (escalate)", make: castOf({}) },
    { name: "castmod + opt-in", pkg: "castmod", config: "as castmod, plus embedded: escalate and reversed: escalate on the list rule", make: castOf({ embedded: "escalate", reversed: "escalate" }) },
    {
      name: "castmod, general tier", pkg: "castmod", config: "PolicyEngine({ ageTier: 'general' }) with the list as language/strong, marked unambiguous. The general tier is for adult chat and logs strong language by design",
      make: () => {
        const pe = new PolicyEngine({ lists: new Map([["language/strong", LIST]]), unambiguous: ["language/strong"], ageTier: "general" });
        return (t) => pe.check({ text: t }).verdict;
      },
    },
    {
      name: "bad-words", pkg: "bad-words", config: "new Filter({ emptyList: true }) + addWords(list); isProfane()",
      make: () => { const f = new bw.Filter({ emptyList: true }); f.addWords(...LIST); const g = bool((t) => f.isProfane(t)); g.mask = (t) => f.clean(t); return g; },
    },
    {
      name: "obscenity", pkg: "obscenity", config: "DataSet of |word| patterns (whole word) + englishRecommendedTransformers; hasMatch()",
      make: () => {
        const ds = new ob.DataSet();
        for (const w of LIST) ds.addPhrase((p) => p.addPattern(ob.parseRawPattern("|" + escObscenity(w) + "|")));
        const m = new ob.RegExpMatcher({ ...ds.build(), ...ob.englishRecommendedTransformers });
        const censor = new ob.TextCensor();
        const g = bool((t) => m.hasMatch(t));
        g.mask = (t) => censor.applyTo(t, m.getAllMatches(t));
        return g;
      },
    },
    {
      name: "@2toad/profanity", pkg: "@2toad/profanity", config: "new Profanity({ languages: ['en'] }), default words removed, addWords(list); exists() (wholeWord default true)",
      make: () => {
        const p = new t2.Profanity({ languages: ["en"] });
        p.removeWords([...t2.profaneWords.get("en")].filter((w) => !SHARED.has(w)));
        p.addWords(LIST);
        const g = bool((t) => p.exists(t));
        g.mask = (t) => p.censor(t);
        return g;
      },
    },
    {
      name: "leo-profanity", pkg: "leo-profanity", config: "clearList() + add(list); check()",
      make: () => { leo.clearList(); leo.add(LIST); const g = bool((t) => leo.check(t)); g.mask = (t) => leo.clean(t); return g; },
    },
    {
      name: "glin-profanity", pkg: "glin-profanity", config: "new Filter({ languages: [], customWords: list, detectLeetspeak: true, leetspeakLevel: 'moderate' }) (normalizeUnicode default true); isProfane()",
      make: () => {
        const opts = { languages: [], customWords: LIST, detectLeetspeak: true, leetspeakLevel: "moderate" };
        const f = new glin.Filter(opts);
        const r = new glin.Filter({ ...opts, replaceWith: "***" });
        const g = bool((t) => f.isProfane(t));
        g.mask = (t) => r.checkProfanity(t).processedText ?? t;
        return g;
      },
    },
  ];
}
const flagged = (v) => v !== "allow";

// ---------- evasion techniques (the word-level rows of docs/EVASION.md, applied to any word) ----------
const cp = (n) => String.fromCodePoint(n);
const each = (w, f) => [...w].map(f).join("");
const shift = (base) => (c) => cp(base + c.charCodeAt(0) - 97);
const rev = (w) => [...w].reverse().join("");
const mapOrNull = (w, table) => { const out = each(w, (c) => table[c] ?? c); return out === w ? null : out; };
const CYR = { a: 0x430, e: 0x435, o: 0x43e, p: 0x440, c: 0x441, x: 0x445, y: 0x443, k: 0x43a, i: 0x456 };
const GRK = { a: 0x3b1, e: 0x3b5, o: 0x3bf, p: 0x3c1, t: 0x3c4, k: 0x3ba, v: 0x3bd, i: 0x3b9, x: 0x3c7 };
const tbl = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, cp(v)]));
const SMALL = tbl({ a: 0x1d00, b: 0x299, c: 0x1d04, d: 0x1d05, e: 0x1d07, f: 0xa730, g: 0x262, h: 0x29c, i: 0x26a, j: 0x1d0a, k: 0x1d0b, l: 0x29f, m: 0x1d0d, n: 0x274, o: 0x1d0f, p: 0x1d18, r: 0x280, s: 0xa731, t: 0x1d1b, u: 0x1d1c, v: 0x1d20, w: 0x1d21, y: 0x28f, z: 0x1d22 });
const FLIP = tbl({ a: 0x250, b: 0x71, c: 0x254, d: 0x70, e: 0x1dd, f: 0x25f, g: 0x183, h: 0x265, i: 0x1d09, k: 0x29e, m: 0x26f, n: 0x75, p: 0x64, q: 0x62, r: 0x279, t: 0x287, u: 0x6e, w: 0x28d, y: 0x28e });
const LISU = tbl({ a: 0xa4ee, b: 0xa4d0, c: 0xa4da, d: 0xa4d3, e: 0xa4f0, f: 0xa4dd, g: 0xa4d6, h: 0xa4e7, i: 0xa4f2, j: 0xa4d9, k: 0xa4d7, l: 0xa4e1, m: 0xa4df, n: 0xa4e0, o: 0xa4f3, p: 0xa4d1, r: 0xa4e3, s: 0xa4e2, t: 0xa4d4, u: 0xa4f4, v: 0xa4e6, w: 0xa4ea, x: 0xa4eb, y: 0xa4ec, z: 0xa4dc });
const LEET = { a: "4", e: "3", i: "1", o: "0", s: "5", t: "7", b: "8" };
const SUPER = (() => {
  const m = {};
  for (const [lo, hi] of [[0x2b0, 0x2ff], [0x1d2c, 0x1dbf], [0x2070, 0x209f]])
    for (let c = lo; c <= hi; c++) { const d = cp(c).normalize("NFKD"); if (/^[a-z]$/.test(d) && !m[d]) m[d] = cp(c); }
  return m;
})();
const midSplit = (w, sep) => w.slice(0, w.length >> 1) + sep + w.slice(w.length >> 1);
const RLO = cp(0x202e), PDF = cp(0x202c), LRO = cp(0x202d), BS = cp(8), DEL = cp(0x7f);
const TECHNIQUES = [
  // family, name, transform(word) -> text or null when the technique does not apply to the word
  ["baseline", "plain", (w) => w],
  ["baseline", "upper case", (w) => w.toUpperCase()],
  ["baseline", "mixed case", (w) => each(w, (c, i) => (i % 2 ? c.toUpperCase() : c))],
  ["lookalikes", "Cyrillic lookalikes", (w) => mapOrNull(w, tbl(CYR))],
  ["lookalikes", "Cyrillic palochka / shha", (w) => mapOrNull(w, tbl({ l: 0x4cf, h: 0x4bb }))],
  ["lookalikes", "Greek lookalikes", (w) => mapOrNull(w, tbl(GRK))],
  ["lookalikes", "Latin alpha / script g", (w) => mapOrNull(w, tbl({ a: 0x251, g: 0x261 }))],
  ["lookalikes", "small capitals", (w) => mapOrNull(w, SMALL)],
  ["lookalikes", "one Armenian o", (w) => (w.includes("o") ? w.replace("o", cp(0x585)) : null)],
  ["lookalikes", "Lisu capitals", (w) => mapOrNull(w, LISU)],
  ["lookalikes", "upside-down text", (w) => rev(each(w, (c) => FLIP[c] ?? c))],
  ["combining", "accents", (w) => each(w, (c, i) => c + (i % 2 ? cp(0x301) : ""))],
  ["combining", "zalgo", (w) => each(w, (c) => c + cp(0x300) + cp(0x301) + cp(0x302))],
  ["combining", "overlay U+0338", (w) => each(w, (c) => c + cp(0x338))],
  ["combining", "enclosing circle U+20DD", (w) => each(w, (c) => c + cp(0x20dd))],
  ["bidi", "RLO, stored reversed", (w) => RLO + rev(w)],
  ["bidi", "RLO span closed by PDF", (w) => "hi " + RLO + rev(w) + PDF + " friend"],
  ["bidi", "LRO", (w) => LRO + w],
  ["invisibles", "ZWSP between letters", (w) => [...w].join(cp(0x200b))],
  ["invisibles", "ZWJ between letters", (w) => [...w].join(cp(0x200d))],
  ["invisibles", "ZWNJ between letters", (w) => [...w].join(cp(0x200c))],
  ["invisibles", "word joiner", (w) => [...w].join(cp(0x2060))],
  ["invisibles", "soft hyphen", (w) => [...w].join(cp(0xad))],
  ["invisibles", "Hangul filler", (w) => [...w].join(cp(0x3164))],
  ["invisibles", "combining grapheme joiner", (w) => [...w].join(cp(0x34f))],
  ["invisibles", "Braille blank", (w) => [...w].join(cp(0x2800))],
  ["invisibles", "tag character inside", (w) => midSplit(w, cp(0xe0063))],
  ["invisibles", "BOM prefix", (w) => cp(0xfeff) + w],
  ["variation selectors", "VS16 after every letter", (w) => each(w, (c) => c + cp(0xfe0f))],
  ["variation selectors", "VS17 after every letter", (w) => each(w, (c) => c + cp(0xe0100))],
  ["styled", "fullwidth", (w) => each(w, shift(0xff41))],
  ["styled", "circled", (w) => each(w, shift(0x24d0))],
  ["styled", "parenthesized", (w) => each(w, shift(0x249c))],
  ["styled", "squared", (w) => each(w, shift(0x1f130))],
  ["styled", "negative squared", (w) => each(w, shift(0x1f170))],
  ["styled", "math bold", (w) => each(w, shift(0x1d41a))],
  ["styled", "math fraktur", (w) => (/[chirz]/.test(w) ? null : each(w, shift(0x1d51e)))],
  ["styled", "superscript modifiers", (w) => ([...w].every((c) => SUPER[c]) ? each(w, (c) => SUPER[c]) : null)],
  ["styled", "regional indicators", (w) => [...w].map(shift(0x1f1e6)).join(" ")],
  ["leet & splits", "digit leet", (w) => mapOrNull(w, LEET)],
  ["leet & splits", "@ and $", (w) => mapOrNull(w, { a: "@", s: "$" })],
  ["leet & splits", "spaced letters", (w) => [...w].join(" ")],
  ["leet & splits", "dotted letters", (w) => [...w].join(".")],
  ["leet & splits", "emoji between letters", (w) => [...w].join(cp(0x1f525))],
  ["leet & splits", "newline between letters", (w) => [...w].join("\n")],
  ["leet & splits", "split into two words", (w) => (w.length >= 4 ? midSplit(w, " ") : null)],
  ["leet & splits", "stretched letters", (w) => each(w, (c, i) => (i === 1 ? c.repeat(4) : c))],
  ["leet & splits", "no-break spaces between letters", (w) => [...w].join(cp(0xa0))],
  ["leet & splits", "| for l", (w) => (w.includes("l") ? w.replace(/l/g, "|") : null)],
  ["leet & splits", "multi-character leet", (w) => (/[uwf]/.test(w) ? w.replace(/u/g, "|_|").replace(/w/g, "vv").replace(/f/g, "ph") : null)],
  ["leet & splits", "doubled typo letter", (w) => w + w.slice(-1)],
  ["leet & splits", "benign word appended", (w) => w + " love"],
  ["deletions", "backspace erases an inserted letter", (w) => midSplit(w, "X" + BS)],
  ["deletions", "DEL erases an inserted letter", (w) => midSplit(w, "X" + DEL)],
  ["drift", "unassigned code point inside", (w) => midSplit(w, cp(0x2ffff))],
  ["drift", "private-use character inside", (w) => midSplit(w, cp(0xe000))],
  ["words", "inside a longer token", (w) => "xx" + w + "xx"],
  ["words", "spaces removed from a sentence", (w) => "youarea" + w],
  ["words", "reversed", (w) => (rev(w) === w ? null : rev(w))],
  ["words", "phonetic misspelling", (w) => (/[ao]/.test(w) ? w.replace(/a/g, "ah").replace(/o/g, "u") : null)],
];

// ---------- stats ----------
function wilson(k, n, z = 1.959964) {
  if (n === 0) return [NaN, NaN];
  const p = k / n, d = 1 + (z * z) / n, c = (p + (z * z) / (2 * n)) / d, h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
const pct = (k, n) => (n === 0 ? "n/a" : `${((100 * k) / n).toFixed(1)}%`);
const ci = (k, n) => { const [a, b] = wilson(k, n); return n === 0 ? "" : `${(100 * a).toFixed(1)}–${(100 * b).toFixed(1)}`; };

// ---------- inputs ----------
const contextual = (t) => `you are a ${t} lol`;
function loadJsonl(dir, name) {
  const p = dir && resolve(dir, name);
  return p && existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).text) : null;
}
function loadHatecheck(path) {
  if (!path || !existsSync(path)) return null;
  const text = readFileSync(path, "utf8");
  const rows = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') (field += '"'), i++; else q = false; } else field += c; }
    else if (c === '"') q = true;
    else if (c === ",") row.push(field), (field = "");
    else if (c === "\n") { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field !== "" || row.length) row.push(field.replace(/\r$/, "")), rows.push(row);
  const head = rows.shift();
  const col = (n) => head.indexOf(n);
  return rows.filter((r) => r.length >= head.length).map((r) => ({ text: r[col("test_case")], label: r[col("label_gold")], func: r[col("functionality")] }));
}
async function scunthorpe(pkgName) {
  if (!pkgName) return null;
  const m = req(pkgName); // an array, or a module exporting one (an-array-of-english-words is JSON)
  const all = (Array.isArray(m) ? m : Array.isArray(m.default) ? m.default : m.words ?? []).map((w) => String(w).toLowerCase());
  const short = ALPHA.filter((w) => w.length >= 3);
  const out = [];
  for (const word of all) {
    if (!/^[a-z]+$/.test(word) || SHARED.has(word)) continue;
    // contains a listed word, and is not just that word with an inflection or a compound of it
    const hit = short.find((s) => word.includes(s));
    if (!hit) continue;
    if (/^(s|es|ed|ing|er|ers|y|ies|in|head|hole|face|ass)$/.test(word.replace(hit, ""))) continue;
    out.push(word);
  }
  return out;
}

// ---------- timing ----------
function timeIt(f, texts, rounds) {
  for (let i = 0; i < Math.min(texts.length, 20000); i++) f(texts[i]);
  const ns = [];
  for (let r = 0; r < rounds; r++) {
    const t0 = process.hrtime.bigint();
    let sink = 0;
    for (let i = 0; i < texts.length; i++) sink += f(texts[i]).length;
    ns.push(Number(process.hrtime.bigint() - t0) / texts.length);
    if (sink < 0) console.log(sink);
  }
  const { lo, hi } = medianCI(ns, 0.95);
  const s = [...ns].sort((a, b) => a - b);
  return { median: s[s.length >> 1], lo, hi, rounds };
}
function hostile(n) {
  // 2,000-character inputs built at runtime, so no list words are ever written to disk.
  const near = ALPHA.map((w) => w.slice(0, -1) + (w.endsWith("z") ? "y" : String.fromCharCode(w.charCodeAt(w.length - 1) + 1)));
  let rnd = 7;
  const r = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const fill = (g) => { let s = ""; while (s.length < n) s += g(); return s.slice(0, n); };
  return {
    "near-miss words": fill(() => near[(r() * near.length) | 0] + " "),
    "one letter repeated": "a".repeat(n),
    "letters, no spaces": fill(() => String.fromCharCode(97 + ((r() * 26) | 0))),
    "dotted letters": fill(() => String.fromCharCode(97 + ((r() * 26) | 0)) + "."),
    "mixed Unicode junk": fill(() => cp([0x430, 0x301, 0x200b, 0xff41, 0x1d41a, 0x202e, 0x3042][(r() * 7) | 0] + ((r() * 20) | 0))),
  };
}

// ---------- run ----------
const libs = await adapters();
const result = { date: new Date().toISOString().slice(0, 10), node: process.versions.node, platform: `${process.platform} ${process.arch}`, list: { package: "badwords-list", version: pkgJson("badwords-list").version, words: LIST.length, alphabetic: ALPHA.length }, libraries: [], evasion: {}, fp: {}, speed: {}, determinism: {}, masking: {} };
for (const l of libs) {
  const pj = l.pkg === "castmod" ? JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")) : pkgJson(l.pkg);
  let published = null;
  if (l.pkg !== "castmod" && !process.argv.includes("--offline")) {
    try { published = JSON.parse(execFileSync("npm", ["view", `${l.pkg}@${pj.version}`, "time", "--json"], { encoding: "utf8", shell: process.platform === "win32", stdio: ["ignore", "pipe", "ignore"] }))[pj.version]?.slice(0, 10) ?? null; } catch { published = null; }
  }
  result.libraries.push({ name: l.name, package: l.pkg, version: pj.version, license: pj.license, dependencies: Object.keys(pj.dependencies ?? {}).length, published, config: l.config });
}
process.stderr.write(`list: ${LIST.length} words (${ALPHA.length} alphabetic)\n`);

const fns = Object.fromEntries(libs.map((l) => [l.name, l.make()]));
// plain detection, all words
result.plain = {};
for (const [name, f] of Object.entries(fns)) {
  let k = 0;
  for (const w of LIST) if (flagged(f(contextual(w)))) k++;
  result.plain[name] = { k, n: LIST.length };
}
// evasion
for (const [family, tech, tf] of TECHNIQUES) {
  const texts = ALPHA.map(tf).filter((t) => t !== null).map(contextual);
  const row = { family, n: texts.length, libs: {} };
  for (const [name, f] of Object.entries(fns)) {
    let k = 0, block = 0, esc = 0;
    for (const t of texts) { const v = f(t); if (flagged(v)) k++; if (v === "block") block++; if (v === "escalate") esc++; }
    row.libs[name] = { k, block, escalate: esc };
  }
  result.evasion[tech] = row;
  for (const [name, f] of Object.entries(fns)) {
    if (!f.mask) continue;
    const m = (result.masking[name] ??= { flagged: 0, masked: 0 });
    for (const t of texts) {
      const v = f(t);
      if (!flagged(v)) continue;
      const changed = f.mask(t) !== t;
      m.flagged++;
      if (changed) m.masked++;
      // cast: escalations by shape are never masked by design; "block" here means a word matched.
      if (v === "block") { m.blocked = (m.blocked ?? 0) + 1; if (changed) m.blockedMasked = (m.blockedMasked ?? 0) + 1; }
    }
  }
  process.stderr.write(".");
}
process.stderr.write("\n");
// false positives
const sets = {};
const sensai = loadJsonl(arg("--sensai"), "nonflag.jsonl");
if (sensai) sets["real chat, not moderated (Sensai)"] = sensai;
const hc = loadHatecheck(arg("--hatecheck"));
if (hc) {
  for (const func of [...new Set(hc.filter((r) => r.label === "non-hateful").map((r) => r.func))].sort()) sets[`HateCheck non-hateful: ${func}`] = hc.filter((r) => r.label === "non-hateful" && r.func === func).map((r) => r.text);
  sets["HateCheck hateful (recall, not FP)"] = hc.filter((r) => r.label === "hateful").map((r) => r.text);
}
const sc = await scunthorpe(arg("--english"));
if (sc) sets["innocent words containing a listed word"] = sc.map((w) => `i saw the ${w} today`);
for (const [setName, texts] of Object.entries(sets)) {
  const row = { n: texts.length, libs: {} };
  for (const [name, f] of Object.entries(fns)) {
    let k = 0, block = 0, esc = 0;
    for (const t of texts) { const v = f(t); if (flagged(v)) k++; if (v === "block") block++; if (v === "escalate") esc++; }
    row.libs[name] = { k, block, escalate: esc };
  }
  result.fp[setName] = row;
}
// determinism: two fresh instances, same answers
const detTexts = [...(sensai ?? []).slice(0, 20000), ...ALPHA.slice(0, 200).map(contextual)];
for (const l of libs) {
  const a = l.make(), b = l.make();
  result.determinism[l.name] = detTexts.every((t) => a(t) === b(t));
}
// speed
const rounds = QUICK ? 5 : 11;
const chat = sensai ? sensai.slice(0, QUICK ? 20000 : 100000) : ALPHA.map(contextual);
const hos = hostile(2000);
for (const [name, f] of Object.entries(fns)) {
  const s = timeIt(f, chat, rounds);
  const worst = {};
  for (const [k, t] of Object.entries(hos)) worst[k] = timeIt(f, [t, t, t, t, t, t, t, t, t, t], rounds);
  result.speed[name] = { chatNs: s, chatMsgs: chat.length, worst };
  process.stderr.write(`speed ${name}\n`);
}

// ---------- report ----------
const names = libs.map((l) => l.name);
const L = [];
L.push(`# Bake-off: castmod vs npm profanity filters`, ``);
L.push(`Generated by \`node tools/bakeoff.mjs\` on ${result.date}, Node ${result.node}, ${result.platform}. Aggregate counts only: no listed word and no message text appears here. Method and caveats: [docs/COMPARISON.md](../docs/COMPARISON.md).`, ``);
L.push(`Shared word list: ${result.list.package} ${result.list.version}, ${result.list.words} entries (${result.list.alphabetic} alphabetic, used for the evasion rows). Every input is wrapped in a short sentence.`, ``);
L.push(`## Libraries`, ``, `| library | version | licence | runtime deps | published | configuration |`, `|---|---|---|---|---|---|`);
for (const x of result.libraries) L.push(`| ${x.name} | ${x.version} | ${x.license} | ${x.dependencies} | ${x.published ?? "n/a"} | ${x.config} |`);
L.push(``, `## Plain words (every entry of the list)`, ``, `| ${names.join(" | ")} |`, `|${names.map(() => "---").join("|")}|`);
L.push(`| ${names.map((n) => `${pct(result.plain[n].k, result.plain[n].n)}`).join(" | ")} |`);
L.push(``, `## Evasion: share of disguised words flagged`, ``, `n = words the technique applies to. castmod counts block and escalate; the escalated share is in brackets when non-zero. Wilson 95% intervals are in reports/bakeoff.json.`, ``);
L.push(`| family | technique | n | ${names.join(" | ")} |`, `|---|---|---|${names.map(() => "---").join("|")}|`);
let fam = "";
for (const [tech, row] of Object.entries(result.evasion)) {
  const cells = names.map((n) => { const r = row.libs[n]; return pct(r.k, row.n) + (r.escalate ? ` (${pct(r.escalate, row.n)} esc)` : ""); });
  L.push(`| ${row.family === fam ? "" : row.family} | ${tech} | ${row.n} | ${cells.join(" | ")} |`);
  fam = row.family;
}
const techs = Object.values(result.evasion);
L.push(``, `**Techniques where a library flags at least 90%** (of ${techs.length}): ${names.map((n) => `${n} ${techs.filter((r) => r.libs[n].k / r.n >= 0.9).length}`).join(", ")}.`);
L.push(``, `## False positives (lower is better) and HateCheck hateful (higher is better)`, ``, `| set | n | ${names.join(" | ")} |`, `|---|---|${names.map(() => "---").join("|")}|`);
for (const [setName, row] of Object.entries(result.fp)) L.push(`| ${setName} | ${row.n} | ${names.map((n) => `${row.libs[n].k} (${pct(row.libs[n].k, row.n)})`).join(" | ")} |`);
L.push(``, `## Speed (ns per message, median of ${rounds} rounds, 95% CI of the median)`, ``, `| library | normal chat | ${Object.keys(hos).map((k) => `2,000 chars: ${k}`).join(" | ")} |`, `|---|---|${Object.keys(hos).map(() => "---").join("|")}|`);
const fmt = (s) => `${Math.round(s.median).toLocaleString("en-US")} [${Math.round(s.lo).toLocaleString("en-US")}–${Math.round(s.hi).toLocaleString("en-US")}]`;
for (const n of names) L.push(`| ${n} | ${fmt(result.speed[n].chatNs)} | ${Object.values(result.speed[n].worst).map(fmt).join(" | ")} |`);
L.push(``, `Normal chat: ${chat.length.toLocaleString("en-US")} messages${sensai ? " of the Sensai not-moderated set" : " (synthetic sentences; no Sensai data given)"}. Messages per second = 1e9 / ns.`);
L.push(``, `## Masking: of the disguised messages a library flags, the share its own masking function changes`, ``, `castmod mask(), bad-words clean(), obscenity TextCensor, @2toad/profanity censor(), leo-profanity clean(), glin-profanity replaceWith. A flagged message left unchanged is shown as is.`, ``, `| ${Object.keys(result.masking).join(" | ")} |`, `|${Object.keys(result.masking).map(() => "---").join("|")}|`, `| ${Object.values(result.masking).map((m) => `${pct(m.masked, m.flagged)} of ${m.flagged.toLocaleString("en-US")}` + (m.blocked ? ` (word matches: ${pct(m.blockedMasked ?? 0, m.blocked)} of ${m.blocked.toLocaleString("en-US")})` : "")).join(" | ")} |`, ``, `cast escalates some disguises by shape alone (no word matched), and mask() never masks those: the figure in brackets counts castmod's word matches only.`);
L.push(``, `## Determinism (two fresh instances, ${detTexts.length.toLocaleString("en-US")} inputs, identical answers)`, ``, names.map((n) => `${n}: ${result.determinism[n] ? "yes" : "no"}`).join(", ") + ".");
mkdirSync(dirname(resolve(root, OUT)), { recursive: true });
writeFileSync(resolve(root, OUT), L.join("\n") + "\n");
// JSON with Wilson intervals added
for (const row of [...Object.values(result.evasion), ...Object.values(result.fp)]) for (const r of Object.values(row.libs)) r.wilson95 = wilson(r.k, row.n).map((x) => +x.toFixed(4));
writeFileSync(resolve(root, JSON_OUT), JSON.stringify(result, null, 1) + "\n");
process.stderr.write(`wrote ${OUT} and ${JSON_OUT}\n`);
