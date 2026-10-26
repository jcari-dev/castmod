/**
 * Multicore: channel-sharded processes.
 *
 * Why processes, not worker threads: handing a batch to a worker thread (structured clone) costs
 * more than the JSON parse it would offload (measured 0.72 vs 0.37 µs/msg), and a crashed shard
 * must not take the others down. Each shard is an ordinary `cast serve` on port base+i with its
 * own heap; the caller routes each message by channel, so a channel's raid / script state lives in
 * exactly one place and stays in order (determinism per channel).
 *
 * Why jump consistent hash (Lamping & Veach, 2014) instead of hash % N: changing N moves only
 * ~1/N of the channels (and their state) instead of ~all of them.
 */
import { fork, type ChildProcess } from "node:child_process";

const MASK64 = (1n << 64n) - 1n;

/** FNV-1a 64-bit of a string's UTF-16 code units (stable, dependency-free). */
export function fnv1a64(s: string): bigint {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i));
    h = (h * 0x100000001b3n) & MASK64;
  }
  return h;
}

/** Jump consistent hash: bucket in [0, n) for a 64-bit key. */
export function jumpHash(key: bigint, n: number): number {
  let b = -1;
  let j = 0;
  let k = key & MASK64;
  while (j < n) {
    b = j;
    k = (k * 2862933555777941757n + 1n) & MASK64;
    j = Math.floor((b + 1) * (2 ** 31 / (Number(k >> 33n) + 1)));
  }
  return b;
}

/** The shard that owns a channel. Messages without a channel go to shard 0. */
export function shardFor(channelId: string | undefined, shards: number): number {
  return shards <= 1 || channelId === undefined ? 0 : jumpHash(fnv1a64(channelId), shards);
}

export interface SupervisorOptions {
  shards: number;
  basePort: number;
  /** Extra CLI args passed to every shard (e.g. --config file --host addr). */
  args: string[];
  /** Script that runs a shard (dist/src/cli.js). */
  entry: string;
  log?: (line: string) => void;
}

/**
 * Starts N shard processes and restarts any that die, with exponential backoff (1 s .. 30 s).
 * A restarted shard starts with empty behaviour state for its channels; that is logged as a
 * state-reset marker so replays can reproduce it.
 */
export function superviseShards(o: SupervisorOptions): { stop: () => void; children: (ChildProcess | null)[] } {
  const log = o.log ?? ((l: string) => console.log(l));
  const children: (ChildProcess | null)[] = new Array(o.shards).fill(null);
  const backoff = new Array<number>(o.shards).fill(1000);
  let stopping = false;
  const start = (i: number) => {
    const port = o.basePort + i;
    const child = fork(o.entry, ["serve", "--port", String(port), ...o.args], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
    children[i] = child;
    const startedAt = Date.now();
    child.on("exit", (code, signal) => {
      children[i] = null;
      if (stopping) return;
      if (Date.now() - startedAt > 60_000) backoff[i] = 1000; // it was healthy for a while
      log(`shard ${i} exited (${signal ?? code}); state-reset for its channels at ${new Date().toISOString()}; restarting in ${backoff[i]} ms`);
      setTimeout(() => !stopping && start(i), backoff[i]).unref();
      backoff[i] = Math.min(30_000, backoff[i] * 2);
    });
  };
  for (let i = 0; i < o.shards; i++) start(i);
  return {
    children,
    stop: () => {
      stopping = true;
      for (const c of children) c?.kill("SIGTERM");
    },
  };
}
