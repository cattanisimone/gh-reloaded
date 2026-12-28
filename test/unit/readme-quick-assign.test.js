// Quick assignment is a regular, opt-in feature (gh-reloaded#202): its README bullet, its feature page, the privacy
// notice and the Settings row do not call it experimental, and the page still says it is off by default.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../../", import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), "utf8");

test("the root README bullet for Quick assignment is not marked experimental and states the default", () => {
  const bullet = read("README.md").split("\n").find((l) => l.startsWith("- [Quick assignment]("));
  assert.ok(bullet, "a Quick assignment bullet exists");
  assert.doesNotMatch(bullet, /experimental|beta/i);
  assert.match(bullet, /off by default/i);
  assert.match(bullet, /Settings/);
});

test("the Quick assignment feature page is titled plainly and says it is off by default", () => {
  const page = read("features/quick-assign/README.md");
  assert.equal(page.split("\n")[0], "# Quick assignment");
  assert.doesNotMatch(page, /experimental|beta/i);
  assert.match(page, /Off by default\*\*: switch it on in Settings → Features/);
});

test("PRIVACY.md and the Settings row describe Quick assignment without experimental", () => {
  const privacy = read("PRIVACY.md");
  assert.match(privacy, /whether Quick assignment on issue pages is switched on \(`ghqaEnabled`/);
  assert.doesNotMatch(privacy, /experimental Quick assignment/i);
  const row = read("options/options.html").match(/<span class="row-title">Quick assignment[^\n]*/)[0];
  assert.doesNotMatch(row, /badge|experimental/i);
});

test("the Quick assignment source files do not call the feature experimental", () => {
  for (const f of ["features/quick-assign/content.js", "features/quick-assign/content.css"]) assert.doesNotMatch(read(f), /experimental/i, f);
});
