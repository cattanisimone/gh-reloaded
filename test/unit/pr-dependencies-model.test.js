// Unit tests for features/pr-dependencies/model.js: the route, the candidate rule of a failed first read, the
// groups, order, counts, folding and tone of the card, and the exact copy of every state and not-checked row.
import "../support/chrome-stub.js"; // must come first: the background module registers a chrome.storage listener
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGlobals } from "../support/load-global.js";
import { PHRASE_PATTERN, parseReferences } from "../../background/pr-dependencies.js";

const { GHPD_MODEL: M } = loadGlobals(["features/pr-dependencies/model.js"]);

const row = (n, over = {}) => ({ key: `acme/web#${n}`, owner: "acme", repo: "web", number: n, same: true, title: `Item ${n}`, url: `https://github.com/acme/web/pull/${n}`, kind: "pull", state: "open", reason: null, group: "unresolved", source: { type: "depends-on" }, ...over });
const merged = (n) => row(n, { state: "merged", group: "resolved" });
const closedPull = (n) => row(n, { state: "closed", reason: "unmerged", group: "check" });
const draft = (n) => row(n, { state: "draft" });
const issue = (n, over = {}) => row(n, { kind: "issue", ...over });
const plain = (x) => JSON.parse(JSON.stringify(x)); // the model runs in another realm: compare plain data
const view = (rows, notChecked = [], ctx = {}) => M.buildView({ rows, notChecked }, ctx);

test("route: the Conversation tab of a pull request only", () => {
  assert.deepEqual({ ...M.parseRoute("/acme/web/pull/7") }, { owner: "acme", repo: "web", number: 7 });
  assert.deepEqual({ ...M.parseRoute("/acme/web/pull/7/") }, { owner: "acme", repo: "web", number: 7 });
  for (const p of ["/acme/web/pull/7/files", "/acme/web/pull/7/commits", "/acme/web/pull/7/checks", "/acme/web/pull/7/changes", "/acme/web/pulls", "/acme/web/issues/7", "/acme/web/pull/x"]) assert.equal(M.parseRoute(p), null, p);
});

test("the page's phrase test agrees with the background's references on a corpus", () => {
  const corpus = ["Depends-On: #5", "depends on #5", "blocked by acme/x#1", "blocked by https://github.com/a/b/pull/3", "depends on the work", "blocked by a bug", "nothing", "Depends-On:\n#5", "text\nDepends-On: acme/web#9"];
  for (const t of corpus) assert.equal(M.hasPhrase(t), new RegExp(PHRASE_PATTERN, "im").test(t), t);
  for (const t of corpus) assert.equal(M.hasPhrase(t), parseReferences(t, "acme", "web", 1).length > 0, t);
});

test("candidate rule of a failed first read (the request-limit table)", () => {
  const c = (o) => M.candidate({ cause: "limit", phrase: false, pageBase: "main", knownDefault: "main", ...o });
  assert.equal(c({ phrase: true }), true, "a phrase in the description");
  assert.equal(c({ pageBase: "feat-a" }), true, "base differs from the known default branch");
  assert.equal(c({ knownDefault: null }), true, "default branch unknown: cannot be ruled out");
  assert.equal(c({ pageBase: null, knownDefault: null }), true);
  assert.equal(c({}), false, "base = default and no phrase: nothing");
  assert.equal(c({ cause: "timeout", knownDefault: null }), true);
  assert.equal(c({ cause: "error", knownDefault: null }), true);
  // access: a lasting condition of the repository, shown only when the page itself gives a reason
  assert.equal(c({ cause: "access", knownDefault: null }), false);
  assert.equal(c({ cause: "access", phrase: true, knownDefault: null }), true);
  assert.equal(c({ cause: "access", pageBase: "feat-a" }), true);
  assert.equal(c({ cause: "access" }), false);
});

test("nothing found renders nothing; a closed pull request renders nothing", () => {
  assert.equal(view([]), null);
  assert.equal(M.buildView({ closed: true }), null);
  assert.equal(M.buildView(null), null);
});

test("mixed states: the order is open, draft, closed without merge, merged; header counts; amber", () => {
  const v = view([row(1), draft(2), closedPull(3), merged(4)]); // description order: within a group it is kept
  assert.deepEqual(v.rows.map((r) => r.number), ["#1", "#2", "#3"]);
  assert.deepEqual(v.resolved.map((r) => r.number), ["#4"]);
  assert.equal(v.countsText, "2 open · 1 closed without merge · 1 merged");
  assert.equal(v.tone, "amber");
  assert.equal(v.expanded, true);
  assert.equal(v.allResolved, false);
  assert.equal(v.rows[2].warning, "Closed without merging: check it is still needed");
  assert.equal(v.rows[0].warning, null);
  assert.equal(v.resolved[0].dimmed, true);
});

test("pills: icon and text for every state, the tones of the issue's table", () => {
  const p = (r) => view([r, row(99)]).rows.concat(view([r, row(99)]).resolved).find((x) => x.number === `#${r.number}`).pill;
  assert.deepEqual(plain(p(row(1))), { label: "Open", tone: "green" });
  assert.deepEqual(plain(p(draft(1))), { label: "Draft", tone: "grey" });
  assert.deepEqual(plain(p(closedPull(1))), { label: "Closed", tone: "red" });
  assert.deepEqual(plain(p(merged(1))), { label: "Merged", tone: "purple" });
  assert.deepEqual(plain(p(issue(1, { state: "open" }))), { label: "Open", tone: "green" });
  assert.deepEqual(plain(p(issue(1, { state: "closed", reason: "completed", group: "resolved" }))), { label: "Closed", tone: "purple" });
  assert.deepEqual(plain(p(issue(1, { state: "closed", reason: "not_planned", group: "check" }))), { label: "Closed", tone: "grey" });
});

test("closed issues: warning copy, groups and counts", () => {
  const closed = (n, reason) => issue(n, { state: "closed", reason, group: reason === "completed" ? "resolved" : "check" });
  const v = view([closed(1, "not_planned"), closed(2, "duplicate"), closed(3, "unknown"), closed(4, "completed"), row(5)]);
  assert.deepEqual(v.rows.map((r) => [r.number, r.warning]), [
    ["#5", null],
    ["#1", "Closed as not planned: check it is still needed"],
    ["#2", "Closed as duplicate: check it is still needed"],
    ["#3", "Closed: check it is still needed"],
  ]);
  assert.equal(v.countsText, "1 open · 2 closed as not planned · 1 closed, reason unknown · 1 completed");
});

test("not found: the row, its copy, no remedy, the count", () => {
  const v = view([row(1), { ...row(99), kind: "missing", state: "missing", group: "check", notFound: true, url: "u", title: "" }]);
  const nf = v.rows[1];
  assert.equal(nf.title, "#99: not found");
  assert.equal(nf.reason, "No pull request or issue #99 could be read in acme/web. Check the reference in the description.");
  assert.equal(nf.pill, null);
  assert.equal(nf.warning, null);
  assert.equal(v.countsText, "1 open · 1 not found");
  const other = view([{ ...row(5), owner: "acme", repo: "open", same: false, notFound: true, kind: "missing", group: "check" }]);
  assert.equal(other.rows[0].title, "acme/open#5: not found");
});

test("source lines and cross-repository numbers", () => {
  const v = view([
    row(1), row(2, { source: { type: "blocked-by" } }), row(3, { source: { type: "depends-on-phrase" } }),
    row(4, { source: { type: "base", branch: "feat-a" } }), row(5, { source: { type: "closing", number: 12, title: "Refund report" } }),
    row(6, { owner: "acme", repo: "billing", same: false }),
  ]);
  assert.deepEqual(v.rows.concat(v.more).map((r) => r.source), [
    "Depends-On line in the description",
    '"blocked by" reference in the description',
    '"depends on" reference in the description',
    "This pull request is based on its branch, feat-a (stacked by hand, not a GitHub stack)",
    "Blocks #12 (Refund report), which this pull request closes",
    "Depends-On line in the description",
  ]);
  assert.equal(v.more[0].number, "acme/billing#6");
});

test("many dependencies: 7 open → 5 visible, 2 fold under Show 2 more, header counts all 7", () => {
  const v = view([1, 2, 3, 4, 5, 6, 7].map((n) => row(n)));
  assert.equal(v.rows.length, 5);
  assert.equal(v.more.length, 2);
  assert.equal(v.countsText, "7 open");
});

test("many dependencies: beyond 5 rows the resolved rows fold first, not-checked rows stay visible and do not count", () => {
  const nc = { kind: "ref", cause: "access", ref: "acme/secret#4", owner: "acme", source: "depends-on" };
  const v = view([row(1), row(2), merged(3), merged(4), merged(5), merged(6)], [nc]);
  assert.equal(v.rows.length, 2);
  assert.equal(v.more.length, 0);
  assert.equal(v.foldedResolved.length, 4);
  assert.equal(v.resolved.length, 0);
  assert.equal(v.notChecked.length, 1);
  assert.equal(v.countsText, "2 open · 1 not checked · 4 merged");
  // five dependency rows and a not-checked row: nothing folds
  const five = view([1, 2, 3, 4, 5].map((n) => row(n)), [nc]);
  assert.deepEqual([five.rows.length, five.more.length, five.foldedResolved.length], [5, 0, 0]);
  // six rows with only one resolved: it folds (the issue folds resolved rows first beyond five)
  const six = view([1, 2, 3, 4, 5].map((n) => row(n)).concat(merged(9)));
  assert.deepEqual([six.rows.length, six.more.length, six.foldedResolved.length], [5, 0, 1]);
});

test("every dependency resolved and nothing not checked: one collapsed neutral line", () => {
  const v = view([merged(1), issue(2, { state: "closed", reason: "completed", group: "resolved" })]);
  assert.equal(v.allResolved, true);
  assert.equal(v.summary, "All 2 dependencies resolved");
  assert.equal(v.tone, "neutral");
  assert.equal(v.expanded, false);
  assert.equal(v.countsText, "1 merged · 1 completed");
  assert.equal(v.resolved.length, 2, "the reader may open it and see every row");
  assert.equal(view([merged(1)]).summary, "All 1 dependency resolved");
  const many = view([1, 2, 3, 4, 5, 6, 7].map(merged));
  assert.equal(many.foldedResolved.length, 0, "an all-resolved card the reader opened shows every row");
  assert.equal(many.resolved.length, 7);
});

test("a not-checked row keeps the header amber and the card from becoming 'All N resolved'", () => {
  const v = view([merged(1)], [{ kind: "base", cause: "error", branch: "feat-a" }]);
  assert.equal(v.allResolved, false);
  assert.equal(v.tone, "amber");
  assert.equal(v.expanded, true);
  assert.equal(v.countsText, "1 not checked · 1 merged");
});

test("not-checked copy: access, timeout and GitHub error for a reference", () => {
  const nc = (cause, o = {}) => M.notCheckedView({ kind: "ref", cause, ref: "acme/ledger#42", typed: "acme/ledger#42", owner: "acme", source: "depends-on", ...o }, {});
  assert.deepEqual(plain(nc("access")), {
    kind: "ref", title: "acme/ledger#42: not checked", url: "https://github.com/acme/ledger/issues/42",
    reason: 'Named in the Depends-On line, but your access cannot read that repository, so its state is unknown. It is not shown as "no dependency".',
    remedy: { text: "Add a GitHub token that can read acme in the extension settings, or open it on GitHub.", action: "settings" },
  });
  assert.equal(nc("access", { source: "blocked-by" }).reason.startsWith("Named in the description, but"), true);
  assert.deepEqual([nc("timeout").reason, nc("timeout").remedy.text], ["GitHub did not answer in time.", "Reload the page to check again."]);
  assert.deepEqual([nc("error").reason, nc("error").remedy.text], ["GitHub could not be read.", "Reload the page to check again."]);
});

test("request-limit row: signed out names 60, a token names its own limit, one row for every ref / base / all entry", () => {
  const at = Date.UTC(2026, 11, 23, 14, 5);
  const fmt = () => "2:05 PM";
  const checks = [{ kind: "ref", cause: "limit", retryAt: at, limit: 60, ref: "#1" }, { kind: "ref", cause: "limit", retryAt: at, limit: 60, ref: "#2" }, { kind: "base", cause: "limit", branch: "feat-a" }];
  const v = view([], checks, { fmtTime: fmt });
  assert.equal(v.notChecked.length, 1);
  assert.equal(v.notChecked[0].title, "Dependencies not checked: GitHub request limit reached");
  assert.equal(v.notChecked[0].reason, 'Without a token GitHub allows 60 requests an hour and they are used up. Nothing here means "no dependency". The limit resets at 2:05 PM.');
  assert.deepEqual(plain(v.notChecked[0].remedy), { text: "Add a GitHub token in the extension settings to check dependencies without this limit.", action: "settings" });
  assert.equal(v.countsText, "1 not checked");
  const t = view([], [{ ...checks[0], limit: 5000 }], { fmtTime: fmt, hasToken: true });
  assert.equal(t.notChecked[0].reason, 'Your token\'s limit of 5000 requests an hour is used up. Nothing here means "no dependency". The limit resets at 2:05 PM.');
  assert.equal(t.notChecked[0].remedy.action, null);
});

test("stack and closed-issues entries keep their own reasons (also on the limit)", () => {
  const stack = (cause) => M.notCheckedView({ kind: "stack", cause, branch: "feat-a", number: 3, owner: "acme" }, {});
  const head = "This pull request is based on its branch, feat-a, and it could not be checked whether it is a GitHub stack.";
  assert.deepEqual([stack("token").title, stack("token").reason, stack("token").remedy.text], ["#3: not checked", head, "Add a GitHub token in the extension settings to check it."]);
  assert.equal(stack("access").remedy.text, "Check that your GitHub token can read acme in the extension settings.");
  assert.equal(stack("error").reason, "GitHub could not be read.");
  assert.equal(stack("error").remedy.text, "Reload the page to check again.");
  assert.equal(stack("timeout").reason, "GitHub did not answer in time.");
  assert.equal(stack("limit").reason, "The request limit was reached before it could be checked whether it is a GitHub stack.");
  const closing = (cause, o = {}) => M.notCheckedView({ kind: "closing", cause, ...o }, {});
  assert.equal(closing("access").title, "Issues closed by this pull request: not checked");
  assert.equal(closing("access").reason, "Their blockers could not be read with the current access.");
  assert.equal(closing("limit").reason, "The request limit was reached before their blockers could be read.");
  assert.equal(closing("error").reason, "GitHub could not be read.");
  assert.equal(closing("timeout").reason, "GitHub did not answer in time.");
  assert.equal(closing("pages", { number: 12 }).reason, "#12 has more blockers than could be read (over 1000).");
  assert.equal(closing("pages", { number: 12 }).remedy.text, "Open #12 on GitHub to see them all.");
  // a stack row on a limit does not become the shared limit row
  const v = view([], [{ kind: "stack", cause: "limit", branch: "feat-a", number: 3, owner: "acme" }]);
  assert.equal(v.notChecked[0].title, "#3: not checked");
});

test("closed-issues entries are shown only on a card another row makes", () => {
  const soft = { kind: "closing", cause: "access", soft: true };
  assert.equal(view([], [soft]), null);
  assert.equal(view([], [soft, { ...soft, cause: "limit" }]), null);
  const v = view([row(1)], [soft]);
  assert.equal(v.notChecked.length, 1);
  assert.equal(v.countsText, "1 open · 1 not checked");
  assert.equal(view([], [soft, { kind: "ref", cause: "timeout", ref: "#2" }]).notChecked.length, 2, "a non-soft entry makes the card");
});

test("a failed first read: a card only when a candidate exists, with the shared copy", () => {
  const first = (cause, ctx = {}) => M.buildView({ first: { cause, retryAt: null, limit: null } }, { pageBase: "main", knownDefault: "main", ...ctx });
  assert.equal(first("limit"), null, "base = default and no phrase");
  const v = first("limit", { phrase: true });
  assert.equal(v.notChecked[0].title, "Dependencies not checked: GitHub request limit reached");
  assert.equal(v.tone, "amber");
  assert.equal(first("timeout", { knownDefault: null }).notChecked[0].reason, "GitHub did not answer in time.");
  assert.equal(first("timeout", { knownDefault: null }).notChecked[0].title, "Dependencies not checked");
  assert.equal(first("error", { phrase: true }).notChecked[0].reason, "GitHub could not be read.");
  assert.equal(first("access", { phrase: true }).notChecked[0].reason, "Your access cannot read this repository through the API, so its dependencies could not be checked.");
  assert.equal(first("access", { knownDefault: null }), null, "a lasting condition of the repository is not labelled on every pull request");
  assert.equal(first("missing", { phrase: true }).notChecked[0].remedy.action, "settings");
  // a 404 on a private repository's pull request (the background says "missing") is access: no card on every pull request of it
  assert.equal(first("missing", { knownDefault: null }), null);
  assert.equal(first("missing", { pageBase: "feat-a" }).notChecked[0].reason, "Your access cannot read this repository through the API, so its dependencies could not be checked.");
});

test("accessible name: title and counts, or the summary of an all-resolved card", () => {
  assert.equal(M.cardName(view([row(1), merged(2)])), "Dependencies 1 open · 1 merged");
  assert.equal(M.cardName(view([merged(2)])), "Dependencies All 1 dependency resolved");
});
