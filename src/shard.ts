/**
 * Multicore: channel-sharded processes.
 *
 * Why processes, not worker threads: handing a batch to a worker thread (structured clone) costs
 * more than the JSON parse it would offload (measured 0.72 vs 0.37 µs/msg), and a crashed shard
 * must not take the others down. Each shard is an ordinary `castmod serve` on port base+i with its
 * own heap; the caller routes each message by channel, so a channel's raid / script state lives in
 * exactly one place and stays in order (determinism per channel).
 *
 * Why jump consistent hash (Lamping & Veach, 2014) instead of hash % N: changing N moves only
 * ~1/N of the channels (and their state) instead of ~all of them.
 */
import { fork } from "node:child_process";
import { jsonLogger, type Logger } from "./log.js";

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

/** What the supervisor needs from a child process (a forked ChildProcess satisfies it). */
export interface ShardProcess {
  readonly pid?: number;
  on(event: "exit", fn: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: "message", fn: (msg: unknown) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
  send?(msg: unknown): boolean;
  readonly connected?: boolean;
}

export interface SupervisorOptions {
  shards: number;
  basePort: number;
  /** Extra CLI args passed to every shard (e.g. --config file --host addr). */
  args: string[];
  /** Script that runs a shard (dist/src/cli.js). */
  entry: string;
  log?: Logger;
  /** Starts shard i (tests inject fakes). Default: fork(entry, ["serve", "--port", port, ...args]). */
  spawn?: (i: number, port: number) => ShardProcess;
  /** First restart delay, ms. Default 1000. Doubles per consecutive crash up to maxBackoffMs. */
  minBackoffMs?: number;
  /** Ceiling for the restart delay, ms. Default 30000. */
  maxBackoffMs?: number;
  /** A shard that ran this long before dying restarts at minBackoffMs again. Default 60000. */
  healthyAfterMs?: number;
  /**
   * Kill (SIGKILL) and restart a shard that sent no heartbeat for this long: a shard whose event
   * loop is stuck still "runs" but answers nothing. Default 10000. 0 disables.
   */
  livenessMs?: number;
}

export interface Supervisor {
  readonly children: (ShardProcess | null)[];
  /** Restarts per shard since start. */
  readonly restarts: number[];
  /** Next restart delay per shard (ms). */
  readonly backoff: number[];
  /** Graceful stop: ask every shard to drain (IPC), SIGKILL any still alive after graceMs. */
  stop(graceMs?: number): Promise<void>;
}

/** IPC messages between supervisor and shard. */
export type ShardMessage = { op: "hb" } | { op: "ready"; port: number; fingerprint: string } | { op: "drain"; graceMs: number };

/**
 * Starts N shard processes and restarts any that die, with capped exponential backoff
 * (1 s, 2 s, 4 s ... 30 s; reset after 60 s of health) so a crash-looping shard (bad config,
 * port taken) cannot burn a core restarting. A restarted shard starts with empty behaviour state
 * for its channels; that is logged as a state-reset marker so replays can reproduce it. A shard
 * that stops sending heartbeats (hung event loop) is killed and restarted the same way.
 */
export function superviseShards(o: SupervisorOptions): Supervisor {
  const log = o.log ?? jsonLogger(undefined, { role: "supervisor" });
  const minB = o.minBackoffMs ?? 1000;
  const maxB = o.maxBackoffMs ?? 30_000;
  const healthyAfter = o.healthyAfterMs ?? 60_000;
  const livenessMs = o.livenessMs ?? 10_000;
  const spawn =
    o.spawn ?? ((i: number, port: number) => fork(o.entry, ["serve", "--port", String(port), ...o.args], { stdio: ["ignore", "inherit", "inherit", "ipc"], env: { ...process.env, CAST_SHARD: String(i) } }));
  const children: (ShardProcess | null)[] = new Array(o.shards).fill(null);
  const backoff = new Array<number>(o.shards).fill(minB);
  const restarts = new Array<number>(o.shards).fill(0);
  const lastBeat = new Array<number>(o.shards).fill(0);
  const exited: (Promise<void> | null)[] = new Array(o.shards).fill(null);
  // Not unref'd: pending restarts keep the supervisor alive even when every shard is down.
  const restartTimers = new Set<ReturnType<typeof setTimeout>>();
  let stopping = false;

  const start = (i: number) => {
    const port = o.basePort + i;
    const child = spawn(i, port);
    children[i] = child;
    const startedAt = Date.now();
    lastBeat[i] = startedAt;
    exited[i] = new Promise<void>((resolve) => {
      child.on("exit", (code, signal) => {
        if (children[i] === child) children[i] = null;
        resolve();
        if (stopping) return;
        const ranMs = Date.now() - startedAt;
        if (ranMs > healthyAfter) backoff[i] = minB; // it was healthy for a while
        const delay = backoff[i];
        restarts[i]++;
        log("warn", "shard_exit", { shard: i, port, code, signal, ran_ms: ranMs, restart_in_ms: delay, restarts: restarts[i], state_reset: true });
        const t = setTimeout(() => {
          restartTimers.delete(t);
          if (!stopping) start(i);
        }, delay);
        restartTimers.add(t);
        backoff[i] = Math.min(maxB, backoff[i] * 2);
      });
    });
    child.on("message", (msg) => {
      const m = msg as ShardMessage;
      if (m?.op === "hb") lastBeat[i] = Date.now();
      else if (m?.op === "ready") {
        lastBeat[i] = Date.now();
        log("info", "shard_ready", { shard: i, port: m.port, fingerprint: m.fingerprint, pid: child.pid });
      }
    });
  };
  for (let i = 0; i < o.shards; i++) start(i);

  const watchdog =
    livenessMs > 0
      ? setInterval(() => {
          const now = Date.now();
          for (let i = 0; i < o.shards; i++) {
            const c = children[i];
            if (c !== null && !stopping && now - lastBeat[i] > livenessMs) {
              log("error", "shard_unresponsive", { shard: i, pid: c.pid, silent_ms: now - lastBeat[i] });
              lastBeat[i] = now; // one kill per silence
              c.kill("SIGKILL");
            }
          }
        }, Math.max(10, Math.floor(livenessMs / 4)))
      : null;
  watchdog?.unref();

  return {
    children,
    restarts,
    backoff,
    async stop(graceMs = 10_000) {
      stopping = true;
      if (watchdog !== null) clearInterval(watchdog);
      for (const t of restartTimers) clearTimeout(t);
      restartTimers.clear();
      const live = children.map((c, i) => (c !== null ? { c, done: exited[i]! } : null)).filter((x) => x !== null);
      for (const { c } of live) {
        // IPC works on every platform; on Windows kill("SIGTERM") is an immediate hard kill.
        if (c.send && c.connected !== false) c.send({ op: "drain", graceMs } satisfies ShardMessage);
        else c.kill("SIGTERM");
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<"timeout">((r) => (timer = setTimeout(() => r("timeout"), graceMs + 1000)));
      const res = await Promise.race([Promise.all(live.map((x) => x.done)), timeout]);
      clearTimeout(timer);
      if (res === "timeout") for (const { c } of live) if (children.includes(c)) c.kill("SIGKILL");
      log("info", "supervisor_stopped", { forced: res === "timeout" });
    },
  };
}
