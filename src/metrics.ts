/**
 * Minimal Prometheus text-format registry (exposition format 0.0.4), no dependencies.
 *
 * Counters and gauges are plain numbers; histograms use fixed cumulative buckets chosen up front
 * (Prometheus histograms are aggregatable across shards, unlike client-side quantiles), so
 * recording is one comparison loop over <= 16 bounds and never allocates.
 * Metrics are observational only: nothing here feeds back into a verdict.
 */

type Labels = Record<string, string>;

const esc = (v: string) => v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
const labelStr = (l: Labels | undefined) => {
  if (!l) return "";
  const parts = Object.keys(l).map((k) => `${k}="${esc(l[k])}"`);
  return parts.length ? `{${parts.join(",")}}` : "";
};

export class Counter {
  private readonly values = new Map<string, number>();
  constructor(readonly name: string, readonly help: string) {}
  inc(labels?: Labels, by = 1): void {
    const k = labelStr(labels);
    this.values.set(k, (this.values.get(k) ?? 0) + by);
  }
  get(labels?: Labels): number {
    return this.values.get(labelStr(labels)) ?? 0;
  }
  render(): string {
    let s = `# HELP ${this.name} ${this.help}\n# TYPE ${this.name} counter\n`;
    if (this.values.size === 0) s += `${this.name} 0\n`;
    for (const [k, v] of this.values) s += `${this.name}${k} ${v}\n`;
    return s;
  }
}

/** A value read at scrape time; type "counter" for monotonic totals kept elsewhere. */
export class Gauge {
  constructor(readonly name: string, readonly help: string, private readonly read: () => number | [Labels, number][], private readonly type: "gauge" | "counter" = "gauge") {}
  render(): string {
    let s = `# HELP ${this.name} ${this.help}\n# TYPE ${this.name} ${this.type}\n`;
    const v = this.read();
    if (typeof v === "number") s += `${this.name} ${v}\n`;
    else for (const [l, n] of v) s += `${this.name}${labelStr(l)} ${n}\n`;
    return s;
  }
}

export class Histogram {
  private readonly series = new Map<string, { counts: Float64Array; sum: number; n: number }>();
  /** bounds: upper bounds in the metric's unit (seconds for latency), ascending. */
  constructor(readonly name: string, readonly help: string, readonly bounds: number[]) {}
  observe(v: number, labels?: Labels): void {
    const k = labelStr(labels);
    let s = this.series.get(k);
    if (s === undefined) {
      s = { counts: new Float64Array(this.bounds.length), sum: 0, n: 0 };
      this.series.set(k, s);
    }
    const b = this.bounds;
    for (let i = 0; i < b.length; i++) if (v <= b[i]) s.counts[i]++;
    s.sum += v;
    s.n++;
  }
  /** Approximate quantile from the buckets (upper bound of the bucket holding rank q). */
  quantile(q: number, labels?: Labels): number {
    const s = this.series.get(labelStr(labels));
    if (!s || s.n === 0) return 0;
    const rank = q * s.n;
    for (let i = 0; i < this.bounds.length; i++) if (s.counts[i] >= rank) return this.bounds[i];
    return Infinity;
  }
  count(labels?: Labels): number {
    return this.series.get(labelStr(labels))?.n ?? 0;
  }
  render(): string {
    let out = `# HELP ${this.name} ${this.help}\n# TYPE ${this.name} histogram\n`;
    for (const [k, s] of this.series) {
      const inner = k ? k.slice(1, -1) + "," : "";
      for (let i = 0; i < this.bounds.length; i++) out += `${this.name}_bucket{${inner}le="${this.bounds[i]}"} ${s.counts[i]}\n`;
      out += `${this.name}_bucket{${inner}le="+Inf"} ${s.n}\n${this.name}_sum${k} ${s.sum}\n${this.name}_count${k} ${s.n}\n`;
    }
    return out;
  }
}

export class Registry {
  private readonly items: { render(): string }[] = [];
  counter(name: string, help: string): Counter {
    const c = new Counter(name, help);
    this.items.push(c);
    return c;
  }
  gauge(name: string, help: string, read: () => number | [Labels, number][]): Gauge {
    const g = new Gauge(name, help, read);
    this.items.push(g);
    return g;
  }
  /** A monotonic total that lives elsewhere (e.g. engine stats), read at scrape time. */
  counterFrom(name: string, help: string, read: () => number | [Labels, number][]): Gauge {
    const g = new Gauge(name, help, read, "counter");
    this.items.push(g);
    return g;
  }
  histogram(name: string, help: string, bounds: number[]): Histogram {
    const h = new Histogram(name, help, bounds);
    this.items.push(h);
    return h;
  }
  render(): string {
    return this.items.map((i) => i.render()).join("");
  }
}

/**
 * Latency buckets in seconds: 50 µs .. 5 s. Dense below 10 ms because a batch of 1,000 takes
 * ~1 ms of server time; the tail buckets catch overload and GC.
 */
export const LATENCY_BUCKETS = [0.00005, 0.0001, 0.00025, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];
/** Messages per request. */
export const BATCH_BUCKETS = [1, 10, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 100000];
