// Unit tests for features/sort-order/model.js: routes, the quote-aware q tokenizer, the six orders, the effective
// order, the arrival conditions, the URL builder, the total strip state table and the storage reducers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGlobals } from "../support/load-global.js";

const { GHSO_MODEL: M } = loadGlobals(["features/sort-order/model.js"]);
const plain = (o) => JSON.parse(JSON.stringify(o)); // the model lives in a vm context: compare by value

const ORDERS = ["newest", "created-asc", "updated-desc", "updated-asc", "comments-desc", "comments-asc"];

test("the six orders: qualifier, strip wording and short label follow the issue's table", () => {
  const rows = {
    newest: [null, "Newest", "Newest"],
    "created-asc": ["sort:created-asc", "Oldest first", "Oldest"],
    "updated-desc": ["sort:updated-desc", "Last updated, newest first", "Last updated"],
    "updated-asc": ["sort:updated-asc", "Last updated, oldest first", "Least recently updated"],
    "comments-desc": ["sort:comments-desc", "Most comments first", "Most comments"],
    "comments-asc": ["sort:comments-asc", "Fewest comments first", "Fewest comments"],
  };
  assert.deepEqual(plain(M.ORDER_KEYS), ORDERS);
  for (const [key, [q, wording, short]] of Object.entries(rows)) {
    assert.equal(M.qualifier(key), q, key);
    assert.equal(M.wording(key), wording, key);
    assert.equal(M.shortLabel(key), short, key);
  }
});

test("parseRoute: the list routes, the alias routes, and nothing else", () => {
  const ok = (p) => plain(M.parseRoute(p));
  assert.deepEqual(ok("/acme/web/pulls"), { list: "pulls", owner: "acme", repo: "web", key: "acme/web", alias: null });
  assert.equal(ok("/acme/web/pulls/").list, "pulls");
  assert.deepEqual(ok("/Acme/Web/issues"), { list: "issues", owner: "Acme", repo: "Web", key: "acme/web", alias: null });
  assert.deepEqual(ok("/acme/web/pulls/alice").alias, { qualifier: "author", login: "alice" });
  assert.deepEqual(ok("/acme/web/pulls/assigned/alice").alias, { qualifier: "assignee", login: "alice" });
  assert.deepEqual(ok("/acme/web/pulls/mentioned/alice").alias, { qualifier: "mentions", login: "alice" });
  assert.deepEqual(ok("/acme/web/pulls/review-requested/alice").alias, { qualifier: "review-requested", login: "alice" });
  assert.deepEqual(ok("/acme/web/pulls/123").alias, { qualifier: "author", login: "123" }, "an all-digit segment is a login: the list, not a pull request");
  for (const p of [
    "/acme/web/issues/views", "/acme/web/issues/views/3", "/acme/web/issues/12", "/acme/web/issues/new", "/acme/web/issues/assigned/alice",
    "/acme/web/pull/12", "/acme/web/pulls/a/b", "/acme/web/pulls/assigned", "/acme/web/pulls/assigned/a/b",
    "/pulls", "/issues", "/acme/web", "/acme", "/", "/orgs/acme/projects/1", "/orgs/acme/pulls", "/users/mira/issues", "/search/pulls", "/settings/pulls", "/acme/web/pulls/x/y/z",
  ]) assert.equal(M.parseRoute(p), null, p);
});

test("tokenize: whitespace separated, quotes keep a token together, positions are exact", () => {
  const t = (q) => plain(M.tokenize(q)).map((x) => x.text);
  assert.deepEqual(t("is:pr is:open"), ["is:pr", "is:open"]);
  assert.deepEqual(t('is:pr label:"help wanted" sort:updated-desc'), ["is:pr", 'label:"help wanted"', "sort:updated-desc"]);
  assert.deepEqual(t('"sort:a b" x'), ['"sort:a b"', "x"]);
  assert.deepEqual(t("  a   b "), ["a", "b"]);
  const [, b] = plain(M.tokenize("aa  bb"));
  assert.deepEqual(b, { text: "bb", start: 4, end: 6 });
});

test("sortOf: none, one supported order, anything else is unsupported", () => {
  const k = (q) => plain(M.sortOf(q));
  assert.deepEqual(k("is:pr is:open"), { kind: "none" });
  assert.deepEqual(k(""), { kind: "none" });
  assert.deepEqual(k("is:pr sort:updated-desc"), { kind: "order", order: "updated-desc" });
  assert.deepEqual(k("sort:created-asc is:pr"), { kind: "order", order: "created-asc" });
  assert.deepEqual(k("SORT:Comments-Asc"), { kind: "order", order: "comments-asc" });
  for (const q of ["sort:reactions-+1-desc", "sort:created-desc", "sort:interactions-desc", "sort:updated-desc sort:created-asc", "sort:updated-desc sort:updated-desc", "sort:", "sort:best-match"]) {
    assert.deepEqual(k(q), { kind: "unsupported" }, q);
  }
  assert.deepEqual(k('label:"a sort:updated-desc"'), { kind: "none" }, "a quoted phrase is not a qualifier");
  assert.deepEqual(k("-sort:updated-desc"), { kind: "none" }, "a negated token is not a sort");
});

test("currentQ: an empty ?q= is no q (criterion 21)", () => {
  assert.equal(M.currentQ(""), "");
  assert.equal(M.currentQ("?q="), "");
  assert.equal(M.currentQ("?q=+++"), "");
  assert.equal(M.currentQ("?page=2"), "");
  assert.equal(M.currentQ("?q=is%3Apr+is%3Aopen&page=1"), "is:pr is:open");
});

test("repoKey and effectiveOrder: lower-cased key, repository entry wins over the global order", () => {
  assert.equal(M.repoKey("Acme", "Web"), "acme/web");
  const store = { pulls: { global: "comments-desc", repos: { "acme/web": "updated-desc", "acme/old": "newest" } }, issues: { global: null, repos: {} } };
  const e = (list, key) => plain(M.effectiveOrder(store, list, key));
  assert.deepEqual(e("pulls", "acme/web"), { order: "updated-desc", scope: "repo" });
  assert.deepEqual(e("pulls", "other/repo"), { order: "comments-desc", scope: "global" });
  assert.deepEqual(e("pulls", "acme/old"), { order: "newest", scope: "repo" }, "a Newest entry keeps GitHub's default against the global order");
  assert.equal(M.effectiveOrder(store, "issues", "acme/web"), null);
  assert.equal(M.effectiveOrder(undefined, "pulls", "a/b"), null);
});

test("shouldApply: the six conditions in order, the first failing one is the reason", () => {
  const route = M.parseRoute("/acme/web/pulls");
  const base = { route, search: "", recognised: true, effective: { order: "updated-desc", scope: "repo" }, done: false };
  const why = (o) => plain(M.shouldApply({ ...base, ...o }));
  assert.deepEqual(why({}), { apply: true, reason: "" });
  assert.equal(why({ route: null }).reason, "route");
  assert.equal(why({ search: "?q=is%3Apr+sort%3Areactions-%2B1-desc" }).reason, "sort");
  assert.equal(why({ search: "?q=is%3Apr+sort%3Aupdated-desc" }).reason, "sort");
  assert.equal(why({ search: "?page=2" }).reason, "page");
  assert.equal(why({ search: "?page=1" }).apply, true);
  assert.equal(why({ search: "?page=abc" }).reason, "page");
  assert.equal(why({ recognised: false }).reason, "unrecognised");
  assert.equal(why({ effective: null }).reason, "no-order");
  assert.equal(why({ effective: { order: "newest", scope: "repo" } }).reason, "no-order");
  assert.equal(why({ done: true }).reason, "done");
  assert.equal(why({ route: null, search: "?page=2", done: true }).reason, "route", "order of the conditions");
  assert.equal(why({ search: "?q=" }).apply, true, "an empty q is no q");
});

const parse = (url) => { const u = new URL(url, "https://github.com"); return { pathname: u.pathname, search: u.search, hash: u.hash }; };
const build = (url, order, opts) => M.buildUrl(parse(url), M.parseRoute(parse(url).pathname), order, opts);
const qOf = (url) => new URL(url, "https://github.com").searchParams.get("q");

test("buildUrl: no q appends the page's default q plus the token (criteria 1 and 2)", () => {
  assert.equal(qOf(build("/acme/web/pulls", "updated-desc")), "is:pr state:open sort:updated-desc");
  assert.equal(qOf(build("/acme/web/issues", "updated-desc")), "is:issue state:open sort:updated-desc");
  assert.equal(qOf(build("/acme/web/pulls?q=", "created-asc")), "is:pr state:open sort:created-asc");
  assert.equal(build("/acme/web/pulls", "updated-desc"), "/acme/web/pulls?q=is%3Apr+state%3Aopen+sort%3Aupdated-desc");
});

test("buildUrl: filters and other parameters are kept byte for byte (criterion 3)", () => {
  assert.equal(build("/acme/web/pulls?q=is%3Apr+is%3Aopen+author%3Aalice", "updated-desc"), "/acme/web/pulls?q=is%3Apr+is%3Aopen+author%3Aalice+sort%3Aupdated-desc");
  assert.equal(build("/acme/web/pulls?q=is:pr%20is:open%20label:%22help%20wanted%22&x=1%2B2#top", "comments-asc"), "/acme/web/pulls?q=is:pr%20is:open%20label:%22help%20wanted%22+sort%3Acomments-asc&x=1%2B2#top");
  assert.equal(build("/acme/web/pulls?foo=%C3%A9&q=a&bar=", "created-asc"), "/acme/web/pulls?foo=%C3%A9&q=a+sort%3Acreated-asc&bar=");
  assert.equal(build("/acme/web/pulls?foo=1", "created-asc"), "/acme/web/pulls?foo=1&q=is%3Apr+state%3Aopen+sort%3Acreated-asc");
});

test("buildUrl: alias routes land on the list with GitHub's own expansion", () => {
  const q = (p, o = "updated-desc") => qOf(build(p, o));
  assert.equal(q("/acme/web/pulls/alice"), "is:pr state:open author:alice sort:updated-desc");
  assert.equal(q("/acme/web/pulls/assigned/alice"), "is:pr state:open assignee:alice sort:updated-desc");
  assert.equal(q("/acme/web/pulls/mentioned/alice"), "is:pr state:open mentions:alice sort:updated-desc");
  assert.equal(q("/acme/web/pulls/review-requested/alice"), "is:pr state:open review-requested:alice sort:updated-desc");
  assert.equal(build("/Acme/Web/pulls/alice?x=1", "created-asc"), "/Acme/Web/pulls?x=1&q=is%3Apr+state%3Aopen+author%3Aalice+sort%3Acreated-asc");
});

test("buildUrl: Use <E> replaces the sort token, Newest removes it, page is dropped when asked", () => {
  const withSort = "/acme/web/pulls?q=is%3Apr+sort%3Aoldest-x&page=3";
  assert.equal(qOf(build("/acme/web/pulls?q=is%3Apr+is%3Aopen+sort%3Acreated-asc&page=3", "updated-desc", { dropPage: true })), "is:pr is:open sort:updated-desc");
  assert.equal(build("/acme/web/pulls?q=is%3Apr+is%3Aopen+sort%3Acreated-asc&page=3", "updated-desc", { dropPage: true }), "/acme/web/pulls?q=is%3Apr+is%3Aopen+sort%3Aupdated-desc");
  assert.equal(build("/acme/web/pulls?q=is%3Apr+sort%3Acreated-asc+author%3Aa", "newest"), "/acme/web/pulls?q=is%3Apr+author%3Aa");
  assert.equal(build("/acme/web/pulls?q=sort%3Acreated-asc+is%3Apr", "newest"), "/acme/web/pulls?q=is%3Apr");
  assert.equal(build("/acme/web/pulls?page=2", "newest", { dropPage: true }), "/acme/web/pulls", "nothing to remove, page dropped");
  assert.equal(build("/acme/web/pulls?page=2", "newest"), "/acme/web/pulls?page=2");
  assert.equal(qOf(build("/acme/web/pulls?q=is%3Apr+sort%3Acreated-asc&page=2", "newest", { dropPage: true })), "is:pr");
  assert.ok(withSort);
});

test("buildUrl output: an unchanged URL is reported by sameUrl", () => {
  assert.equal(M.sameUrl(parse("/a/b/pulls?q=x"), "/a/b/pulls?q=x"), true);
  assert.equal(M.sameUrl(parse("/a/b/pulls?q=x"), "/a/b/pulls?q=y"), false);
});

const S = {
  none: { kind: "none" },
  unsupported: { kind: "unsupported" },
  of: (order) => ({ kind: "order", order }),
};
const E = (order, scope = "repo") => ({ order, scope });
const text = (st) => st.parts.map((p) => p.t).join("");
const bold = (st) => st.parts.filter((p) => p.b).map((p) => p.t);
const labels = (st) => st.actions.map((a) => a.label);
const base = { list: "pulls", repo: "web", global: null, applied: false, cleared: false };
const state = (o) => M.stripState({ ...base, ...o });

test("stripState: every row of the issue's table, with its copy and actions", () => {
  assert.equal(state({ S: S.unsupported, E: E("updated-desc") }), null);
  assert.equal(state({ S: S.none, E: null }), null);

  let st = state({ S: S.none, E: E("newest") });
  assert.equal(st.kind, "default-kept");
  assert.equal(text(st), "GitHub's default order (Newest) is kept for pull requests in web.");
  assert.deepEqual(plain(bold(st)), ["Newest"]);
  assert.deepEqual(plain(labels(st)), ["Change order ▾"]);

  st = state({ S: S.none, E: E("updated-desc"), applied: true });
  assert.equal(st.kind, "applied");
  assert.equal(text(st), "Your order for pull requests in web is applied: Last updated, newest first.");
  assert.deepEqual(plain(labels(st)), ["Change order ▾", "Reset to Newest"]);

  st = state({ S: S.none, E: E("updated-desc") });
  assert.equal(st.kind, "not-applied");
  assert.equal(text(st), "Showing GitHub's default order (Newest). Your order for pull requests in web is Last updated, newest first.");
  assert.deepEqual(plain(labels(st)), ["Use Last updated", "Change order ▾"]);
  assert.equal(st.actions[0].order, "updated-desc");

  st = state({ S: S.of("created-asc"), E: null });
  assert.equal(st.kind, "offer");
  assert.equal(text(st), "Sorted by Oldest first for this visit.");
  assert.deepEqual(plain(labels(st)), ["Remember for pull requests in web"]);

  st = state({ S: S.of("updated-desc"), E: E("updated-desc") });
  assert.equal(st.kind, "applied");
  assert.equal(text(st), "Your order for pull requests in web is applied: Last updated, newest first.");

  st = state({ S: S.of("created-asc"), E: E("updated-desc") });
  assert.equal(st.kind, "differs");
  assert.equal(text(st), "Showing Oldest first. Your order for pull requests in web is Last updated, newest first.");
  assert.deepEqual(plain(labels(st)), ["Make Oldest my order", "Use Last updated"]);
  assert.equal(/link/i.test(text(st)), false, "never mentions a link");

  st = state({ S: S.of("created-asc"), E: E("newest") });
  assert.equal(st.kind, "differs");
  assert.equal(text(st), "Showing Oldest first. Your order for pull requests in web is Newest.");
  assert.deepEqual(plain(labels(st)), ["Make Oldest my order", "Use Newest"]);
});

test("stripState: global scope, issues wording, Cleared", () => {
  let st = state({ S: S.none, E: E("comments-desc", "global"), applied: true });
  assert.equal(text(st), "Your order for pull requests in all repositories is applied: Most comments first.");
  st = state({ list: "issues", S: S.none, E: E("comments-asc", "global") });
  assert.equal(text(st), "Showing GitHub's default order (Newest). Your order for issues in all repositories is Fewest comments first.");
  assert.deepEqual(plain(labels(st)), ["Use Fewest comments", "Change order ▾"]);

  st = state({ S: S.none, E: null, cleared: true });
  assert.equal(st.kind, "cleared");
  assert.equal(text(st), "Back to GitHub's default order (Newest) for pull requests in web.");
  assert.deepEqual(plain(labels(st)), ["Remember an order ▾"]);
  st = state({ S: S.none, E: E("newest"), cleared: true, global: "updated-desc" });
  assert.equal(text(st), "Back to GitHub's default order (Newest) for pull requests in web. Your order for all repositories (Last updated, newest first) no longer applies here.");
  assert.deepEqual(plain(bold(st)), ["Newest", "Last updated, newest first"]);
  assert.equal(state({ S: S.of("created-asc"), E: null, cleared: true }).kind, "offer", "a sort: in q ends Cleared");
  assert.equal(state({ S: S.none, E: E("updated-desc"), cleared: true }).kind, "not-applied", "Cleared needs no order of the repository left");
});

test("stripState matches the strip inventory: copy, bold, action order and style, for every state", () => {
  const rows = [
    ["applied", { S: S.none, E: E("updated-desc"), applied: true }, "Your order for pull requests in web is applied: Last updated, newest first.", ["pull requests in web", "Last updated, newest first"], [["Change order ▾", "default"], ["Reset to Newest", "link"]]],
    ["applied", { S: S.of("updated-desc"), E: E("updated-desc") }, "Your order for pull requests in web is applied: Last updated, newest first.", ["pull requests in web", "Last updated, newest first"], [["Change order ▾", "default"], ["Reset to Newest", "link"]]],
    ["not-applied", { S: S.none, E: E("updated-desc") }, "Showing GitHub's default order (Newest). Your order for pull requests in web is Last updated, newest first.", ["Newest", "Last updated, newest first"], [["Use Last updated", "link"], ["Change order ▾", "default"]]],
    ["not-applied", { S: S.none, E: E("updated-desc", "global") }, "Showing GitHub's default order (Newest). Your order for pull requests in all repositories is Last updated, newest first.", ["Newest", "Last updated, newest first"], [["Use Last updated", "link"], ["Change order ▾", "default"]]],
    ["offer", { S: S.of("created-asc"), E: null }, "Sorted by Oldest first for this visit.", ["Oldest first"], [["Remember for pull requests in web", "default"]]],
    ["differs", { S: S.of("created-asc"), E: E("updated-desc") }, "Showing Oldest first. Your order for pull requests in web is Last updated, newest first.", ["Oldest first", "Last updated, newest first"], [["Make Oldest my order", "default"], ["Use Last updated", "link"]]],
    ["differs", { S: S.of("created-asc"), E: E("newest") }, "Showing Oldest first. Your order for pull requests in web is Newest.", ["Oldest first", "Newest"], [["Make Oldest my order", "default"], ["Use Newest", "link"]]],
    ["default-kept", { S: S.none, E: E("newest") }, "GitHub's default order (Newest) is kept for pull requests in web.", ["Newest"], [["Change order ▾", "default"]]],
    ["cleared", { S: S.none, E: null, cleared: true }, "Back to GitHub's default order (Newest) for pull requests in web.", ["Newest"], [["Remember an order ▾", "default"]]],
    ["cleared", { S: S.none, E: E("newest"), cleared: true, global: "updated-desc" }, "Back to GitHub's default order (Newest) for pull requests in web. Your order for all repositories (Last updated, newest first) no longer applies here.", ["Newest", "Last updated, newest first"], [["Remember an order ▾", "default"]]],
  ];
  for (const [kind, input, copy, boldParts, actions] of rows) {
    const st = state(input);
    assert.equal(st.kind, kind, copy);
    assert.equal(text(st), copy);
    assert.deepEqual(plain(bold(st)), boldParts, `bold in: ${copy}`);
    assert.deepEqual(plain(st.actions.map((a) => [a.label, a.style])), actions, `actions of: ${copy}`);
  }
  const issues = state({ list: "issues", S: S.none, E: E("updated-desc", "global") });
  assert.deepEqual(plain(bold(issues)), ["Newest", "Last updated, newest first"], "the scope is plain in Not applied");
});

test("menuView matches the menu inventory: rows in order, checked radios, the checkbox and its disabled state", () => {
  const rows = (o) => plain(M.menuView({ list: "pulls", repo: "web", showing: "updated-desc", global: false, ...o }));
  const kinds = (r) => r.map((x) => x.kind).join(" ");
  const r = rows({});
  assert.equal(kinds(r), "title heading radio radio radio separator heading radio radio separator checkbox help separator item");
  assert.equal(r[0].text, "Order for pull requests in web");
  assert.deepEqual(r.filter((x) => x.kind === "heading").map((x) => x.text), ["Sort by", "Order"]);
  assert.deepEqual(r.filter((x) => x.kind === "radio").map((x) => [x.group, x.value, x.text, x.checked]), [
    ["by", "created", "Created on", false], ["by", "updated", "Last updated", true], ["by", "comments", "Total comments", false],
    ["dir", "asc", "Oldest", false], ["dir", "desc", "Newest", true],
  ]);
  const box = r.find((x) => x.kind === "checkbox");
  assert.deepEqual(box, { kind: "checkbox", text: "Use for all repositories", checked: false, disabled: false, describedBy: "ghso-global-help" });
  assert.deepEqual(r.find((x) => x.kind === "help"), { kind: "help", id: "ghso-global-help", text: "Only fills repositories that have no order of their own." });
  assert.deepEqual(r.find((x) => x.kind === "item"), { kind: "item", text: "Reset to Newest", id: "reset" });
  // Exactly one checked radio per group; the checkbox follows the global order; it is disabled while Newest is showing.
  for (const showing of ORDERS) {
    const v = rows({ showing, global: showing !== "newest" });
    for (const g of ["by", "dir"]) assert.equal(v.filter((x) => x.kind === "radio" && x.group === g && x.checked).length, 1, `${showing} ${g}`);
    const cb = v.find((x) => x.kind === "checkbox");
    assert.equal(cb.disabled, showing === "newest", showing);
    assert.equal(cb.checked, showing !== "newest");
  }
  assert.equal(rows({ list: "issues", repo: "Web2" })[0].text, "Order for issues in Web2");
  assert.deepEqual(rows({ showing: "created-asc" }).filter((x) => x.kind === "radio" && x.checked).map((x) => x.text), ["Created on", "Oldest"]);
});

test("stripState is total: every sort x effective combination gives exactly one known row", () => {
  const known = new Set([null, "default-kept", "applied", "not-applied", "offer", "differs", "cleared"]);
  const seen = new Set();
  const sorts = [S.none, S.unsupported, ...ORDERS.filter((o) => o !== "newest").map(S.of)];
  const effs = [null, ...ORDERS.flatMap((o) => (o === "newest" ? [E(o)] : [E(o), E(o, "global")]))];
  for (const s of sorts) for (const e of effs) for (const applied of [false, true]) for (const cleared of [false, true]) {
    const st = state({ S: s, E: e, applied, cleared });
    const kind = st ? st.kind : null;
    assert.ok(known.has(kind), `${JSON.stringify([s, e])} -> ${kind}`);
    if (s.kind === "unsupported") assert.equal(kind, null);
    if (s.kind === "order" && e && e.order !== s.order) assert.equal(kind, "differs");
    if (s.kind === "order" && e && e.order === s.order) assert.equal(kind, "applied");
    if (s.kind === "order" && !e) assert.equal(kind, "offer");
    seen.add(kind);
  }
  assert.deepEqual([...seen].sort(), ["applied", "cleared", "default-kept", "differs", "not-applied", "offer", null].sort());
});

test("menu model: Sort by + Order map onto the six orders", () => {
  assert.deepEqual(plain(M.menuState("newest")), { by: "created", dir: "desc" });
  assert.deepEqual(plain(M.menuState("updated-asc")), { by: "updated", dir: "asc" });
  assert.equal(M.menuOrder("created", "desc"), "newest");
  assert.equal(M.menuOrder("created", "asc"), "created-asc");
  assert.equal(M.menuOrder("updated", "desc"), "updated-desc");
  assert.equal(M.menuOrder("comments", "asc"), "comments-asc");
  for (const o of ORDERS) { const m = M.menuState(o); assert.equal(M.menuOrder(m.by, m.dir), o); }
});

test("storage reducers: remember, global, reset (criteria 5, 7, 17)", () => {
  let s = M.normalizeStore(undefined);
  assert.deepEqual(plain(s), { pulls: { global: null, repos: {} }, issues: { global: null, repos: {} } });
  s = M.rememberOrder(s, "pulls", "acme/web", "updated-desc");
  assert.equal(s.pulls.repos["acme/web"], "updated-desc");
  assert.deepEqual(plain(s.issues), { global: null, repos: {} });
  s = M.setGlobal(s, "pulls", "comments-desc");
  assert.equal(s.pulls.global, "comments-desc");
  assert.equal(M.setGlobal(s, "pulls", "newest").pulls.global, "comments-desc", "a global Newest is refused");
  assert.equal(M.setGlobal(s, "pulls", null).pulls.global, null);
  // Reset: with a global order the repository stores Newest, without it the entry goes.
  assert.equal(M.resetRepo(s, "pulls", "acme/web").pulls.repos["acme/web"], "newest");
  assert.equal(M.resetRepo(s, "pulls", "other/repo").pulls.repos["other/repo"], "newest");
  const noGlobal = M.setGlobal(s, "pulls", null);
  assert.equal("acme/web" in M.resetRepo(noGlobal, "pulls", "acme/web").pulls.repos, false);
  // The original is never mutated.
  assert.equal(s.pulls.repos["acme/web"], "updated-desc");
  // A damaged store is repaired, not trusted.
  const bad = plain(M.normalizeStore({ pulls: { global: "newest", repos: { A: "nope", "Acme/Web": "created-asc", b: 5 } }, issues: "x" }));
  assert.deepEqual(bad, { pulls: { global: null, repos: { "acme/web": "created-asc" } }, issues: { global: null, repos: {} } });
});

test("buildUrl: replacing or removing a sort: keeps every other byte of q (raw :, %20, quotes, a stray %)", () => {
  assert.equal(build("/a/b/pulls?q=is:pr+author:lee+sort:created-asc", "updated-desc"), "/a/b/pulls?q=is:pr+author:lee+sort%3Aupdated-desc");
  assert.equal(build("/a/b/pulls?q=is:pr%20sort:created-asc%20author:lee", "newest"), "/a/b/pulls?q=is:pr%20author:lee");
  assert.equal(build("/a/b/pulls?q=sort:created-asc+is:pr", "newest"), "/a/b/pulls?q=is:pr");
  assert.equal(build("/a/b/pulls?q=is:pr+sort:created-asc", "newest"), "/a/b/pulls?q=is:pr");
  assert.equal(build("/a/b/pulls?q=50%+off+sort:created-asc", "comments-asc"), "/a/b/pulls?q=50%+off+sort%3Acomments-asc");
  assert.equal(build("/a/b/pulls?q=label:%22help+wanted%22+sort:created-asc&page=2", "updated-asc", { dropPage: true }), "/a/b/pulls?q=label:%22help+wanted%22+sort%3Aupdated-asc");
  // A quoted phrase with spaces does not line up with the raw pieces one to one: q is rebuilt, not mangled.
  assert.equal(qOf(build('/a/b/pulls?q=%22a+b%22+sort%3Acreated-asc', "newest")), '"a b"');
});
