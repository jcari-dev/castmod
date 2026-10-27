// Real-chat replay for docs/EVASION.md: verdict counts and reasons on the Sensai YouTube chat
// (public domain, ODC-PDDL). Content checks only: the files carry no user or channel ids.
//   node tools/evidence/replay.mjs [dir]   (default: $CAST_REPLAY_DIR or data/sensai)
import { existsSync, readFileSync } from "node:fs";
import { Cast, defaultRules } from "../../dist/src/index.js";

const dir = process.argv[2] ?? process.env.CAST_REPLAY_DIR ?? "data/sensai";
const out = { data: dir, sets: {} };
for (const name of ["nonflag", "flagged"]) {
  const p = `${dir}/${name}.jsonl`;
  if (!existsSync(p)) continue;
  const rows = readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const cast = new Cast({ rules: defaultRules, rate: false, repeat: false, anomaly: { unusualScript: "log" } });
  const counts = { n: 0, allow: 0, escalate: 0, block: 0 };
  const reasons = {};
  let k = 0;
  for (const r of rows) {
    const res = cast.check({ text: r.text, channelId: "holo", userId: "u", timestamp: 1_700_000_000_000 + k++ * 50 });
    counts.n++;
    counts[res.verdict]++;
    if (res.verdict !== "allow") for (const x of res.reasons) reasons[x] = (reasons[x] ?? 0) + 1;
  }
  out.sets[name === "nonflag" ? "normal (not moderated)" : "moderated (hidden or deleted)"] = { ...counts, reasons };
}
console.log(JSON.stringify(out, null, 1));
