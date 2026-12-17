// Convert a parquet file to castmod replay JSONL (tools/replay.ts). Needs the hyparquet package, which castmod itself does not depend on. Keep it out of the repo: copy this script to a separate folder, run "npm install hyparquet" there, and run it from that folder.
// Usage: node tools/data/convert-parquet.mjs <in.parquet> <out.jsonl> [label] [--text body] [--label label] [--group label]
//                         [--user authorChannelId] [--channel channelId] [--time timestamp] [--id id] [--limit N]
// With a positional [label] every row gets that label (Sensai: "flagged" / "allow"); otherwise the --label column is used.
// The group column (default: the label column, e.g. Sensai's deleted / hidden / nonflagged) feeds replay's per-group split.
import { asyncBufferFromFile, parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(`--${k}`); return i === -1 ? d : argv[i + 1]; };
const pos = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--")));
const [inp, out, fixedLabel] = pos;
const col = { text: opt("text", "body"), label: opt("label", "label"), group: opt("group", opt("label", "label")), user: opt("user", "authorChannelId"), channel: opt("channel", "channelId"), time: opt("time", "timestamp"), id: opt("id", "id") };
const limit = Number(opt("limit", Infinity));

const file = await asyncBufferFromFile(inp);
const meta = await parquetMetadataAsync(file);
console.error("columns:", meta.schema.map((s) => s.name).join(", "), "rows:", Number(meta.num_rows));
const rows = await parquetReadObjects({ file, rowEnd: Number.isFinite(limit) ? limit : undefined });
const val = (v) => (v === null || v === undefined ? undefined : typeof v === "bigint" ? Number(v) : v instanceof Date ? v.getTime() : v);
const lines = [];
for (const r of rows) {
  const text = r[col.text];
  if (typeof text !== "string" || !text) continue;
  const o = { text };
  const label = fixedLabel ?? val(r[col.label]);
  if (label !== undefined) o.label = String(label);
  const group = val(r[col.group]);
  if (group !== undefined) o.src = String(group);
  for (const [k, c] of [["userId", col.user], ["channelId", col.channel], ["timestamp", col.time], ["id", col.id]]) {
    const v = val(r[c]);
    if (v !== undefined) o[k] = v;
  }
  lines.push(JSON.stringify(o));
}
writeFileSync(out, lines.join("\n") + "\n");
console.error("wrote", lines.length, "to", out);
