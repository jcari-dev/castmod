/**
 * Builds playground/cast-playground.html: the real engine compiled to one AMD file (tsc --outFile,
 * no bundler dependency) inlined into playground/template.html.   npm run build:playground
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "src/browser.ts", "--module", "amd", "--outFile", "dist/browser/cast.amd.js", "--target", "ES2022", "--moduleResolution", "node10", "--skipLibCheck", "--lib", "ES2022,DOM"], { stdio: "inherit" });
const bundle = readFileSync("dist/browser/cast.amd.js", "utf8").replace(/<\/script/gi, "<\\/script");
const page = readFileSync("playground/template.html", "utf8").replace("/*__CAST_BUNDLE__*/", () => bundle);
writeFileSync("playground/cast-playground.html", page);
console.log(`playground/cast-playground.html: ${(page.length / 1024).toFixed(0)} KB`);
