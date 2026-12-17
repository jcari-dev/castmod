/**
 * Hand-label study of moderator removals (docs/EVALUATION.md §5, docs/PREREGISTRATION.md H7/H8).
 *
 * Sampling is seeded (tools/rng.ts), so the same data always gives the same sample. Label files
 * live with the data, outside the repo, one "<id> <category>" per line; "#" lines are comments.
 * Blind sheets show only shuffled texts under opaque ids; the key that maps them back is written
 * separately and is not looked at while labelling.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { defaultRules } from "../src/defaults.js";
import { Cast } from "../src/engine.js";
import type { ReplayMessage } from "./replay.js";
import { Rng } from "./rng.js";
import { cohenKappa, stratified, wilson, type Interval } from "./stats.js";

export const CATEGORIES = ["W", "S", "X", "C", "B"] as const;
export type Category = (typeof CATEGORIES)[number];
const TEXT_CATCHABLE = new Set<string>(["W", "S", "X"]);

export interface SampleItem {
  /** Round-1 style id: D<row> for deleted, H<row> for hidden (row index within its stratum). */
  id: string;
  src: string;
  row: number;
  text: string;
  /** The same normalized line sits next to it in the grouped file and is long enough for castmod's repeat check. */
  repeat: boolean;
}

/** Rows of the removal file, grouped by stratum in file order. */
export function strata(msgs: ReplayMessage[]): Map<string, ReplayMessage[]> {
  const out = new Map<string, ReplayMessage[]>();
  for (const m of msgs) {
    if (m.truth !== true || !m.group) continue;
    let a = out.get(m.group);
    if (!a) out.set(m.group, (a = []));
    a.push(m);
  }
  return out;
}

/**
 * Seeded draw without replacement of `per` rows from each requested stratum, skipping excluded ids.
 * Draw order matches tools/labelstudy.ts, so seed 20261026 reproduces round 1.
 */
export function drawSample(groups: Map<string, ReplayMessage[]>, per: number, seed: number, only?: string[], exclude = new Set<string>()): SampleItem[] {
  const r = new Rng(seed);
  const cast = new Cast({ rules: defaultRules, rate: false, repeat: false });
  const key = (t: string) => cast.surface(t);
  const out: SampleItem[] = [];
  for (const [src, rows] of groups) {
    if (only && !only.includes(src)) continue;
    const prefix = src === "deleted" ? "D" : src === "hidden" ? "H" : src;
    const picked = new Set<number>();
    while (picked.size < Math.min(per, rows.length - exclude.size)) {
      const i = r.int(rows.length);
      if (!exclude.has(`${prefix}${i}`)) picked.add(i);
    }
    for (const i of [...picked].sort((a, b) => a - b)) {
      const k = key(rows[i].text);
      const adj = (i > 0 && key(rows[i - 1].text) === k) || (i + 1 < rows.length && key(rows[i + 1].text) === k);
      out.push({ id: `${prefix}${i}`, src, row: i, text: rows[i].text, repeat: adj && k.length >= 6 });
    }
  }
  return out;
}

export function readLabels(file: string): Map<string, string> {
  return new Map(
    readFileSync(file, "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => l.split(/\s+/) as [string, string]),
  );
}

/** Writes a blind sheet (opaque id + text, shuffled) and a separate key file. */
export function writeBlindSheet(items: { id: string; text: string }[], seed: number, sheetPath: string, keyPath: string): void {
  const r = new Rng(seed);
  const order = items.map((it) => ({ it, k: r.next() })).sort((a, b) => a.k - b.k).map((x) => x.it);
  const opaque = (id: string) => "q" + createHash("sha256").update(`${seed}:${id}`).digest("hex").slice(0, 6);
  writeFileSync(sheetPath, order.map((it) => `${opaque(it.id)}\t${JSON.stringify(it.text.slice(0, 160))}`).join("\n") + "\n");
  writeFileSync(keyPath, order.map((it) => `${opaque(it.id)} ${it.id}`).join("\n") + "\n");
}

/** Maps blind labels ("q1a2b3c W") back to sample ids through the key file. */
export function unblind(labels: Map<string, string>, keyPath: string): Map<string, string> {
  const key = readLabels(keyPath);
  const out = new Map<string, string>();
  for (const [q, cat] of labels) {
    const id = key.get(q);
    if (id) out.set(id, cat);
  }
  return out;
}

export interface Ceiling {
  n: number;
  categories: Record<string, number>;
  text: Interval;
  textOrRepeat: Interval;
  needsAi: Interval;
  nothingVisible: Interval;
}

export function ceiling(items: SampleItem[], labels: Map<string, string>): Ceiling {
  const cats: Record<string, number> = {};
  let text = 0, tr = 0, ai = 0, none = 0;
  for (const it of items) {
    const c = labels.get(it.id);
    if (!c) throw new Error(`no label for ${it.id}`);
    cats[c] = (cats[c] ?? 0) + 1;
    if (TEXT_CATCHABLE.has(c)) (text++, tr++);
    else if (it.repeat) tr++;
    else if (c === "C") ai++;
    else none++;
  }
  const n = items.length;
  return { n, categories: cats, text: wilson(text, n), textOrRepeat: wilson(tr, n), needsAi: wilson(ai, n), nothingVisible: wilson(none, n) };
}

/** Population-weighted ceilings across strata (Cochran 1977, stratified estimation). */
export function weighted(per: { population: number; c: Ceiling }[]): { text: ReturnType<typeof stratified>; textOrRepeat: ReturnType<typeof stratified> } {
  return {
    text: stratified(per.map((s) => ({ population: s.population, k: s.c.text.k, n: s.c.n }))),
    textOrRepeat: stratified(per.map((s) => ({ population: s.population, k: s.c.textOrRepeat.k, n: s.c.n }))),
  };
}

export function reliability(a: Map<string, string>, b: Map<string, string>): { kappa: ReturnType<typeof cohenKappa>; binaryAgreement: Interval } {
  const ids = [...b.keys()].filter((id) => a.has(id));
  const x = ids.map((id) => a.get(id)!), y = ids.map((id) => b.get(id)!);
  const bin = ids.filter((_, i) => TEXT_CATCHABLE.has(x[i]) === TEXT_CATCHABLE.has(y[i])).length;
  return { kappa: cohenKappa(x, y), binaryAgreement: wilson(bin, ids.length) };
}
