// Convert VTuber 1B (Kaggle uetchy/vtuber-livechat, ODC-PDDL) into the inputs of cast's tools/behavior-eval.ts. Needs the hyparquet package, which cast itself does not depend on. Keep it out of the repo: copy this script to a separate folder, run "npm install hyparquet" there, and run it from that folder.
// Usage: node tools/data/convert-vtuber.mjs <dir> [--videos 200] [--min-messages 1000] [--seed 7] [--chunk 1000000]
// <dir> must hold one chats_*.parquet plus ban_events.parquet; deletion_events.parquet is optional (for the base rate).
// Writes <dir>/behavior.jsonl (time-ordered, one placeholder text per message), <dir>/bans.jsonl and <dir>/summary.json.
// Two passes over the chats, in chunks, so a multi-GB month never has to fit in memory.
import { asyncBufferFromFile, parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { createWriteStream, existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i === -1 ? d : Number(argv[i + 1]); };
const dir = argv.find((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));
const die = (msg) => { console.error(`convert-vtuber: ${msg}`); process.exit(1); };
if (!dir || !existsSync(dir)) die(`folder not found: ${dir ?? "(none given)"}. Usage: node tools/data/convert-vtuber.mjs <data-dir>/vtuber1b`);
const files = readdirSync(dir);
const chatFile = files.find((f) => /^chats_.*\.parquet$/.test(f));
if (!chatFile) die(`no chats_*.parquet in ${dir}. Found: ${files.join(", ") || "(empty)"}. Download one month of chats from kaggle.com/datasets/uetchy/vtuber-livechat.`);
if (!files.includes("ban_events.parquet")) die(`ban_events.parquet missing in ${dir}. It is part of the same Kaggle dataset.`);
const VIDEOS = opt("videos", 200), MIN = opt("min-messages", 1000), CHUNK = opt("chunk", 1_000_000);
let seed = opt("seed", 7) >>> 0;
const rnd = () => { let t = (seed = (seed + 0x6d2b79f5) >>> 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const ms = (v) => (v instanceof Date ? v.getTime() : typeof v === "bigint" ? Number(v) : typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : typeof v === "string" ? Date.parse(v) : NaN);
const pickCol = (names, want) => want.find((w) => names.includes(w));

async function open(f) {
  const file = await asyncBufferFromFile(join(dir, f));
  const meta = await parquetMetadataAsync(file);
  const names = meta.schema.map((s) => s.name);
  console.error(`${f}: ${Number(meta.num_rows).toLocaleString()} rows; columns ${names.join(", ")}`);
  return { file, rows: Number(meta.num_rows), names };
}
function columns(names, f) {
  const c = { ts: pickCol(names, ["timestamp", "time", "datetime"]), user: pickCol(names, ["authorChannelId", "author", "userId"]), video: pickCol(names, ["videoId", "video_id"]), channel: pickCol(names, ["channelId", "channel_id"]) };
  const missing = Object.entries({ timestamp: c.ts, authorChannelId: c.user, videoId: c.video }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) die(`${f} lacks column(s) ${missing.join(", ")}. It has: ${names.join(", ")}. Edit pickCol() in this script if the names changed.`);
  return c;
}
async function* chunks(src, cols) {
  for (let start = 0; start < src.rows; start += CHUNK) yield await parquetReadObjects({ file: src.file, columns: cols, rowStart: start, rowEnd: Math.min(src.rows, start + CHUNK) });
}

// Pass 1: messages per video.
const chats = await open(chatFile);
const c = columns(chats.names, chatFile);
const perVideo = new Map();
for await (const rows of chunks(chats, [c.video])) for (const r of rows) perVideo.set(r[c.video], (perVideo.get(r[c.video]) ?? 0) + 1);
const eligible = [...perVideo].filter(([, n]) => n >= MIN).map(([v]) => v).sort();
for (let i = eligible.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [eligible[i], eligible[j]] = [eligible[j], eligible[i]]; }
const chosen = new Set(eligible.slice(0, VIDEOS));
console.error(`videos: ${perVideo.size.toLocaleString()} total, ${eligible.length.toLocaleString()} with >= ${MIN} messages, ${chosen.size} sampled (seed ${opt("seed", 7)})`);

// Pass 2: rows of the chosen videos, then sort by time.
const rowsOut = [];
for await (const rows of chunks(chats, [c.ts, c.user, c.video]))
  for (const r of rows) if (chosen.has(r[c.video])) rowsOut.push([ms(r[c.ts]), String(r[c.user]), String(r[c.video])]);
rowsOut.sort((a, b) => a[0] - b[0]);
const bad = rowsOut.filter((r) => !Number.isFinite(r[0])).length;
if (bad) die(`${bad} chat rows have an unreadable timestamp; inspect the ${c.ts} column type.`);
const out = createWriteStream(join(dir, "behavior.jsonl"));
rowsOut.forEach((r, i) => out.write(JSON.stringify({ text: `m${i.toString(36)}`, userId: r[1], channelId: r[2], timestamp: r[0] }) + "\n"));
await new Promise((res) => out.end(res));

// Bans for the chosen videos.
const bans = await open("ban_events.parquet");
const b = columns(bans.names, "ban_events.parquet");
const banLines = [];
for await (const rows of chunks(bans, [b.ts, b.user, b.video])) for (const r of rows) if (chosen.has(r[b.video])) banLines.push(JSON.stringify({ userId: String(r[b.user]), channelId: String(r[b.video]), timestamp: ms(r[b.ts]) }));
writeFileSync(join(dir, "bans.jsonl"), banLines.join("\n") + "\n");

// Deletions: the natural removal base rate, overall and for the chosen videos.
let deletions = 0, deletionsChosen = 0;
if (files.includes("deletion_events.parquet")) {
  const d = await open("deletion_events.parquet");
  const dv = pickCol(d.names, ["videoId", "video_id"]);
  for await (const rows of chunks(d, [dv])) for (const r of rows) if (perVideo.has(r[dv])) (deletions++, chosen.has(r[dv]) && deletionsChosen++);
}
const summary = { chatFile, chats: chats.rows, videos: perVideo.size, chosenVideos: chosen.size, chosenMessages: rowsOut.length, bans: banLines.length, deletions, deletionsChosen, seed: opt("seed", 7), minMessages: MIN };
writeFileSync(join(dir, "summary.json"), JSON.stringify(summary, null, 1));
console.error(JSON.stringify(summary));
