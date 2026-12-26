// lib/github-api.js — shared GitHub REST/GraphQL client for the service
// worker. Every feature's background module talks to GitHub through
// this, not through fetch() directly: it's the one place that knows about
// auth, API versioning, and short-lived caching, so a new feature doesn't
// have to reinvent any of that.
//
// This lives in the background rather than in content scripts because
// content scripts run in the page's isolated world and their network
// requests can get tangled up with the host page's CSP — centralizing
// fetches here, where the extension's own `host_permissions` apply
// cleanly, is simpler and more robust.
//
// Auth supports more than one saved token (Settings → GitHub tokens): one
// is the default, and any of the others can be mapped to a specific
// resource owner — a GitHub organization *or* a personal account login,
// GitHub draws no distinction between the two in a repo's `owner/repo`
// path, and neither does this mapping. Every call site that hits a
// repo-or-owner-scoped endpoint passes `{ owner }` so resolveTokenRecord()
// can pick the token mapped to that owner, falling back to the default
// when there's no mapping — never by trying every saved token in turn. A
// caller with no owner in scope at all (none currently) falls straight
// through to the default token.

const API_BASE = "https://api.github.com";
const API_VERSION = "2022-11-28"; // GitHub's one stable REST API version string.

// Tiny in-memory cache so a burst of re-renders (SPA nav, polling
// fallback) across any feature doesn't re-hit the API and eat into rate
// limits. Shared across features on purpose — they're all hitting the
// same underlying GitHub data. Keyed by which token record served the
// request (see resolveTokenRecord) as well as the request itself, so a
// response fetched under one credential can never be served back under
// another — two tokens can legitimately see different data for the same
// path (different repo access, different org membership).
const cache = new Map(); // key -> { at, data }
const CACHE_TTL_MS = 60_000;
const ANON_TOKEN_ID = "anon";

function cacheGet(key) {
  const cached = cache.get(key);
  return cached && Date.now() - cached.at < CACHE_TTL_MS ? cached.data : undefined;
}

function cacheSet(key, data) {
  cache.set(key, { at: Date.now(), data });
}

// Removes every cache entry that was served by a given token id — called
// whenever that token's secret changes or the token is removed, so a
// still-fresh response fetched under the old credential can't keep being
// served after the credential it depended on is gone.
function purgeCacheForToken(tokenId) {
  const prefix = `${tokenId}:`;
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

function genTokenId() {
  return `tok_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// Migrates the old single `githubToken` setting to the new
// `githubTokens` list the first time this runs after an update — a
// single configured token keeps working exactly as before, just as the
// new default entry. Safe to call repeatedly; it's a no-op once
// `githubTokens` exists (even as an empty list, which means "the user
// removed every token").
let migratePromise = null;
async function migrateLegacyToken() {
  if (!migratePromise) {
    migratePromise = (async () => {
      const { githubTokens, githubToken } = await chrome.storage.local.get([
        "githubTokens",
        "githubToken",
      ]);
      if (githubTokens !== undefined || !githubToken) return;
      const id = genTokenId();
      await chrome.storage.local.set({
        githubTokens: [{ id, name: "Default", token: githubToken, owner: "" }],
        defaultTokenId: id,
      });
      await chrome.storage.local.remove("githubToken");
    })();
  }
  return migratePromise;
}

// Invalidate cached responses as soon as a token's secret changes or the
// token is removed — a rename or an owner re-mapping doesn't affect
// already-fetched data, but the credential itself does.
chrome.storage.onChanged.addListener((changes) => {
  if (!changes.githubTokens) return;
  const oldById = new Map((changes.githubTokens.oldValue || []).map((r) => [r.id, r.token]));
  const newById = new Map((changes.githubTokens.newValue || []).map((r) => [r.id, r.token]));
  for (const [id, oldToken] of oldById) {
    if (newById.get(id) !== oldToken) purgeCacheForToken(id);
  }
});

export async function getTokenRecords() {
  await migrateLegacyToken();
  const { githubTokens } = await chrome.storage.local.get("githubTokens");
  return Array.isArray(githubTokens) ? githubTokens : [];
}

export async function getDefaultTokenId() {
  const { defaultTokenId } = await chrome.storage.local.get("defaultTokenId");
  return defaultTokenId || null;
}

export async function hasAnyToken() {
  const records = await getTokenRecords();
  return records.some((r) => r.token);
}

// Picks which saved token record applies to a request against
// resources owned by `owner` (an organization or personal account
// login — GitHub itself doesn't distinguish the two in a resource's
// `owner/repo` path, so neither does this lookup): an explicit owner
// mapping wins over the default token. No further fallback — a mapped
// owner whose token is missing access should surface its own error
// rather than silently retrying under a different credential (per the
// "do not silently try every saved token" rule), and with no default
// configured an unmapped owner is requested without a token rather than
// with some other owner's.
export async function resolveTokenRecord(owner) {
  const records = await getTokenRecords();
  if (!records.length) return null;
  const normalizedOwner = (owner || "").trim().toLowerCase();
  if (normalizedOwner) {
    const mapped = records.find((r) => (r.owner || "").trim().toLowerCase() === normalizedOwner);
    if (mapped) return mapped;
  }
  const defaultId = await getDefaultTokenId();
  return records.find((r) => r.id === defaultId) || null;
}

// `fresh` bypasses the short-lived cache on the way in — the request is
// made even if a still-fresh entry exists — but the result is written
// back, so a deliberate refresh both sees the latest data and refreshes
// the cache every other (burst-deduping) reader shares.
//
// `noStore` goes further: it also tells the browser's HTTP cache not to answer
// (`cache: "no-store"`). GitHub serves REST reads with `max-age=60`, so a plain
// refetch inside that minute can return the previous body; a caller that must
// see a change it just caused (Quick assignment's read-back) needs this. The
// result is still written to the in-memory map.
export async function ghFetch(path, { owner, fresh, noStore } = {}) {
  const record = await resolveTokenRecord(owner);
  const cacheKey = `${record?.id || ANON_TOKEN_ID}:${path}`;
  if (!fresh && !noStore) {
    const cached = cacheGet(cacheKey);
    if (cached !== undefined) return cached;
  }

  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
  };
  if (record?.token) headers.Authorization = `Bearer ${record.token}`;

  const res = await fetch(`${API_BASE}${path}`, noStore ? { headers, cache: "no-store" } : { headers });
  if (!res.ok) throw await apiError(res, `GitHub API ${res.status} on ${path}`);
  const data = await res.json();
  cacheSet(cacheKey, data);
  return data;
}

// What a failed response tells apart: denial, a rate limit and when it ends
// (`rateLimited`, `retryAt` in ms since the epoch), GitHub's own message and,
// for a classic token, the scopes it has and the ones the endpoint accepts.
// The message of the Error itself is unchanged.
export function rateInfo(status, headers, message = "") {
  const get = (name) => (typeof headers?.get === "function" ? headers.get(name) : headers?.[name]);
  const retryAfter = get("retry-after");
  const reset = get("x-ratelimit-reset");
  const limitHeader = Number(get("x-ratelimit-limit"));
  const exhausted = String(get("x-ratelimit-remaining")) === "0";
  const limited = status === 429 || (status === 403 && (exhausted || retryAfter != null || /rate limit/i.test(message)));
  let retryAt = null;
  if (limited) {
    if (retryAfter != null && Number.isFinite(Number(retryAfter))) retryAt = Date.now() + Number(retryAfter) * 1000;
    else if (reset != null && Number.isFinite(Number(reset))) retryAt = Number(reset) * 1000;
  }
  // `limit`: the hourly allowance the answer names (60 signed out, the token's own limit otherwise), null when absent.
  return { rateLimited: limited, retryAt, limit: Number.isFinite(limitHeader) && limitHeader > 0 ? limitHeader : null };
}

const scopeList = (value) => (value == null ? null : value.split(",").map((x) => x.trim()).filter(Boolean));

async function apiError(res, message) {
  const err = new Error(message);
  err.status = res.status;
  let ghMessage = "";
  try {
    ghMessage = String((await res.clone().json())?.message || "");
  } catch {
    /* not JSON */
  }
  err.ghMessage = ghMessage;
  err.redirected = !!res.redirected; // a 301/302 was followed before this answer (a transferred issue, a renamed repository)
  Object.assign(err, rateInfo(res.status, res.headers, ghMessage));
  const scopes = scopeList(res.headers?.get?.("x-oauth-scopes"));
  if (scopes) err.scopes = scopes;
  const accepted = scopeList(res.headers?.get?.("x-accepted-oauth-scopes"));
  if (accepted) err.acceptedScopes = accepted;
  return err;
}

// Like ghFetch, but uncached and returning the response headers a caller may
// need: { data, link, scopes } (scopes is null for a token that sends no
// x-oauth-scopes header, i.e. a fine-grained one), plus status, lastModified
// and pollInterval (seconds, X-Poll-Interval). `headers` adds request headers
// (If-Modified-Since); a caller that passes `notModified: true` gets a 304 back
// as { status: 304, data: null } instead of an error. `tokenId` names the token
// record that served the request. `requireToken` makes the call send nothing, not
// even an anonymous request, when no saved token applies: it throws an Error with
// `noToken: true` instead.
//
// `signal` (an AbortSignal) is passed to fetch, so a caller can cancel a request or give it a timeout; an
// aborted request rejects as fetch does. `sso` in the result is the value of the `X-GitHub-SSO` response
// header ("" when absent): GitHub sends `partial-results` there when some organizations were left out
// because the token is not authorized for their SAML SSO.
export async function ghFetchRaw(path, { owner, headers: extra, notModified, requireToken, signal } = {}) {
  const record = await resolveTokenRecord(owner);
  if (requireToken && !record?.token) {
    const err = new Error("No saved GitHub token applies");
    err.noToken = true;
    throw err;
  }
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": API_VERSION, ...(extra || {}) };
  if (record?.token) headers.Authorization = `Bearer ${record.token}`;
  const res = await fetch(`${API_BASE}${path}`, signal ? { headers, signal } : { headers });
  const meta = {
    status: res.status,
    sso: res.headers.get("x-github-sso") || "",
    link: res.headers.get("link") || "",
    scopes: scopeList(res.headers.get("x-oauth-scopes")),
    lastModified: res.headers.get("last-modified") || "",
    pollInterval: Number(res.headers.get("x-poll-interval")) || 0,
    tokenId: record?.id || null,
    redirected: !!res.redirected,
  };
  if (res.status === 304 && notModified) return { data: null, ...meta };
  if (!res.ok) throw await apiError(res, `GitHub API ${res.status} on ${path}`);
  return { data: await res.json(), ...meta };
}

// A read-only probe that never reads a body: GET with the redirect not followed,
// uncached, answering { status, redirected, rateLimited, retryAt, sso, tokenId }.
// `redirected` is true for the opaque redirect Chrome returns for `redirect:
// "manual"` (and for a plain 3xx), so a caller can tell "GitHub would send the
// bytes" from "GitHub refuses" without ever downloading them or learning where
// the redirect leads. `tokenId` names the token record that served it (null
// when none is saved: nothing is sent then). `sso` is true when GitHub says the
// token needs SAML SSO authorization.
export async function ghProbe(path, { owner } = {}) {
  const record = await resolveTokenRecord(owner);
  if (!record?.token) return { status: 0, redirected: false, rateLimited: false, retryAt: null, sso: false, tokenId: null, noToken: true };
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": API_VERSION,
    Authorization: `Bearer ${record.token}`,
  };
  const res = await fetch(`${API_BASE}${path}`, { headers, redirect: "manual" });
  const redirected = res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400);
  const out = { status: res.status, redirected, ...rateInfo(res.status, res.headers), sso: !!res.headers?.get?.("x-github-sso"), tokenId: record.id };
  try {
    await res.body?.cancel?.();
  } catch {
    /* nothing to cancel */
  }
  return out;
}

// Runs `fn` over `items` with at most `limit` calls in flight, so a board
// with hundreds of cards doesn't fire hundreds of requests at once (GitHub
// caps concurrent requests at 100). Results keep the order of `items`.
export async function mapWithLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await fn(items[at], at);
    }
  });
  await Promise.all(workers);
  return results;
}

// Where ghGraphQL({ allowPartial }) leaves the GraphQL `errors` of a
// response that still carried `data`, kept off the data object's own keys.
export const GQL_ERRORS = Symbol("graphqlErrors");

// `allowPartial` is for callers that batch many aliased lookups into one
// request and can use whichever ones resolved: a response with both `data`
// and `errors` is then returned (errors under GQL_ERRORS) instead of thrown,
// and not cached, so a caller that did not opt in never sees it.
export async function ghGraphQL(query, variables, { owner, fresh, allowPartial, partial } = {}) {
  allowPartial = allowPartial || partial; // `partial` is the older spelling, still used by My Issues
  const record = await resolveTokenRecord(owner);
  const cacheKey = `${record?.id || ANON_TOKEN_ID}:gql:` + JSON.stringify({ query, variables });
  if (!fresh) {
    const cached = cacheGet(cacheKey);
    if (cached !== undefined) return cached;
  }

  const headers = {
    "Content-Type": "application/json",
    Accept: "application/vnd.github+json",
  };
  if (record?.token) headers.Authorization = `Bearer ${record.token}`;

  const res = await fetch(`${API_BASE}/graphql`, {
    method: "POST",
    headers,
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    const err = await apiError(res, `GitHub GraphQL API ${res.status}`);
    if (!record?.token) err.anonymous = true; // sent with no token: GitHub's answer says nothing about the issue
    throw err;
  }
  const json = await res.json();
  if (json.errors && json.errors.length) {
    if (allowPartial && json.data) {
      Object.defineProperty(json.data, GQL_ERRORS, { value: json.errors });
      return json.data;
    }
    const err = new Error(`GitHub GraphQL error: ${json.errors.map((e) => e.message).join("; ")}`);
    err.graphqlErrors = json.errors;
    if (json.errors.some((e) => e.type === "RATE_LIMITED")) Object.assign(err, { rateLimited: true, retryAt: rateInfo(429, res.headers).retryAt });
    throw err;
  }
  cacheSet(cacheKey, json.data);
  return json.data;
}

// --- Small degrade-gracefully wrappers used by more than one feature. Any
// of these (issue dependencies, Projects v2 Status, org-level custom
// fields) can be absent on a given repo/org — treat that as "no data",
// not a fatal error. ---

export async function safeDeps(owner, repo, number, direction, { fresh } = {}) {
  try {
    return await ghFetch(
      `/repos/${owner}/${repo}/issues/${number}/dependencies/${direction}?per_page=100`,
      { owner, fresh }
    );
  } catch (e) {
    if (e.status === 404) return [];
    throw e;
  }
}

const STATUS_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      issue(number: $number) {
        projectItems(first: 10) {
          nodes {
            fieldValueByName(name: "Status") {
              ... on ProjectV2ItemFieldSingleSelectValue { name color }
            }
          }
        }
      }
    }
  }
`;

// A Status read that GitHub refuses because the token has no Projects scope
// is "no value", like the empty answer of a fine-grained token without the
// Projects permission: only `projectItems` needs that scope in STATUS_QUERY.
// INSUFFICIENT_SCOPES is reported while validating the query, so its path may
// be missing; FORBIDDEN counts only when it points at `projectItems`.
// Anything else (rate limit, SAML, NOT_FOUND, a mix) is a real failure.
export function isProjectScopeDenial(errors) {
  if (!Array.isArray(errors) || !errors.length) return false;
  const reachesProjectItems = (e) => Array.isArray(e?.path) && e.path.includes("projectItems");
  return errors.every((e) => {
    if (e?.type === "INSUFFICIENT_SCOPES") return !Array.isArray(e.path) || reachesProjectItems(e);
    if (e?.type === "FORBIDDEN") return reachesProjectItems(e);
    return false;
  });
}

// GitHub answers NOT_FOUND on `repository.issue` when the number does not exist
// at the path that was asked (a sub-issue living in another repository is read
// at its parent's path). The REST read of the same issue is a 404, which
// readFields counts as "no value", so this is "no value" too.
export function isMissingIssue(errors) {
  if (!Array.isArray(errors) || !errors.length) return false;
  return errors.every(
    (e) => e?.type === "NOT_FOUND" && Array.isArray(e.path) && e.path.length === 2 && e.path[0] === "repository" && e.path[1] === "issue"
  );
}

// Like safeStatus, but tells "no value" from "could not be read":
// { value: { name, color } | null, failed: boolean }. A failed read is not
// cached (ghGraphQL caches only successes), so a refresh retries it.
export async function readStatus(owner, repo, number, { fresh } = {}) {
  try {
    const data = await ghGraphQL(STATUS_QUERY, { owner, repo, number }, { owner, fresh });
    const nodes = data?.repository?.issue?.projectItems?.nodes || [];
    if (!nodes.length) {
      // Most common cause: the token is missing the "Projects: Read-only"
      // permission — GraphQL doesn't error, it just returns no items.
      console.warn(
        `[gh-reloaded] No project items for ${owner}/${repo}#${number} — check the token's "Projects" permission.`
      );
    }
    const withStatus = nodes.find((n) => n.fieldValueByName);
    return {
      value: withStatus
        ? { name: withStatus.fieldValueByName.name, color: withStatus.fieldValueByName.color }
        : null,
      failed: false,
    };
  } catch (e) {
    if (isProjectScopeDenial(e.graphqlErrors) || isMissingIssue(e.graphqlErrors)) return { value: null, failed: false };
    // GraphQL always needs a token: with none saved, GitHub answers 401 to every
    // call, which is "no value" (the plain open/closed dot), not a read that a
    // Refresh could fix. A saved token that is rejected stays a failure.
    if (e.anonymous && e.status === 401) return { value: null, failed: false };
    console.warn(`[gh-reloaded] Status fetch failed for ${owner}/${repo}#${number}:`, e.message);
    return { value: null, failed: true };
  }
}

export async function safeStatus(owner, repo, number, { fresh } = {}) {
  return (await readStatus(owner, repo, number, { fresh })).value;
}

// { value: { [fieldName]: { value, color } }, failed: boolean }. A 404 (the
// issue is not at that path) and an empty list are "no value"; any other
// status or a network error is "could not be read".
export async function readFields(owner, repo, number, { fresh } = {}) {
  try {
    const values = await ghFetch(`/repos/${owner}/${repo}/issues/${number}/issue-field-values`, {
      owner,
      fresh,
    });
    const byName = {};
    for (const v of values) {
      byName[v.issue_field_name] = {
        value: v.single_select_option?.name ?? v.value,
        color: v.single_select_option?.color ?? null,
      };
    }
    return { value: byName, failed: false };
  } catch (e) {
    if (e.status === 404) return { value: {}, failed: false };
    console.warn(
      `[gh-reloaded] Field values fetch failed for ${owner}/${repo}#${number}:`,
      e.message
    );
    return { value: {}, failed: true }; // org-level custom fields are optional — never fail a feature over them
  }
}

export async function safeFields(owner, repo, number, { fresh } = {}) {
  return (await readFields(owner, repo, number, { fresh })).value;
}

export function repoFromUrl(repositoryUrl, fallbackOwner, fallbackRepo) {
  const m = /repos\/([^/]+)\/([^/]+)$/.exec(repositoryUrl || "");
  return m ? { owner: m[1], repo: m[2] } : { owner: fallbackOwner, repo: fallbackRepo };
}
