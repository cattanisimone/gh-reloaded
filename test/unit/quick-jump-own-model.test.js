// Unit tests for the own-issues search of features/quick-jump/model.js: the query (plain quoted words, never
// search syntax), the check on each answer, the "Your issues" group while typing and the lines of its states.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGlobals } from "../support/load-global.js";

const { GHQJ_MODEL: M } = loadGlobals(["features/quick-jump/model.js"]);
const eq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), m);
const NOW = Date.parse("2026-11-20T12:00:00Z");
const iso = (minsAgo) => new Date(NOW - minsAgo * 60_000).toISOString();

const work = (repo, number, kind, reason, mins, title = `Item ${number}`) => ({ kind, repo, number, title, url: `https://github.com/${repo}/${kind === "pull" ? "pull" : "issues"}/${number}`, reason, updatedAt: iso(mins) });
const ok = (items = []) => ({ status: "ok", items, truncated: false });
const OWN = "is:issue (assignee:@me OR author:@me)";

test("ownSearchQuery: plain quoted words, never syntax; scope qualifier; limits", () => {
  const ctxR = { owner: "acme", repo: "web" };
  assert.equal(M.ownSearchQuery("checkout", "everywhere", {}), `${OWN} "checkout"`);
  assert.equal(M.ownSearchQuery("  invoice   export ", "everywhere", {}), `${OWN} "invoice" "export"`);
  assert.equal(M.ownSearchQuery("retry", "repo", ctxR), `${OWN} repo:acme/web "retry"`);
  assert.equal(M.ownSearchQuery("retry", "owner", ctxR), `${OWN} user:acme "retry"`);
  // every shape of search syntax is one more quoted word
  const table = {
    "is:pr": '"is:pr"',
    "label:bug": '"label:bug"',
    "repo:other/repo": '"repo:other/repo"',
    "fix:": '"fix:"',
    "a OR b": '"a" "OR" "b"',
    "NOT x": '"NOT" "x"',
    "-x": '"-x"',
    "(x)": '"x"',
    '"x y"': '"x" "y"',
    "fix: is:pr OR deploy": '"fix:" "is:pr" "OR" "deploy"',
  };
  for (const [typed, words] of Object.entries(table)) assert.equal(M.ownSearchQuery(typed, "everywhere", {}), `${OWN} ${words}`, typed);
  // nothing to send
  for (const typed of ["", " ", "a", " a ", '""', "()", '" "']) assert.equal(M.ownSearchQuery(typed, "everywhere", {}), null, JSON.stringify(typed));
  assert.equal(M.ownSearchQuery("ab", "repo", { owner: "acme" }), null, "a repository scope needs the repository");
  assert.equal(M.ownSearchQuery("ab", "owner", { owner: "a b" }), null, "an owner that is not a login");
  assert.equal(M.ownSearchQuery("ab", "repo", { owner: "acme", repo: "web/../x" }), null);
  // GitHub's 256 characters, quotes included
  const fits = "x".repeat(256 - `${OWN} ""`.length);
  assert.equal(M.ownSearchQuery(fits, "everywhere", {}).length, 256);
  assert.equal(M.ownSearchQuery(fits + "x", "everywhere", {}), null);
});

const hit = (number, repo, extra = {}) => ({ number, title: `Issue ${number}`, state: "open", repository_url: `https://api.github.com/repos/${repo}`, user: { login: "someone" }, assignees: [], ...extra });

test("ownRemoteItems: only the user's own issues, with the markers that say why", () => {
  const out = M.ownRemoteItems([
    hit(1, "acme/web", { user: { login: "Mira" } }),
    hit(2, "acme/web", { assignees: [{ login: "mira" }, { login: "x" }] }),
    hit(3, "acme/web", { user: { login: "mira" }, assignees: [{ login: "mira" }], state: "closed" }),
    hit(4, "acme/web"),
    hit(5, "acme/web", { user: { login: "mira" }, pull_request: {} }),
    hit(6, "not a slug", { user: { login: "mira" } }),
    hit(7, "acme/web", { user: { login: "mira" }, number: 0 }),
    hit(8, "acme/web", { user: null, assignee: { login: "mira" } }),
    null,
    "x",
  ], "mira");
  eq(out.map((i) => [i.number, i.assigned, i.created, i.state]), [[1, false, true, "open"], [2, true, false, "open"], [3, true, true, "closed"], [8, true, false, "open"]]);
  assert.equal(out[0].url, "https://github.com/acme/web/issues/1");
  assert.equal(out[0].kind, "issue");
  eq(M.ownRemoteItems([hit(1, "acme/web", { user: { login: "mira" } })], ""), [], "no login: nothing is the user's");
  eq(M.ownRemoteItems(undefined, "mira"), []);
  const viaFull = M.ownRemoteItems([{ number: 9, title: "t", repository: { full_name: "acme/api" }, user: { login: "mira" } }], "mira");
  assert.equal(viaFull[0].repo, "acme/api");
});

const own = (remote, over = {}) => ({ remote, markers: {}, loading: false, state: null, partial: false, ...over });
const remoteItem = (number, repo, over = {}) => ({ kind: "issue", repo, number, title: `Remote ${number} export`, url: `https://github.com/${repo}/issues/${number}`, state: "open", assigned: false, created: true, ...over });
const typing = (query, ownInput, lists, extra = {}) => M.buildMatches({ query, scope: "everywhere", ctx: M.pageContext("/pulls"), lists: lists || { assigned: ok(), review: ok(), repos: ok() }, recent: [], now: NOW, own: ownInput, ...extra });

test("typing: Your issues is first, local assigned rows first, remote rows appended open before closed, capped at 10", () => {
  const assigned = [work("acme/web", 54, "issue", "assigned", 12, "Export the report"), work("acme/web", 55, "issue", "assigned", 3, "Other")];
  const remote = [remoteItem(1, "acme/api", { state: "closed" }), ...Array.from({ length: 11 }, (_, i) => remoteItem(10 + i, "acme/api"))];
  const v = typing("export", own(remote), { assigned: ok(assigned), review: ok(), repos: ok() });
  eq(v.groups.map((g) => g.id), ["own", "search"]);
  const rows = v.groups[0].rows;
  assert.equal(v.groups[0].title, "Your issues");
  eq(rows[0].marks.map((m) => m.id), ["assigned"], "a local row starts as assigned");
  assert.equal(rows[0].remote, false);
  assert.equal(rows.length, 1 + 10, "1 local plus at most 10 remote rows");
  assert.ok(rows.slice(1).every((r) => r.remote && !r.closed), "open first: the closed one is cut by the cap");
  assert.equal(v.none, null);
  assert.ok(rows.every((r) => r.id.startsWith("o:")));
  // closed after open when there is room
  const few = typing("export", own([remoteItem(1, "acme/api", { state: "closed" }), remoteItem(2, "acme/api")]));
  eq(few.groups[0].rows.map((r) => [r.number, r.closed]), [[2, false], [1, true]]);
  eq(few.groups[0].rows[1].marks.map((m) => m.id), ["created", "closed"]);
});

test("typing: a remote row already shown elsewhere is not added; learned created markers apply in place", () => {
  const assigned = [work("acme/web", 54, "issue", "assigned", 12, "Export the report")];
  const recent = [{ key: "acme/api#7", url: "u", kind: "issue", repo: "acme/api", number: 7, title: "Export recent", at: NOW }];
  const remote = [remoteItem(54, "acme/web", { assigned: true, created: true }), remoteItem(7, "acme/api"), remoteItem(8, "acme/api")];
  const lists = { assigned: ok(assigned), review: ok(), repos: ok() };
  const v = typing("export", own(remote, { markers: { "acme/web#54": { created: true } } }), lists, { recent });
  eq(v.groups.map((g) => g.id), ["own", "matches", "search"]);
  eq(v.groups[0].rows.map((r) => r.number), [54, 8]);
  eq(v.groups[0].rows[0].marks.map((m) => m.id), ["assigned", "created"], "the local row gains created without moving");
  eq(v.groups[1].rows.map((r) => r.number), [7]);
  // the same markers with no remote answer at all (a paused or failed search)
  const kept = typing("export", own(null, { markers: { "acme/web#54": { created: true } }, state: { kind: "limited", until: NOW + 5000 } }), lists);
  eq(kept.groups[0].rows[0].marks.map((m) => m.id), ["assigned", "created"]);
  // scope: an out-of-scope remote row is dropped
  const scoped = M.buildMatches({ query: "export", scope: "repo", ctx: M.pageContext("/acme/web/issues/1"), lists: { assigned: ok(), review: ok(), repos: ok() }, recent: [], now: NOW, own: own([remoteItem(1, "acme/web"), remoteItem(2, "other/web")]) });
  eq(scoped.groups[0].rows.map((r) => r.repo), ["acme/web"]);
});

test("typing: the empty state only when nothing is shown and nothing is loading; no empty group", () => {
  assert.equal(typing("zzz", own([])).none.text, "No matches in your work or recent items.");
  eq(typing("zzz", own([])).groups.map((g) => g.id), ["search"]);
  const loading = typing("zzz", own(null, { loading: true }));
  assert.equal(loading.none, null);
  assert.equal(loading.groups[0].id, "own");
  assert.equal(loading.groups[0].busy, true);
  eq(loading.groups[0].lines.map((l) => [l.id, l.text]), [["own-loading", "Searching your issues on GitHub…"]]);
  assert.equal(loading.groups[0].rows.length, 0);
  assert.equal(typing("zzz").groups[0].id, "search", "no own input at all: as before");
});

test("own lines: loading, paused with seconds, error, unavailable, partial; the unavailable line yields to Quick jump's own token error", () => {
  const lists = { assigned: ok(), review: ok() };
  const l = (o, ls = lists) => M.ownLines(own(null, o), ls, NOW).map((x) => [x.id, x.text]);
  eq(l({ loading: true }), [["own-loading", "Searching your issues on GitHub…"]]);
  eq(l({ state: { kind: "limited", until: NOW + 42_000 } }), [["own-limited", "Search on GitHub is paused. It resumes in 42 s."]]);
  eq(l({ state: { kind: "limited", until: NOW + 41_200 } }), [["own-limited", "Search on GitHub is paused. It resumes in 42 s."]], "rounded up");
  eq(l({ state: { kind: "error", until: NOW + 10_000 }, loading: true }), [["own-error", "Search on GitHub is paused after an error. It resumes in 10 s."]], "replaces the loading line");
  eq(l({ state: { kind: "denied" } }), [["own-denied", "Search on GitHub is unavailable. Check your token in Settings."]]);
  eq(l({ state: { kind: "denied" } }, { assigned: { status: "cannot", items: [] }, review: ok() }), [], "the delivered token error is kept alone");
  eq(l({ partial: true }), [["own-partial", "Some organizations are not included. Authorize your token for them to include their issues."]]);
  eq(l({ loading: true, partial: true }).map((x) => x[0]), ["own-loading", "own-partial"]);
  assert.equal(M.ownLines(own(null, { state: { kind: "limited", until: NOW + 1 } }), lists, NOW)[0].until, NOW + 1);
});
