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

import { displayOrder, hostUnit, isBidiControl } from "./normalize.js";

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

/** How a host matched its rule (third argument of onHost). */
export const VIA_EXACT = 0;
/**
 * Only after folding characters a browser would NOT fold: Cyrillic / Greek lookalikes, stripped
 * accents, or a punycode ("xn--") label decoded and folded. That is a different, registrable
 * domain dressed up as the rule's domain: fine to block (fail toward block), never to trust.
 */
export const VIA_FOLDED = 1;
/** Only by looking alike in ASCII (y0utube, rn for m, vv for w) or by wearing the rule's domain as a prefix (twitch.tv.evil.com). */
export const VIA_LOOKALIKE = 2;

/**
 * Calls onHost(rule, host, via) for each link-like host in the text (rule = domain rule index or
 * -1; via = VIA_*). Hosts covered by a domain rule always count; otherwise a host needs a scheme,
 * "www." or a common TLD. Linear time: a hand-written scanner instead of a backtracking regex.
 *
 * Every character goes through hostUnit(): ASCII is lowercased by table and non-ASCII is folded
 * with the same frozen tables as the normalizer, so "spam-dоmain.example" (Cyrillic о) or
 * fullwidth "ｓｐａｍ" resolve to the real host (UTS #46-style dots included). No toLowerCase(): the
 * result does not depend on the host's ICU. Fullwidth letters, the full-stop variants and
 * invisibles are what IDNA itself maps away, so they still match exactly; any other fold makes
 * the match VIA_FOLDED. A host with a bidi control is also checked in display order
 * ("\u202eelpmaxe.niamod" shows as "domain.example").
 * Only called when the normalizer flagged something link-shaped.
 */
const hostBuf: number[] = [];
// ASCII host characters, lowercased (0 = not a host character). Inline table for the hot loop;
// hostUnit() is only called for non-ASCII.
const HOST_ASCII = new Uint8Array(128);
for (let c = 0; c < 128; c++) HOST_ASCII[c] = hostUnit(c);

type OnHost = (rule: number, host: string, via: number) => void;

export function scanDomains(text: string, rules: Map<string, number>, onHost: OnHost): void {
  if (scanHosts(text, rules, onHost)) {
    const shown = displayOrder(text);
    if (shown !== null) scanHosts(shown, rules, onHost);
  }
}

/** One pass over the text; returns true if it saw a bidi control. */
function scanHosts(text: string, rules: Map<string, number>, onHost: OnHost): boolean {
  const n = text.length;
  const H = HOST_ASCII;
  let bidi = false;
  let i = 0;
  while (i < n) {
    const c0 = text.charCodeAt(i);
    if ((c0 < 128 ? H[c0] : hostUnit(c0 >= 0xd800 && c0 <= 0xdbff ? text.codePointAt(i)! : c0)) <= 0) {
      if (c0 >= 0x200e && isBidiControl(c0)) bidi = true;
      i++;
      continue;
    }
    const start = i;
    // Fast path: a host that is already lowercase ASCII is a plain slice of the input.
    let verbatim = true;
    let folded = false;
    hostBuf.length = 0;
    for (; i < n; i++) {
      let c = text.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) c = text.codePointAt(i)!; // styled letters (math bold) live in plane 1
      const u = c < 128 ? H[c] : hostUnit(c);
      if (u === 0) break;
      if (c > 0xffff) i++;
      if (u !== c) {
        verbatim = false;
        // IDNA maps fullwidth forms, the full-stop variants and invisibles away; anything else is a disguise.
        if (c >= 128 && u !== -1 && u !== 46 && !(c >= 0xff01 && c <= 0xff5e)) folded = true;
        if (u === -1 && isBidiControl(c)) bidi = true;
      }
      if (u > 0) hostBuf.push(u);
    }
    const len = hostBuf.length;
    if (len < 4 || len > 300) continue;
    let host = validHost(verbatim ? text.slice(start, i) : String.fromCharCode.apply(null, hostBuf));
    if (host === null) continue;
    if (host.includes("xn--")) {
      const decoded = decodeHost(host);
      if (decoded !== host) (host = decoded), (folded = true);
    }
    let rule = rules.size ? lookupDomain(rules, host) : -1;
    let via = folded ? VIA_FOLDED : VIA_EXACT;
    if (rule === -1 && rules.size) {
      rule = lookalike(rules, host);
      via = VIA_LOOKALIKE;
    }
    const scheme = start >= 3 && text.startsWith("://", start - 3);
    // The domain of an email address is not a link, unless the "@" sits inside a URL
    // ("https://twitch.tv@evil.example" sends the reader to evil.example).
    const email = start > 0 && text.charCodeAt(start - 1) === 64 && !/:\/\/\S*$/.test(text.slice(Math.max(0, start - 300), start));
    if (rule !== -1 || (!email && (scheme || host.startsWith("www.") || TLDS.has(host.slice(host.lastIndexOf(".") + 1))))) onHost(rule, host, via);
  }
  return bidi;
}

/**
 * ASCII skeleton (the UTS #39 idea, restricted to the confusions that survive in a lowercase
 * host name): 0 -> o, 1 / i -> l, rn -> m, vv -> w, cl -> d. Two hosts with the same skeleton
 * look alike in an address bar.
 */
export function skeleton(host: string): string {
  const out = skelBuf;
  out.length = 0;
  for (let i = 0; i < host.length; i++) {
    const c = host.charCodeAt(i);
    const d = host.charCodeAt(i + 1);
    // rn -> m, vv -> w, cl -> d
    if ((c === 114 && d === 110) || (c === 118 && d === 118) || (c === 99 && d === 108)) {
      out.push(c === 114 ? 109 : c === 118 ? 119 : 100);
      i++;
    } else out.push(c === 48 ? 111 : c === 49 || c === 105 ? 108 : c); // 0 -> o, 1 / i -> l
  }
  return String.fromCharCode.apply(null, out);
}
const skelBuf: number[] = [];

const skeletons = new WeakMap<Map<string, number>, Map<string, number>>();

/**
 * A host no rule covers that impersonates one: same skeleton as a rule domain (or one of its
 * parents), or a rule domain worn as a prefix ("twitch.tv.evil.com"; a trailing two-letter
 * country code, "youtube.com.br", is a real regional domain and is left alone). Returns the rule
 * index or -1. Bounded: one skeleton plus one map lookup per label.
 */
function lookalike(rules: Map<string, number>, host: string): number {
  let sk = skeletons.get(rules);
  if (sk === undefined) {
    sk = new Map();
    for (const [d, r] of rules) if (!sk.has(skeleton(d))) sk.set(skeleton(d), r);
    skeletons.set(rules, sk);
  }
  const r = lookupDomain(sk, skeleton(host));
  if (r !== -1) return r;
  for (let dot = host.indexOf("."); dot !== -1; dot = host.indexOf(".", dot + 1)) {
    const v = rules.get(host.slice(0, dot));
    if (v === undefined) continue;
    const rest = host.slice(dot + 1);
    if (rest.length === 2 && !rest.includes(".")) return -1;
    return v;
  }
  return -1;
}

/**
 * Punycode labels ("xn--...", RFC 3492) decoded and folded through hostUnit(), so
 * "xn--spam-dmain-..." built from a Cyrillic о resolves like the Unicode spelling does. A label
 * that does not decode, or decodes to characters with no ASCII fold (a real Chinese or Arabic
 * name), is kept as it is.
 */
function decodeHost(host: string): string {
  let out = "";
  for (const label of host.split(".")) {
    if (out !== "") out += ".";
    const cps = label.startsWith("xn--") ? punycodeDecode(label.slice(4)) : null;
    let folded = cps === null ? null : "";
    if (cps !== null) {
      for (const cp of cps) {
        const u = hostUnit(cp);
        if (u === 0 || u === 46) {
          folded = null;
          break;
        }
        if (u > 0) folded += String.fromCharCode(u);
      }
    }
    out += folded === null || folded === "" ? label : folded;
  }
  return out;
}

/** RFC 3492 decoder for one label (lowercase, without "xn--"). null if malformed. At most 63 code points. */
export function punycodeDecode(s: string): number[] | null {
  const out: number[] = [];
  const b = s.lastIndexOf("-");
  for (let j = 0; j < b; j++) {
    const c = s.charCodeAt(j);
    if (c >= 128) return null;
    out.push(c);
  }
  let n = 128;
  let i = 0;
  let bias = 72;
  for (let p = b > 0 ? b + 1 : 0; p < s.length; ) {
    const oldi = i;
    let w = 1;
    for (let k = 36; ; k += 36) {
      if (p >= s.length) return null;
      const c = s.charCodeAt(p++);
      const d = c >= 97 && c <= 122 ? c - 97 : c >= 48 && c <= 57 ? c - 22 : -1;
      if (d < 0) return null;
      i += d * w;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (d < t) break;
      w *= 36 - t;
      if (i > 0x7fffffff || w > 0x7fffffff) return null;
    }
    // Bias adaptation (RFC 3492 section 6.1).
    let delta = oldi === 0 ? Math.floor((i - oldi) / 700) : (i - oldi) >> 1;
    delta += Math.floor(delta / (out.length + 1));
    let k = 0;
    while (delta > 455) {
      delta = Math.floor(delta / 35);
      k += 36;
    }
    bias = k + Math.floor((36 * delta) / (delta + 38));
    n += Math.floor(i / (out.length + 1));
    i %= out.length + 1;
    if (n > 0x10ffff || out.length >= 63) return null;
    out.splice(i, 0, n);
    i++;
  }
  return out;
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
