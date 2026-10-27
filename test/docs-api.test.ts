/**
 * docs/API.md can't drift from the code:
 *  - every export of src/index.ts and of each package.json "exports" subpath is documented
 *    (a heading or a table row naming it in backticks)
 *  - every public member of Cast, Tier0 and CastClient is documented (`cast.x`, `tier0.x`, `client.x`)
 *  - every "### `Name`" heading names a real export
 * Also checks that relative links in README and the developer docs point at files that exist.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as index from "../src/index.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const api = read("docs/API.md");

/** Names a TS module exports, read from its source (values and types). */
function exportsOf(file: string): Set<string> {
  const src = read(file);
  const names = new Set<string>();
  for (const m of src.matchAll(/^export (?:declare )?(?:async )?(?:function|class|const|let|interface|type|enum) (\w+)/gm)) names.add(m[1]);
  for (const m of src.matchAll(/^export (?:type )?\{([^}]*)\}(?: from "([^"]+)")?/gm))
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop()!.replace(/^type\s+/, "");
      if (name) names.add(name);
    }
  for (const m of src.matchAll(/^export (?:type )?\* from "\.\/([^"]+)\.js"/gm))
    for (const n of exportsOf(`${dirname(file)}/${m[1]}.ts`)) names.add(n);
  return names;
}

const documented = (name: string) =>
  new RegExp(`^(#{2,4} .*\`${name}\`|\\| \`${name}\`)`, "m").test(api);

test("docs/API.md documents every export of src/index.ts", () => {
  const names = exportsOf("src/index.ts");
  // The source parse must agree with what the module really exports at runtime.
  for (const runtime of Object.keys(index)) assert.ok(names.has(runtime), `parser missed runtime export ${runtime}`);
  const missing = [...names].filter((n) => !documented(n));
  assert.deepEqual(missing, [], `add a "### \`Name\`" section (or a table row) to docs/API.md for: ${missing.join(", ")}`);
});

test("docs/API.md documents every package.json subpath export", () => {
  const pkg = JSON.parse(read("package.json")) as { exports: Record<string, string> };
  const missing: string[] = [];
  for (const [sub, target] of Object.entries(pkg.exports)) {
    if (sub === ".") continue;
    const file = target.replace(/^\.\/dist\//, "").replace(/\.js$/, ".ts");
    if (sub.startsWith("./adapters/") && !api.includes(`### \`castmod/${sub.slice(2)}\``)) missing.push(`castmod/${sub.slice(2)}`);
    for (const n of exportsOf(file)) if (!documented(n)) missing.push(`${sub}: ${n}`);
  }
  assert.deepEqual(missing, [], `document these in docs/API.md: ${missing.join(", ")}`);
});

/** Public (non-private, non-constructor) methods and fields declared in a class body. */
function publicMembers(file: string, cls: string): string[] {
  const src = read(file);
  const start = src.indexOf(`export class ${cls} `);
  assert.notEqual(start, -1, `class ${cls} not found in ${file}`);
  const end = src.indexOf("\n}\n", start);
  const body = src.slice(start, end);
  const out = new Set<string>();
  for (const m of body.matchAll(/^ {2}(?!private |protected |constructor|static |\/|\*)(?:readonly |async )?(\w+)\s*(?:\(|[=:])/gm)) out.add(m[1]);
  return [...out];
}

test("docs/API.md documents every public member of Cast, Tier0 and CastClient", () => {
  const missing: string[] = [];
  for (const [file, cls, prefix] of [["src/engine.ts", "Cast", "cast"], ["src/tier0.ts", "Tier0", "tier0"], ["src/client.ts", "CastClient", "client"]]) {
    const members = publicMembers(file, cls);
    assert.ok(members.length > 0, `no members parsed for ${cls}`);
    for (const m of members) if (!new RegExp(`^#{3,4} \`${prefix}\\.${m}\\b`, "m").test(api)) missing.push(`${prefix}.${m}`);
  }
  assert.deepEqual(missing, [], `document these members in docs/API.md: ${missing.join(", ")}`);
});

test("every ### heading in docs/API.md names a real export", () => {
  const known = exportsOf("src/index.ts");
  const pkg = JSON.parse(read("package.json")) as { exports: Record<string, string> };
  for (const [sub, target] of Object.entries(pkg.exports)) {
    if (sub === ".") continue;
    known.add(`castmod/${sub.slice(2)}`);
    for (const n of exportsOf(target.replace(/^\.\/dist\//, "").replace(/\.js$/, ".ts"))) known.add(n);
  }
  const stale = [...api.matchAll(/^### `([^`]+)`/gm)].map((m) => m[1]).filter((n) => !known.has(n));
  assert.deepEqual(stale, [], `docs/API.md documents names that don't exist: ${stale.join(", ")}`);
});


test("relative links in README and the developer docs resolve", () => {
  const broken: string[] = [];
  for (const doc of ["README.md", "llms.txt", "AGENTS.md", "docs/RATIONALE.md", "docs/LIMITATIONS.md", "docs/STYLE.md", "docs/TRANSPARENCY.md", "docs/AGE_TIERS.md", "SECURITY.md", "docs/RELEASING.md", "docs/MIGRATING.md", "docs/API.md", "docs/GETTING_STARTED.md", "docs/INTEGRATIONS.md", "docs/FAQ.md", "examples/README.md", "docs/index.html"]) {
    if (!existsSync(resolve(root, doc))) {
      broken.push(`${doc} (missing)`);
      continue;
    }
    const src = read(doc);
    const links = [...src.matchAll(/\]\(([^)\s]+)\)/g), ...src.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    for (const link of links) {
      if (/^(https?:|mailto:|#|data:)/.test(link)) continue;
      const target = resolve(root, dirname(doc), link.split("#")[0]);
      if (!existsSync(target)) broken.push(`${doc} -> ${link}`);
    }
  }
  assert.deepEqual(broken, []);
});
