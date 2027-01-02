// Unit tests for "Comment on line" in the HTML Preview: the pure rules of
// features/html-preview/lines-model.js, the parse5 annotation in
// background/html-preview.js (every element's written line), and the vendored parse5 copy.
import "../support/chrome-stub.js"; // first: background/html-preview.js imports lib/github-api.js
import { resetStorage } from "../support/chrome-stub.js";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { loadGlobals } from "../support/load-global.js";
import { annotateHtml, handleMessage, MARKER_ATTR } from "../../background/html-preview.js";
import { parse } from "../../lib/vendor/parse5/index.js";

const { GHHP_LINES: M } = loadGlobals(["features/html-preview/lines-model.js"]);
const eq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), m);

const SAMPLE = readFileSync("test/e2e/fixtures/html-lines/pricing.html", "utf8");

// ---- the annotation --------------------------------------------------------------------------

test("annotate: every table entry names the line whose start tag is written there", () => {
  const { html, table } = annotateHtml(SAMPLE);
  assert.ok(table.length > 20);
  const lines = SAMPLE.split("\n");
  for (const [id, { line, tag }] of table.entries()) {
    assert.match(lines[line - 1], new RegExp(`<${tag}[\\s>/]`, "i"), `entry ${id} (${tag}) at line ${line}`);
    assert.ok(html.includes(`<${tag} ${MARKER_ATTR}="${id}"`) || new RegExp(`<${tag} ${MARKER_ATTR}="${id}"`, "i").test(html), `marker ${id}`);
  }
  // the markers do not move a line
  assert.equal(html.split("\n").length, SAMPLE.split("\n").length);
});

test("annotate: the element written on line 42 is the button, and ids follow the source order", () => {
  const { table } = annotateHtml(SAMPLE);
  const buy = table.find((t) => t.tag === "button" && t.line === 42);
  assert.ok(buy, "the Buy Team button is on line 42 of the sample");
  const lineNumbers = table.map((t) => t.line);
  assert.deepEqual([...lineNumbers].sort((a, b) => a - b), lineNumbers);
});

test("annotate: parse5 cross-check, the same elements with and without markers", () => {
  const { html, table } = annotateHtml(SAMPLE);
  const count = (source, marked) => {
    let n = 0;
    const walk = (node) => {
      if (node.tagName && node.sourceCodeLocation?.startTag) n += 1;
      (node.childNodes || []).forEach(walk);
      if (node.content) walk(node.content);
    };
    walk(parse(source, { sourceCodeLocationInfo: true }));
    void marked;
    return n;
  };
  assert.equal(count(SAMPLE, false), table.length);
  assert.equal(count(html, true), table.length);
});

test("annotate: a minified file has every element on line 1", () => {
  const min = readFileSync("test/e2e/fixtures/html-lines/minified.html", "utf8");
  const { table } = annotateHtml(min);
  assert.ok(table.length > 5);
  assert.ok(table.every((t) => t.line === 1));
});

test("annotate: CRLF files number lines like GitHub (one per \\n)", () => {
  const { table } = annotateHtml("<!doctype html>\r\n<html>\r\n<body>\r\n<p>a</p>\r\n<p>b</p>\r\n</body>\r\n</html>\r\n");
  assert.deepEqual(table.filter((t) => t.tag === "p").map((t) => t.line), [4, 5]);
});

test("annotate: implied elements get no marker, a <template> content does", () => {
  const { html, table } = annotateHtml("<table><tr><td>x</td></tr></table>\n<template><b>t</b></template>");
  assert.ok(!table.some((t) => t.tag === "tbody"));
  assert.ok(table.some((t) => t.tag === "td"));
  assert.ok(table.some((t) => t.tag === "b" && t.line === 2));
  assert.ok(!/<tbody[^>]*data-ghhp/i.test(html));
});

test("annotate: an unparseable or huge source degrades to no markers, never throws", () => {
  assert.deepEqual(annotateHtml("").table, []);
  assert.equal(annotateHtml(undefined).table.length, 0);
  const huge = "<p>x</p>".repeat(500_000);
  assert.equal(annotateHtml(huge).table.length, 0);
});

test("the marker name is not read by the asset inliner (no src, href, style or rel inside it)", () => {
  assert.doesNotMatch(MARKER_ATTR, /src|href|style|rel/i);
});

// The table is the same with and without an inlined <link>: the annotation runs on the raw source, before inlining.
let realFetch;
beforeEach(() => {
  resetStorage({});
  realFetch = globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("handleMessage with lines: same table whether or not the stylesheet is inlined, markers survive inlining", async () => {
  const page = '<!doctype html>\n<html>\n<head>\n<link rel="stylesheet" href="app.css">\n</head>\n<body>\n<p>one</p>\n<img src="logo.png">\n</body>\n</html>\n';
  const b64 = (s) => Buffer.from(s).toString("base64");
  const answer = (p) => {
    if (p.includes("/contents/index.html")) return { content: b64(page) };
    if (p.includes("/contents/app.css")) return { content: b64("p{color:red}") };
    if (p.includes("/contents/logo.png")) return { content: b64("PNG") };
    throw Object.assign(new Error("missing"), { status: 404 });
  };
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    try {
      const data = answer(path);
      return new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
    } catch {
      return new Response("{}", { status: 404 });
    }
  };
  const withCss = await handleMessage({ owner: "acme", repo: "web", path: "index.html", ref: "abc1234", lines: true });
  assert.match(withCss.html, /<style>p\{color:red\}<\/style>/);
  assert.match(withCss.html, /<img data-ghhp-n="\d+" src=data:|<img data-ghhp-n="\d+" src="data:/);
  const without = await handleMessage({ owner: "acme", repo: "web", path: "nope/index.html", ref: "abc1234", lines: true }).catch((e) => e);
  assert.ok(without instanceof Error);
  assert.deepEqual(withCss.table, annotateHtml(page).table);
  const plain = await handleMessage({ owner: "acme", repo: "web", path: "index.html", ref: "abc1234" });
  assert.equal(plain.table, undefined);
  assert.doesNotMatch(plain.html, /data-ghhp-n/);
});

// ---- the model -------------------------------------------------------------------------------

const C40 = "644256e0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6";
const C40B = "b7e19c2aa1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";

test("readDiffCommit: a commit range or a single commit in the URL", () => {
  assert.equal(M.readDiffCommit(`/acme/web/pull/5/files/${C40B}..${C40}`, ""), C40);
  assert.equal(M.readDiffCommit(`/acme/web/pull/5/commits/${C40}`, ""), C40);
  assert.equal(M.readDiffCommit(`/acme/web/pull/5/changes/${C40}`, ""), C40);
  assert.equal(M.readDiffCommit("/acme/web/pull/5/files", ""), null);
});

test("readDiffCommit: the progressive-diff URLs of the classic markup, then the React payload", () => {
  const classic = `<include-fragment src="/acme/web/diffs?base_sha=aaa&amp;end_commit_oid=${C40}&amp;sha1=1&amp;sha2=${C40}"></include-fragment>`;
  assert.equal(M.readDiffCommit("/acme/web/pull/5/files", classic), C40);
  assert.equal(M.readDiffCommit("/acme/web/pull/5/files", `<a href="/x?sha2=${C40B}">`), C40B);
  assert.equal(M.readDiffCommit("/acme/web/pull/5/changes", `{"pullRequest":{"headCommitOid":"${C40}"}}`), C40);
  assert.equal(M.readDiffCommit("/acme/web/pull/5/files", "<p>nothing here end_commit_oid=zzz</p>"), null);
});

test("sameCommit: known on both sides and one a prefix of the other", () => {
  assert.equal(M.sameCommit(C40, C40.slice(0, 7)), true);
  assert.equal(M.sameCommit(C40, C40B), false);
  assert.equal(M.sameCommit(null, C40), false);
  assert.equal(M.sameCommit("abc", "abc"), false);
});

test("parseFilesPath reads the PR of a Files changed route", () => {
  eq(M.parseFilesPath("/acme/web/pull/5/files"), { owner: "acme", repo: "web", pr: 5 });
  eq(M.parseFilesPath("/acme/web/pull/5/changes/x"), { owner: "acme", repo: "web", pr: 5 });
  assert.equal(M.parseFilesPath("/acme/web/pull/5"), null);
  assert.equal(M.parseFilesPath("/acme/web/blob/main/a.html"), null);
});

test("strings are the ones of the issue", () => {
  assert.equal(M.actionText({ line: 42, tag: "button" }), "Comment on line 42 <button>");
  assert.equal(M.actionText({ file: true }), "Comment on line 1 (file)");
  assert.equal(M.hintText("container"), "Dynamic content: the comment goes to its container");
  assert.equal(M.hintText("file"), "Dynamic content: the comment goes to the file");
  assert.equal(M.hintText("own"), "");
  assert.equal(M.labelText({ kind: "own", line: 42, tag: "button" }), "Opened from preview: line 42 <button>");
  assert.equal(M.labelText({ kind: "file", line: 1 }), "Opened from preview: line 1 (file)");
  assert.equal(M.notVisibleText(42), "Line 42 is not visible in this diff");
  assert.equal(M.BANNER_TITLE, "The preview does not match the diff");
  assert.equal(M.BANNER_LINK, "Open file in diff");
  assert.match(M.bannerDetail("b7e19c2aa", "644256e0b"), /preview shows commit b7e19c2, the diff is at commit 644256e/);
  assert.match(M.bannerDetail("b7e19c2aa", null), /b7e19c2.*could not be read/);
  assert.match(M.bannerDetail(null, null), /could not be read/);
});

const TABLE = [
  { line: 3, tag: "html" },
  { line: 42, tag: "button" },
];

test("validatePick: only lines where markup is written, or the file's line 1", () => {
  eq(M.validatePick({ id: 1, kind: "own" }, TABLE), { id: 1, kind: "own", entry: { line: 42, tag: "button" } });
  eq(M.validatePick({ id: 1, kind: "container", line: 42, tag: "button" }, TABLE).kind, "container");
  assert.equal(M.validatePick({ id: 1, kind: "own", line: 43 }, TABLE), null, "a wrong line is a forgery");
  assert.equal(M.validatePick({ id: 1, kind: "own", tag: "div" }, TABLE), null);
  assert.equal(M.validatePick({ id: 2, kind: "own" }, TABLE), null, "unknown id");
  assert.equal(M.validatePick({ id: -1, kind: "own" }, TABLE), null);
  assert.equal(M.validatePick({ id: "1", kind: "own" }, TABLE), null);
  assert.equal(M.validatePick({ id: 1, kind: "weird" }, TABLE), null);
  assert.equal(M.validatePick(null, TABLE), null);
  assert.equal(M.validatePick({ id: 1, kind: "own" }, null), null);
  eq(M.validatePick({ id: -1, kind: "file" }, TABLE).entry, { file: true, line: 1 });
  assert.equal(M.validatePick({ id: -1, kind: "file", line: 7 }, TABLE), null, "the file case is line 1 only");
  assert.equal(M.validatePick({ id: 0, kind: "file" }, TABLE), null);
});

test("frame-like tags show another document", () => {
  assert.equal(M.isFrameTag("IFRAME"), true);
  assert.equal(M.isFrameTag("object"), true);
  assert.equal(M.isFrameTag("div"), false);
});

const FRAME = { left: 0, top: 65, width: 1500, height: 800 };
const SIZE = { width: 200, height: 28 };

test("placeAction: above the element with a 6px gap, left edge on the element's", () => {
  const p = M.placeAction({ rect: { left: 300, top: 200, right: 500, bottom: 260 }, frame: FRAME, size: SIZE, viewportW: 1500 });
  assert.equal(p.place, "above");
  assert.equal(p.left, 300);
  assert.equal(200 + FRAME.top - (p.top + 28), 6);
});

test("placeAction: flipped 6px below an element at the frame's top edge", () => {
  const p = M.placeAction({ rect: { left: 10, top: 10, right: 300, bottom: 60 }, frame: FRAME, size: SIZE, viewportW: 1500 });
  assert.equal(p.place, "below");
  assert.equal(p.top, FRAME.top + 60 + 6);
});

test("placeAction: pinned inside the frame's top edge for an element that fills the frame", () => {
  const p = M.placeAction({ rect: { left: 0, top: -400, right: 1500, bottom: 1200 }, frame: FRAME, size: SIZE, viewportW: 1500 });
  assert.equal(p.place, "pinned");
  assert.equal(p.top, FRAME.top + 6);
});

test("placeAction: clamped 8px from both viewport edges, wraps when wider than the viewport", () => {
  const right = M.placeAction({ rect: { left: 300, top: 200, right: 340, bottom: 230 }, frame: { left: 0, top: 65, width: 390, height: 700 }, size: { width: 250, height: 28 }, viewportW: 390 });
  assert.equal(right.left + right.width, 390 - 8);
  const left = M.placeAction({ rect: { left: -50, top: 200, right: 340, bottom: 230 }, frame: { left: 0, top: 65, width: 390, height: 700 }, size: SIZE, viewportW: 390 });
  assert.equal(left.left, 8);
  const wide = M.placeAction({ rect: { left: 20, top: 200, right: 340, bottom: 230 }, frame: { left: 0, top: 65, width: 320, height: 700 }, size: { width: 400, height: 28 }, viewportW: 320 });
  assert.equal(wide.width, 320 - 16);
  assert.equal(wide.left, 8);
});

test("placeHint: 6px below the element, or 6px below the action when it is flipped", () => {
  const rect = { left: 300, top: 200, right: 500, bottom: 260 };
  const above = M.placeAction({ rect, frame: FRAME, size: SIZE, viewportW: 1500 });
  assert.equal(M.placeHint({ rect, frame: FRAME, action: { ...above, height: 28 } }).top, FRAME.top + 260 + 6);
  const top = { left: 10, top: 10, right: 300, bottom: 60 };
  const below = M.placeAction({ rect: top, frame: FRAME, size: SIZE, viewportW: 1500 });
  assert.equal(M.placeHint({ rect: top, frame: FRAME, action: { ...below, height: 28 } }).top, below.top + 28 + 6);
});

function fakeTimers() {
  let now = 0;
  let seq = 0;
  const timers = new Map();
  return {
    setTimer: (fn, ms) => {
      seq += 1;
      timers.set(seq, { fn, at: now + ms });
      return seq;
    },
    clearTimer: (id) => timers.delete(id),
    advance(ms) {
      now += ms;
      for (const [id, t] of [...timers]) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
  };
}

test("hover grace: the overlay outlives a sandbox leave by 300ms", () => {
  const clock = fakeTimers();
  let hidden = 0;
  const h = M.createHover({ onHide: () => (hidden += 1), ...clock });
  h.pick();
  h.sandboxLeave();
  clock.advance(299);
  assert.equal(hidden, 0);
  clock.advance(2);
  assert.equal(hidden, 1);
  assert.equal(h.isVisible(), false);
});

test("hover grace: entering the action (or its bridge) in time keeps the overlay, leaving it starts the grace again", () => {
  const clock = fakeTimers();
  let hidden = 0;
  const h = M.createHover({ onHide: () => (hidden += 1), ...clock });
  h.pick();
  h.sandboxLeave();
  clock.advance(120);
  h.enterOverlay();
  clock.advance(5000);
  assert.equal(hidden, 0, "stays as long as the pointer is over it");
  h.leaveOverlay();
  clock.advance(299);
  assert.equal(hidden, 0);
  clock.advance(2);
  assert.equal(hidden, 1);
});

test("hover grace: a pick of another element cancels the grace at once; focus in the action holds the overlay", () => {
  const clock = fakeTimers();
  let hidden = 0;
  const h = M.createHover({ onHide: () => (hidden += 1), ...clock });
  h.pick();
  h.sandboxLeave();
  clock.advance(200);
  h.pick();
  clock.advance(1000);
  assert.equal(hidden, 0);
  h.focusAction();
  h.sandboxLeave();
  clock.advance(1000);
  assert.equal(hidden, 0, "a keyboard-focused action stays");
  h.blurAction();
  clock.advance(301);
  assert.equal(hidden, 1);
  h.pick();
  h.hideNow();
  assert.equal(hidden, 2);
});

test("headColumnIndex finds the column by its visible header text", () => {
  assert.equal(M.headColumnIndex(["Original file line number", "Diff line number", "Diff line change"]), 1);
  assert.equal(M.headColumnIndex(["Original file line number", "Original file line", " Diff line number ", "Diff line change"]), 2);
  assert.equal(M.headColumnIndex(["a", "b"]), -1);
});

test("cleanLanding keeps only a well-formed landing", () => {
  const good = { owner: "acme", repo: "web", pr: 5, path: "site/pricing.html", line: 42, tag: "button", kind: "own", commit: C40 };
  eq(M.cleanLanding(good), good);
  assert.equal(M.cleanLanding({ ...good, kind: "x" }), null);
  assert.equal(M.cleanLanding({ ...good, pr: 0 }), null);
  assert.equal(M.cleanLanding({ ...good, tag: "<script>" }), null);
  assert.equal(M.cleanLanding({ ...good, kind: "file", line: 7 }), null);
  assert.equal(M.cleanLanding({ ...good, kind: "file", line: 1 }).tag, undefined);
  assert.equal(M.cleanLanding({ ...good, commit: "not a sha" }).commit, null);
  assert.equal(M.cleanLanding(null), null);
});

test("pruneLandings drops what has expired", () => {
  const map = { 1: { expires: 1000 }, 2: { expires: 5000 }, 3: {} };
  eq(M.pruneLandings(map, 2000), { 2: { expires: 5000 } });
  eq(M.pruneLandings(undefined, 1), {});
});

// ---- the vendored parse5 ----------------------------------------------------------------------

test("lib/vendor/parse5 is a copy of the pinned parse5 (no drift, no remote code)", () => {
  const out = execFileSync(process.execPath, ["scripts/vendor-parse5.mjs", "--check"], { encoding: "utf8" });
  assert.match(out, /matches/);
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.match(pkg.devDependencies.parse5, /^\d+\.\d+\.\d+$/, "pinned, not a range");
  for (const f of ["lib/vendor/parse5/index.js", "lib/vendor/parse5/tokenizer/index.js"]) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /from ['"]https?:/);
  }
});
