// background/pr-dependencies.js — background half of "PR dependencies" (see
// features/pr-dependencies/). One message type:
//
//  - PR_DEPENDENCIES_FETCH: everything the Dependencies card needs about one open pull request, from three
//    read-only signals: (a) the pull request's base branch is the head branch of another open pull request of the
//    same repository (not on a GitHub native stack), (b) `Depends-On:` / `depends on` / `blocked by` references in
//    its description, (c) the "blocked by" issues of the issues it closes.
//
// Read-only: REST GET, and with a saved token GraphQL queries (never a mutation). Nothing is stored. No new
// permission: the shared client in lib/github-api.js resolves the token mapped to the repository owner, or sends
// no credential at all.
//
// The one rule that shapes this file: a read that fails is DATA, never "no dependency". Every failure ends as a
// not-checked entry with the cause it really had (access, request limit, a 10 s timeout, a GitHub error, a list
// not read completely), and the page shows it as such. The shared `safeDeps` helper, which turns a failure into an
// empty list, is deliberately not used here.

import { ghFetchRaw, ghGraphQL, repoFromUrl, mapWithLimit, resolveTokenRecord } from "../lib/github-api.js";

export const MESSAGE_TYPE = "PR_DEPENDENCIES_FETCH";

export const TIMEOUT_MS = 10000; // one read that does not answer within this ends as "GitHub did not answer in time."
export const MAX_PAGES = 10; // a list is read page by page up to this many pages (100 items each)
const PER_PAGE = 100;
const READ_CONCURRENCY = 4;
const NAME = /^[A-Za-z0-9._-]+$/;

// --- parsing the description ---------------------------------------------------------------------------------

// One reference: a github.com pull request or issue URL, owner/repo#N, or #N (the pull request's own repository).
const REF = String.raw`(?:https://github\.com/([\w.-]+)/([\w.-]+)/(?:pull|issues)/(\d+)|([\w.-]+)/([\w.-]+)#(\d+)|#(\d+))(?!\w)`;
const LINE_RE = new RegExp(String.raw`^\s*(?:(?:[-*+]|\d+[.)]|>)\s+)*depends-on:\s*${REF}`, "i");
const PHRASE_RE = new RegExp(String.raw`\b(depends on|blocked by)\s+${REF}`, "gi");

// The phrases alone, with a reference right after them: exported so the page side (model.js) can be tested against
// the same corpus. The page only needs "is there a candidate", never the target.
export const PHRASE_PATTERN = String.raw`(?:^|[^\w-])(?:depends-on:|depends on|blocked by)[ \t]*(?:#\d+|[\w.-]+/[\w.-]+#\d+|https://github\.com/[\w.-]+/[\w.-]+/(?:pull|issues)/\d+)`;

// The description without what is not prose: fenced code blocks, inline code and HTML comments (a pull request
// template often carries an example such as `<!-- Depends-On: #123 -->`).
export function stripNonProse(body) {
  const lines = String(body || "").replace(/<!--[\s\S]*?-->/g, " ").split(/\r?\n/);
  const out = [];
  let fence = null;
  for (const line of lines) {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      out.push("");
      continue;
    }
    if (m) {
      fence = m[1];
      out.push("");
      continue;
    }
    out.push(line.replace(/(`+)[^`]*?\1/g, (s) => " ".repeat(s.length)));
  }
  return out;
}

function refOf(m, at, ctx) {
  // m[at..at+6]: url owner, repo, number | short owner, repo, number | bare number
  const g = m.slice(at, at + 7);
  if (g[2]) return { owner: g[0], repo: g[1], number: Number(g[2]) };
  if (g[5]) return { owner: g[3], repo: g[4], number: Number(g[5]) };
  return { owner: ctx.owner, repo: ctx.repo, number: Number(g[6]) };
}

// The references the description names, in the order it names them, each once (by owner/repo#N, case-insensitive),
// without the pull request itself. `source` is "depends-on" (a `Depends-On:` line), "blocked-by" or
// "depends-on-phrase" (the phrases, immediately followed by a reference); `typed` is the reference as written.
export function parseReferences(body, owner, repo, number) {
  const ctx = { owner, repo };
  const seen = new Set();
  const out = [];
  const selfKey = number ? `${owner}/${repo}#${number}`.toLowerCase() : null;
  const add = (ref, source, typed) => {
    const key = `${ref.owner}/${ref.repo}#${ref.number}`.toLowerCase();
    if (key === selfKey || seen.has(key) || !(ref.number > 0)) return;
    seen.add(key);
    out.push({ ...ref, source, typed });
  };
  for (const line of stripNonProse(body)) {
    const found = [];
    const lineMatch = LINE_RE.exec(line);
    if (lineMatch) found.push({ at: lineMatch.index, ref: refOf(lineMatch, 1, ctx), source: "depends-on", typed: typedOf(lineMatch[0]) });
    PHRASE_RE.lastIndex = 0;
    let m;
    while ((m = PHRASE_RE.exec(line))) {
      found.push({ at: m.index, ref: refOf(m, 2, ctx), source: /^blocked/i.test(m[1]) ? "blocked-by" : "depends-on-phrase", typed: typedOf(m[0]) });
    }
    found.sort((a, b) => a.at - b.at);
    for (const f of found) add(f.ref, f.source, f.typed);
  }
  return out;
}

const typedOf = (text) => text.replace(/^[^#\w]*(?:depends-on:|depends on|blocked by)\s*/i, "").trim();

// --- the answers ---------------------------------------------------------------------------------------------

// `targetKey(json, ctx)`: the identity of a target comes from the ANSWER, never from what was typed: a transferred
// issue answers 301 and the fetch follows it, so the response names the new repository and number. `same` says the
// target lives in the pull request's own repository (the row then reads `#n`, otherwise `owner/repo#n`).
export function targetKey(json, ctx = {}) {
  const { owner, repo } = repoFromUrl(json?.repository_url || json?.base?.repo?.url || "", ctx.owner, ctx.repo);
  const number = json?.number;
  const key = `${owner}/${repo}#${number}`.toLowerCase();
  const same = `${owner}/${repo}`.toLowerCase() === `${ctx.owner}/${ctx.repo}`.toLowerCase();
  return { key, owner, repo, number, same };
}

// The state table of the issue. Input: an issue or pull request as the issues API, a dependency list or the pulls
// list returns it. { kind, state, reason, group }:
//   open pull request or issue -> unresolved; a draft is a pull request with state "draft", also unresolved;
//   a merged pull request -> resolved; a pull request closed without merge -> check (reason "unmerged");
//   an issue closed as completed, or with a null state_reason (older issues) -> resolved;
//   closed as not planned / duplicate -> check; a closed issue whose answer has no state_reason field, or one this
//   code does not know, -> check with reason "unknown" (nothing is resolved without proof).
export function classifyTarget(json) {
  const isPull = !!(json && (json.pull_request || json.head));
  const merged = !!(json && (json.merged === true || json.merged_at || json.pull_request?.merged_at));
  if (isPull) {
    if (merged) return { kind: "pull", state: "merged", reason: null, group: "resolved" };
    if (json.state === "open") return { kind: "pull", state: json.draft ? "draft" : "open", reason: null, group: "unresolved" };
    return { kind: "pull", state: "closed", reason: "unmerged", group: "check" };
  }
  if (json?.state === "open") return { kind: "issue", state: "open", reason: null, group: "unresolved" };
  if (!json || !("state_reason" in json)) return { kind: "issue", state: "closed", reason: "unknown", group: "check" };
  const r = json.state_reason;
  if (r === null || r === "completed") return { kind: "issue", state: "closed", reason: "completed", group: "resolved" };
  if (r === "not_planned" || r === "duplicate") return { kind: "issue", state: "closed", reason: r, group: "check" };
  return { kind: "issue", state: "closed", reason: "unknown", group: "check" };
}

// A dependency row from an answer. `source`: { type: "depends-on" | "blocked-by" | "depends-on-phrase" | "base" |
// "closing", branch?, number?, title? }.
export function buildRow(json, ctx, source) {
  const id = targetKey(json, ctx);
  return {
    key: id.key,
    owner: id.owner,
    repo: id.repo,
    number: id.number,
    same: id.same,
    title: String(json?.title || ""),
    url: String(json?.html_url || `https://github.com/${id.owner}/${id.repo}/${classifyTarget(json).kind === "pull" ? "pull" : "issues"}/${id.number}`),
    ...classifyTarget(json),
    source,
  };
}

// The second dedupe pass: rows with the same key (after transfers are resolved) are one row, kept at the position
// and with the source of its first occurrence.
export function mergeByKey(rows) {
  const seen = new Set();
  return rows.filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true)));
}

// --- failures are data ---------------------------------------------------------------------------------------

// { cause, retryAt, limit, status } for a failed read:
//   "timeout" — no answer in TIMEOUT_MS;
//   "limit"   — 403/429 with the allowance used up, or GraphQL RATE_LIMITED (retryAt in ms since the epoch, limit =
//               the hourly allowance the answer names);
//   "access"  — 401, 403, an SSO refusal, GraphQL FORBIDDEN / NOT_FOUND / INSUFFICIENT_SCOPES, and a 404/410 reached
//               after a followed redirect (the new repository is not known to be readable);
//   "missing" — a 404/410 on the typed address, nothing followed (the caller decides: not found or access);
//   "error"   — 5xx, an unreadable body, any other GraphQL error (an undefined field), a network error.
export function classifyFailure(err) {
  const base = { retryAt: err?.retryAt ?? null, limit: err?.limit ?? null, status: err?.status ?? null };
  if (err?.name === "TimeoutError" || err?.name === "AbortError") return { ...base, cause: "timeout" };
  const gql = Array.isArray(err?.graphqlErrors) ? err.graphqlErrors : null;
  if (err?.rateLimited || (gql && gql.some((e) => e?.type === "RATE_LIMITED"))) return { ...base, cause: "limit" };
  if (gql) {
    const types = gql.map((e) => e?.type);
    return { ...base, cause: types.length && types.every((t) => t === "FORBIDDEN" || t === "NOT_FOUND" || t === "INSUFFICIENT_SCOPES") ? "access" : "error" };
  }
  const status = err?.status;
  if (status === 401 || status === 403) return { ...base, cause: "access" };
  if (status === 404 || status === 410) return { ...base, cause: err?.redirected ? "access" : "missing" };
  return { ...base, cause: "error" };
}

// A `Link` header's next page as a path on the API host, or null when there is none (or it points elsewhere).
export function nextLink(link) {
  const m = /<([^>]+)>\s*;\s*rel="next"/.exec(String(link || ""));
  if (!m) return null;
  try {
    const u = new URL(m[1]);
    return u.origin === "https://api.github.com" ? u.pathname + u.search : null;
  } catch {
    return null;
  }
}

const hasNextRel = (link) => /rel="next"/.test(String(link || ""));

// Reads a list page by page. `fetchPage(path | null)` answers { items, link } (null = the first page). Returns
// { items, incomplete }: `incomplete` is null when the whole list was read, otherwise { cause, failure? } with the
// items already read kept. cause "pages": the list needs more than `maxPages` pages; "error": a next page was
// announced and cannot be followed; any other cause is the failure of a page (classifyFailure).
export async function readAllPages(fetchPage, { maxPages = MAX_PAGES } = {}) {
  const items = [];
  let path = null;
  for (let page = 1; ; page += 1) {
    let answer;
    try {
      answer = await fetchPage(path);
    } catch (e) {
      const failure = classifyFailure(e);
      return { items, incomplete: { cause: failure.cause === "missing" ? "access" : failure.cause, failure } };
    }
    items.push(...(Array.isArray(answer.items) ? answer.items : []));
    const next = nextLink(answer.link);
    if (!next) return { items, incomplete: hasNextRel(answer.link) ? { cause: "error" } : null };
    if (page >= maxPages) return { items, incomplete: { cause: "pages" } };
    path = next;
  }
}

// --- the reads -----------------------------------------------------------------------------------------------

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { name: "TimeoutError" })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// One REST GET with its own timeout. Once a read hit the request limit, no further request is sent: the remaining
// reads fail with the same limit, so the budget is not spent and the page says what happened.
function makeReader(ctx) {
  return async function read(path, owner) {
    if (ctx.limited) throw Object.assign(new Error("request limit"), ctx.limited);
    // An AbortController with an ordinary timer, not AbortSignal.timeout: that timer is unref'd, so a runtime with
    // nothing else pending (the unit tests) could end before it fires.
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(Object.assign(new Error("timeout"), { name: "TimeoutError" })),
      ctx.timeoutMs,
    );
    try {
      return await ghFetchRaw(path, { owner, signal: controller.signal });
    } catch (e) {
      const f = classifyFailure(e);
      if (f.cause === "limit") ctx.limited = { rateLimited: true, retryAt: f.retryAt, limit: f.limit, status: f.status };
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };
}

async function graphql(ctx, query, variables, owner) {
  if (ctx.limited) throw Object.assign(new Error("request limit"), ctx.limited);
  try {
    return await withTimeout(ghGraphQL(query, variables, { owner, fresh: true }), ctx.timeoutMs);
  } catch (e) {
    const f = classifyFailure(e);
    if (f.cause === "limit") ctx.limited = { rateLimited: true, retryAt: f.retryAt, limit: f.limit, status: f.status };
    throw e;
  }
}

const notChecked = (kind, failureOrCause, extra = {}) => {
  const f = typeof failureOrCause === "string" ? { cause: failureOrCause } : failureOrCause;
  return { kind, cause: f.cause === "missing" ? "access" : f.cause, retryAt: f.retryAt ?? null, limit: f.limit ?? null, ...extra };
};

const STACK_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) { stack { __typename } }
    }
  }
`;

const CLOSING_QUERY = `
  query($owner: String!, $repo: String!, $number: Int!, $after: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        closingIssuesReferences(first: 50, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes { number title url repository { nameWithOwner } }
        }
      }
    }
  }
`;

// GraphQL: is this pull request in a native GitHub stack? true / false, or throws. Only `stack: null` with no error
// means "not a stack": an error, a missing pull request or a missing field is a failed read.
export async function readStack(ctx, owner, repo, number) {
  const data = await graphql(ctx, STACK_QUERY, { owner, repo, number }, owner);
  const pr = data?.repository?.pullRequest;
  if (!pr || typeof pr !== "object" || !("stack" in pr)) throw Object.assign(new Error("stack field missing"), { name: "ShapeError" });
  return pr.stack !== null;
}

// GraphQL: the issues this pull request closes, every page. { issues, incomplete }.
export async function readClosingIssues(ctx, owner, repo, number) {
  const issues = [];
  let after = null;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    let data;
    try {
      data = await graphql(ctx, CLOSING_QUERY, { owner, repo, number, after }, owner);
      const conn = data?.repository?.pullRequest?.closingIssuesReferences;
      if (!conn || !Array.isArray(conn.nodes)) throw Object.assign(new Error("closing issues missing"), { name: "ShapeError" });
      for (const n of conn.nodes) {
        const nwo = /^([^/]+)\/([^/]+)$/.exec(n?.repository?.nameWithOwner || "");
        if (nwo && n.number > 0) issues.push({ owner: nwo[1], repo: nwo[2], number: n.number, title: String(n.title || "") });
      }
      if (!conn.pageInfo?.hasNextPage) return { issues, incomplete: null };
      after = conn.pageInfo.endCursor;
    } catch (e) {
      return { issues, incomplete: { cause: classifyFailure(e).cause, failure: classifyFailure(e) } };
    }
  }
  return { issues, incomplete: { cause: "pages" } };
}

// --- the handler ---------------------------------------------------------------------------------------------

// payload: { owner, repo, number, stack: "badge" | "none" | "unknown", closing: [{ owner, repo, number, title }] | null }
//   stack   — what the page shows of GitHub's native stack badge (null/"unknown" when the header was not found);
//   closing — the issues the Development field lists ([] = the field was read and lists none; null = not readable).
// Answers { closed: true } for a pull request that is not open any more, { first: failure } when the first read of
// the pull request failed (the page decides whether a card is owed), or { pr, rows, notChecked }.
export async function handleMessage(payload, _sender, { timeoutMs = TIMEOUT_MS } = {}) {
  const { owner, repo, number } = payload || {};
  if (!NAME.test(owner || "") || !NAME.test(repo || "") || !Number.isInteger(number) || number <= 0) return { first: { cause: "error", retryAt: null, limit: null, status: null } };
  const ctx = { owner, repo, number, timeoutMs, limited: null };
  const read = makeReader(ctx);
  const hasToken = !!(await resolveTokenRecord(owner))?.token;
  const self = `${owner}/${repo}#${number}`.toLowerCase();

  // Read 1: the pull request itself (raw description, base branch, default branch, state).
  let pr;
  try {
    pr = (await read(`/repos/${owner}/${repo}/pulls/${number}`, owner)).data;
  } catch (e) {
    return { first: classifyFailure(e), hasToken };
  }
  if (pr?.state && pr.state !== "open") return { closed: true, hasToken };
  const base = pr?.base?.ref || null;
  const defaultBranch = pr?.base?.repo?.default_branch || null;

  const refRows = []; // signal (b)
  const baseRows = []; // signal (a)
  const closingRows = []; // signal (c)
  const checks = [];

  // Signal (b): the references, read once each by what was typed.
  const refs = parseReferences(pr?.body, owner, repo, number);
  const answers = await mapWithLimit(refs, READ_CONCURRENCY, (ref) => readReference(ctx, read, ref, hasToken));
  for (const a of answers) {
    if (a.row) refRows.push(a.row);
    if (a.check) checks.push(a.check);
  }

  // Signal (a): the base branch, unless GitHub's own stack badge is on the page or the base is the default branch.
  if (base && base !== defaultBranch && payload.stack !== "badge") {
    const found = await readBaseCandidates(ctx, read, owner, repo, number, base);
    if (found.incomplete) checks.push(notChecked("base", found.incomplete.failure || found.incomplete, { branch: base }));
    if (found.pulls.length && payload.stack === "none") {
      for (const p of found.pulls) baseRows.push(buildRow({ ...p, repository_url: `https://api.github.com/repos/${owner}/${repo}` }, ctx, { type: "base", branch: base }));
    } else if (found.pulls.length) {
      // The page did not show whether this is a native stack: with a token GraphQL decides, otherwise the
      // candidates are reported as not checked, never as dependencies and never as nothing.
      let isStack = null;
      let failure = null;
      if (!hasToken) failure = { cause: "token" };
      else {
        try {
          isStack = await readStack(ctx, owner, repo, number);
        } catch (e) {
          failure = classifyFailure(e);
        }
      }
      if (isStack === false) {
        for (const p of found.pulls) baseRows.push(buildRow({ ...p, repository_url: `https://api.github.com/repos/${owner}/${repo}` }, ctx, { type: "base", branch: base }));
      } else if (failure) {
        for (const p of found.pulls) checks.push(notChecked("stack", failure, { branch: base, number: p.number, owner, repo }));
      }
    }
  }

  // Signal (c): the blockers of the issues this pull request closes.
  let closing = Array.isArray(payload.closing) ? payload.closing.filter((c) => NAME.test(c?.owner || "") && NAME.test(c?.repo || "") && c.number > 0) : null;
  if (closing === null) {
    if (!hasToken) checks.push(notChecked("closing", "access", { soft: true }));
    else {
      const r = await readClosingIssues(ctx, owner, repo, number);
      closing = r.issues;
      if (r.incomplete) checks.push(notChecked("closing", r.incomplete.failure || r.incomplete, { soft: true }));
    }
  }
  const seenClosing = new Set();
  for (const c of closing || []) {
    const k = `${c.owner}/${c.repo}#${c.number}`.toLowerCase();
    if (seenClosing.has(k)) continue;
    seenClosing.add(k);
    const r = await readBlockers(ctx, read, c);
    for (const item of r.items) closingRows.push(buildRow(item, { owner, repo }, { type: "closing", number: c.number, title: c.title }));
    if (r.incomplete) checks.push(notChecked("closing", r.incomplete.failure || r.incomplete, { soft: true, number: c.number }));
  }

  const rows = mergeByKey([...refRows, ...baseRows, ...closingRows]).filter((r) => r.key !== self);
  // hasToken: whether a saved token applies to THIS owner (the router's own flag says only that some token exists).
  return { pr: { base, defaultBranch }, rows, notChecked: checks, hasToken };
}

// One typed reference -> { row } | { check }. Not found needs a 404/410 on the typed address in a repository the
// access can read; anything else that cannot be read is a not-checked entry with its cause.
async function readReference(ctx, read, ref, hasToken) {
  const typed = `${ref.owner}/${ref.repo}#${ref.number}`;
  try {
    const { data } = await read(`/repos/${ref.owner}/${ref.repo}/issues/${ref.number}`, ref.owner);
    return { row: buildRow(data, ctx, { type: ref.source }) };
  } catch (e) {
    const f = classifyFailure(e);
    if (f.cause !== "missing") return { check: notChecked("ref", f, { ref: refLabel(ref, ctx), typed, hasToken, owner: ref.owner, source: ref.source }) };
    // 404 / 410: not found in a readable repository, or a repository the access cannot read?
    const sameRepo = `${ref.owner}/${ref.repo}`.toLowerCase() === `${ctx.owner}/${ctx.repo}`.toLowerCase();
    if (sameRepo) return { row: notFoundRow(ref, ctx) };
    try {
      await read(`/repos/${ref.owner}/${ref.repo}`, ref.owner);
      return { row: notFoundRow(ref, ctx) };
    } catch (e2) {
      const f2 = classifyFailure(e2);
      return { check: notChecked("ref", f2.cause === "missing" ? "access" : f2, { ref: refLabel(ref, ctx), typed, hasToken, owner: ref.owner, source: ref.source }) };
    }
  }
}

const refLabel = (ref, ctx) => (`${ref.owner}/${ref.repo}`.toLowerCase() === `${ctx.owner}/${ctx.repo}`.toLowerCase() ? `#${ref.number}` : `${ref.owner}/${ref.repo}#${ref.number}`);

function notFoundRow(ref, ctx) {
  const same = `${ref.owner}/${ref.repo}`.toLowerCase() === `${ctx.owner}/${ctx.repo}`.toLowerCase();
  return {
    key: `${ref.owner}/${ref.repo}#${ref.number}`.toLowerCase(),
    owner: ref.owner,
    repo: ref.repo,
    number: ref.number,
    same,
    title: "",
    url: `https://github.com/${ref.owner}/${ref.repo}/issues/${ref.number}`,
    kind: "missing",
    state: "missing",
    reason: null,
    group: "check",
    notFound: true,
    source: { type: ref.source },
  };
}

// Signal (a): the open pull requests of this repository whose head is the base branch, every page.
async function readBaseCandidates(ctx, read, owner, repo, number, base) {
  const first = `/repos/${owner}/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${base}`)}&per_page=${PER_PAGE}`;
  const r = await readAllPages(async (path) => {
    const res = await read(path || first, owner);
    return { items: res.data, link: res.link };
  });
  const own = `${owner}/${repo}`.toLowerCase();
  const pulls = r.items.filter((p) => p?.number !== number && p?.head?.ref === base && String(p?.head?.repo?.full_name || "").toLowerCase() === own);
  return { pulls, incomplete: r.incomplete };
}

// Signal (c): the "blocked by" issues of one closed issue, every page.
async function readBlockers(ctx, read, c) {
  const first = `/repos/${c.owner}/${c.repo}/issues/${c.number}/dependencies/blocked_by?per_page=${PER_PAGE}`;
  const r = await readAllPages(async (path) => {
    const res = await read(path || first, c.owner);
    return { items: res.data, link: res.link };
  });
  return { items: r.items, incomplete: r.incomplete };
}
