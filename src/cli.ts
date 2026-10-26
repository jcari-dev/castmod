#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { defaultRules } from "./defaults.js";
import { Cast } from "./engine.js";
import { createHttpServer } from "./http.js";
import type { CastConfig, Rule } from "./types.js";

const USAGE = `cast <command> [options]

  check <text...>         moderate one message and print the result
  explain <text...>       explain mode: cost-ladder trace, matches, surfaces, decision
  stdin                   moderate JSONL ({"text":...}) or plain lines from stdin, print JSONL
  serve [--port 8787]     HTTP API (POST /v1/check, POST /v1/batch)

  --config <file.json>    CastConfig JSON (rules, thresholds, ...). Default: built-in placeholder rules.
`;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

function loadConfig(): CastConfig {
  const file = arg("--config");
  if (!file) return { rules: defaultRules };
  const raw = JSON.parse(readFileSync(file, "utf8")) as CastConfig | Rule[];
  return Array.isArray(raw) ? { rules: raw } : raw;
}

const [cmd, ...rest] = process.argv.slice(2).filter((a, i, all) => !a.startsWith("--") && !all[i - 1]?.startsWith("--"));
const cast = new Cast(loadConfig());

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
      process.stdout.write(JSON.stringify({ text: msg.text, ...cast.check(msg) }) + "\n");
    });
    break;
  }
  case "serve": {
    const port = Number(arg("--port") ?? 8787);
    createHttpServer(cast).listen(port, () => console.log(`cast listening on http://localhost:${port}`));
    break;
  }
  default:
    process.stdout.write(USAGE);
}
