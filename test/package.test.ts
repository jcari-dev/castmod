/**
 * What people get when they follow the docs is this package and nothing else: no dependencies, no
 * install scripts, and every install or npx command in a published file names castmod or one of the
 * few packages a recipe needs. ("cast" on npm is somebody else's package.)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const json = (file: string) => JSON.parse(readFileSync(resolve(root, file), "utf8")) as Record<string, any>;

/** Packages a recipe installs next to castmod: the platforms' own SDKs, a web server, a data reader. */
const RECIPE_PACKAGES = ["discord.js", "tmi.js", "express", "hyparquet"];

test("the package brings nothing else along: no dependencies and no install scripts", () => {
  const pkg = json("package.json"), lock = json("package-lock.json").packages[""];
  assert.equal(pkg.name, "castmod");
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies", "bundleDependencies", "bundledDependencies"]) assert.equal(pkg[field], undefined, field);
  for (const script of ["preinstall", "install", "postinstall", "prepare", "prepublish"]) assert.equal(pkg.scripts[script], undefined, script);
  assert.equal(lock.version, pkg.version);
  assert.deepEqual(lock.bin, pkg.bin);
});

test("every install and npx command in a published file names castmod, or a recipe's own package", () => {
  const files: string[] = [];
  const walk = (folder: string) => {
    for (const e of readdirSync(resolve(root, folder), { withFileTypes: true })) {
      const path = folder ? `${folder}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path);
      else if (/\.(md|txt|html|ya?ml|mjs|js|ts)$/.test(e.name)) files.push(path);
    }
  };
  for (const folder of ["docs", ".github", "examples", "playground", "site", "src"]) if (existsSync(resolve(root, folder))) walk(folder);
  files.push("README.md", "AGENTS.md", "CONTRIBUTING.md", "llms.txt");
  const command = /\b(?:npx|npm (?:i|install|exec)|pnpm (?:add|dlx)|yarn add|bunx|bun add)((?: +-[-\w]+)*(?: +[@\w][\w./@-]*)?)/g;
  const strays: string[] = [];
  let named = 0;
  for (const file of files) {
    for (const [whole, rest] of readFileSync(resolve(root, file), "utf8").matchAll(command)) {
      const target = rest.trim().split(/ +/).find((word) => word && !word.startsWith("-"));
      if (!target || target === "runs") continue; // "npm install" alone, or prose about npx
      if (/^castmod(?:@[\w.-]+)?$/.test(target)) { named++; continue; }
      if (!RECIPE_PACKAGES.includes(target)) strays.push(`${file}: ${whole}`);
    }
  }
  assert.ok(named >= 10, `only ${named} commands name castmod: does the search still find them?`);
  assert.deepEqual(strays, []);
});
