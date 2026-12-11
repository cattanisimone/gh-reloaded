// Unit tests for features/resolved-conversations/files-model.js: the route, the
// reading of a thread descriptor (resolved? open?), the label of the Files
// changed button, the status texts and the icon-only width. The DOM -> descriptor
// step needs a DOM and is covered by the e2e fixtures.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGlobals } from "../support/load-global.js";

const { GHRCF_MODEL: M } = loadGlobals(["features/resolved-conversations/files-model.js"]);

// Objects made inside the vm context have another prototype: compare plain copies.
const plain = (x) => JSON.parse(JSON.stringify(x));

const thread = ({ labels = [], body = "", expanded = null, aria = null, named = null, toggle = true } = {}) => ({
  headerLabels: labels,
  bodyText: body,
  toggle: toggle ? { expanded, label: aria, labelledBy: named } : null,
});
const resolved = (o = {}) => thread({ labels: ["Resolved"], expanded: "true", ...o });
const unresolved = (o = {}) => thread({ labels: [], expanded: "true", ...o });

test("isRoute: Files changed of a pull request, new and old path, with a commit range", () => {
  assert.equal(M.isRoute("/acme/web/pull/7/files"), true);
  assert.equal(M.isRoute("/acme/web/pull/7/changes"), true);
  assert.equal(M.isRoute("/acme/web/pull/7/files/abc..def"), true);
  assert.equal(M.isRoute("/acme/web/pull/7"), false);
  assert.equal(M.isRoute("/acme/web/pull/7/commits"), false);
  assert.equal(M.isRoute("/acme/web/pull/7/commits/abc"), false);
  assert.equal(M.isRoute("/acme/web/pull/7/filesx"), false);
  assert.equal(M.isRoute(""), false);
});

test("isCounterText: the toolbar's screen-reader counter", () => {
  assert.equal(M.isCounterText("0 of 2 files viewed"), true);
  assert.equal(M.isCounterText("1 of 1 file viewed"), true);
  assert.equal(M.isCounterText(" 12 of 1,210 files viewed "), true);
  assert.equal(M.isCounterText("All 3 files viewed"), true);
  assert.equal(M.isCounterText("0 / 2 viewed"), false);
  assert.equal(M.isCounterText("Submit review"), false);
});

test("classify: resolved and open, resolved and closed (aria-expanded)", () => {
  assert.deepEqual(plain(M.classify(resolved())), { resolved: true, open: true });
  assert.deepEqual(plain(M.classify(resolved({ expanded: "false" }))), { resolved: true, open: false });
});

test("classify: an unresolved thread is never resolved", () => {
  assert.deepEqual(plain(M.classify(unresolved())), { resolved: false, open: true });
  assert.deepEqual(plain(M.classify(unresolved({ expanded: "false" }))), { resolved: false, open: false });
});

test("classify: 'Resolved' only in a comment body is not resolved", () => {
  const d = thread({ labels: ["Author", "Pending"], body: "Resolved", expanded: "true" });
  assert.equal(M.classify(d).resolved, false);
});

test("classify: the header may also say Outdated: Resolved + Outdated is resolved, Outdated alone is not", () => {
  assert.equal(M.classify(resolved({ labels: ["Outdated", "Resolved"] })).resolved, true);
  assert.equal(M.classify(unresolved({ labels: ["Outdated"] })).resolved, false);
});

test("classify: the label is matched exactly, not as a substring or in another language", () => {
  assert.equal(M.classify(resolved({ labels: ["Resolved by acme"] })).resolved, false);
  assert.equal(M.classify(resolved({ labels: ["Résolu"] })).resolved, false);
  assert.equal(M.classify(resolved({ labels: ["  Resolved  "] })).resolved, true);
});

test("classify: without aria-expanded the toggle's aria-label says the state", () => {
  assert.equal(M.classify(resolved({ expanded: null, aria: "Collapse comment" })).open, true);
  assert.equal(M.classify(resolved({ expanded: null, aria: "Expand comment" })).open, false);
});

test("classify: a name only through aria-labelledby (the live toggle) says the state", () => {
  assert.equal(M.classify(resolved({ expanded: null, named: "Collapse comment" })).open, true);
  assert.equal(M.classify(resolved({ expanded: null, named: "Expand comment" })).open, false);
  assert.deepEqual(plain(M.summarize([resolved({ expanded: null, named: "Collapse comment" }), resolved({ expanded: null, named: "Expand comment" })])), { resolvedCount: 2, openResolvedCount: 1, label: "Collapse all resolved" });
  assert.equal(M.summarize([resolved({ expanded: null, named: "Expand comment" })]).label, "Expand all resolved");
});

test("classify: aria-labelledby wins over aria-label, which is the fallback", () => {
  assert.equal(M.classify(resolved({ expanded: null, named: "Expand comment", aria: "Collapse comment" })).open, false);
  assert.equal(M.classify(resolved({ expanded: null, named: null, aria: "Collapse comment" })).open, true);
  assert.equal(M.classify(resolved({ expanded: null, named: "Something else" })).open, null);
  assert.equal(M.classify(resolved({ expanded: "true", named: "Expand comment" })).open, true);
});

test("classify: no toggle, or an unreadable one, gives open: null", () => {
  assert.equal(M.classify(resolved({ toggle: false })).open, null);
  assert.equal(M.classify(resolved({ expanded: null, aria: null })).open, null);
  assert.equal(M.classify(resolved({ expanded: null, aria: "Something else" })).open, null);
  assert.equal(M.classify(resolved({ expanded: "mixed" })).open, null);
});

test("summarize: a page with only unresolved threads has no button", () => {
  const s = M.summarize([unresolved(), unresolved({ expanded: "false" })]);
  assert.deepEqual(plain(s), { resolvedCount: 0, openResolvedCount: 0, label: null });
});

test("summarize: no thread at all has no button", () => {
  assert.equal(M.summarize([]).label, null);
  assert.equal(M.summarize(undefined).label, null);
});

test("summarize: at least one resolved thread open -> Collapse, with the counts", () => {
  const s = M.summarize([resolved(), resolved({ expanded: "false" }), unresolved()]);
  assert.deepEqual(plain(s), { resolvedCount: 2, openResolvedCount: 1, label: "Collapse all resolved" });
});

test("summarize: all resolved threads closed -> Expand; an open unresolved thread does not count", () => {
  const s = M.summarize([resolved({ expanded: "false" }), resolved({ expanded: "false" }), unresolved()]);
  assert.deepEqual(plain(s), { resolvedCount: 2, openResolvedCount: 0, label: "Expand all resolved" });
});

test("summarize: a resolved thread whose state cannot be read is ignored, never guessed", () => {
  const s = M.summarize([resolved({ toggle: false }), resolved({ expanded: null, aria: null })]);
  assert.equal(s.label, null);
  const t = M.summarize([resolved({ toggle: false }), resolved({ expanded: "false" })]);
  assert.deepEqual(plain(t), { resolvedCount: 1, openResolvedCount: 0, label: "Expand all resolved" });
});

test("summarize: a body that says Resolved on an unresolved thread gives no button", () => {
  assert.equal(M.summarize([thread({ labels: ["Author"], body: "Resolved", expanded: "true" })]).label, null);
});

test("status: counts what the action changed, singular and plural, K of N when some did not", () => {
  assert.equal(M.status({ kind: "collapsed", n: 3, k: 3 }), "3 resolved conversations collapsed");
  assert.equal(M.status({ kind: "collapsed", n: 1, k: 1 }), "1 resolved conversation collapsed");
  assert.equal(M.status({ kind: "expanded", n: 6, k: 6 }), "6 resolved conversations expanded");
  assert.equal(M.status({ kind: "expanded", n: 6, k: 4 }), "4 of 6 resolved conversations expanded");
  assert.equal(M.status({ kind: "collapsed", n: 1, k: 0 }), "0 of 1 resolved conversation collapsed");
});

test("compact: icon-only below 900px of toolbar, label from 900px", () => {
  assert.equal(M.COMPACT_PX, 900);
  assert.equal(M.compact(899), true);
  assert.equal(M.compact(900), false);
  assert.equal(M.compact(1280), false);
  assert.equal(M.compact(320), true);
  assert.equal(M.compact(0), false);
  assert.equal(M.compact(NaN), false);
});
