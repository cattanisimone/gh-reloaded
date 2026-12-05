// The README describes HTML preview as a regular feature (gh-reloaded#159):
// no "experimental", still on by default, and the sandbox isolation stated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../../", import.meta.url).pathname;
const readme = readFileSync(join(root, "README.md"), "utf8");

const section = (() => {
  const start = readme.search(/^### HTML preview\b/m);
  assert.ok(start >= 0, "HTML preview section exists");
  const end = readme.indexOf("\n### ", start + 1);
  return readme.slice(start, end);
})();

test("the HTML preview section is not called experimental", () => {
  assert.doesNotMatch(section, /experimental/i);
  assert.match(section.split("\n")[0], /^### HTML preview — \[features\/html-preview\]\(features\/html-preview\)$/);
});

test("the HTML preview section keeps the default, the token note and states the isolation", () => {
  assert.match(section, /On by default\./);
  assert.match(section, /\*\*Contents: Read-only\*\*/);
  assert.match(section, /sandbox/i);
  assert.match(section, /cookies/i);
  assert.match(section, /external hosts/i);
});

test("Known limitations describes HTML preview without calling it experimental", () => {
  const limits = readme.slice(readme.indexOf("## Known limitations"), readme.indexOf("## Troubleshooting"));
  const bullet = limits.split("\n").find((l) => /HTML preview/.test(l));
  assert.ok(bullet, "an HTML preview bullet exists");
  assert.doesNotMatch(bullet, /experimental/i);
  assert.match(bullet, /sandbox/i);
});

test("nothing in the repository links to the old experimental anchor", () => {
  const skip = new Set(["node_modules", ".git", ".plans", "test-results", "playwright-report"]);
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (skip.has(name)) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(md|html|js)$/.test(name) && !p.endsWith("readme-html-preview.test.js") && readFileSync(p, "utf8").includes("#html-preview--featureshtml-preview--experimental")) hits.push(p);
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});
