/**
 * Inline-cache audit: which property-access sites in castmod's own code end up polymorphic or
 * megamorphic on a workload (Hölzle, Chambers & Ungar, ECOOP 1991: a polymorphic or megamorphic
 * site costs a map dispatch or a generic lookup instead of one map check).
 *
 *   node --log-ic --logfile=ic.log --no-logfile-per-isolate dist/bench/profile.js mixv 2
 *   node dist/bench/ic-audit.js ic.log
 *
 * V8's IC log records every state transition of an inline cache (0 uninitialized, 1 monomorphic,
 * P polymorphic, N megamorphic) with the pc of the code it belongs to. code-creation events map
 * that pc to a function and script. The log is replayed in order, because code objects are
 * created and freed and their addresses reused: an IC event belongs to the code live at its
 * address at that moment. The final state of each site is reported.
 */
import { readFileSync } from "node:fs";

interface Code { start: number; end: number; name: string }

export function audit(log: string): { sites: number; bad: { site: string; state: string; maps: number; fn: string }[] } {
  const live: Code[] = []; // sorted by start, non-overlapping
  const at = (pc: number): number => {
    let lo = 0, hi = live.length - 1, best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (live[mid].start <= pc) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return best;
  };
  const add = (c: Code) => {
    let i = at(c.start);
    if (i === -1 || live[i].end <= c.start) i++;
    let j = i;
    while (j < live.length && live[j].start < c.end) j++;
    live.splice(i, j - i, c);
  };
  const IC = /^(\w*IC),(0x[0-9a-f]+),\d+,(\d+),(\d+),([^,]*),([^,]*),(0x[0-9a-f]+|),([^,]*)/;
  const SRC = /dist\/src\/([\w/.-]+\.js)/;
  const sites = new Map<string, { state: string; maps: Set<string>; fn: string }>();
  for (const l of log.split("\n")) {
    if (l.startsWith("code-creation,")) {
      const f = l.split(",");
      const start = parseInt(f[4], 16), size = Number(f[5]);
      if (Number.isFinite(start) && size > 0) add({ start, end: start + size, name: f.slice(6).join(",") });
      continue;
    }
    const m = IC.exec(l);
    if (!m) continue;
    const pc = parseInt(m[2], 16);
    const i = at(pc);
    const fn = i !== -1 && pc < live[i].end ? live[i].name : "?";
    const file = SRC.exec(fn)?.[1];
    if (file === undefined) continue;
    const key = `${file}:${m[3]}:${m[4]} ${m[1]} .${m[8]}`;
    const st = sites.get(key) ?? { state: "", maps: new Set<string>(), fn: fn.trim().split(" ")[0] };
    st.state = m[6];
    if (m[7]) st.maps.add(m[7]);
    sites.set(key, st);
  }
  const bad = [...sites].filter(([, s]) => s.state === "P" || s.state === "N").map(([site, s]) => ({ site, state: s.state === "N" ? "megamorphic" : "polymorphic", maps: s.maps.size, fn: s.fn }));
  return { sites: sites.size, bad: bad.sort((a, b) => a.site.localeCompare(b.site)) };
}

if (process.argv[1]?.endsWith("ic-audit.js")) {
  const r = audit(readFileSync(process.argv[2], "utf8"));
  console.log(`${r.sites} IC sites in src/, ${r.bad.length} not monomorphic at the end:`);
  for (const b of r.bad) console.log(`  ${b.state.padEnd(11)}  ${b.site}  (in ${b.fn}, ${b.maps} maps seen)`);
}
