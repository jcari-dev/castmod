#!/usr/bin/env node
import { readFileSync, watch } from "node:fs";
import { createInterface } from "node:readline";
import { defaultRules } from "./defaults.js";
import { Cast, VERSION } from "./engine.js";
import { createHttpServer } from "./http.js";
import { superviseShards } from "./shard.js";
import { createStreamServer, type CastStreamServer } from "./stream.js";
import { jsonLogger } from "./log.js";
import { Registry } from "./metrics.js";
import type { CastConfig, Rule } from "./types.js";

const USAGE = `castmod <command> [options]

  check <text...>         moderate one message and print the result
  explain <text...>       explain mode: cost-ladder trace, matches, surfaces, decision
  stdin                   moderate JSONL ({"text":...}) or plain lines from stdin, print JSONL
  serve                   HTTP API (/v1/check, /v1/batch, /v1/explain, /v1/raid, /healthz, /metrics)

  --config <file.json>    CastConfig JSON (rules, thresholds, ...). Default: built-in placeholder rules.
  --port <n>              serve: port (default 8787)
  --host <addr>           serve: bind address (default 127.0.0.1; use 0.0.0.0 to expose deliberately)
  --token <secret>        serve: require "Authorization: Bearer <secret>" for /v1/raid (or CASTMOD_TOKEN env)
  --max-connections <n>   serve: connection cap (default 256)
  --stream-port <n>       serve: also accept persistent NDJSON / TSV streams on this TCP port
  --socket <path>         serve: also accept streams on a local socket / Windows named pipe
  --shards <n>            serve: run n shard processes on ports port..port+n-1, routed by channel
                          (use CastClient or shardFor() to route); crashed shards restart
  --watch                 serve: reload rules when the config file changes (keeps old rules on error;
                          SIGHUP also reloads on Linux/macOS)
  --max-inflight <n>      serve: requests admitted at once before shedding with 503 (default 64)
  --shed-lag-ms <n>       serve: shed when event-loop lag stays above n ms for 200 ms (default 20, 0 = off)
  --shed-queue-ms <n>     serve: shed a request that already queued n ms in this event-loop turn (default 1, 0 = off)
  --max-heap-ratio <x>    serve: shed when heap use exceeds x of the V8 limit (default 0.85, 0 = off)
  --max-conn-per-ip <n>   serve: connections per remote address (default off; set when exposed)
  --drain-ms <n>          serve: graceful-shutdown budget on SIGTERM / SIGINT (default 10000)

  --version               print the installed version

  Logs are JSON lines on stderr. Operations runbook: docs/OPERATIONS.md
`;

const VALUE_FLAGS = new Set(["--config", "--port", "--host", "--token", "--max-connections", "--shards", "--stream-port", "--socket", "--max-inflight", "--shed-lag-ms", "--max-heap-ratio", "--max-conn-per-ip", "--drain-ms", "--shed-queue-ms"]);
const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith("--")) die(`${name} needs a value.`);
  return v;
};
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUE_FLAGS.has(argv[i - 1]));

function loadConfig(): CastConfig {
  const file = flag("--config");
  if (!file) return { rules: defaultRules };
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    throw new Error(`cannot read --config ${file}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}. Check the path, or omit --config to use the built-in placeholder rules.`);
  }
  let raw: CastConfig | Rule[];
  try {
    raw = JSON.parse(text) as CastConfig | Rule[];
  } catch (e) {
    throw new Error(`--config ${file} is not valid JSON (${(e as Error).message}). See examples/config.json for the shape.`);
  }
  return Array.isArray(raw) ? { rules: raw } : raw;
}

/** Misuse ends with one plain sentence that says what to do, never a stack trace. */
function die(message: string): never {
  process.stderr.write(`castmod: ${message}\n`);
  process.exit(2);
}

/** Integer flag in [min, max]; undefined when absent; exits with a clear message when invalid. */
function intFlag(name: string, min: number, max: number): number | undefined {
  const v = flag(name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) die(`${name} expects a whole number from ${min} to ${max}, got "${v}".`);
  return n;
}

function ratioFlag(name: string): number | undefined {
  const v = flag(name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n >= 1) die(`${name} expects a fraction of the heap limit between 0 and 1 (e.g. 0.85; 0 turns it off), got "${v}".`);
  return n;
}

function listenError(e: NodeJS.ErrnoException, what: string, host: string): string {
  if (e.code === "EADDRINUSE") return `${what} is already in use on ${host}. Stop the other process or pick another port.`;
  if (e.code === "EACCES") return `${what}: permission denied on ${host}. Ports below 1024 need privileges; use a higher port.`;
  if (e.code === "EADDRNOTAVAIL") return `--host ${host} is not an address of this machine. Use 127.0.0.1 (local only) or 0.0.0.0 (all interfaces).`;
  return `${what}: ${e.message}`;
}

/** Printed once on a plain `castmod serve`: the copy-paste calls that work right now. */
function readyBanner(host: string, port: number): string {
  const h = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  const base = `http://${h}:${port}`;
  return [
    `castmod is ready on ${base}`,
    `  check one message:  curl -s ${base}/v1/check -d '{"text":"hello chat","user_id":"u1","channel_id":"c1"}'`,
    `  check a batch:      curl -s ${base}/v1/batch -d '{"messages":[{"text":"hi"},{"text":"free followers"}]}'`,
    `  health / metrics:   curl -s ${base}/readyz   and   curl -s ${base}/metrics`,
    `  verdicts: allow | escalate (send to your AI or human review) | block. Logs: JSON on stderr. Ctrl+C drains and exits.`,
    "",
  ].join("\n");
}

if (argv[0] === "--version" || argv[0] === "-v") {
  console.log(VERSION);
  process.exit(0);
}

const [cmd, ...rest] = positional;
// stdin replays: messages without a timestamp reuse the last one seen (a logical clock), so the
// same input file always gives the same output (no wall-clock dependence).
let lastTs = 0;
let cast: Cast;
try {
  const config = loadConfig();
  cast = new Cast(cmd === "stdin" ? { ...config, clock: () => lastTs } : config);
} catch (e) {
  die((e as Error).message);
}

switch (cmd) {
  case "check":
    console.log(JSON.stringify(cast.check({ text: rest.join(" ") }), null, 2));
    break;
  case "explain":
    console.log(JSON.stringify(cast.explain({ text: rest.join(" ") }), null, 2));
    break;
  case "stdin": {
    const rl = createInterface({ input: process.stdin });
    rl.on("line", (line) => {
      if (!line) return;
      let msg;
      try {
        msg = line.startsWith("{") ? JSON.parse(line) : { text: line };
      } catch {
        msg = { text: line };
      }
      if (typeof msg?.text !== "string") {
        process.stdout.write(JSON.stringify({ error: "each JSON line needs a string \"text\"" }) + "\n");
        return;
      }
      if (typeof msg.timestamp === "number") lastTs = msg.timestamp;
      process.stdout.write(JSON.stringify({ text: msg.text, ...cast.check(msg) }) + "\n");
    });
    break;
  }
  case "serve": {
    const known = new Set([...VALUE_FLAGS, "--watch"]);
    for (const a of argv) if (a.startsWith("--") && !known.has(a)) die(`unknown option ${a}. Run \`castmod\` with no arguments to list the options.`);
    if (argv.includes("--watch") && !flag("--config")) die("--watch needs --config <file.json> (it reloads that file when it changes).");
    const port = intFlag("--port", 0, 65535) ?? 8787;
    const shards = intFlag("--shards", 1, 256) ?? 1;
    const drainMs = intFlag("--drain-ms", 0, 600_000) ?? 10_000;
    // Check every value here, so a typo fails once instead of in each shard on every restart.
    const num = (name: string) => (name === "--max-heap-ratio" ? ratioFlag(name) : intFlag(name, 0, 1_000_000));
    for (const f of ["--max-conn-per-ip", "--max-inflight", "--shed-lag-ms", "--shed-queue-ms", "--max-heap-ratio"]) num(f);
    intFlag("--max-connections", 1, 1_000_000);
    intFlag("--stream-port", 1, 65535);
    if (shards > 1) {
      if (flag("--stream-port") !== undefined || flag("--socket") !== undefined) die("--stream-port and --socket serve one process; use them without --shards.");
      if (port + shards - 1 > 65535) die(`--port ${port} with --shards ${shards} needs ports up to ${port + shards - 1}; the highest is 65535.`);
      // Supervisor: N independent shard processes; pass through everything except --shards.
      const pass: string[] = [];
      for (let i = 0; i < argv.length; i++) {
        if (argv[i] === "serve" || argv[i] === "--port") {
          if (argv[i] === "--port") i++;
          continue;
        }
        if (argv[i] === "--shards") {
          i++;
          continue;
        }
        pass.push(argv[i]);
      }
      const log = jsonLogger(undefined, { role: "supervisor" });
      const sup = superviseShards({ shards, basePort: port, args: pass, entry: process.argv[1], log });
      log("info", "supervisor_start", { shards, ports: `${port}..${port + shards - 1}`, routing: "jump hash by channel" });
      let stopping = false;
      const stop = () => {
        if (stopping) return;
        stopping = true;
        void sup.stop(drainMs).then(() => process.exit(0));
      };
      process.on("SIGTERM", stop);
      process.on("SIGINT", stop);
      break;
    }
    const shardId = process.env.CAST_SHARD;
    const log = jsonLogger(undefined, shardId === undefined ? { role: "server" } : { role: "shard", shard: Number(shardId) });
    process.on("uncaughtException", (e) => {
      // Crash-only: log once, exit non-zero, let the supervisor / systemd restart a clean process.
      log("error", "uncaught_exception", { error: e.stack ?? String(e) });
      process.exit(1);
    });
    const host = flag("--host") ?? "127.0.0.1";
    const token = flag("--token") ?? process.env.CASTMOD_TOKEN ?? process.env.CAST_TOKEN;
    const maxConnections = intFlag("--max-connections", 1, 1_000_000) ?? 256;
    const registry = new Registry();
    const server = createHttpServer(cast, {
      token,
      maxConnections,
      maxConnectionsPerIp: num("--max-conn-per-ip"),
      registry,
      log,
      admission: { maxInFlight: num("--max-inflight"), lagTargetMs: num("--shed-lag-ms"), queueTargetMs: num("--shed-queue-ms"), maxHeapRatio: num("--max-heap-ratio") },
    });
    server.listen(port, host, () => {
      log("info", "listening", { url: `http://${host}:${port}`, fingerprint: cast.fingerprint, pid: process.pid });
      process.send?.({ op: "ready", port, fingerprint: cast.fingerprint });
      // Zero-flag start: tell a human exactly how to call it (stdout; logs stay on stderr).
      if (shardId === undefined) process.stdout.write(readyBanner(host, port));
    });
    server.on("error", (e: NodeJS.ErrnoException) => die(listenError(e, `--port ${port}`, host)));
    const streams: CastStreamServer[] = [];
    const streamOpts = { token, maxConnections, registry, log };
    const sp = flag("--stream-port");
    if (sp) {
      const s = createStreamServer(cast, streamOpts);
      s.on("error", (e: NodeJS.ErrnoException) => die(listenError(e, `--stream-port ${sp}`, host)));
      s.listen(intFlag("--stream-port", 1, 65535), host, () => log("info", "stream_listening", { url: `tcp://${host}:${sp}` }));
      streams.push(s);
    }
    const sock = flag("--socket");
    if (sock) {
      const s = createStreamServer(cast, streamOpts);
      s.on("error", (e: NodeJS.ErrnoException) => die(listenError(e, `--socket ${sock}`, host)));
      s.listen(sock, () => log("info", "stream_listening", { url: sock }));
      streams.push(s);
    }
    const file = flag("--config");
    // Zero-downtime reload: check() is synchronous, so the swap happens between batches; every
    // response is decided by exactly one rule set (named in x-cast-fingerprint). A bad file keeps
    // the old rules. Non-rule settings (thresholds, capacities) need a restart.
    const reload = () => {
      if (!file) return;
      try {
        server.reload(loadConfig().rules);
      } catch (e) {
        log("error", "reload_failed", { error: (e as Error).message, kept: cast.fingerprint });
      }
    };
    if (argv.includes("--watch") && file) {
      let timer: NodeJS.Timeout | undefined;
      watch(file, () => {
        clearTimeout(timer);
        timer = setTimeout(reload, 200); // editors write files in several steps; debounce
      });
    }
    if (process.platform !== "win32") process.on("SIGHUP", reload);
    // Graceful shutdown: fail readiness, stop accepting, answer what is in flight, then exit.
    let stopping = false;
    const stop = (graceMs = drainMs) => {
      if (stopping) return;
      stopping = true;
      void Promise.all([server.drain(graceMs), ...streams.map((s) => s.drain(graceMs))]).then(() => process.exit(0));
      setTimeout(() => process.exit(0), graceMs + 2000).unref();
    };
    process.on("SIGTERM", () => stop());
    process.on("SIGINT", () => stop());
    if (process.send) {
      // Under the supervisor: heartbeat for liveness (a stuck event loop stops sending), IPC drain
      // (works on Windows, where SIGTERM is a hard kill), and exit if the supervisor dies.
      setInterval(() => process.send?.({ op: "hb" }), 1000).unref();
      process.on("message", (msg: { op?: string; graceMs?: number }) => {
        if (msg?.op === "drain") stop(msg.graceMs);
        // Soak tests sample live heap: collect on request when run with --expose-gc.
        else if (msg?.op === "gc" && typeof (globalThis as { gc?: () => void }).gc === "function") (globalThis as { gc: () => void }).gc();
      });
      process.on("disconnect", () => stop());
    }
    break;
  }
  default:
    process.stdout.write(USAGE);
}
