// Common TLDs. A bare "word.word" only counts as a link if the last label is here;
// anything with a scheme or "www." always counts. Keeps "end.of sentence" typos from scoring.
const TLDS = new Set(
  (
    "com net org io gg tv co me ly xyz ru info biz app dev live link shop site online top club store " +
    "uk de fr es it nl pl br jp cn kr in au ca us eu cc ws to sh gl gd fm am be ch se no fi dk at cz " +
    "pro win bid vip lol fun icu click buzz cam rest work art blog news one tech space website cloud " +
    "ai gay sex porn xxx adult bet casino poker game games stream chat social"
  ).split(" "),
);

// Host characters: a-z 0-9 . - (after lowercasing). Lookup table for the linear scanner.
const HOST = new Uint8Array(128);
for (let c = 0; c < 128; c++) HOST[c] = (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 46 || c === 45 ? 1 : 0;

function validHost(h: string): string | null {
  // Trim stray dots / hyphens ("example.com." at the end of a sentence).
  let a = 0;
  let b = h.length;
  while (a < b && (h.charCodeAt(a) === 46 || h.charCodeAt(a) === 45)) a++;
  while (b > a && (h.charCodeAt(b - 1) === 46 || h.charCodeAt(b - 1) === 45)) b--;
  if (b - a < 4 || b - a > 253) return null;
  const host = a === 0 && b === h.length ? h : h.slice(a, b);
  const dot = host.lastIndexOf(".");
  if (dot === -1 || host.length - dot - 1 < 2 || host.length - dot - 1 > 24) return null;
  for (let i = dot + 1; i < host.length; i++) {
    const c = host.charCodeAt(i);
    if (c < 97 || c > 122) return null; // TLD must be letters
  }
  if (host.includes("..")) return null;
  return host;
}

/**
 * Calls onHost(rule) for each link-like host in the text (rule = domain rule index or -1).
 * Hosts covered by a domain rule always count; otherwise a host needs a scheme, "www." or a
 * common TLD. Linear time: a hand-written scanner instead of a backtracking regex.
 * Only called when the normalizer flagged something link-shaped.
 */
export function scanDomains(text: string, rules: Map<string, number>, onHost: (rule: number, host: string) => void): void {
  const lower = text.toLowerCase();
  const n = lower.length;
  let i = 0;
  while (i < n) {
    const c = lower.charCodeAt(i);
    if (c >= 128 || HOST[c] === 0) {
      i++;
      continue;
    }
    const start = i;
    while (i < n) {
      const d = lower.charCodeAt(i);
      if (d >= 128 || HOST[d] === 0) break;
      i++;
    }
    const host = validHost(lower.slice(start, i));
    if (host === null) continue;
    const rule = rules.size ? lookupDomain(rules, host) : -1;
    const scheme = start >= 3 && lower.startsWith("://", start - 3);
    if (rule !== -1 || scheme || host.startsWith("www.") || TLDS.has(host.slice(host.lastIndexOf(".") + 1))) onHost(rule, host);
  }
}

/** Suffix lookup: "a.b.example.com" matches an entry for "example.com". Returns the stored value or -1. */
export function lookupDomain(map: Map<string, number>, host: string): number {
  let h = host;
  for (;;) {
    const v = map.get(h);
    if (v !== undefined) return v;
    const dot = h.indexOf(".");
    if (dot === -1) return -1;
    h = h.slice(dot + 1);
  }
}
