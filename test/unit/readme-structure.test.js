// The README is a short front page (gh-reloaded#167): an opening, Install, six Highlights, one line per feature and Help.
// Everything longer lives in docs/ and in features/<folder>/README.md. These checks lock that shape and the links into it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = new URL("../../", import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), "utf8");
const readme = read("README.md");
const folders = readdirSync(join(root, "features")).filter((n) => statSync(join(root, "features", n)).isDirectory()).sort();

// GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens.
const slug = (heading) => heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
const headingsOf = (text) => {
  const out = new Set();
  let fenced = false;
  for (const line of text.split("\n")) {
    if (/^```/.test(line)) fenced = !fenced;
    const m = !fenced && line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (m) out.add(slug(m[1].replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_]/g, "")));
  }
  return out;
};

// The `##` sections and, under "All features", the `###` groups with their bullets.
const sections = () => {
  const res = [];
  let h2 = null, h3 = null;
  for (const line of readme.split("\n")) {
    let m;
    if ((m = line.match(/^## (.*)$/))) { h2 = { title: m[1], groups: [] }; res.push(h2); h3 = null; }
    else if ((m = line.match(/^### (.*)$/))) { h3 = { title: m[1], bullets: [] }; h2.groups.push(h3); }
    else if (line.startsWith("- ") && h3) h3.bullets.push(line);
  }
  return res;
};

test("README has the sections Install, Highlights, All features, Help, in that order", () => {
  assert.deepEqual(sections().map((s) => s.title), ["Install", "Highlights", "All features", "Help"]);
});

test("All features has the four groups, in order, with 8, 10, 4 and 2 bullets", () => {
  const all = sections().find((s) => s.title === "All features");
  assert.deepEqual(all.groups.map((g) => [g.title, g.bullets.length]), [["Projects", 8], ["Pull requests and inbox", 10], ["Repositories", 4], ["GitHub", 2]]);
});

test("the README stays short: at most 1,000 words and 130 lines", () => {
  assert.ok(readme.split(/\s+/).filter(Boolean).length <= 1000, "words");
  assert.ok(readme.trimEnd().split("\n").length <= 130, "lines");
});

test("every feature folder has one README, and one bullet of All features links each folder", () => {
  const bullets = sections().find((s) => s.title === "All features").groups.flatMap((g) => g.bullets);
  const linked = new Set(bullets.map((b) => (b.match(/^- \[[^\]]+\]\(features\/([\w-]+)\)/) || [])[1]));
  assert.ok(!linked.has(undefined), "every bullet starts with a link to a feature folder");
  assert.deepEqual([...linked].sort(), folders, "bullets and feature folders are the same set");
  for (const f of folders) assert.ok(existsSync(join(root, "features", f, "README.md")), `features/${f}/README.md exists`);
});

test("the three Notifications entries share one folder README holding the three sections", () => {
  const bullets = sections().find((s) => s.title === "All features").groups.flatMap((g) => g.bullets).filter((b) => b.includes("(features/notifications)"));
  assert.equal(bullets.length, 3);
  const headings = read("features/notifications/README.md").split("\n").filter((l) => l.startsWith("## "));
  assert.deepEqual(headings, ["## Notifications settings panel", "## Notifications triage view", "## Notification reason tags"]);
});

test("Highlights is a table of three rows and two 50% cells, each with an image, a linked name and a sentence", () => {
  const block = readme.slice(readme.indexOf("## Highlights"), readme.indexOf("## All features"));
  const table = block.match(/<table>[\s\S]*<\/table>/)[0];
  assert.equal((table.match(/<tr>/g) || []).length, 3);
  const cells = table.match(/<td width="50%" valign="top">[\s\S]*?<\/td>/g) || [];
  assert.equal(cells.length, 6);
  const expected = ["dependency-graph", "pr-dependencies", "html-preview", "image-gallery", "notifications", "actions-log-shortcuts"];
  cells.forEach((cell, i) => {
    const folder = expected[i];
    const image = { notifications: "notifications-triage", "dependency-graph": "dependency-graph-milestones" }[folder] ?? folder;
    assert.ok(cell.includes(`<a href="features/${folder}"><picture>`), `cell ${i + 1} image links ${folder}`);
    assert.ok(cell.includes(`src="screenshots/${image}-light.png"`));
    assert.ok(read(`features/${folder}/README.md`).includes(`screenshots/${image}-light.png`));
    assert.match(cell, new RegExp(`<b><a href="features/${folder}">[^<]+</a></b>`), `cell ${i + 1} name`);
    assert.match(cell.split("<br>").pop(), /^\s*[A-Z][^]+\.\s*<\/td>$/, `cell ${i + 1} sentence`);
  });
  assert.match(block.slice(block.indexOf("</table>")), /^<\/table>\n\n_Screenshots from GH Reloaded v1\.18\.0 \(first two rows\) and v1\.16\.0 \(last row\)\./);
});

test("documentation pairs light and dark screenshots, labels artwork and references every asset", () => {
  const used = new Set();
  for (const file of ["README.md", "docs/setup.md", ...folders.map(f => `features/${f}/README.md`)]) {
    const text = read(file);
    const pictures = [...text.matchAll(/<picture>([\s\S]*?)<\/picture>/g)];
    for (const [markup, body] of pictures) {
      const match = body.match(/^<source media="\(prefers-color-scheme: dark\)" srcset="([^"]*screenshots\/[\w-]+)-dark\.png"><img src="\1-light\.png" alt="([^"]+)">$/);
      assert.ok(match, `${file} has a themed pair with alt text`);
      assert.doesNotMatch(match[2], /mockup|illustration/i);
      for (const theme of ["light", "dark"]) {
        const path = resolve(root, dirname(file), match[1] + "-" + theme + ".png");
        assert.ok(readFileSync(path).subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")), path);
        used.add(relative(root, path));
      }
      if (file !== "README.md") assert.match(text.split(markup)[1], /^\n\n_GH Reloaded v\d+\.\d+\.\d+ · .+_/);
    }
    const artwork = [...text.matchAll(/!\[([^\]]*)\]\(([^)]*screenshots\/[^)]*\.svg)\)/g)];
    for (const [markup, alt, path] of artwork) {
      assert.match(alt, /illustration/i);
      assert.match(text.split(markup)[1], /^\n\n_Illustration /);
      used.add(relative(root, resolve(root, dirname(file), path)));
    }
    assert.equal((text.match(/screenshots\/[\w/-]+\.(?:png|svg)/g) || []).length, pictures.length * 2 + artwork.length, file);
  }
  const assets = readdirSync(join(root, "screenshots"), { recursive: true }).filter(f => /\.(?:png|svg)$/.test(f));
  assert.deepEqual([...used].sort(), assets.map(f => "screenshots/" + f).sort());
});

test("a bullet says (experimental) exactly when Settings shows the Experimental badge on that feature", () => {
  const html = read("options/options.html");
  const badge = [...html.matchAll(/>([^<>]+?)\s*(?:<\/span>)?\s*<span class="badge">Experimental<\/span>/g)].map((m) => m[1].trim());
  assert.ok(badge.length >= 4, "found the Experimental rows of options.html");
  const bullets = sections().find((s) => s.title === "All features").groups.flatMap((g) => g.bullets);
  const marked = bullets.filter((b) => /\) \(experimental\):/.test(b)).map((b) => b.match(/^- \[([^\]]+)\]/)[1]);
  // Settings names the row "Board dependency arrows", "Quick jump", "Viewed per folder" and "Issue search tokens".
  assert.deepEqual([...marked].sort(), [...badge].sort());
  assert.equal(bullets.filter((b) => /experimental/i.test(b)).length, marked.length, "no other bullet mentions experimental");
});

test("the first screen has the Install section, and Install links the setup guide", () => {
  const install = readme.slice(readme.indexOf("## Install"), readme.indexOf("## Highlights"));
  assert.ok(install.includes("(docs/setup.md)"));
  assert.ok(existsSync(join(root, "docs/setup.md")) && existsSync(join(root, "docs/troubleshooting.md")));
  assert.match(readme, /\[Known limitations and troubleshooting\]\(docs\/troubleshooting\.md\)/);
});

test("every relative link and image of the README exists; external links stay on the known hosts", () => {
  const targets = [...readme.matchAll(/\]\(([^)\s]+)\)|(?:href|src)="([^"]+)"/g)].map((m) => m[1] || m[2]);
  assert.ok(targets.length > 30);
  const hosts = new Set();
  for (const t of targets) {
    if (/^https?:\/\//.test(t)) { hosts.add(new URL(t).host); continue; }
    assert.ok(existsSync(join(root, t.split("#")[0])), `${t} exists`);
  }
  assert.deepEqual([...hosts].sort(), ["chromewebstore.google.com", "gh-reloaded.simone3-cattani.chatgpt.site", "img.shields.io"]);
});

test("the moved text is where the README says: setup guide, troubleshooting, Project layout and Releasing", () => {
  const setup = read("docs/setup.md");
  assert.match(setup, /^# Token and setup guide$/m);
  for (const h of ["## Create a GitHub token", "### A. Fine-grained token (recommended)", "### B. Classic token (Projects owned by a personal account)", "### Optional: the notifications permission (classic token)", "## Connect it", "## Install unpacked (development and manual testing)"]) {
    assert.ok(setup.includes("\n" + h + "\n"), h);
  }
  const trouble = read("docs/troubleshooting.md");
  assert.ok(trouble.includes("\n## Known limitations\n") && trouble.includes("\n## Troubleshooting\n"));
  const contributing = read("CONTRIBUTING.md");
  assert.ok(contributing.indexOf("\n## Project layout\n") > 0 && contributing.indexOf("\n## Releasing\n") > contributing.indexOf("\n## Project layout\n"));
});

test("no link in the repository targets a heading or file the README rewrite removed", () => {
  const skip = new Set(["node_modules", ".git", ".plans", "test-results", "playwright-report", "test"]);
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (skip.has(name)) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(md|html|js|yml)$/.test(name) && name !== "CHANGELOG.md") files.push(p);
    }
  };
  walk(root);
  const headingCache = new Map();
  const headings = (p) => { if (!headingCache.has(p)) headingCache.set(p, headingsOf(readFileSync(p, "utf8"))); return headingCache.get(p); };
  const bad = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const rel = relative(root, file);
    if (/github\.com\/cattanisimone\/gh-reloaded#/.test(text)) bad.push(`${rel}: a link to the old README anchor`);
    if (!file.endsWith(".md")) continue;
    for (const m of text.matchAll(/\]\(([^)\s#]*)(?:#([^)\s]+))?\)/g)) {
      const [, path, anchor] = m;
      if (/^[a-z][a-z0-9+.-]*:/i.test(path)) continue;
      const target = path === "" ? file : resolve(dirname(file), decodeURI(path));
      if (!existsSync(target)) { bad.push(`${rel}: ${path} does not exist`); continue; }
      if (anchor && target.endsWith(".md") && !headings(target).has(anchor)) bad.push(`${rel}: ${path}#${anchor} has no such heading`);
    }
  }
  assert.deepEqual(bad, []);
});
