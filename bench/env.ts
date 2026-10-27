/**
 * Benchmark environment control: CPU pinning, process priority and machine-load detection.
 *
 * Why: other processes on the same box (CI jobs, test suites, other benchmarks) steal cycles,
 * evict caches and pull turbo clocks down, and a single-threaded benchmark cannot tell. Every
 * trial therefore records how busy the REST of the machine was while it ran, and a run can
 * refuse to start (or flag its trials) when the machine is not quiet enough.
 */
import { execFileSync } from "node:child_process";
import { constants, cpus, platform, setPriority } from "node:os";

export interface CpuSnap {
  t: number;
  /** Per logical CPU: busy and total ms (os.cpus() times). */
  busy: number[];
  total: number[];
  /** This process's CPU time (all threads), µs. */
  own: number;
}

export function snap(): CpuSnap {
  const cs = cpus();
  const u = process.cpuUsage();
  return {
    t: performance.now(),
    busy: cs.map((c) => c.times.user + c.times.nice + c.times.sys + c.times.irq),
    total: cs.map((c) => c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle),
    own: u.user + u.system,
  };
}

export interface Load {
  /** Fraction (0..1) of the whole machine busy with OTHER processes. */
  others: number;
  /** Fraction (0..1) the busiest logical CPU in `watch` was busy, minus our own share. */
  pinnedOthers: number;
  wallMs: number;
}

/**
 * Load between two snapshots. Our own CPU time is subtracted, so a benchmark does not flag
 * itself. `watch` = logical CPUs we are pinned to (their SMT siblings are worth watching too).
 */
export function loadBetween(a: CpuSnap, b: CpuSnap, watch: number[] = []): Load {
  let busy = 0, total = 0;
  for (let i = 0; i < a.busy.length; i++) {
    busy += b.busy[i] - a.busy[i];
    total += b.total[i] - a.total[i];
  }
  const ownMs = (b.own - a.own) / 1000;
  const others = total > 0 ? Math.max(0, (busy - ownMs) / total) : 0;
  let pinnedOthers = 0;
  if (watch.length) {
    // Our own time is attributed to the pinned CPUs; spread it evenly over them.
    const ownPer = ownMs / watch.length;
    for (const i of watch) {
      const t = b.total[i] - a.total[i];
      if (t > 0) pinnedOthers = Math.max(pinnedOthers, Math.max(0, (b.busy[i] - a.busy[i] - ownPer) / t));
    }
  }
  return { others, pinnedOthers, wallMs: b.t - a.t };
}

/** Busy-wait free sleep for sampling (Atomics.wait on a private buffer). */
export function sleepMs(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Measure machine load over `ms` while this process sleeps. */
export function sampleLoad(ms = 1000, watch: number[] = []): Load {
  const a = snap();
  sleepMs(ms);
  return loadBetween(a, snap(), watch);
}

/**
 * Wait until the machine is quiet (other load below `max`), up to `timeoutS`. Returns the last
 * measurement and whether it was quiet.
 */
export function waitForQuiet(max: number, timeoutS: number, watch: number[] = [], log = (s: string) => console.error(s)): { quiet: boolean; load: Load } {
  const deadline = performance.now() + timeoutS * 1000;
  let load = sampleLoad(1000, watch);
  while (load.others > max && performance.now() < deadline) {
    log(`machine busy: ${(load.others * 100).toFixed(0)}% of all CPUs used by other processes (limit ${(max * 100).toFixed(0)}%), waiting...`);
    load = sampleLoad(2000, watch);
  }
  return { quiet: load.others <= max, load };
}

export interface PinResult {
  pinned: boolean;
  cpus: number[];
  how: string;
}

/**
 * Pin THIS process (all its threads: main, JIT compiler, GC helpers) to the given logical CPUs.
 * Linux: taskset; Windows: Process.ProcessorAffinity via PowerShell. macOS has no affinity API
 * (thread_policy_set is only a hint), so we report that and run unpinned.
 *
 * Pinning everything to one CPU is deliberate: it is what a 1-vCPU VPS gives you, and it stops
 * the scheduler from migrating the benchmark between a P-core and an E-core mid-run on hybrid
 * CPUs (Intel 12th gen+), which otherwise shows up as bimodal timings.
 */
export function pinSelf(list: number[]): PinResult {
  const n = cpus().length;
  const ok = list.filter((c) => Number.isInteger(c) && c >= 0 && c < n);
  if (!ok.length) return { pinned: false, cpus: [], how: "no valid CPU given" };
  try {
    if (platform() === "linux") {
      execFileSync("taskset", ["-a", "-p", "-c", ok.join(","), String(process.pid)], { stdio: "ignore" });
      return { pinned: true, cpus: ok, how: "taskset -a" };
    }
    if (platform() === "win32") {
      let mask = 0n;
      for (const c of ok) mask |= 1n << BigInt(c);
      execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Id ${process.pid}).ProcessorAffinity = [IntPtr]${mask}`], { stdio: "ignore" });
      return { pinned: true, cpus: ok, how: "ProcessorAffinity" };
    }
  } catch (e) {
    return { pinned: false, cpus: [], how: `pinning failed: ${(e as Error).message.split("\n")[0]}` };
  }
  return { pinned: false, cpus: [], how: `no affinity API on ${platform()}` };
}

/** Raise priority so ordinary background work yields to the benchmark (no admin needed). */
export function raisePriority(): string {
  try {
    setPriority(0, constants.priority.PRIORITY_HIGH);
    return "high";
  } catch {
    try {
      setPriority(0, constants.priority.PRIORITY_ABOVE_NORMAL);
      return "above-normal";
    } catch {
      return "normal";
    }
  }
}

/**
 * Default CPU to pin to: logical CPU 2. CPU 0 takes most interrupts and DPCs on Windows and
 * Linux; on Intel hybrid parts the low-numbered logical CPUs are P-cores (E-cores come last).
 */
export function defaultPinCpu(): number {
  return cpus().length > 2 ? 2 : 0;
}

export function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}
