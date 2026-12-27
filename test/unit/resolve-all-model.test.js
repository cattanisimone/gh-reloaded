// Unit tests for features/resolved-conversations/resolve-model.js: the classification of a
// loaded thread by its native buttons (the collapse toggle never matters), N and the excluded
// threads in both variants of "files that are not loaded", the disabled reasons, the texts of
// the button, the confirmation and the result, and the tally of a run. The DOM -> descriptor
// step needs a DOM and is covered by the e2e fixtures. A last test pins what the content script
// may not contain (no request, no token, no message to the worker).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadGlobals } from "../support/load-global.js";

const { GHRRA_MODEL: M } = loadGlobals(["features/resolved-conversations/resolve-model.js"]);

// Objects made inside the vm context have another prototype: compare plain copies.
const plain = (x) => JSON.parse(JSON.stringify(x));

const open = (o = {}) => ({ headerLabels: [], buttons: ["resolve"], path: "src/a.js", line: "3", ...o });
const noButton = (o = {}) => open({ buttons: [], ...o });
const resolved = (o = {}) => ({ headerLabels: ["Resolved"], buttons: ["unresolve"], path: "src/a.js", line: "9", ...o });

test("classify: resolved by the label or the Unresolve button, resolvable by the Resolve button only", () => {
  assert.deepEqual(plain(M.classify(open())), { resolved: false, open: true, resolvable: true });
  assert.deepEqual(plain(M.classify(noButton())), { resolved: false, open: true, resolvable: false });
  assert.deepEqual(plain(M.classify(resolved())), { resolved: true, open: false, resolvable: false });
  // The header label alone is enough; the Unresolve button alone is enough.
  assert.equal(M.classify({ headerLabels: ["Resolved"], buttons: [] }).resolved, true);
  assert.equal(M.classify({ headerLabels: [], buttons: ["unresolve"] }).resolved, true);
  // A resolved thread is never resolvable, even if both buttons were in the DOM.
  assert.equal(M.classify({ headerLabels: ["Resolved"], buttons: ["resolve"] }).resolvable, false);
  // Only an exact "Resolved" leaf counts: not a word inside a longer text, not a comment body.
  assert.equal(M.classify({ headerLabels: ["Resolved by Ana"], buttons: [] }).resolved, false);
  assert.equal(M.classify({ headerLabels: ["Not resolved"], buttons: ["resolve"] }).resolved, false);
  // No toggle in the descriptor: nothing about the toggle is read, so a toggle-less thread classifies the same.
  assert.deepEqual(plain(M.classify({ headerLabels: [], buttons: ["resolve"] })), { resolved: false, open: true, resolvable: true });
  assert.deepEqual(plain(M.classify(null)), { resolved: false, open: true, resolvable: false });
});

test("nativeKind: GitHub's real button is read from its visible text, never from its per-comment aria-label", () => {
  // Observed signed in on a Files changed page: aria-label "Resolve <author>'s comment, <time>", text "Resolve comment".
  assert.equal(M.nativeKind("Resolve comment"), "resolve");
  assert.equal(M.nativeKind("  Resolve\n   comment "), "resolve");
  assert.equal(M.nativeKind("Resolve conversation"), "resolve");
  assert.equal(M.nativeKind("Unresolve conversation"), "unresolve");
  assert.equal(M.nativeKind("Unresolve comment"), "unresolve");
  assert.equal(M.nativeKind("Unresolve"), "unresolve");
  // Not a native resolve button: other buttons, a longer text, the aria-label shape, another case, nothing.
  for (const t of ["Reply…", "Resolve", "Resolve comment now", "Resolve cattanisimone's comment, 6:49 PM on December 21", "resolve comment", "Resolving…", "Unresolved", "", null, undefined]) {
    assert.equal(M.nativeKind(t), null, String(t));
  }
});

test("summarize: N counts only the open threads that show the native Resolve button", () => {
  const s = M.summarize([open(), open(), noButton(), resolved()], null);
  assert.equal(s.n, 2);
  assert.equal(s.openCount, 3);
  assert.equal(s.cannot, 1);
  assert.equal(s.excluded, 1);
  assert.equal(s.label, "Resolve all (2)");
  assert.equal(s.disabled, false);
  assert.equal(s.reason, null);
});

test("summarize: disabled reasons, the second one only when open threads are loaded but none can be resolved", () => {
  const none = M.summarize([], null);
  assert.deepEqual(plain({ n: none.n, d: none.disabled, r: none.reason, l: none.label }), { n: 0, d: true, r: "No open conversations are loaded.", l: "Resolve all (0)" });
  assert.equal(M.summarize([resolved(), resolved()], null).reason, "No open conversations are loaded.");
  const cannot = M.summarize([noButton(), noButton()], null);
  assert.equal(cannot.disabled, true);
  assert.equal(cannot.reason, "You can't resolve conversations on this pull request.");
  assert.equal(cannot.excluded, 2);
  assert.equal(M.summarize(null, null).reason, "No open conversations are loaded.");
});

test("summarize: fixed variant (notLoaded null) carries the fixed line and E counts only loaded threads", () => {
  const s = M.summarize([open(), noButton()], null);
  assert.equal(s.fixedLine, "Conversations in files that are not loaded are not included and will stay open.");
  assert.equal(s.notLoadedCount, 0);
  assert.equal(s.excluded, 1);
});

test("summarize: count variant (a list) has no fixed line and E includes the not-loaded threads, even an empty list", () => {
  const s = M.summarize([open(), noButton()], [{ path: "big.json", line: "12" }, { path: "gen.js", line: null }]);
  assert.equal(s.fixedLine, null);
  assert.equal(s.notLoadedCount, 2);
  assert.equal(s.cannot, 1);
  assert.equal(s.excluded, 3);
  const empty = M.summarize([open()], []);
  assert.equal(empty.fixedLine, null);
  assert.equal(empty.excluded, 0);
  // Not-loaded threads never count in N and never enable the button.
  const only = M.summarize([], [{ path: "big.json", line: "12" }]);
  assert.equal(only.n, 0);
  assert.equal(only.disabled, true);
  assert.equal(only.reason, "No open conversations are loaded.");
});

test("confirmView: titles and bodies for 1 and N, the excluded header for 1 and E, the count lines per reason", () => {
  const seven = M.confirmView(M.summarize(Array.from({ length: 7 }, () => open()), [{ path: "big.json", line: "12" }]));
  assert.equal(seven.title, "Resolve 7 conversations?");
  assert.equal(seven.primary, "Resolve 7 conversations");
  assert.equal(seven.body, "7 loaded threads will be marked resolved for everyone on this pull request. Each one can be reopened.");
  assert.equal(seven.header, "1 thread is excluded and will stay open:");
  assert.deepEqual(plain(seven.lines), ["1 because its file is not loaded"]);
  assert.equal(seven.fixedLine, null);

  const one = M.confirmView(M.summarize([open(), noButton(), noButton()], [{ path: "x", line: null }]));
  assert.equal(one.title, "Resolve 1 conversation?");
  assert.equal(one.primary, "Resolve 1 conversation");
  assert.equal(one.body, "1 loaded thread will be marked resolved for everyone on this pull request. Each one can be reopened.");
  assert.equal(one.header, "3 threads are excluded and will stay open:");
  assert.deepEqual(plain(one.lines), ["1 because its file is not loaded", "2 because you can't resolve it"]);
});

test("confirmView: the fixed variant replaces the not-loaded count line by the fixed line, and no excluded header without excluded threads", () => {
  const fixed = M.confirmView(M.summarize([open(), open(), noButton()], null));
  assert.equal(fixed.header, "1 thread is excluded and will stay open:");
  assert.deepEqual(plain(fixed.lines), ["1 because you can't resolve it"]);
  assert.equal(fixed.fixedLine, "Conversations in files that are not loaded are not included and will stay open.");
  const clean = M.confirmView(M.summarize([open()], null));
  assert.equal(clean.header, null);
  assert.deepEqual(plain(clean.lines), []);
  assert.equal(clean.fixedLine, "Conversations in files that are not loaded are not included and will stay open.");
  const cleanCount = M.confirmView(M.summarize([open()], []));
  assert.equal(cleanCount.header, null);
  assert.equal(cleanCount.fixedLine, null);
});

test("progress texts", () => {
  assert.equal(M.progressLabel(3, 7), "Resolving 3 of 7…");
  assert.equal(M.progressStatus(3, 7), "Resolving 3 of 7 conversations…");
  assert.equal(M.progressStatus(1, 1), "Resolving 1 of 1 conversation…");
});

test("where: path and line, the path alone without a line, never a guessed line", () => {
  assert.equal(M.where({ path: "src/a.js", line: "3" }), "src/a.js:3");
  assert.equal(M.where({ path: "src/a.js", line: null }), "src/a.js");
  assert.equal(M.where({ path: "src/a.js", line: "" }), "src/a.js");
  assert.equal(M.where({ path: null, line: "3" }), "unknown file:3");
  assert.equal(M.where(null), "unknown file");
});

test("tally and summaryLine: R + F + A equals the confirmed N minus the skipped threads; ', A not attempted' only when A > 0", () => {
  const outcomes = [
    { status: "resolved" }, { status: "resolved" }, { status: "skipped" },
    { status: "failed", loc: { path: "a", line: "1" }, reason: "still open after the click" },
    { status: "notAttempted", loc: { path: "b", line: "2" } },
  ];
  const t = M.tally(outcomes);
  assert.deepEqual(plain(t), { resolved: 2, failed: 1, skipped: 1, notAttempted: 1 });
  assert.equal(t.resolved + t.failed + t.notAttempted, outcomes.length - t.skipped);
  assert.equal(M.summaryLine(t, 2), "2 resolved, 1 failed, 2 excluded, 1 not attempted");
  assert.equal(M.summaryLine(M.tally([{ status: "resolved" }]), 0), "1 resolved, 0 failed, 0 excluded");
  assert.deepEqual(plain(M.tally(null)), { resolved: 0, failed: 0, skipped: 0, notAttempted: 0 });
  assert.equal(M.tally([{ status: "bogus" }, null]).resolved, 0);
});

test("resultView: count variant lists failed, excluded (can't resolve, file not loaded) and not attempted; skipped is never listed", () => {
  const v = M.resultView({
    outcomes: [
      { status: "resolved" },
      { status: "skipped", loc: { path: "gone.js", line: "1" } },
      { status: "failed", loc: { path: "src/utils/format.js", line: "3" }, reason: "still open after the click" },
      { status: "failed", loc: { path: "src/invoices/tax.js", line: "5" }, reason: "native button not found" },
      { status: "notAttempted", loc: { path: "src/invoices/total.js", line: "40" } },
    ],
    cannotLocs: [{ path: "docs/refund-policy.md", line: "5" }],
    notLoaded: [{ path: "fixtures/large-ledger.json", line: "12" }],
  });
  assert.equal(v.summary, "1 resolved, 2 failed, 2 excluded, 1 not attempted");
  assert.equal(v.fixedLine, null);
  assert.deepEqual(plain(v.lines), [
    "src/utils/format.js:3 — failed: still open after the click",
    "src/invoices/tax.js:5 — failed: native button not found",
    "docs/refund-policy.md:5 — excluded, you can't resolve it",
    "fixtures/large-ledger.json:12 — excluded, file not loaded",
    "src/invoices/total.js:40 — not attempted, stopped after repeated failures",
  ]);
});

test("resultView: fixed variant has the fixed line, no per-thread line for unloaded files and E counts loaded threads only", () => {
  const v = M.resultView({
    outcomes: [{ status: "resolved" }, { status: "resolved" }],
    cannotLocs: [{ path: "docs/x.md", line: null }],
    notLoaded: null,
  });
  assert.equal(v.summary, "2 resolved, 0 failed, 1 excluded");
  assert.equal(v.fixedLine, "Conversations in files that are not loaded are not included and will stay open.");
  assert.deepEqual(plain(v.lines), ["docs/x.md — excluded, you can't resolve it"]);
  const clean = M.resultView({ outcomes: [{ status: "resolved" }], cannotLocs: [], notLoaded: null });
  assert.equal(clean.summary, "1 resolved, 0 failed, 0 excluded");
});

test("trimMessage: whitespace squashed, long GitHub messages cut at 140 characters", () => {
  assert.equal(M.trimMessage("  Could   not\n resolve  "), "Could not resolve");
  const long = M.trimMessage("x".repeat(300));
  assert.equal(long.length, 140);
  assert.ok(long.endsWith("…"));
  assert.equal(M.trimMessage(null), "");
});

test("defaults: 10 s per thread, stop after 3 failures in a row, the fixed variant ships until the trial's check 4", () => {
  assert.equal(M.TIMEOUT_MS, 10000);
  assert.equal(M.MAX_FAILS, 3);
  assert.equal(M.NOT_LOADED_VARIANT, "fixed");
});

test("the content script makes no request, reads no token, sends no message and stores nothing (R12)", () => {
  const src = readFileSync("features/resolved-conversations/resolve-all.js", "utf8")
    .split("\n")
    .filter((l) => !/^\s*\/\//.test(l))
    .join("\n");
  for (const bad of [/\bfetch\s*\(/, /XMLHttpRequest/, /sendMessage/, /\.storage\.(?:sync|session)/, /storage\.local\.set/, /localStorage/, /sessionStorage/, /\bghp_|github_pat_|Authorization|token/i, /\bWebSocket\b/, /sendBeacon/]) {
    assert.ok(!bad.test(src), `resolve-all.js must not contain ${bad}`);
  }
});
