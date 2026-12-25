// test/e2e/support/pr-deps.js — shared helpers of the PR dependencies specs: the fixture with its slots filled, the
// api.github.com boundary with a request log, and canned answers. Fictional repository acme/web.
import fs from "node:fs";
import path from "node:path";
import { FIXTURES_DIR, routeGithub, seedStorage } from "./extension.js";

export const CARD = "[data-ghr-pr-dependencies]";
export const MERGE_BOX = ".branch-action";

// --- the page --------------------------------------------------------------------------------------------------

export function prHtml({
  number = 7, state = "Open", base = "main", head = "feat/refund", badge = null, dev = [], body = "", signedIn = false,
  overview = false, mergeName = "heading", dark = false, stateClass = "prc-StateLabel-StateLabel-x1y2z3", badgeClass = "stackBadge__a1b2c3", noDevelopment = false,
} = {}) {
  let html = fs.readFileSync(path.join(FIXTURES_DIR, "pr-conversation-open.html"), "utf8");
  const stackBadge = badge ? `<button type="button" class="${badgeClass}" aria-label="Navigate pull request stack, position ${badge} of 8">Stack ${badge}/8</button>` : "";
  const devHtml = dev.length ? dev.map((d) => `<a data-hovercard-type="issue" href="/${d.owner || "acme"}/${d.repo || "web"}/issues/${d.number}">${d.title || `Issue ${d.number}`}</a>`).join("") : "<div>None yet</div>";
  const slots = {
    STATE: state, STATE_LOWER: state.toLowerCase(), STATE_CLASS: stateClass, BASE: base, HEAD: head, BADGE: stackBadge, BODY: body.replace(/\n/g, "<br>"),
    // the merge box is named "Merge info" like the live page: by a visually hidden heading that is a SIBLING of the
    // bordered box ("heading", the default), or by an aria-label on the box ("label"); the Overview layout has neither
    // ("none"), so there is no anchor
    DEV: devHtml, MERGE_ATTR: !overview && mergeName === "label" ? ' aria-label="Merge info"' : "",
    MERGE_HEADING: !overview && mergeName === "heading" ? '<h2 class="sr-only">Merge info</h2>' : "", GUTTER: signedIn ? '<div class="gutter"><span></span></div>' : "", MERGE_CLASS: signedIn ? " signed-in" : "", NUMBER: String(number), COLOR: dark ? "dark" : "light",
  };
  if (noDevelopment) html = html.replace(/<div class="discussion-sidebar-item"><form class="js-issue-sidebar-form">[\s\S]*?<!--\{\{DEV\}\}--><\/div>/, "");
  for (const [k, v] of Object.entries(slots)) html = html.split(`<!--{{${k}}}-->`).join(v);
  return html;
}

// Serves the pull request page (every github.com document gets it) and seeds the storage.
export async function openPr(context, page, opts = {}) {
  const { url = "/acme/web/pull/7", storage = {}, ...html } = opts;
  await seedStorage(context, storage);
  await routeGithub(context, "pr-conversation-open.html", { transform: () => prHtml(html) });
  await page.goto(`https://github.com${url}`);
}

export const withToken = { githubTokens: [{ id: "t", name: "Default", token: "ghp_test", owner: "" }], defaultTokenId: "t" };

// --- the API boundary ------------------------------------------------------------------------------------------

// `answer(req)` gets { method, path (pathname + search), body } and returns { status?, json?, headers?, redirect?,
// wait? } or undefined (a 404). Every request is logged in `log`.
export async function routeDeps(context, answer) {
  const log = [];
  await context.route("https://api.github.com/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const entry = { method: request.method(), path: url.pathname + url.search, pathname: url.pathname, body: request.postData() || "", auth: request.headers().authorization || null };
    log.push(entry);
    const a = (await answer(entry)) || { status: 404, json: { message: "Not Found" } };
    if (a.wait) await a.wait;
    if (a.hang) return new Promise(() => {});
    return route.fulfill({ status: a.status || 200, contentType: "application/json", headers: a.headers || {}, body: JSON.stringify(a.json ?? {}) });
  });
  return log;
}

// An ordered list of [matcher, answer]: a string matches the pathname (or pathname + search) exactly, a RegExp is
// tested against pathname + search; an answer may be a function of the request. The first match wins.
export function table(entries) {
  return (req) => {
    for (const [m, v] of entries) {
      const hit = typeof m === "string" ? m === req.pathname || m === req.path : m.test(req.path);
      if (hit) return typeof v === "function" ? v(req) : v;
    }
    return undefined;
  };
}

export const pr = (over = {}) => ({ number: 7, state: "open", body: "", base: { ref: "main", repo: { default_branch: "main" } }, head: { ref: "feat/refund" }, ...over });
export const issue = (n, over = {}) => ({ number: n, title: `Item ${n}`, state: "open", repository_url: "https://api.github.com/repos/acme/web", html_url: `https://github.com/acme/web/issues/${n}`, ...over });
export const pull = (n, over = {}) => issue(n, { pull_request: { merged_at: null }, html_url: `https://github.com/acme/web/pull/${n}`, ...over });
export const RATE = { "x-ratelimit-remaining": "0", "x-ratelimit-limit": "60", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 1800) };

// The standard answers: pull request 7 with a description, and the targets by number (issues API).
export function standard({ body = "", prOver = {}, targets = {}, extra = [] } = {}) {
  return table([
    ...extra,
    ["/repos/acme/web/pulls/7", { json: pr({ body, ...prOver }) }],
    ...Object.entries(targets).map(([n, t]) => [`/repos/acme/web/issues/${n}`, { json: t }]),
  ]);
}

export const requests = (log) => log.filter((e) => e.method !== "OPTIONS");

// Waits for the card (the reads are asynchronous), returns its locator.
export async function cardOf(page, expect) {
  const card = page.locator(CARD);
  await expect(card).toHaveCount(1);
  return card;
}
