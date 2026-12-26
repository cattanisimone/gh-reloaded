// Unit tests for background/pr-dependencies.js — the pure rules (references, the state table, identity of a
// transferred target, failure classes, complete lists) and the handler against a stubbed fetch.
import "../support/chrome-stub.js"; // must come first: installs globalThis.chrome
import { resetStorage } from "../support/chrome-stub.js";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  parseReferences, classifyTarget, targetKey, mergeByKey, classifyFailure, nextLink, readAllPages, buildRow,
  handleMessage, PHRASE_PATTERN, stripNonProse,
} from "../../background/pr-dependencies.js";

let realFetch;
beforeEach(() => {
  resetStorage({});
  realFetch = globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const refs = (body, number = 7) => parseReferences(body, "acme", "web", number).map((r) => `${r.owner}/${r.repo}#${r.number}:${r.source}`);

// --- parseReferences ---------------------------------------------------------------------------------------

test("parseReferences: every form of the issue, with its source", () => {
  assert.deepEqual(refs("Depends-On: #5"), ["acme/web#5:depends-on"]);
  assert.deepEqual(refs("depends-on: acme/billing#41"), ["acme/billing#41:depends-on"]);
  assert.deepEqual(refs("DEPENDS-ON: https://github.com/acme/billing/pull/9"), ["acme/billing#9:depends-on"]);
  assert.deepEqual(refs("This depends on #5."), ["acme/web#5:depends-on-phrase"]);
  assert.deepEqual(refs("Blocked by acme/billing#41, sorry"), ["acme/billing#41:blocked-by"]);
  assert.deepEqual(refs("blocked by https://github.com/acme/billing/issues/3"), ["acme/billing#3:blocked-by"]);
  assert.deepEqual(refs("- Depends-On: #5\n> Depends-On: #6"), ["acme/web#5:depends-on", "acme/web#6:depends-on"]);
});

test("parseReferences: a phrase not immediately followed by a reference gives none", () => {
  assert.deepEqual(refs("depends on the refund work"), []);
  assert.deepEqual(refs("blocked by a flaky test, see #5"), []);
  assert.deepEqual(refs("Depends-On:\n#5"), []);
  assert.deepEqual(refs("it depends on #abc and on 5"), []);
  assert.deepEqual(refs("depends on #5abc"), []);
});

test("parseReferences: the same target named twice is one reference; description order is kept", () => {
  assert.deepEqual(refs("Depends-On: #8\nblocked by #5\ndepends on acme/web#8\nDepends-On: ACME/WEB#5"), ["acme/web#8:depends-on", "acme/web#5:blocked-by"]);
});

test("parseReferences: code, fenced code and HTML comments are not prose; the pull request itself is dropped", () => {
  const body = "Intro\n`depends on #1`\n```\nDepends-On: #2\n```\n~~~\nblocked by #3\n~~~\n<!-- Depends-On: #4 -->\n<!--\nblocked by #9\n-->\nreal: blocked by #6 and depends on #7";
  assert.deepEqual(refs(body, 7), ["acme/web#6:blocked-by"]);
  assert.deepEqual(refs("depends on #7", 7), []);
  assert.deepEqual(refs("depends on acme/web#7 and depends on #8", 7), ["acme/web#8:depends-on-phrase"]);
});

test("parseReferences: an unclosed fence hides the rest, a null body is empty", () => {
  assert.deepEqual(refs("```\nDepends-On: #2"), []);
  assert.deepEqual(parseReferences(null, "acme", "web", 1), []);
});

test("PHRASE_PATTERN (the page's candidate test) agrees with parseReferences on a corpus", () => {
  const corpus = ["Depends-On: #5", "depends on #5", "blocked by acme/x#1", "blocked by https://github.com/a/b/pull/3", "depends on the work", "blocked by a bug", "nothing", "Depends-On:\n#5"];
  const re = new RegExp(PHRASE_PATTERN, "im");
  for (const text of corpus) assert.equal(re.test(text), parseReferences(text, "acme", "web", 1).length > 0, text);
  assert.deepEqual(stripNonProse("a\n```\nb\n```\nc").map((l) => l.trim()), ["a", "", "", "", "c"]);
});

// --- classifyTarget: the state table of the issue -----------------------------------------------------------

const pull = (o) => ({ number: 5, state: "open", pull_request: { merged_at: null }, ...o });
const issue = (o) => ({ number: 5, state: "closed", ...o });

test("classifyTarget: pull requests", () => {
  assert.deepEqual(classifyTarget(pull({})), { kind: "pull", state: "open", reason: null, group: "unresolved" });
  assert.deepEqual(classifyTarget(pull({ draft: true })), { kind: "pull", state: "draft", reason: null, group: "unresolved" });
  assert.deepEqual(classifyTarget(pull({ state: "closed" })), { kind: "pull", state: "closed", reason: "unmerged", group: "check" });
  assert.deepEqual(classifyTarget(pull({ state: "closed", pull_request: { merged_at: "2026-12-01T00:00:00Z" } })), { kind: "pull", state: "merged", reason: null, group: "resolved" });
  assert.equal(classifyTarget({ state: "closed", merged: true, head: {} }).state, "merged"); // the pulls API shape
});

test("classifyTarget: issues, with the state reason as the table says", () => {
  assert.equal(classifyTarget({ number: 1, state: "open" }).group, "unresolved");
  assert.deepEqual(classifyTarget(issue({ state_reason: "completed" })), { kind: "issue", state: "closed", reason: "completed", group: "resolved" });
  assert.equal(classifyTarget(issue({ state_reason: null })).group, "resolved", "null (older issues) is resolved");
  assert.deepEqual(classifyTarget(issue({ state_reason: "not_planned" })), { kind: "issue", state: "closed", reason: "not_planned", group: "check" });
  assert.equal(classifyTarget(issue({ state_reason: "duplicate" })).reason, "duplicate");
  assert.deepEqual(classifyTarget(issue({})), { kind: "issue", state: "closed", reason: "unknown", group: "check" }); // field not returned
  assert.deepEqual(classifyTarget(issue({ state_reason: "something_new" })), { kind: "issue", state: "closed", reason: "unknown", group: "check" });
});

// --- targetKey, buildRow, mergeByKey: transferred targets -----------------------------------------------------

test("targetKey: the identity comes from the answer, not from the typed reference", () => {
  const ctx = { owner: "acme", repo: "web" };
  const moved = { number: 41, repository_url: "https://api.github.com/repos/Acme/Billing", html_url: "https://github.com/acme/billing/issues/41" };
  assert.deepEqual(targetKey(moved, ctx), { key: "acme/billing#41", owner: "Acme", repo: "Billing", number: 41, same: false });
  const own = { number: 5, repository_url: "https://api.github.com/repos/acme/web" };
  assert.equal(targetKey(own, ctx).same, true);
  assert.equal(targetKey({ number: 5 }, ctx).key, "acme/web#5", "no repository_url: the pull request's own repository");
});

test("buildRow: a transferred target links to the response and reads owner/repo#n", () => {
  const ctx = { owner: "acme", repo: "web" };
  const row = buildRow({ number: 41, title: "Refund", state: "open", repository_url: "https://api.github.com/repos/acme/billing", html_url: "https://github.com/acme/billing/issues/41" }, ctx, { type: "depends-on" });
  assert.equal(row.key, "acme/billing#41");
  assert.equal(row.same, false);
  assert.equal(row.url, "https://github.com/acme/billing/issues/41");
  assert.deepEqual(row.source, { type: "depends-on" });
});

test("mergeByKey: the transferred #5 and acme/billing#41 named directly are one row, the first occurrence wins", () => {
  const ctx = { owner: "acme", repo: "web" };
  const body = { number: 41, state: "open", repository_url: "https://api.github.com/repos/acme/billing" };
  const a = buildRow(body, ctx, { type: "depends-on" });
  const b = buildRow(body, ctx, { type: "blocked-by" });
  const c = buildRow({ number: 2, state: "open" }, ctx, { type: "closing" });
  const merged = mergeByKey([a, c, b]);
  assert.deepEqual(merged.map((r) => r.key), ["acme/billing#41", "acme/web#2"]);
  assert.equal(merged[0].source.type, "depends-on");
});

// --- classifyFailure ---------------------------------------------------------------------------------------

const http = (status, over = {}) => Object.assign(new Error("x"), { status, ...over });

test("classifyFailure: REST", () => {
  assert.equal(classifyFailure(Object.assign(new Error("t"), { name: "TimeoutError" })).cause, "timeout");
  assert.equal(classifyFailure(Object.assign(new Error("t"), { name: "AbortError" })).cause, "timeout");
  const lim = classifyFailure(http(403, { rateLimited: true, retryAt: 123, limit: 60 }));
  assert.deepEqual([lim.cause, lim.retryAt, lim.limit], ["limit", 123, 60]);
  assert.equal(classifyFailure(http(429, { rateLimited: true })).cause, "limit");
  assert.equal(classifyFailure(http(403)).cause, "access");
  assert.equal(classifyFailure(http(401)).cause, "access");
  assert.equal(classifyFailure(http(404)).cause, "missing");
  assert.equal(classifyFailure(http(410)).cause, "missing");
  assert.equal(classifyFailure(http(502)).cause, "error");
  assert.equal(classifyFailure(new TypeError("Failed to fetch")).cause, "error");
});

test("classifyFailure: a 404/403/410 after a followed redirect is access, never missing", () => {
  assert.equal(classifyFailure(http(404, { redirected: true })).cause, "access");
  assert.equal(classifyFailure(http(410, { redirected: true })).cause, "access");
  assert.equal(classifyFailure(http(403, { redirected: true })).cause, "access");
  assert.equal(classifyFailure(http(404, { redirected: false })).cause, "missing");
});

test("classifyFailure: GraphQL errors", () => {
  const gql = (...types) => Object.assign(new Error("g"), { graphqlErrors: types.map((type) => ({ type })) });
  assert.equal(classifyFailure(gql("RATE_LIMITED")).cause, "limit");
  assert.equal(classifyFailure(gql("FORBIDDEN")).cause, "access");
  assert.equal(classifyFailure(gql("NOT_FOUND")).cause, "access");
  assert.equal(classifyFailure(gql("INSUFFICIENT_SCOPES", "FORBIDDEN")).cause, "access");
  assert.equal(classifyFailure(gql("undefinedField")).cause, "error", "an undefined field is a GitHub error");
  assert.equal(classifyFailure(gql("FORBIDDEN", "undefinedField")).cause, "error");
  assert.equal(classifyFailure(http(502)).cause, "error");
  assert.equal(classifyFailure(http(401, { anonymous: true })).cause, "access");
  assert.equal(classifyFailure(Object.assign(new Error("shape"), { name: "ShapeError" })).cause, "error", "a missing field or a null pull request");
});

// --- nextLink, readAllPages --------------------------------------------------------------------------------

test("nextLink: GitHub's Link header", () => {
  const link = '<https://api.github.com/repositories/9/issues/3/dependencies/blocked_by?per_page=100&page=2>; rel="next", <https://api.github.com/repositories/9/issues/3/dependencies/blocked_by?per_page=100&page=3>; rel="last"';
  assert.equal(nextLink(link), "/repositories/9/issues/3/dependencies/blocked_by?per_page=100&page=2");
  assert.equal(nextLink('<https://api.github.com/x?page=1>; rel="prev", <https://api.github.com/x?page=1>; rel="first"'), null);
  assert.equal(nextLink(""), null);
  assert.equal(nextLink(undefined), null);
  assert.equal(nextLink('<https://evil.example/x?page=2>; rel="next"'), null, "only the API host is followed");
});

const pages = (...list) => async (path) => {
  const i = path ? Number(new URL(path, "https://api.github.com").searchParams.get("page")) - 1 : 0;
  const p = list[i];
  if (p instanceof Error) throw p;
  return p;
};
const nextTo = (n) => `<https://api.github.com/x?per_page=100&page=${n}>; rel="next"`;

test("readAllPages: two pages are read, everything is returned, incomplete is null", async () => {
  const r = await readAllPages(pages({ items: [1, 2], link: nextTo(2) }, { items: [3], link: "" }));
  assert.deepEqual(r, { items: [1, 2, 3], incomplete: null });
});

test("readAllPages: a failing second page keeps the first page's items with the cause of the failure", async () => {
  const cases = [
    [http(500), "error"],
    [http(403, { rateLimited: true, retryAt: 5, limit: 60 }), "limit"],
    [Object.assign(new Error("t"), { name: "TimeoutError" }), "timeout"],
    [http(403), "access"],
    [http(404), "access"],
  ];
  for (const [err, cause] of cases) {
    const r = await readAllPages(pages({ items: [1, 2], link: nextTo(2) }, err));
    assert.deepEqual(r.items, [1, 2]);
    assert.equal(r.incomplete.cause, cause);
  }
  const first = await readAllPages(pages(http(502)));
  assert.deepEqual(first, { items: [], incomplete: { cause: "error", failure: classifyFailure(http(502)) } });
});

test("readAllPages: the 11th page is not read: cause pages", async () => {
  let calls = 0;
  const r = await readAllPages(async () => {
    calls += 1;
    return { items: [calls], link: nextTo(calls + 1) };
  });
  assert.equal(calls, 10);
  assert.equal(r.items.length, 10);
  assert.deepEqual(r.incomplete, { cause: "pages" });
  const small = await readAllPages(async () => ({ items: [1], link: nextTo(2) }), { maxPages: 2 });
  assert.equal(small.items.length, 2);
});

test("readAllPages: a next page that is announced but cannot be followed is an error, not a complete list", async () => {
  const r = await readAllPages(async () => ({ items: [1], link: '<https://evil.example/x?page=2>; rel="next"' }));
  assert.deepEqual(r, { items: [1], incomplete: { cause: "error" } });
});

// --- the handler against a stubbed fetch ---------------------------------------------------------------------

function api(routes) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname + u.search, method: init.method || "GET", headers: init.headers });
    for (const [match, answer] of routes) {
      if (!(typeof match === "string" ? u.pathname + u.search === match || u.pathname === match : match.test(u.pathname + u.search))) continue;
      const a = typeof answer === "function" ? answer(u, calls.length) : answer;
      if (a instanceof Error) throw a;
      const status = a.status ?? 200;
      const headers = new Map(Object.entries({ "content-type": "application/json", ...(a.headers || {}) }).map(([k, v]) => [k.toLowerCase(), v]));
      return {
        ok: status >= 200 && status < 300,
        status,
        redirected: !!a.redirected,
        headers: { get: (k) => headers.get(k.toLowerCase()) ?? null },
        json: async () => a.json ?? {},
        clone() {
          return { json: async () => a.json ?? {} };
        },
      };
    }
    return { ok: false, status: 404, redirected: false, headers: { get: () => null }, json: async () => ({ message: "Not Found" }), clone() { return { json: async () => ({ message: "Not Found" }) }; } };
  };
  return calls;
}

const PR = (over = {}) => ({ number: 7, state: "open", body: "", base: { ref: "main", repo: { default_branch: "main" } }, head: { ref: "feat" }, ...over });
const own = (path) => `https://api.github.com/repos/acme/web${path}`;
const gen = (n, over = {}) => ({ number: n, title: `Item ${n}`, state: "open", repository_url: "https://api.github.com/repos/acme/web", html_url: `https://github.com/acme/web/issues/${n}`, ...over });
const msg = (over = {}) => ({ owner: "acme", repo: "web", number: 7, stack: "none", closing: [], ...over });

test("handleMessage: nothing found is one request (the pull request) and no rows", async () => {
  const calls = api([["/repos/acme/web/pulls/7", { json: PR() }]]);
  const r = await handleMessage(msg());
  assert.deepEqual([r.rows, r.notChecked], [[], []]);
  assert.equal(calls.length, 1);
});

test("handleMessage: a merged or closed pull request answers closed after the one read", async () => {
  api([["/repos/acme/web/pulls/7", { json: PR({ state: "closed" }) }]]);
  assert.deepEqual(await handleMessage(msg()), { closed: true, hasToken: false });
});

test("handleMessage: one explicit reference, no closing issue, signed out: at most 4 requests, all GET", async () => {
  const calls = api([
    ["/repos/acme/web/pulls/7", { json: PR({ body: "Depends-On: #5" }) }],
    ["/repos/acme/web/issues/5", { json: gen(5, { pull_request: {} }) }],
  ]);
  const r = await handleMessage(msg());
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].state, "open");
  assert.deepEqual(r.rows[0].source, { type: "depends-on" });
  assert.ok(calls.length <= 4, `${calls.length} requests`);
  assert.ok(calls.every((c) => c.method === "GET"));
  assert.ok(calls.every((c) => !c.headers.Authorization), "no token, no credential");
});

test("handleMessage: a target in another repository that answers 404 and whose repository is unreadable is not checked (access)", async () => {
  api([
    ["/repos/acme/web/pulls/7", { json: PR({ body: "Depends-On: acme/secret#4" }) }],
    ["/repos/acme/secret/issues/4", { status: 404 }],
    ["/repos/acme/secret", { status: 404 }],
  ]);
  const r = await handleMessage(msg());
  assert.deepEqual(r.rows, []);
  assert.equal(r.notChecked.length, 1);
  assert.deepEqual([r.notChecked[0].kind, r.notChecked[0].cause, r.notChecked[0].ref], ["ref", "access", "acme/secret#4"]);
});

test("handleMessage: 404 in a readable repository is not found; the pull request's own repository is always readable", async () => {
  const calls = api([
    ["/repos/acme/web/pulls/7", { json: PR({ body: "Depends-On: #99\nDepends-On: acme/open#3" }) }],
    ["/repos/acme/open", { json: { name: "open" } }],
  ]);
  const r = await handleMessage(msg());
  assert.deepEqual(r.rows.map((x) => [x.key, x.notFound, x.group]), [["acme/web#99", true, "check"], ["acme/open#3", true, "check"]]);
  assert.equal(r.notChecked.length, 0);
  assert.ok(!calls.some((c) => c.path === "/repos/acme/web"), "no repository check for the own repository");
});

test("handleMessage: a transferred target (301 followed) shows the response and merges with the same target named directly", async () => {
  api([
    ["/repos/acme/web/pulls/7", { json: PR({ body: "Depends-On: #5\nblocked by acme/billing#41" }) }],
    ["/repos/acme/web/issues/5", { redirected: true, json: gen(41, { repository_url: "https://api.github.com/repos/acme/billing", html_url: "https://github.com/acme/billing/issues/41" }) }],
    ["/repos/acme/billing/issues/41", { json: gen(41, { repository_url: "https://api.github.com/repos/acme/billing", html_url: "https://github.com/acme/billing/issues/41" }) }],
  ]);
  const r = await handleMessage(msg());
  assert.equal(r.rows.length, 1);
  assert.deepEqual([r.rows[0].key, r.rows[0].same, r.rows[0].url, r.rows[0].source.type], ["acme/billing#41", false, "https://github.com/acme/billing/issues/41", "depends-on"]);
});

test("handleMessage: a 404 after a followed redirect is the access row, never not found", async () => {
  api([
    ["/repos/acme/web/pulls/7", { json: PR({ body: "Depends-On: #5" }) }],
    ["/repos/acme/web/issues/5", { redirected: true, status: 404 }],
  ]);
  const r = await handleMessage(msg());
  assert.deepEqual(r.rows, []);
  assert.deepEqual([r.notChecked[0].kind, r.notChecked[0].cause], ["ref", "access"]);
});

test("handleMessage: a redirect that lands on the pull request itself is dropped", async () => {
  api([
    ["/repos/acme/web/pulls/7", { json: PR({ body: "Depends-On: #5" }) }],
    ["/repos/acme/web/issues/5", { redirected: true, json: gen(7) }],
  ]);
  assert.deepEqual((await handleMessage(msg())).rows, []);
});

test("handleMessage: the base branch is the head of another open pull request of this repository", async () => {
  const calls = api([
    ["/repos/acme/web/pulls/7", { json: PR({ base: { ref: "feat-a", repo: { default_branch: "main" } } }) }],
    [/\/repos\/acme\/web\/pulls\?/, { json: [
      { number: 3, title: "A", state: "open", draft: true, head: { ref: "feat-a", repo: { full_name: "acme/web" } }, html_url: "https://github.com/acme/web/pull/3" },
      { number: 4, title: "fork", state: "open", head: { ref: "feat-a", repo: { full_name: "someone/web" } }, html_url: "x" },
    ] }],
  ]);
  const r = await handleMessage(msg());
  assert.deepEqual(r.rows.map((x) => [x.key, x.state, x.source]), [["acme/web#3", "draft", { type: "base", branch: "feat-a" }]]);
  assert.ok(calls.some((c) => c.path.includes("head=acme%3Afeat-a") && c.path.includes("per_page=100") && c.path.includes("state=open")));
});

test("handleMessage: a native stack badge means no list request and no row; the base = default branch means none either", async () => {
  const calls = api([["/repos/acme/web/pulls/7", { json: PR({ base: { ref: "feat-a", repo: { default_branch: "main" } } }) }]]);
  const r = await handleMessage(msg({ stack: "badge" }));
  assert.deepEqual([r.rows, r.notChecked, calls.length], [[], [], 1]);
});

test("handleMessage: the base-branch list fails on a further page: matches kept, plus a not-checked base entry", async () => {
  api([
    ["/repos/acme/web/pulls/7", { json: PR({ base: { ref: "feat-a", repo: { default_branch: "main" } } }) }],
    [/page=2/, { status: 500 }],
    [/\/repos\/acme\/web\/pulls\?/, { json: [{ number: 3, title: "A", state: "open", head: { ref: "feat-a", repo: { full_name: "acme/web" } }, html_url: "u" }], headers: { link: '<https://api.github.com/repos/acme/web/pulls?state=open&page=2>; rel="next"' } }],
  ]);
  const r = await handleMessage(msg());
  assert.equal(r.rows.length, 1);
  assert.deepEqual([r.notChecked[0].kind, r.notChecked[0].cause, r.notChecked[0].branch], ["base", "error", "feat-a"]);
});

test("handleMessage: stack unknown on the page and no token: the candidate is a not-checked stack entry, never a dependency", async () => {
  api([
    ["/repos/acme/web/pulls/7", { json: PR({ base: { ref: "feat-a", repo: { default_branch: "main" } } }) }],
    [/\/repos\/acme\/web\/pulls\?/, { json: [{ number: 3, title: "A", state: "open", head: { ref: "feat-a", repo: { full_name: "acme/web" } }, html_url: "u" }] }],
  ]);
  const r = await handleMessage(msg({ stack: "unknown" }));
  assert.deepEqual(r.rows, []);
  assert.deepEqual(r.notChecked.map((c) => [c.kind, c.cause, c.number]), [["stack", "token", 3]]);
});

function withToken() {
  resetStorage({ githubTokens: [{ id: "t", name: "Default", token: "secret", owner: "" }], defaultTokenId: "t" });
}
const gqlAnswer = (fn) => (u, n) => ({ json: fn(n) });

test("handleMessage: with a token, GraphQL stack answers: stack null = no stack; a stack = nothing; errors = the stack entry", async () => {
  const base = [
    ["/repos/acme/web/pulls/7", { json: PR({ base: { ref: "feat-a", repo: { default_branch: "main" } } }) }],
    [/\/repos\/acme\/web\/pulls\?/, { json: [{ number: 3, title: "A", state: "open", head: { ref: "feat-a", repo: { full_name: "acme/web" } }, html_url: "u" }] }],
  ];
  const run = async (gql) => {
    withToken();
    const calls = api([...base, ["/graphql", gql]]);
    const r = await handleMessage(msg({ stack: "unknown" }));
    return { r, posts: calls.filter((c) => c.method === "POST").length };
  };
  let o = await run({ json: { data: { repository: { pullRequest: { stack: null } } } } });
  assert.deepEqual(o.r.rows.map((x) => x.key), ["acme/web#3"]);
  assert.equal(o.posts, 1);
  o = await run({ json: { data: { repository: { pullRequest: { stack: { __typename: "Stack" } } } } } });
  assert.deepEqual([o.r.rows, o.r.notChecked], [[], []]);
  for (const [json, cause] of [
    [{ errors: [{ type: "undefinedField", message: "Field 'stack' doesn't exist" }] }, "error"],
    [{ errors: [{ type: "FORBIDDEN", message: "x" }] }, "access"],
    [{ data: { repository: { pullRequest: {} } } }, "error"], // the field is missing from the answer
    [{ data: { repository: { pullRequest: null } } }, "error"],
    [{ errors: [{ type: "RATE_LIMITED", message: "x" }] }, "limit"],
  ]) {
    o = await run({ json });
    assert.deepEqual(o.r.rows, [], cause);
    assert.deepEqual(o.r.notChecked.map((c) => [c.kind, c.cause]), [["stack", cause]], cause);
  }
  o = await run({ status: 502 });
  assert.deepEqual(o.r.notChecked.map((c) => [c.kind, c.cause]), [["stack", "error"]]);
});

test("handleMessage: closed issues from the page: the blockers of each, with the closing issue as the source", async () => {
  api([
    ["/repos/acme/web/pulls/7", { json: PR() }],
    [/\/repos\/acme\/web\/issues\/12\/dependencies\/blocked_by/, { json: [gen(20, { title: "Blocker" }), gen(21, { state: "closed", state_reason: "completed" })] }],
  ]);
  const r = await handleMessage(msg({ closing: [{ owner: "acme", repo: "web", number: 12, title: "Refund report" }] }));
  assert.deepEqual(r.rows.map((x) => [x.key, x.group, x.source]), [
    ["acme/web#20", "unresolved", { type: "closing", number: 12, title: "Refund report" }],
    ["acme/web#21", "resolved", { type: "closing", number: 12, title: "Refund report" }],
  ]);
});

test("handleMessage: blocked_by page 2 fails: page 1 kept, plus a soft closing entry with the cause; page 2 ok: both pages, no entry", async () => {
  const route = (second) => [
    ["/repos/acme/web/pulls/7", { json: PR() }],
    [/page=2/, second],
    [/\/issues\/12\/dependencies\/blocked_by\?per_page=100$/, { json: [gen(20)], headers: { link: '<https://api.github.com/repositories/9/issues/12/dependencies/blocked_by?per_page=100&page=2>; rel="next"' } }],
  ];
  api(route({ status: 500 }));
  let r = await handleMessage(msg({ closing: [{ owner: "acme", repo: "web", number: 12, title: "T" }] }));
  assert.deepEqual(r.rows.map((x) => x.number), [20]);
  assert.deepEqual(r.notChecked.map((c) => [c.kind, c.cause, c.soft, c.number]), [["closing", "error", true, 12]]);
  api(route({ json: [gen(30)] }));
  r = await handleMessage(msg({ closing: [{ owner: "acme", repo: "web", number: 12, title: "T" }] }));
  assert.deepEqual(r.rows.map((x) => x.number), [20, 30]);
  assert.deepEqual(r.notChecked, []);
});

test("handleMessage: a closing issue list the page could not read, signed out: a soft access entry, no request for it", async () => {
  const calls = api([["/repos/acme/web/pulls/7", { json: PR() }]]);
  const r = await handleMessage(msg({ closing: null }));
  assert.deepEqual(r.notChecked.map((c) => [c.kind, c.cause, c.soft]), [["closing", "access", true]]);
  assert.equal(calls.length, 1);
});

test("handleMessage: with a token and an unreadable Development field, GraphQL reads the closing issues; errors are the soft closing entry", async () => {
  withToken();
  const calls = api([
    ["/repos/acme/web/pulls/7", { json: PR() }],
    ["/graphql", { json: { data: { repository: { pullRequest: { closingIssuesReferences: { pageInfo: { hasNextPage: false }, nodes: [{ number: 12, title: "T", url: "u", repository: { nameWithOwner: "acme/web" } }] } } } } } }],
    [/\/issues\/12\/dependencies\/blocked_by/, { json: [gen(20)] }],
  ]);
  const r = await handleMessage(msg({ closing: null }));
  assert.deepEqual(r.rows.map((x) => x.number), [20]);
  assert.ok(calls.every((c) => c.method === "GET" || (c.method === "POST" && c.path === "/graphql")));
  for (const [json, cause] of [
    [{ errors: [{ type: "undefinedField", message: "x" }] }, "error"],
    [{ errors: [{ type: "FORBIDDEN", message: "x" }] }, "access"],
    [{ data: { repository: { pullRequest: {} } } }, "error"],
  ]) {
    api([["/repos/acme/web/pulls/7", { json: PR() }], ["/graphql", { json }]]);
    const e = await handleMessage(msg({ closing: null }));
    assert.deepEqual(e.notChecked.map((c) => [c.kind, c.cause, c.soft]), [["closing", cause, true]], cause);
  }
});

test("handleMessage: the first read failing answers the failure, nothing else is requested", async () => {
  for (const [answer, cause] of [
    [{ status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-limit": "60", "x-ratelimit-reset": "2000000000" } }, "limit"],
    [{ status: 404 }, "missing"],
    [{ status: 502 }, "error"],
    [new TypeError("Failed to fetch"), "error"],
  ]) {
    const calls = api([["/repos/acme/web/pulls/7", answer]]);
    const r = await handleMessage(msg());
    assert.equal(r.first.cause, cause);
    assert.equal(calls.length, 1);
  }
  api([["/repos/acme/web/pulls/7", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-limit": "60", "x-ratelimit-reset": "2000000000" } }]]);
  const r = await handleMessage(msg());
  assert.deepEqual([r.first.retryAt, r.first.limit], [2000000000000, 60]);
});

test("handleMessage: once the request limit is hit no further request is sent; the rest is not checked with the same cause", async () => {
  const calls = api([
    ["/repos/acme/web/pulls/7", { json: PR({ body: "Depends-On: #1\nDepends-On: #2\nDepends-On: #3", base: { ref: "feat-a", repo: { default_branch: "main" } } }) }],
    [/\/issues\//, { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-limit": "60" } }],
  ]);
  const r = await handleMessage(msg({ closing: [{ owner: "acme", repo: "web", number: 12, title: "T" }] }), undefined, { timeoutMs: 1000 });
  assert.deepEqual(r.rows, []);
  assert.ok(r.notChecked.length >= 4);
  assert.ok(r.notChecked.every((c) => c.cause === "limit"), JSON.stringify(r.notChecked));
  assert.ok(calls.length <= 5, `${calls.length} requests`);
});

test("handleMessage: a read that does not answer in time ends as a timeout entry (a short injected timeout)", async () => {
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname === "/repos/acme/web/pulls/7") return { ok: true, status: 200, redirected: false, headers: { get: () => null }, json: async () => PR({ body: "Depends-On: #5" }) };
    return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal.reason)));
  };
  const r = await handleMessage(msg(), undefined, { timeoutMs: 30 });
  assert.deepEqual(r.notChecked.map((c) => [c.kind, c.cause]), [["ref", "timeout"]]);
});

test("handleMessage: refuses a malformed payload without a request", async () => {
  const calls = api([]);
  assert.equal((await handleMessage({ owner: "a/b", repo: "x", number: 1 })).first.cause, "error");
  assert.equal((await handleMessage({ owner: "a", repo: "x", number: 0 })).first.cause, "error");
  assert.equal((await handleMessage(undefined)).first.cause, "error");
  assert.equal(calls.length, 0);
});

test("handleMessage answers hasToken for THIS owner: a token mapped to another owner does not count", async () => {
  const routes = [["/repos/acme/web/pulls/7", { json: PR() }]];
  api(routes);
  assert.equal((await handleMessage(msg())).hasToken, false);
  resetStorage({ githubTokens: [{ id: "w", name: "Work", token: "s", owner: "work-org" }], defaultTokenId: null });
  api(routes);
  assert.equal((await handleMessage(msg())).hasToken, false, "only another owner's token is saved");
  withToken();
  api(routes);
  assert.equal((await handleMessage(msg())).hasToken, true);
  api([["/repos/acme/web/pulls/7", { status: 404 }]]);
  assert.equal((await handleMessage(msg())).hasToken, true, "also on a failed first read");
});
