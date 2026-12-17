/**
 * Aho-Corasick compiled to a dense DFA over a compressed alphabet.
 *
 * Only characters that appear in some pattern get their own class; everything
 * else maps to class 0. The scan loop is then one table lookup per character:
 *   d = delta[s + classOf[ch]]; s = d >> 1; if (d & 1) -> output
 * Entries store the next state pre-multiplied by K (no multiply in the loop) and the
 * "has output" bit in bit 0 (no second table lookup). No hashing, no child search,
 * no failure-link walking at runtime.
 */
export class AhoCorasick {
  readonly patternCount: number;
  readonly patternLen: Int32Array;
  /** Shortest non-empty pattern: a text shorter than this cannot match anything (early exit). */
  readonly minLen: number;
  /**
   * Most patterns ending at one state (one text position). scan() makes at most
   * len x maxOutputs callbacks, so it is O(len) for a given rule set: e.g. 30 for the
   * nested trap x{3}, x{4}, ..., x{32} on "xxxx...".
   */
  readonly maxOutputs: number;
  /** Every pattern is ASCII, so a text with no ASCII unit cannot match (see Engine.content). */
  readonly asciiOnly: boolean;
  private readonly classOf: Uint16Array;
  private readonly k: number;
  private readonly delta: Int32Array;
  private readonly outStart: Int32Array;
  private readonly outIds: Int32Array;

  constructor(patterns: ArrayLike<number>[], maxBytes = 64 * 1048576) {
    this.patternCount = patterns.length;
    this.patternLen = new Int32Array(patterns.length);
    let min = Infinity;
    for (const p of patterns) if (p.length > 0 && p.length < min) min = p.length;
    this.minLen = min;

    // Alphabet compression.
    const classOf = new Uint16Array(65536);
    let k = 1;
    for (const p of patterns) {
      for (let i = 0; i < p.length; i++) if (classOf[p[i]] === 0) classOf[p[i]] = k++;
    }
    this.classOf = classOf;
    this.k = k;
    let ascii = true;
    for (let c = 128; c < 65536 && ascii; c++) if (classOf[c] !== 0) ascii = false;
    this.asciiOnly = ascii;

    // Trie with sparse children (first-child / next-sibling lists in flat arrays): a k-wide row per
    // node would make the build itself the memory peak (and crash on huge rule sets).
    let label: number[] = [0];
    const child: number[] = [-1];
    const sibling: number[] = [-1];
    const ownOut: number[][] = [[]];
    patterns.forEach((p, id) => {
      this.patternLen[id] = p.length;
      if (p.length === 0) return;
      let s = 0;
      for (let i = 0; i < p.length; i++) {
        const c = classOf[p[i]];
        let nx = child[s];
        while (nx !== -1 && label[nx] !== c) nx = sibling[nx];
        if (nx === -1) {
          nx = label.length;
          label.push(c);
          child.push(-1);
          sibling.push(child[s]);
          ownOut.push([]);
          child[s] = nx;
        }
        s = nx;
      }
      ownOut[s].push(id);
    });
    const states = label.length;

    // Budget check BEFORE allocating the dense table (states x classes x 4 bytes).
    const bytes = states * k * 4;
    if (bytes > maxBytes || states * k * 2 > 0x7fffffff)
      throw new Error(`castmod config: rule set needs a ${(bytes / 1048576).toFixed(1)} MB automaton (${states} states x ${k} character classes), over the ${(maxBytes / 1048576).toFixed(0)} MB budget (maxAutomatonBytes)`);

    // Number states in BFS order (root = 0): shallow states, where nearly every scan step lands,
    // end up adjacent in memory (cache locality; BurntSushi/aho-corasick DESIGN.md).
    const order = new Int32Array(states);
    const newId = new Int32Array(states);
    let qt = 1;
    for (let qh = 0; qh < qt; qh++) {
      for (let nx = child[order[qh]]; nx !== -1; nx = sibling[nx]) order[qt++] = nx;
    }
    for (let i = 0; i < states; i++) newId[order[i]] = i;

    // Failure links folded straight into a full transition table, in BFS order.
    const delta = new Int32Array(states * k);
    const fail = new Int32Array(states);
    const outs: number[][] = new Array(states);
    const row = new Int32Array(k);
    for (let i = 0; i < states; i++) {
      const old = order[i];
      const f = fail[i];
      outs[i] = i === 0 || outs[f].length === 0 ? ownOut[old] : ownOut[old].concat(outs[f]);
      row.fill(-1);
      for (let nx = child[old]; nx !== -1; nx = sibling[nx]) row[label[nx]] = newId[nx];
      const base = i * k;
      for (let c = 1; c < k; c++) {
        const nx = row[c];
        if (nx === -1) delta[base + c] = i === 0 ? 0 : delta[f * k + c];
        else {
          delta[base + c] = nx;
          fail[nx] = i === 0 ? 0 : delta[f * k + c];
        }
      }
      // Class 0 (characters in no pattern) always resets to root: delta[base] stays 0.
    }
    label = [];

    for (let i = 0; i < delta.length; i++) {
      const nx = delta[i];
      delta[i] = ((nx * k) << 1) | (outs[nx].length ? 1 : 0);
    }
    this.delta = delta;
    this.outStart = new Int32Array(states + 1);
    let total = 0;
    for (let s = 0; s < states; s++) {
      this.outStart[s] = total;
      total += outs[s].length;
    }
    this.outStart[states] = total;
    let maxOut = 0;
    for (let s = 0; s < states; s++) if (outs[s].length > maxOut) maxOut = outs[s].length;
    this.maxOutputs = maxOut;
    this.outIds = new Int32Array(total);
    for (let s = 0, j = 0; s < states; s++) for (const id of outs[s]) this.outIds[j++] = id;
  }

  /**
   * Scan buf[0..len). For every match calls onMatch(patternId, endExclusive).
   * If onMatch returns true the scan stops early.
   */
  scan(buf: Uint16Array, len: number, onMatch: (id: number, end: number) => boolean | void): void {
    const delta = this.delta;
    const classOf = this.classOf;
    let s = 0;
    for (let i = 0; i < len; i++) {
      const d = delta[s + classOf[buf[i]]];
      s = d >> 1;
      if ((d & 1) !== 0) {
        const st = (s / this.k) | 0;
        for (let j = this.outStart[st], e = this.outStart[st + 1]; j < e; j++) {
          if (onMatch(this.outIds[j], i + 1) === true) return;
        }
      }
    }
  }

  private emit(s: number, end: number, onMatch: (id: number, end: number) => unknown): void {
    const st = (s / this.k) | 0;
    for (let j = this.outStart[st], e = this.outStart[st + 1]; j < e; j++) onMatch(this.outIds[j], end);
  }

  /**
   * Scans two buffers with two automata in one interleaved loop. A DFA scan is bound by the
   * latency of its load chain (each step depends on the previous state), so running two
   * independent chains side by side costs little more than one.
   */
  static scanPair(
    a: AhoCorasick, ba: Uint16Array, la: number, fa: (id: number, end: number) => unknown,
    b: AhoCorasick, bb: Uint16Array, lb: number, fb: (id: number, end: number) => unknown,
  ): void {
    const da = a.delta, ca = a.classOf, db = b.delta, cb = b.classOf;
    let sa = 0;
    let sb = 0;
    const n = la < lb ? la : lb;
    let i = 0;
    for (; i < n; i++) {
      const x = da[sa + ca[ba[i]]];
      const y = db[sb + cb[bb[i]]];
      sa = x >> 1;
      sb = y >> 1;
      if (((x | y) & 1) !== 0) {
        if ((x & 1) !== 0) a.emit(sa, i + 1, fa);
        if ((y & 1) !== 0) b.emit(sb, i + 1, fb);
      }
    }
    for (let j = i; j < la; j++) {
      const x = da[sa + ca[ba[j]]];
      sa = x >> 1;
      if ((x & 1) !== 0) a.emit(sa, j + 1, fa);
    }
    for (let j = i; j < lb; j++) {
      const y = db[sb + cb[bb[j]]];
      sb = y >> 1;
      if ((y & 1) !== 0) b.emit(sb, j + 1, fb);
    }
  }

  /** True if any pattern occurs. Fast path with no callback. */
  any(buf: Uint16Array, len: number): boolean {
    const delta = this.delta;
    const classOf = this.classOf;
    let s = 0;
    for (let i = 0; i < len; i++) {
      const d = delta[s + classOf[buf[i]]];
      if ((d & 1) !== 0) return true;
      s = d >> 1;
    }
    return false;
  }
}
