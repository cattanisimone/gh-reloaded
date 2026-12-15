// Unit tests for lib/github-api.js — the shared GitHub client. Covers the
// two things that are easy to get subtly wrong and invisible when they
// do: which saved token a request resolves to (per-owner mapping vs the
// default), and the short-lived response cache that keys on both the
// request and the token that served it.
import "../support/chrome-stub.js"; // must come first: installs globalThis.chrome
import { resetStorage } from "../support/chrome-stub.js";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resolveTokenRecord, ghFetchRaw, ghFetch, ghGraphQL, GQL_ERRORS, repoFromUrl, safeFields, safeStatus, readFields, readStatus, isProjectScopeDenial, isMissingIssue, mapWithLimit } from "../../lib/github-api.js";

const TOKENS = [
  { id: "tok_default", name: "Default", token: "secret-default", owner: "" },
  { id: "tok_acme", name: "Acme", token: "secret-acme", owner: "acme" },
];

let realFetch;
beforeEach(() => {
  resetStorage({ githubTokens: TOKENS, defaultTokenId: "tok_default" });
  realFetch = globalThis.fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("resolveTokenRecord maps an owner to its token, case-insensitively", async () => {
  assert.equal((await resolveTokenRecord("acme")).id, "tok_acme");
  assert.equal((await resolveTokenRecord("ACME")).id, "tok_acme");
  assert.equal((await resolveTokenRecord(" Acme ")).id, "tok_acme");
});

test("resolveTokenRecord falls back to the default for an unmapped owner", async () => {
  assert.equal((await resolveTokenRecord("someone-else")).id, "tok_default");
  assert.equal((await resolveTokenRecord("")).id, "tok_default");
  assert.equal((await resolveTokenRecord(undefined)).id, "tok_default");
});

test("resolveTokenRecord never silently tries another token when none match and no default exists", async () => {
  resetStorage({ githubTokens: [TOKENS[1]], defaultTokenId: null }); // only the acme mapping, no default
  assert.equal(await resolveTokenRecord("nobody"), null);
});

test("resolveTokenRecord returns null when there are no tokens at all", async () => {
  resetStorage({ githubTokens: [] });
  assert.equal(await resolveTokenRecord("acme"), null);
});

test("ghFetch sends the owner-mapped token as a Bearer credential", async () => {
  let seenAuth;
  globalThis.fetch = async (url, opts) => {
    seenAuth = opts.headers.Authorization;
    return { ok: true, status: 200, json: async () => ({ ok: 1 }) };
  };
  await ghFetch("/repos/acme/web/issues/1", { owner: "acme" });
  assert.equal(seenAuth, "Bearer secret-acme");
});

test("ghFetch caches a response and does not re-hit the network within the TTL", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return { ok: true, status: 200, json: async () => ({ n: calls }) };
  };
  const first = await ghFetch("/repos/acme/web/issues/cache-a", { owner: "acme" });
  const second = await ghFetch("/repos/acme/web/issues/cache-a", { owner: "acme" });
  assert.equal(calls, 1, "second identical request should be served from cache");
  assert.deepEqual(first, second);
});

test("ghFetch with { fresh } bypasses a cached entry but refreshes it", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return { ok: true, status: 200, json: async () => ({ n: calls }) };
  };
  const first = await ghFetch("/repos/acme/web/issues/cache-fresh", { owner: "acme" });
  const refreshed = await ghFetch("/repos/acme/web/issues/cache-fresh", { owner: "acme", fresh: true });
  assert.equal(calls, 2, "a fresh request should hit the network even with a warm cache");
  assert.deepEqual(first, { n: 1 });
  assert.deepEqual(refreshed, { n: 2 });
  // The fresh response is written back, so a plain read now sees it from cache.
  const afterRefresh = await ghFetch("/repos/acme/web/issues/cache-fresh", { owner: "acme" });
  assert.equal(calls, 2, "the fresh response should have repopulated the cache");
  assert.deepEqual(afterRefresh, { n: 2 });
});

test("ghFetch keys the cache by token, so two credentials never share an entry", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return { ok: true, status: 200, json: async () => ({ n: calls }) };
  };
  // Same path, different resolved token (acme-mapped vs default) → two fetches.
  await ghFetch("/repos/shared/path/cache-b", { owner: "acme" });
  await ghFetch("/repos/shared/path/cache-b", { owner: "other" });
  assert.equal(calls, 2);
});

test("ghFetch throws an error carrying the HTTP status on a non-OK response", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  await assert.rejects(() => ghFetch("/repos/acme/web/missing", { owner: "acme" }), (e) => {
    assert.equal(e.status, 404);
    return true;
  });
});

test("ghGraphQL throws on a GraphQL error by default, even with HTTP 200", async () => {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ data: { search: { nodes: [] } }, errors: [{ message: "boom" }] }),
  });
  await assert.rejects(
    () => ghGraphQL("query{x}", { v: "default-err" }, { owner: "acme" }),
    /GitHub GraphQL error: boom/
  );
});

test("ghGraphQL with partial:true keeps the data when it arrives alongside errors", async () => {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      data: { search: { nodes: [{ number: 1 }] } },
      errors: [{ message: "one inaccessible project" }],
    }),
  });
  const data = await ghGraphQL("query{x}", { v: "partial-ok" }, { owner: "acme", partial: true });
  assert.deepEqual(data, { search: { nodes: [{ number: 1 }] } });
});

test("ghGraphQL with partial:true still throws when there is no data at all", async () => {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ data: null, errors: [{ message: "fatal" }] }),
  });
  await assert.rejects(
    () => ghGraphQL("query{x}", { v: "partial-nodata" }, { owner: "acme", partial: true }),
    /GitHub GraphQL error: fatal/
  );
});

test("repoFromUrl parses owner/repo out of an API repository_url", () => {
  assert.deepEqual(repoFromUrl("https://api.github.com/repos/acme/web", "f-owner", "f-repo"), {
    owner: "acme",
    repo: "web",
  });
});

test("repoFromUrl falls back to the given owner/repo when the url is unparseable", () => {
  assert.deepEqual(repoFromUrl("", "f-owner", "f-repo"), { owner: "f-owner", repo: "f-repo" });
  assert.deepEqual(repoFromUrl(null, "f-owner", "f-repo"), { owner: "f-owner", repo: "f-repo" });
});

test("safeFields reshapes org custom field values into a by-name map", async () => {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => [
      { issue_field_name: "Team", value: "Platform", single_select_option: null },
      {
        issue_field_name: "Effort",
        value: null,
        single_select_option: { name: "5", color: "BLUE" },
      },
    ],
  });
  const byName = await safeFields("acme", "web", 101);
  assert.deepEqual(byName.Team, { value: "Platform", color: null });
  assert.deepEqual(byName.Effort, { value: "5", color: "BLUE" });
});

test("safeFields degrades to an empty map when the endpoint 404s (field not enabled)", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  assert.deepEqual(await safeFields("acme", "web", 102), {});
});

test("mapWithLimit never runs more than `limit` calls at once and keeps the result order", async () => {
  let running = 0;
  let peak = 0;
  const out = await mapWithLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    running++;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, 5));
    running--;
    return n * 2;
  });
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12, 14]);
  assert.equal(peak, 3);
});

test("mapWithLimit copes with an empty list", async () => {
  assert.deepEqual(await mapWithLimit([], 4, async (n) => n), []);
});

const gqlResponse = (body) => async () => ({ ok: true, status: 200, json: async () => body });

test("ghGraphQL throws on any GraphQL error by default, even when data is present", async () => {
  globalThis.fetch = gqlResponse({ data: { a: 1 }, errors: [{ message: "Could not resolve", type: "NOT_FOUND" }] });
  await assert.rejects(() => ghGraphQL("query { a }", { n: 1 }, { owner: "acme" }), /Could not resolve/);
});

test("ghGraphQL with allowPartial returns the data and exposes the errors", async () => {
  globalThis.fetch = gqlResponse({ data: { a: 1, b: null }, errors: [{ message: "Could not resolve b", path: ["b"] }] });
  const data = await ghGraphQL("query { partial }", { n: 2 }, { owner: "acme", allowPartial: true });
  assert.equal(data.a, 1);
  assert.equal(data.b, null);
  assert.equal(data[GQL_ERRORS][0].message, "Could not resolve b");
  assert.deepEqual(Object.keys(data), ["a", "b"], "the errors do not show up as data");
});

test("ghGraphQL with allowPartial still throws when there is no data at all", async () => {
  globalThis.fetch = gqlResponse({ data: null, errors: [{ message: "Resource not accessible by personal access token" }] });
  await assert.rejects(
    () => ghGraphQL("query { nodata }", { n: 3 }, { owner: "acme", allowPartial: true }),
    (e) => {
      assert.match(e.message, /Resource not accessible/);
      assert.equal(e.graphqlErrors.length, 1);
      return true;
    }
  );
});

test("a partial GraphQL result is not cached for callers that did not opt in", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return { ok: true, status: 200, json: async () => ({ data: { a: 1 }, errors: [{ message: "boom" }] }) };
  };
  await ghGraphQL("query { nocache }", { n: 4 }, { owner: "acme", allowPartial: true });
  await assert.rejects(() => ghGraphQL("query { nocache }", { n: 4 }, { owner: "acme" }), /boom/);
  assert.equal(calls, 2);
});

test("ghFetch noStore asks the browser to bypass its HTTP cache and skips the in-memory map", async () => {
  const seen = [];
  globalThis.fetch = async (url, opts) => {
    seen.push(opts);
    return { ok: true, status: 200, json: async () => ({ n: seen.length }) };
  };
  await ghFetch("/repos/acme/web/issues/9", { owner: "acme" }); // fills the map
  const second = await ghFetch("/repos/acme/web/issues/9", { owner: "acme", noStore: true });
  assert.equal(seen.length, 2, "noStore must not be served from the map");
  assert.equal(seen[1].cache, "no-store");
  assert.deepEqual(second, { n: 2 });
  // The fresh result refreshes the map for ordinary readers.
  assert.deepEqual(await ghFetch("/repos/acme/web/issues/9", { owner: "acme" }), { n: 2 });
  assert.equal(seen.length, 2);
});

test("ghFetch without noStore leaves fetch options unchanged", async () => {
  let opts;
  globalThis.fetch = async (url, o) => {
    opts = o;
    return { ok: true, status: 200, json: async () => ({}) };
  };
  await ghFetch("/repos/acme/web/issues/10", { owner: "acme" });
  assert.equal("cache" in opts, false);
  await ghFetch("/repos/acme/web/issues/10", { owner: "acme", fresh: true });
  assert.equal("cache" in opts, false);
});

const hdrs = (o) => ({ get: (k) => o[k.toLowerCase()] ?? null });

test("ghFetchRaw sends extra request headers and returns status, Last-Modified and X-Poll-Interval", async () => {
  let sent;
  globalThis.fetch = async (url, opts) => {
    sent = opts.headers;
    return { ok: true, status: 200, json: async () => [1], headers: hdrs({ link: '<x>; rel="next"', "x-oauth-scopes": "notifications", "last-modified": "Wed, 01 Jan 2026 00:00:00 GMT", "x-poll-interval": "60" }) };
  };
  const r = await ghFetchRaw("/notifications", { headers: { "If-Modified-Since": "Tue, 31 Dec 2025 00:00:00 GMT" } });
  assert.equal(sent["If-Modified-Since"], "Tue, 31 Dec 2025 00:00:00 GMT");
  assert.deepEqual([r.status, r.lastModified, r.pollInterval, r.scopes, r.data], [200, "Wed, 01 Jan 2026 00:00:00 GMT", 60, ["notifications"], [1]]);
});

test("ghFetchRaw returns a 304 only when the caller accepts it; existing callers still see an error", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 304, json: async () => ({}), clone() { return this; }, headers: hdrs({}) });
  const r = await ghFetchRaw("/notifications", { notModified: true });
  assert.deepEqual([r.status, r.data], [304, null]);
  await assert.rejects(() => ghFetchRaw("/notifications"), (e) => e.status === 304);
});

// --- readFields / readStatus: "no value" vs "could not be read" (#172) ---

const jsonRes = (status, body) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(),
  json: async () => body,
  text: async () => JSON.stringify(body),
});

test("readFields: 200 [], a missing Effort and a 404 are no value, not a failure", async () => {
  globalThis.fetch = jsonRes(200, []);
  assert.deepEqual(await readFields("acme", "web", 201), { value: {}, failed: false });
  globalThis.fetch = jsonRes(200, [{ issue_field_name: "Team", value: "Data", single_select_option: null }]);
  const r = await readFields("acme", "web", 202);
  assert.equal(r.failed, false);
  assert.equal(r.value.Effort, undefined);
  assert.equal(r.value.Team.value, "Data");
  globalThis.fetch = jsonRes(404, {});
  assert.deepEqual(await readFields("acme", "web", 203), { value: {}, failed: false });
});

test("readFields: 403, 500, 422 and a rejected fetch are failures", async () => {
  for (const [i, status] of [403, 500, 422].entries()) {
    globalThis.fetch = jsonRes(status, { message: "nope" });
    assert.equal((await readFields("acme", "web", 210 + i)).failed, true, `status ${status}`);
  }
  globalThis.fetch = async () => {
    throw new TypeError("network down");
  };
  assert.equal((await readFields("acme", "web", 214)).failed, true);
});

test("a failed field read is not cached: the next call fetches again", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return calls === 1
      ? { ok: false, status: 500, headers: new Headers(), json: async () => ({}), text: async () => "" }
      : { ok: true, status: 200, headers: new Headers(), json: async () => [] };
  };
  assert.equal((await readFields("acme", "web", 220)).failed, true);
  assert.equal((await readFields("acme", "web", 220)).failed, false);
  assert.equal(calls, 2);
});

test("safeFields keeps its result for every case readFields distinguishes", async () => {
  globalThis.fetch = jsonRes(500, {});
  assert.deepEqual(await safeFields("acme", "web", 230), {});
  globalThis.fetch = jsonRes(403, {});
  assert.deepEqual(await safeFields("acme", "web", 231), {});
});

const statusNodes = (nodes) => jsonRes(200, { data: { repository: { issue: { projectItems: { nodes } } } } });
const PI = ["repository", "issue", "projectItems"];

test("readStatus: empty project items and an item without Status are no value", async () => {
  globalThis.fetch = statusNodes([]);
  assert.deepEqual(await readStatus("acme", "web", 301), { value: null, failed: false });
  globalThis.fetch = statusNodes([{ fieldValueByName: null }]);
  assert.deepEqual(await readStatus("acme", "web", 302), { value: null, failed: false });
  globalThis.fetch = statusNodes([{ fieldValueByName: { name: "Done", color: "GREEN" } }]);
  assert.deepEqual(await readStatus("acme", "web", 303), { value: { name: "Done", color: "GREEN" }, failed: false });
});

test("readStatus: a missing Projects scope is no value, with and without data", async () => {
  const denials = [
    [{ type: "INSUFFICIENT_SCOPES", message: "needs read:project" }],
    [{ type: "INSUFFICIENT_SCOPES", path: PI, message: "needs read:project" }],
    [{ type: "FORBIDDEN", path: [...PI, "nodes", 0], message: "denied" }],
  ];
  let n = 310;
  for (const errors of denials) {
    for (const data of [undefined, { repository: { issue: { projectItems: null } } }]) {
      globalThis.fetch = jsonRes(200, { data, errors });
      assert.deepEqual(await readStatus("acme", "web", n++), { value: null, failed: false }, JSON.stringify({ errors, data }));
    }
  }
});

test("readStatus: HTTP errors, network, rate limit and any other error are failures", async () => {
  const bad = [
    jsonRes(502, {}),
    async () => {
      throw new TypeError("network down");
    },
    jsonRes(200, { errors: [{ type: "RATE_LIMITED", message: "slow down" }] }),
    jsonRes(200, { errors: [{ type: "INTERNAL", message: "x" }] }),
    jsonRes(200, { errors: [{ message: "Something went wrong" }] }),
    jsonRes(200, { errors: [{ type: "FORBIDDEN", path: ["repository"], message: "SAML" }] }),
    jsonRes(200, { errors: [{ type: "INSUFFICIENT_SCOPES", path: PI }, { type: "NOT_FOUND", path: ["repository"] }] }),
    jsonRes(200, { errors: [{ type: "INSUFFICIENT_SCOPES", path: ["repository", "issue", "title"] }] }),
  ];
  let n = 330;
  for (const f of bad) {
    globalThis.fetch = f;
    assert.equal((await readStatus("acme", "web", n++)).failed, true, `case ${n - 331}`);
  }
});

test("readStatus: a missing issue at the asked path is no value, like the REST 404", async () => {
  globalThis.fetch = jsonRes(200, { data: { repository: { issue: null } }, errors: [{ type: "NOT_FOUND", path: ["repository", "issue"], message: "Could not resolve" }] });
  assert.deepEqual(await readStatus("acme", "web", 340), { value: null, failed: false });
  // a missing repository, or a mix, is still a failure
  globalThis.fetch = jsonRes(200, { errors: [{ type: "NOT_FOUND", path: ["repository"] }] });
  assert.equal((await readStatus("acme", "web", 341)).failed, true);
  globalThis.fetch = jsonRes(200, { errors: [{ type: "NOT_FOUND", path: ["repository", "issue"] }, { type: "INTERNAL" }] });
  assert.equal((await readStatus("acme", "web", 342)).failed, true);
  assert.equal(isMissingIssue(undefined), false);
  assert.equal(isMissingIssue([]), false);
});

test("readStatus: with no token saved GitHub's 401 is no value; a saved token that is rejected is a failure", async () => {
  resetStorage({});
  globalThis.fetch = jsonRes(401, { message: "Requires authentication" });
  assert.deepEqual(await readStatus("acme", "web", 343), { value: null, failed: false });
  globalThis.fetch = jsonRes(502, {});
  assert.equal((await readStatus("acme", "web", 344)).failed, true, "an anonymous 502 is still a failure");
  resetStorage({ githubTokens: TOKENS, defaultTokenId: "tok_default" });
  globalThis.fetch = jsonRes(401, { message: "Bad credentials" });
  assert.equal((await readStatus("acme", "web", 345)).failed, true);
});

test("safeStatus keeps returning null for every failure and the value on success", async () => {
  globalThis.fetch = jsonRes(502, {});
  assert.equal(await safeStatus("acme", "web", 350), null);
  globalThis.fetch = jsonRes(200, { errors: [{ type: "INSUFFICIENT_SCOPES" }] });
  assert.equal(await safeStatus("acme", "web", 351), null);
  globalThis.fetch = statusNodes([{ fieldValueByName: { name: "Todo", color: "GRAY" } }]);
  assert.deepEqual(await safeStatus("acme", "web", 352), { name: "Todo", color: "GRAY" });
});

test("isProjectScopeDenial needs a non-empty list of errors", () => {
  assert.equal(isProjectScopeDenial(undefined), false);
  assert.equal(isProjectScopeDenial([]), false);
  assert.equal(isProjectScopeDenial([{ type: "INSUFFICIENT_SCOPES" }]), true);
});

test("ghFetchRaw passes an optional signal to fetch and returns the X-GitHub-SSO value; callers without them are unchanged", async () => {
  let seen;
  globalThis.fetch = async (url, opts) => {
    seen = opts;
    return { ok: true, status: 200, json: async () => [], headers: hdrs({ "x-github-sso": "partial-results; organizations=1" }) };
  };
  const ctl = new AbortController();
  const r = await ghFetchRaw("/search/issues?q=x", { signal: ctl.signal });
  assert.equal(seen.signal, ctl.signal);
  assert.equal(r.sso, "partial-results; organizations=1");
  globalThis.fetch = async (url, opts) => {
    seen = opts;
    return { ok: true, status: 200, json: async () => [], headers: hdrs({}) };
  };
  const plain = await ghFetchRaw("/user");
  assert.deepEqual(Object.keys(seen), ["headers"], "no signal key when none is given");
  assert.equal(plain.sso, "");
});

test("ghFetchRaw with an aborted signal rejects like fetch does, and a 422 keeps its status", async () => {
  const ctl = new AbortController();
  globalThis.fetch = async (url, opts) => {
    if (opts.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    return { ok: false, status: 422, json: async () => ({ message: "Validation Failed" }), clone() { return this; }, headers: hdrs({}) };
  };
  await assert.rejects(() => ghFetchRaw("/search/issues?q=x", { signal: ctl.signal }), (e) => e.status === 422 && !e.rateLimited);
  ctl.abort();
  await assert.rejects(() => ghFetchRaw("/search/issues?q=x", { signal: ctl.signal }), (e) => e.name === "AbortError");
});
