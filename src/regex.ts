/**
 * cast's own regex engine: parser -> Thompson NFA -> simulation (Thompson 1968; Cox 2007,
 * "Regular Expression Matching Can Be Simple And Fast", https://swtch.com/~rsc/regexp/regexp1.html).
 *
 * Why not V8's Irregexp: it backtracks, so a rule like /(a+)+b/ took 25 s on 28 characters
 * (measured). Thompson simulation tracks the set of NFA states in parallel, so matching is
 * O(text length x pattern size) for EVERY pattern: ReDoS is impossible by construction, not by
 * a blocklist. It also gives identical behaviour on every JS runtime, and it scans the
 * normalizer's Uint16Array directly (no string allocation).
 *
 * Supported syntax (JavaScript semantics, no flags; anything else is a load-time error):
 *   literals, escapes \. \\ \( \) \[ \] \{ \} \| \^ \$ \* \+ \? \/ \- \n \r \t \f \v \0 \xHH \uHHHH
 *   classes [a-z0-9_] [^...] \d \D \w \W \s \S, dot .
 *   groups ( ) and (?: ), alternation |
 *   quantifiers ? * + {n} {n,} {n,m} (n, m <= 32), lazy suffix ? (same result for test())
 *   assertions ^ $ \b \B
 * Not supported (rejected): backreferences, lookaround, named groups, flags, astral literals.
 *
 * extractLiterals() implements the prefilter idea from Cox's codesearch
 * (https://swtch.com/~rsc/regexp/regexp4.html): a set of literals, one of which must occur in
 * every match. The engine gates each regex on those literals with Aho-Corasick, so a regex only
 * runs on messages that could possibly match; gating is a pure optimization (sound by
 * construction), never a change in results.
 */

export class RegexSyntaxError extends Error {}

type Node =
  | { t: "char"; c: number }
  | { t: "set"; set: CharSet }
  | { t: "any" }
  | { t: "cat"; items: Node[] }
  | { t: "alt"; items: Node[] }
  | { t: "rep"; child: Node; min: number; max: number }
  | { t: "assert"; kind: number };

const A_BOL = 1;
const A_EOL = 2;
const A_WORD = 3;
const A_NOTWORD = 4;

/** Character set: ASCII bitmap + sorted ranges for >= 128, optionally negated. */
class CharSet {
  readonly bits = new Uint32Array(4);
  readonly ranges: number[] = [];
  neg = false;
  add(lo: number, hi: number): void {
    for (let c = lo; c <= Math.min(hi, 127); c++) this.bits[c >> 5] |= 1 << (c & 31);
    if (hi >= 128) this.ranges.push(Math.max(lo, 128), hi);
  }
  addSet(o: CharSet): void {
    if (o.neg) {
      // Union with a negated set: materialize its complement over the BMP.
      for (let c = 0; c < 128; c++) if (!(o.bits[c >> 5] & (1 << (c & 31)))) this.bits[c >> 5] |= 1 << (c & 31);
      let prev = 128;
      const rs = o.ranges.slice();
      const pairs: [number, number][] = [];
      for (let i = 0; i < rs.length; i += 2) pairs.push([rs[i], rs[i + 1]]);
      pairs.sort((a, b) => a[0] - b[0]);
      for (const [lo, hi] of pairs) {
        if (lo > prev) this.ranges.push(prev, lo - 1);
        prev = Math.max(prev, hi + 1);
      }
      if (prev <= 0xffff) this.ranges.push(prev, 0xffff);
    } else {
      for (let i = 0; i < 4; i++) this.bits[i] |= o.bits[i];
      this.ranges.push(...o.ranges);
    }
  }
  has(c: number): boolean {
    let r: boolean;
    if (c < 128) r = (this.bits[c >> 5] & (1 << (c & 31))) !== 0;
    else {
      r = false;
      for (let i = 0; i < this.ranges.length; i += 2) if (c >= this.ranges[i] && c <= this.ranges[i + 1]) { r = true; break; }
    }
    return r !== this.neg;
  }
  /** Members if this is a small positive set (for literal extraction), else null. */
  members(limit: number): number[] | null {
    if (this.neg || this.ranges.length) return null;
    const out: number[] = [];
    for (let c = 0; c < 128; c++) if (this.bits[c >> 5] & (1 << (c & 31))) if (out.push(c) > limit) return null;
    return out;
  }
}

const DIGIT = new CharSet();
DIGIT.add(48, 57);
const WORD = new CharSet();
WORD.add(48, 57); WORD.add(65, 90); WORD.add(97, 122); WORD.add(95, 95);
// JavaScript \s.
const SPACE_SET = new CharSet();
for (const [lo, hi] of [[9, 13], [32, 32], [0xa0, 0xa0], [0x1680, 0x1680], [0x2000, 0x200a], [0x2028, 0x2029], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000], [0xfeff, 0xfeff]]) SPACE_SET.add(lo, hi);
const negated = (s: CharSet): CharSet => {
  const n = new CharSet();
  n.addSet(s);
  n.neg = true;
  return n;
};
const isWordChar = (c: number): boolean => c >= 0 && c < 128 && (WORD.bits[c >> 5] & (1 << (c & 31))) !== 0;
const isLineTerminator = (c: number): boolean => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;

const MAX_REPEAT = 32;

class Parser {
  i = 0;
  constructor(private readonly s: string) {}
  fail(msg: string): never {
    throw new RegexSyntaxError(`${msg} at position ${this.i} in /${this.s}/`);
  }
  peek(): number {
    return this.i < this.s.length ? this.s.charCodeAt(this.i) : -1;
  }
  parse(): Node {
    const n = this.alt();
    if (this.i < this.s.length) this.fail(this.peek() === 41 ? "unbalanced )" : "unexpected character");
    return n;
  }
  alt(): Node {
    const items = [this.cat()];
    while (this.peek() === 124 /* | */) {
      this.i++;
      items.push(this.cat());
    }
    return items.length === 1 ? items[0] : { t: "alt", items };
  }
  cat(): Node {
    const items: Node[] = [];
    for (;;) {
      const c = this.peek();
      if (c === -1 || c === 124 || c === 41) break;
      items.push(this.repeat());
    }
    return items.length === 1 ? items[0] : { t: "cat", items };
  }
  repeat(): Node {
    const atom = this.atom();
    const c = this.peek();
    let min: number, max: number;
    if (c === 42 /* * */) (min = 0), (max = Infinity), this.i++;
    else if (c === 43 /* + */) (min = 1), (max = Infinity), this.i++;
    else if (c === 63 /* ? */) (min = 0), (max = 1), this.i++;
    else if (c === 123 /* { */) {
      const m = /^\{(\d+)(,(\d*))?\}/.exec(this.s.slice(this.i));
      if (!m) this.fail("'{' must start a quantifier {n}, {n,} or {n,m} (escape it as \\{)");
      min = Number(m[1]);
      max = m[2] === undefined ? min : m[3] === "" ? Infinity : Number(m[3]);
      if (min > MAX_REPEAT || (max !== Infinity && max > MAX_REPEAT)) this.fail(`repeat counts are limited to ${MAX_REPEAT}`);
      if (max < min) this.fail("quantifier {n,m} with m < n");
      this.i += m[0].length;
    } else return atom;
    if (atom.t === "assert") this.fail("nothing to repeat");
    if (this.peek() === 63) this.i++; // lazy: same result for a yes/no test
    const q = this.peek();
    if (q === 42 || q === 43 || q === 63 || q === 123) this.fail("nothing to repeat");
    return { t: "rep", child: atom, min, max };
  }
  atom(): Node {
    const c = this.peek();
    this.i++;
    switch (c) {
      case 40 /* ( */: {
        if (this.peek() === 63 /* ? */) {
          if (this.s.charCodeAt(this.i + 1) !== 58 /* : */) this.fail("lookaround and named groups are not supported");
          this.i += 2;
        }
        const n = this.alt();
        if (this.peek() !== 41) this.fail("missing )");
        this.i++;
        return n;
      }
      case 91 /* [ */:
        return { t: "set", set: this.cls() };
      case 46 /* . */: return { t: "any" };
      case 94 /* ^ */: return { t: "assert", kind: A_BOL };
      case 36 /* $ */: return { t: "assert", kind: A_EOL };
      case 92 /* \ */: return this.escape(false) as Node;
      case 41: case 42: case 43: case 63: case 123: case 125: case 93:
        this.i--;
        return this.fail(c === 41 ? "unbalanced )" : "nothing to repeat / unescaped special character");
      default:
        if (c >= 0xd800 && c <= 0xdfff) this.fail("astral characters are not supported (the normalized surface never contains them)");
        return { t: "char", c };
    }
  }
  /** After a backslash. In a class, returns a CharSet or a code point; outside, a Node. */
  escape(inClass: boolean): Node | CharSet | number {
    const c = this.peek();
    this.i++;
    const set = (s: CharSet) => (inClass ? s : ({ t: "set", set: s } as Node));
    const ch = (v: number) => (inClass ? v : ({ t: "char", c: v } as Node));
    switch (c) {
      case 100: return set(DIGIT); // \d
      case 68: return set(negated(DIGIT)); // \D
      case 119: return set(WORD); // \w
      case 87: return set(negated(WORD)); // \W
      case 115: return set(SPACE_SET); // \s
      case 83: return set(negated(SPACE_SET)); // \S
      case 98: if (inClass) this.fail("\\b inside a class is not supported"); return { t: "assert", kind: A_WORD };
      case 66: if (inClass) this.fail("\\B inside a class is not supported"); return { t: "assert", kind: A_NOTWORD };
      case 110: return ch(10);
      case 114: return ch(13);
      case 116: return ch(9);
      case 102: return ch(12);
      case 118: return ch(11);
      case 48: if (this.peek() >= 48 && this.peek() <= 57) this.fail("octal escapes are not supported"); return ch(0);
      case 120: case 117: {
        const n = c === 120 ? 2 : 4;
        const hex = this.s.slice(this.i, this.i + n);
        if (!new RegExp(`^[0-9a-fA-F]{${n}}$`).test(hex)) this.fail(`bad \\${c === 120 ? "x" : "u"} escape`);
        this.i += n;
        const v = parseInt(hex, 16);
        if (v >= 0xd800 && v <= 0xdfff) this.fail("surrogate escapes are not supported");
        return ch(v);
      }
      default:
        if (c === -1) this.fail("trailing backslash");
        if ((c >= 49 && c <= 57) || c === 107) this.fail("backreferences are not supported");
        if ("\\.()[]{}|^$*+?/-".includes(String.fromCharCode(c))) return ch(c);
        return this.fail(`unknown escape \\${String.fromCharCode(c)}`);
    }
  }
  cls(): CharSet {
    const s = new CharSet();
    if (this.peek() === 94) {
      s.neg = true;
      this.i++;
    }
    let first = true;
    for (;;) {
      const c = this.peek();
      if (c === -1) this.fail("missing ]");
      if (c === 93 && !(first && false)) {
        this.i++;
        return s;
      }
      first = false;
      const lo = this.classAtom();
      if (lo instanceof CharSet) {
        s.addSet(lo);
        continue;
      }
      if (this.peek() === 45 /* - */ && this.s.charCodeAt(this.i + 1) !== 93 && this.i + 1 < this.s.length) {
        this.i++;
        const hi = this.classAtom();
        if (hi instanceof CharSet) this.fail("class range with a set escape");
        if (hi < lo) this.fail("class range out of order");
        s.add(lo, hi);
      } else s.add(lo, lo);
    }
  }
  classAtom(): CharSet | number {
    const c = this.peek();
    this.i++;
    if (c === 92) return this.escape(true) as CharSet | number;
    if (c >= 0xd800 && c <= 0xdfff) this.fail("astral characters are not supported");
    return c;
  }
}

export function parseRegex(pattern: string): Node {
  return new Parser(pattern).parse();
}

// ---------------- literal extraction (prefilter) ----------------

const MAX_SET = 16;
interface Info {
  /** Every match is exactly one of these strings (null = unknown / too many). */
  exact: string[] | null;
  /** Every match contains at least one of these (null = no information). */
  match: string[] | null;
}

const cross = (a: string[], b: string[]): string[] | null => (a.length * b.length > MAX_SET ? null : a.flatMap((x) => b.map((y) => x + y)));
const minLen = (s: string[]) => Math.min(...s.map((x) => x.length));
/** Prefer the candidate whose shortest literal is longest (fewest false gate openings), then the smaller set. */
function better(a: string[] | null, b: string[] | null): string[] | null {
  if (a === null) return b;
  if (b === null) return a;
  const la = minLen(a), lb = minLen(b);
  if (la !== lb) return la > lb ? a : b;
  return a.length <= b.length ? a : b;
}

function analyze(n: Node): Info {
  switch (n.t) {
    case "char": return { exact: [String.fromCharCode(n.c)], match: null };
    case "assert": return { exact: [""], match: null };
    case "any": return { exact: null, match: null };
    case "set": {
      const m = n.set.members(4);
      return { exact: m ? m.map((c) => String.fromCharCode(c)) : null, match: null };
    }
    case "rep": {
      const c = analyze(n.child);
      if (n.min === 0) return { exact: null, match: null };
      if (n.min === 1 && n.max === 1) return c;
      return { exact: null, match: better(c.match, c.exact) };
    }
    case "alt": {
      const infos = n.items.map(analyze);
      const exact = infos.every((x) => x.exact) && infos.reduce((k, x) => k + x.exact!.length, 0) <= MAX_SET ? [...new Set(infos.flatMap((x) => x.exact!))] : null;
      const parts = infos.map((x) => better(x.match, x.exact));
      const match = parts.every((p) => p !== null) ? [...new Set(parts.flatMap((p) => p!))] : null;
      return { exact, match };
    }
    case "cat": {
      let acc: string[] | null = [""];
      let broken = false;
      let best: string[] | null = null;
      for (const item of n.items) {
        const x = analyze(item);
        const joined: string[] | null = acc !== null && x.exact !== null ? cross(acc, x.exact) : null;
        if (joined !== null) acc = joined;
        else {
          broken = true;
          best = better(best, acc);
          best = better(best, x.match);
          acc = x.exact;
        }
      }
      best = better(best, acc);
      return { exact: broken ? null : acc, match: best };
    }
  }
}

/**
 * Literals of which at least one occurs in every match, each at least `minLength` long, at most
 * 32 of them; or null if no such set exists (the regex must then run ungated or warm-gated).
 */
export function extractLiterals(n: Node, minLength = 3): string[] | null {
  const i = analyze(n);
  const lits = better(i.match, i.exact);
  if (lits === null || lits.length > 32 || lits.some((l) => l.length < minLength)) return null;
  return lits;
}

// ---------------- Thompson NFA ----------------

const OP_CHAR = 0;
const OP_SET = 1;
const OP_ANY = 2;
const OP_SPLIT = 3;
const OP_ASSERT = 4;
const OP_MATCH = 5;
const MAX_STATES = 4096;

export class CompiledRegex {
  private readonly op: Int32Array;
  private readonly arg: Int32Array; // char code, set index, assert kind
  private readonly out: Int32Array;
  private readonly out2: Int32Array; // second edge of SPLIT
  private readonly sets: CharSet[];
  private readonly start: number;
  private readonly n: number;
  // Simulation scratch (reused: no allocation per test()).
  private readonly cur: Int32Array;
  private readonly nxt: Int32Array;
  private readonly mark: Uint32Array;
  private readonly stack: Int32Array;
  private gen = 0;
  /** Prefilter literals (see extractLiterals), or null. */
  readonly literals: string[] | null;
  readonly source: string;

  constructor(pattern: string) {
    this.source = pattern;
    const ast = parseRegex(pattern);
    this.literals = extractLiterals(ast);
    const op: number[] = [], arg: number[] = [], out: number[] = [], out2: number[] = [];
    const sets: CharSet[] = [];
    const add = (o: number, a: number, x: number, y = -1): number => {
      if (op.length >= MAX_STATES) throw new RegexSyntaxError(`pattern too large (> ${MAX_STATES} NFA states) in /${pattern}/`);
      op.push(o); arg.push(a); out.push(x); out2.push(y);
      return op.length - 1;
    };
    const match = add(OP_MATCH, 0, -1);
    // Build backwards from the continuation k: compile(node, k) = state that matches node, then k.
    const compile = (node: Node, k: number): number => {
      switch (node.t) {
        case "char": return add(OP_CHAR, node.c, k);
        case "any": return add(OP_ANY, 0, k);
        case "set": return add(OP_SET, sets.push(node.set) - 1, k);
        case "assert": return add(OP_ASSERT, node.kind, k);
        case "cat": {
          let s = k;
          for (let i = node.items.length - 1; i >= 0; i--) s = compile(node.items[i], s);
          return s;
        }
        case "alt": {
          let s = compile(node.items[node.items.length - 1], k);
          for (let i = node.items.length - 2; i >= 0; i--) s = add(OP_SPLIT, 0, compile(node.items[i], k), s);
          return s;
        }
        case "rep": {
          let s: number;
          if (node.max === Infinity) {
            const loop = add(OP_SPLIT, 0, -1, k);
            out[loop] = compile(node.child, loop);
            s = loop;
          } else {
            s = k;
            for (let i = 0; i < node.max - node.min; i++) s = add(OP_SPLIT, 0, compile(node.child, s), k);
          }
          for (let i = 0; i < node.min; i++) s = compile(node.child, s);
          return s;
        }
      }
    };
    this.start = compile(ast, match);
    this.n = op.length;
    this.op = Int32Array.from(op);
    this.arg = Int32Array.from(arg);
    this.out = Int32Array.from(out);
    this.out2 = Int32Array.from(out2);
    this.sets = sets;
    this.cur = new Int32Array(this.n);
    this.nxt = new Int32Array(this.n);
    this.mark = new Uint32Array(this.n);
    this.stack = new Int32Array(this.n * 2 + 2);
  }

  /** Follow epsilon edges from s at position p; adds consuming states to list. Returns new length, or -1 on MATCH. */
  private closure(list: Int32Array, len: number, s: number, buf: ArrayLike<number>, p: number, n: number): number {
    const op = this.op, mark = this.mark, stack = this.stack, gen = this.gen;
    let sp = 0;
    stack[sp++] = s;
    while (sp > 0) {
      const x = stack[--sp];
      if (mark[x] === gen) continue;
      mark[x] = gen;
      switch (op[x]) {
        case OP_MATCH: return -1;
        case OP_SPLIT:
          stack[sp++] = this.out2[x];
          stack[sp++] = this.out[x];
          break;
        case OP_ASSERT: {
          const prev = p > 0 ? buf[p - 1] : -1;
          const next = p < n ? buf[p] : -1;
          const k = this.arg[x];
          const ok = k === A_BOL ? p === 0 : k === A_EOL ? p === n : (isWordChar(prev) !== isWordChar(next)) === (k === A_WORD);
          if (ok) stack[sp++] = this.out[x];
          break;
        }
        default:
          list[len++] = x;
      }
    }
    return len;
  }

  /** Unanchored search: does the pattern match anywhere in buf[0..n)? O(n x states), no allocation. */
  test(buf: ArrayLike<number>, n: number): boolean {
    let cur = this.cur, nxt = this.nxt;
    const op = this.op, arg = this.arg, out = this.out, sets = this.sets;
    this.gen = (this.gen + 1) >>> 0 || 1;
    let clen = this.closure(cur, 0, this.start, buf, 0, n);
    if (clen < 0) return true;
    for (let p = 0; p < n; p++) {
      const c = buf[p];
      this.gen = (this.gen + 1) >>> 0 || 1;
      let nlen = 0;
      for (let i = 0; i < clen; i++) {
        const x = cur[i];
        const o = op[x];
        const hit = o === OP_CHAR ? arg[x] === c : o === OP_ANY ? !isLineTerminator(c) : sets[arg[x]].has(c);
        if (hit) {
          nlen = this.closure(nxt, nlen, out[x], buf, p + 1, n);
          if (nlen < 0) return true;
        }
      }
      // Unanchored: a match may also start at p + 1.
      nlen = this.closure(nxt, nlen, this.start, buf, p + 1, n);
      if (nlen < 0) return true;
      const t = cur;
      cur = nxt;
      nxt = t;
      clen = nlen;
    }
    return false;
  }

  /** Convenience for strings (tests, tools). */
  testString(s: string): boolean {
    const u = new Uint16Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return this.test(u, s.length);
  }
}
