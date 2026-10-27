// Ablation study for docs/EVASION.md: what breaks, and what it costs, without each mechanism.
// Each variant is a copy of the built engine (dist/) with one mechanism switched off by a source
// patch, so the shipped code carries no ablation switches. For every variant it reports:
//   - evasion-catalogue rows that change outcome (tools/evasion.ts)
//   - the bidi seam probe (a phrase that only exists across the stored/display seam)
//   - real-chat escalations on the Sensai replay (if the data is present)
//   - ns per message, cache off, on real chat and on two synthetic sets (median of 5 interleaved rounds)
//
//   npm run build && node tools/evidence/ablate.mjs [--data <dir>] > docs/measurements/ablation.json
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const dataDir = process.argv.includes("--data") ? process.argv[process.argv.indexOf("--data") + 1] : process.env.CAST_REPLAY_DIR ?? "data/sensai";
const VARIANTS = {
  full: [],
  "no display surface (bidi + deletion)": [["src/normalize.js", "export function displayOrder(text) {", "export function displayOrder(text) { return null;"]],
  "no deletion handling": [["src/normalize.js", "if (c === 8 || c === 127) {", "if (false) {"]],
  "no seam barrier": [
    ["src/normalize.js", "const nOff = n1 > 0 && this.normLen > 0 ? n1 + 3 : n1;", "const nOff = n1 > 0 && this.normLen > 0 ? n1 + 1 : n1;"],
    ["src/normalize.js", "const mOff = m1 > 0 && this.compactLen > 0 ? m1 + 1 : m1;", "const mOff = m1;"],
    ["src/normalize.js", "(norm[n1] = 32), (norm[n1 + 1] = 10), (norm[n1 + 2] = 32);", "(norm[n1] = 32);"],
    ["src/normalize.js", "(compact[m1] = 10), (cf[m1] = 3 /* C_START | C_END */);", "void 0;"],
  ],
  "mixed script: Latin/Cyrillic/Greek only (previous)": [["src/normalize.js", "const WORD_SCRIPTS = (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4) | (1 << 12) | (1 << 14);", "const WORD_SCRIPTS = (1 << 1) | (1 << 2) | (1 << 3);"]],
  "mixed script: every alphabet, abjad, abugida": [["src/normalize.js", "const WORD_SCRIPTS = (1 << 1) | (1 << 2) | (1 << 3) | (1 << 4) | (1 << 12) | (1 << 14);", "const WORD_SCRIPTS = 0x7ffe & ~((1 << 9) | (1 << 10) | (1 << 11));"]],
  "no ASCII-art shape": [["src/normalize.js", "export function isArt(text) {", "export function isArt(text) { return false;"]],
  "no IDNA-aware folding (every fold counts as exact)": [["src/domains.js", "let via = folded ? VIA_FOLDED : VIA_EXACT;", "let via = VIA_EXACT;"]],
  "no punycode decoding": [["src/domains.js", 'if (host.includes("xn--")) {', "if (false) {"]],
  "no ASCII skeleton": [["src/domains.js", "const r = lookupDomain(sk, skeleton(host));", "const r = -1;"]],
  "no prefix check": [["src/domains.js", 'for (let dot = host.indexOf("."); dot !== -1; dot = host.indexOf(".", dot + 1)) {', "for (let dot = -1; dot !== -1; ) {"]],
  "no lookalike checks at all": [["src/domains.js", "function lookalike(rules, host) {", "function lookalike(rules, host) { return -1;"]],
};

const load = (p) => (existsSync(p) ? readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).text) : null);
const nonflag = load(`${dataDir}/nonflag.jsonl`);
const flagged = load(`${dataDir}/flagged.jsonl`);
const SYNTH = {
  "unknown links (20k)": Array.from({ length: 20000 }, (_, i) => `check https://site${i}.example${i % 7}.com/watch?v=${i}`),
  "RLO messages (20k)": Array.from({ length: 20000 }, (_, i) => `msg ${i} \u202e${[..."hello there friend"].reverse().join("")}`),
};

const mods = {};
for (const [name, patches] of Object.entries(VARIANTS)) {
  const dir = `dist-ablate/${Object.keys(mods).length}`;
  rmSync(dir, { recursive: true, force: true });
  cpSync("dist/src", `${dir}/src`, { recursive: true });
  cpSync("dist/tools", `${dir}/tools`, { recursive: true });
  for (const [file, from, to] of patches) {
    const p = `${dir}/${file}`;
    const s = readFileSync(p, "utf8");
    if (!s.includes(from)) throw new Error(`ablation "${name}": patch anchor not found in ${file}: ${from}`);
    writeFileSync(p, s.replace(from, to));
  }
  const url = (f) => pathToFileURL(`${process.cwd()}/${dir}/${f}`).href;
  mods[name] = { idx: await import(url("src/index.js")), ev: await import(url("tools/evasion.js")) };
}

const result = { node: process.versions.node, date: new Date().toISOString().slice(0, 10), variants: {} };
const base = {};
for (const [name, { idx, ev }] of Object.entries(mods)) {
  const mk = (rules) => new idx.Cast({ rules, rate: false, repeat: false, cacheSize: 0 });
  const def = mk(idx.defaultRules);
  const opt = mk(ev.OPT_IN_RULES);
  const rows = {};
  for (const e of ev.EVASIONS) {
    const r = ev.runEvasion(e, def, opt);
    rows[`${e.family} | ${e.name}`] = r.verdict === e.verdict && (e.reason === undefined || r.reasons.includes(e.reason));
  }
  const seam = mk([{ id: "p", kind: "phrase", severity: "block", patterns: ["alpha beta"], forms: ["normalized", "compact"] }]).check({ text: "\u202eateb\u202c alpha" }).verdict;
  const replay = (texts) => {
    if (!texts) return null;
    const c = new idx.Cast({ rules: idx.defaultRules, rate: false, repeat: false, anomaly: { unusualScript: "log" } });
    const n = { escalate: 0, block: 0 };
    let k = 0;
    for (const t of texts) {
      const v = c.check({ text: t, channelId: "holo", userId: "u", timestamp: 1_700_000_000_000 + k++ * 50 }).verdict;
      if (v !== "allow") n[v]++;
    }
    return n;
  };
  result.variants[name] = { catalogueFailures: Object.entries(rows).filter(([, ok]) => !ok).map(([k]) => k), seamProbe: seam, realChat: { normal: replay(nonflag), moderated: replay(flagged) } };
}

// Cost: interleaved rounds over all variants, median ns per message.
const sets = { ...(nonflag ? { "real chat, normal (402,578)": nonflag } : {}), ...SYNTH };
for (const [setName, texts] of Object.entries(sets)) {
  const casts = Object.fromEntries(Object.entries(mods).map(([n, { idx }]) => [n, new idx.Cast({ rules: idx.defaultRules, rate: false, repeat: false, cacheSize: 0, anomaly: { unusualScript: "off" } })]));
  for (const c of Object.values(casts)) for (let i = 0; i < Math.min(texts.length, 30000); i++) c.verdictOf({ text: texts[i] });
  const samples = Object.fromEntries(Object.keys(casts).map((n) => [n, []]));
  for (let round = 0; round < 5; round++)
    for (const [n, c] of Object.entries(casts)) {
      const t0 = process.hrtime.bigint();
      for (let i = 0; i < texts.length; i++) c.verdictOf({ text: texts[i] });
      samples[n].push(Number(process.hrtime.bigint() - t0) / texts.length);
    }
  for (const [n, s] of Object.entries(samples)) {
    s.sort((a, b) => a - b);
    (result.variants[n].nsPerMessage ??= {})[setName] = Math.round(s[2]);
  }
}
rmSync("dist-ablate", { recursive: true, force: true });
console.log(JSON.stringify(result, null, 1));
