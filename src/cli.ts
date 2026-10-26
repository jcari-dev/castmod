#!/usr/bin/env node
import { readFileSync, watch } from "node:fs";
import { createInterface } from "node:readline";
import { defaultRules } from "./defaults.js";
import { Cast } from "./engine.js";
import { createHttpServer } from "./http.js";
import { superviseShards } from "./shard.js";
import { createStreamServer } from "./stream.js";
import type { CastConfig, Rule } from "./types.js";

const USAGE = `cast <command> [options]

  check <text...>         moderate one message and print the result
  explain <text...>       explain mode: cost-ladder trace, matches, surfaces, decision
  stdin                   moderate JSONL ({"text":...}) or plain lines from stdin, print JSONL
  serve                   HTTP API (/v1/check, /v1/batch, /v1/explain, /v1/raid, /healthz, /metrics)

  --config <file.json>    CastConfig JSON (rules, thresholds, ...). Default: built-in placeholder rules.
  --port <n>              serve: port (default 8787)
  --host <addr>           serve: bind address (default 127.0.0.1; use 0.0.0.0 to expose deliberately)
  --token <secret>        serve: require "Authorization: Bearer <secret>" for /v1/raid (or CAST_TOKEN env)
  --max-connections <n>   serve: connection cap (default 256)
  --stream-port <n>       serve: also accept persistent NDJSON / TSV streams on this TCP port
  --socket <path>         serve: also accept streams on a local socket / Windows named pipe
  --shards <n>            serve: run n shard processes on ports port..port+n-1, routed by channel
                          (use CastClient or shardFor() to route); crashed shards restart
  --watch                 serve: reload rules when the config file changes (keeps old rules on error)
`;

const VALUE_FLAGS = new Set(["--config", "--port", "--host", "--token", "--max-connections", "--shards", "--stream-port", "--socket"]);
const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
};
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUE_FLAGS.has(argv[i - 1]));

function loadConfig(): CastConfig {
  const file = flag("--config");
  if (!file) return { rules: defaultRules };
  const raw = JSON.parse(readFileSync(file, "utf8")) as CastConfig | Rule[];
  return Array.isArray(raw) ? { rules: raw } : raw;
}

const [cmd, ...rest] = positional;
// stdin replays: messages without a timestamp reuse the last one seen (a logical clock), so the
// same input file always gives the same output (no wall-clock dependence).
let lastTs = 0;
const config = loadConfig();
const cast = new Cast(cmd === "stdin" ? { ...config, clock: () => lastTs } : config);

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
      if (typeof msg.timestamp === "number") lastTs = msg.timestamp;
      process.stdout.write(JSON.stringify({ text: msg.text, ...cast.check(msg) }) + "\n");
    });
    break;
  }
  case "serve": {
    const port = Number(flag("--port") ?? 8787);
    const shards = Number(flag("--shards") ?? 1);
    if (shards > 1) {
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
      const sup = superviseShards({ shards, basePort: port, args: pass, entry: process.argv[1] });
      console.log(`cast supervisor: ${shards} shards on ports ${port}..${port + shards - 1}, routed by channel (jump hash)`);
      const stop = () => {
        sup.stop();
        setTimeout(() => process.exit(0), 3000).unref();
      };
      process.on("SIGTERM", stop);
      process.on("SIGINT", stop);
      break;
    }
    const host = flag("--host") ?? "127.0.0.1";
    const server = createHttpServer(cast, { token: flag("--token") ?? process.env.CAST_TOKEN, maxConnections: Number(flag("--max-connections") ?? 256) });
    server.listen(port, host, () => console.log(`cast listening on http://${host}:${port} (${cast.fingerprint})`));
    const streamOpts = { token: flag("--token") ?? process.env.CAST_TOKEN, maxConnections: Number(flag("--max-connections") ?? 256) };
    const sp = flag("--stream-port");
    if (sp) createStreamServer(cast, streamOpts).listen(Number(sp), host, () => console.log(`cast stream on tcp://${host}:${sp}`));
    const sock = flag("--socket");
    if (sock) createStreamServer(cast, streamOpts).listen(sock, () => console.log(`cast stream on ${sock}`));
    const file = flag("--config");
    if (argv.includes("--watch") && file) {
      let timer: NodeJS.Timeout | undefined;
      watch(file, () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          try {
            cast.reload(loadConfig().rules);
            console.log(`rules reloaded (${cast.fingerprint}); restart to apply non-rule settings`);
          } catch (e) {
            console.error(`reload failed, keeping previous rules: ${(e as Error).message}`);
          }
        }, 200); // editors write files in several steps; debounce
      });
    }
    // Graceful shutdown: stop accepting, let in-flight requests finish, then exit.
    const stop = () => {
      server.close(() => process.exit(0));
      server.closeIdleConnections();
      setTimeout(() => process.exit(0), 5_000).unref();
    };
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
    break;
  }
  default:
    process.stdout.write(USAGE);
}
