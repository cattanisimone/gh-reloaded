// Unit tests for the own-issues search of background/quick-jump.js (GHQJ_SEARCH): the query rebuilt from the
// raw text, the token that serves the scope, the login read once, the check on arrival, the classification of
// every failure, the pause shared by every tab, the timeout and the secret that changed while it ran.
import "../support/chrome-stub.js";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../support/chrome-stub.js";
import { search, classifySearch } from "../../background/quick-jump.js";

let realFetch, realNow, calls, clock, plan;

// Each test gets its own token record ids: the worker keeps the logins and the pauses per record in memory.
let n = 0;
let D, O, TOKENS;
const GH = { url: "https://github.com/acme/web" };
const res = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (n) => headers[n.toLowerCase()] ?? null }, json: async () => body, clone() { return this; } });
const hit = (number, repo, extra = {}) => ({ number, title: `Issue ${number}`, state: "open", repository_url: `https://api.github.com/repos/${repo}`, user: { login: "someone" }, assignees: [], ...extra });
const ask = (text, scope = "everywhere", owner = "", repo = "") => search.handleMessage({ text, scope, owner, repo }, GH);
const searchCalls = () => calls.filter((c) => c.path.startsWith("/search/issues"));
const qOf = (c) => new URL(`https://api.github.com${c.path}`).searchParams.get("q");

beforeEach(() => {
  realFetch = globalThis.fetch;
  realNow = Date.now;
  clock = Date.parse("2026-11-20T12:00:00Z");
  Date.now = () => clock;
  calls = [];
  plan = {};
  globalThis.fetch = async (url, opts) => {
    const u = new URL(url);
    calls.push({ path: u.pathname + u.search, host: u.host, auth: opts.headers.Authorization, method: opts.method || "GET", signal: opts.signal });
    if (u.pathname === "/user") return plan.user ? plan.user(opts) : res(200, { login: u.host && opts.headers.Authorization === "Bearer SECRET_O" ? "mira-org" : "mira" });
    return plan.search ? plan.search(opts) : res(200, { items: [hit(1, "acme/web", { user: { login: "MIRA" } }), hit(2, "acme/web"), hit(3, "acme/web", { user: { login: "mira" }, pull_request: {} })] });
  };
  n += 1;
  D = `d${n}`;
  O = `o${n}`;
  TOKENS = {
    githubTokens: [
      { id: D, name: "Personal", token: "SECRET_D", owner: "" },
      { id: O, name: "Acme org", token: "SECRET_O", owner: "acme" },
    ],
    defaultTokenId: D,
    ghqjEnabled: true,
  };
  resetStorage({ ...TOKENS });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
});

test("classifySearch: 422 refused, the rate limit with the time GitHub gave, a refused token, an error with a short back-off", () => {
  const now = 1_000_000;
  assert.deepEqual(classifySearch({ status: 422 }, now), { status: "refused" });
  assert.deepEqual(classifySearch({ status: 403, rateLimited: true, retryAt: now + 42_000 }, now), { status: "limited", until: now + 42_000 });
  assert.deepEqual(classifySearch({ status: 429, rateLimited: true, retryAt: null }, now), { status: "limited", until: now + 60_000 }, "no header: at least a minute");
  assert.equal(classifySearch({ status: 429, rateLimited: true, retryAt: now - 5000 }, now).until, now + 1000, "a time in the past is a second");
  assert.deepEqual(classifySearch({ status: 401 }, now), { status: "denied" });
  assert.deepEqual(classifySearch({ status: 403, rateLimited: false }, now), { status: "denied" });
  assert.deepEqual(classifySearch({ status: 404 }, now), { status: "denied" });
  assert.deepEqual(classifySearch({ status: 500 }, now), { status: "error", until: now + 10_000 });
  assert.deepEqual(classifySearch({ status: 502 }, now), { status: "error", until: now + 10_000 });
  assert.deepEqual(classifySearch(new TypeError("Failed to fetch"), now), { status: "error", until: now + 10_000 });
  assert.deepEqual(classifySearch({ name: "AbortError" }, now), { status: "error", until: now + 10_000 });
});

test("an answer is rebuilt from the raw text, sent to api.github.com only, with the token of the scope, and checked against the login", async () => {
  const r = await ask("fix: is:pr OR deploy");
  assert.equal(r.status, "ok");
  assert.equal(r.recordId, D);
  assert.deepEqual(r.items.map((i) => [i.number, i.assigned, i.created]), [[1, false, true]]);
  assert.equal(r.partial, false);
  const s = searchCalls();
  assert.equal(s.length, 1);
  assert.equal(qOf(s[0]), 'is:issue (assignee:@me OR author:@me) "fix:" "is:pr" "OR" "deploy"');
  assert.match(s[0].path, /&advanced_search=true&per_page=20$/);
  assert.ok(calls.every((c) => c.host === "api.github.com" && c.method === "GET" && c.auth === "Bearer SECRET_D"));
  assert.deepEqual(calls.map((c) => c.path.split("?")[0]).sort(), ["/search/issues", "/user"]);
});

test("the login is read once per token record; a repository scope uses the owner's mapped token and its login", async () => {
  await ask("one one");
  await ask("two two");
  assert.equal(calls.filter((c) => c.path === "/user").length, 1, "the login stays in memory");
  calls.length = 0;
  const r = await ask("retry", "repo", "acme", "web");
  assert.equal(r.recordId, O);
  assert.ok(calls.every((c) => c.auth === "Bearer SECRET_O"));
  assert.equal(qOf(searchCalls()[0]), 'is:issue (assignee:@me OR author:@me) repo:acme/web "retry"');
  assert.equal(calls.filter((c) => c.path === "/user").length, 1, "another record reads its own login");
  // the mapped token's user is "mira-org": an item created by "mira" is not theirs
  assert.deepEqual(r.items, []);
});

test("the partial-results header of GitHub turns the flag on, and only that header", async () => {
  plan.search = () => res(200, { items: [] }, { "x-github-sso": "partial-results; organizations=1,2" });
  assert.equal((await ask("abcd")).partial, true);
  plan.search = () => res(200, { items: [] }, { "x-github-sso": "required; url=https://github.com/orgs/x/sso" });
  assert.equal((await ask("abce")).partial, false);
  plan.search = () => res(200, { items: [] });
  assert.equal((await ask("abcf")).partial, false);
});

test("nothing is sent without a github.com sender, with the feature off, with nothing to search, or with no token for the scope", async () => {
  assert.deepEqual(await search.handleMessage({ text: "abcd", scope: "everywhere" }, { url: "https://evil.example/" }), { status: "skip" });
  assert.deepEqual(await search.handleMessage({ text: "abcd", scope: "everywhere" }, {}), { status: "skip" });
  assert.equal((await ask("a")).status, "skip", "under two characters");
  assert.equal((await ask("a".repeat(300))).status, "skip", "over 256 characters");
  assert.equal((await ask("ok", "repo", "acme", "web/../x")).status, "skip");
  resetStorage({ ...TOKENS, ghqjEnabled: false });
  assert.deepEqual(await ask("abcd"), { status: "skip" });
  resetStorage({ githubTokens: [{ id: "o", name: "Org", token: "SECRET_O", owner: "zzz" }], ghqjEnabled: true });
  assert.deepEqual(await ask("abcd"), { status: "none" });
  assert.equal(calls.length, 0);
});

test("a 422 is refused without a pause; a refused token is denied; both leave the next text free to search", async () => {
  plan.search = () => res(422, { message: "Validation Failed" });
  assert.equal((await ask("abcd")).status, "refused");
  plan.search = () => res(401, { message: "Bad credentials" });
  assert.equal((await ask("abce")).status, "denied");
  plan.search = () => res(403, { message: "Resource not accessible by personal access token" });
  assert.equal((await ask("abcf")).status, "denied");
  assert.equal(searchCalls().length, 3, "no pause was set");
});

test("the rate limit pauses every tab served by the token: the next ask is answered without a request until it ends", async () => {
  plan.search = () => res(403, { message: "API rate limit exceeded" }, { "retry-after": "42" });
  const first = await ask("abcd");
  assert.equal(first.status, "limited");
  assert.equal(first.until, clock + 42_000);
  const sent = calls.length;
  clock += 10_000;
  const again = await ask("another text");
  assert.deepEqual([again.status, again.until, again.recordId], ["limited", first.until, D]);
  assert.equal(calls.length, sent, "nothing is sent while paused");
  clock += 33_000;
  plan.search = () => res(200, { items: [] });
  assert.equal((await ask("another text")).status, "ok");
  // the token mapped to acme is another record: the first one's limit does not pause it
  plan.search = () => res(403, { message: "API rate limit exceeded" }, { "retry-after": "42" });
  const sent2 = calls.length;
  assert.equal((await ask("abcd", "repo", "acme", "web")).status, "limited");
  assert.ok(calls.length > sent2, "the other record sent its own search");
});

test("a server error or a failed login pauses for 10 seconds", async () => {
  plan.search = () => res(502, { message: "Bad gateway" });
  const r = await ask("abcd");
  assert.deepEqual([r.status, r.until], ["error", clock + 10_000]);
  clock += 10_001;
  plan.search = () => res(200, { items: [] });
  // the login of the mapped token is not known yet: its read fails
  plan.user = () => res(500, { message: "x" });
  const r2 = await ask("abcd", "repo", "acme", "web");
  assert.deepEqual([r2.status, r2.until], ["error", clock + 10_000]);
  clock += 10_001;
  plan.user = () => res(401, { message: "Bad credentials" });
  assert.equal((await ask("abcd", "repo", "acme", "web")).status, "denied");
});

test("a request that takes over 10 seconds is aborted and counts as a network error", async () => {
  const realSetTimeout = globalThis.setTimeout;
  let fire;
  globalThis.setTimeout = (fn, ms) => {
    if (ms === 10_000) {
      fire = fn;
      return 1;
    }
    return realSetTimeout(fn, ms);
  };
  try {
    plan.search = (opts) => new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    const pending = ask("abcd");
    for (let i = 0; !fire && i < 500; i++) await new Promise((r) => realSetTimeout(r, 2));
    assert.ok(fire, "the 10 second timer was armed");
    fire();
    const r = await pending;
    assert.deepEqual([r.status, r.until], ["error", clock + 10_000]);
    assert.ok(searchCalls()[0].signal, "the request carries the signal");
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});

test("when the token's secret changes while the search runs, its answer is dropped", async () => {
  plan.search = async () => {
    resetStorage({ ...TOKENS, githubTokens: [{ id: D, name: "Personal", token: "NEW_SECRET", owner: "" }] });
    return res(200, { items: [hit(1, "acme/web", { user: { login: "mira" } })] });
  };
  assert.deepEqual(await ask("abcd"), { status: "skip" });
});
