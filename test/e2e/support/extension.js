// test/e2e/support/extension.js — Playwright fixtures and helpers for
// driving the real extension, loaded unpacked, against saved HTML
// fixtures of the GitHub pages each feature targets.
//
// How it stays deterministic and network-free:
//  - The extension is loaded from the repo root exactly as "Load
//    unpacked" would (manifest.json and the paths it references).
//  - Every request to github.com is fulfilled with a local fixture;
//    every request to api.github.com is fulfilled with a canned JSON
//    response (see routeApi). Nothing leaves the machine, and no GitHub
//    token is involved.
//  - chrome.storage.local is seeded through the background service
//    worker, so feature toggles are in place before a page is loaded.
//
// Chromium only loads extensions in a persistent context, and only the
// full build (channel "chromium") does so under the new headless mode —
// the default bundled headless shell can't. Hence the manual launch here
// rather than Playwright's stock browser fixture.
import { test as base, expect } from "@playwright/test";
import { chromium } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "../../..");
export const FIXTURES_DIR = path.resolve(here, "../fixtures");

export const test = base.extend({
  // A fresh persistent context per test, with the extension loaded. The
  // empty userDataDir makes Playwright mint a throwaway profile each time,
  // so storage and injected DOM never leak between tests.
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      headless: true,
      // Playwright hides scrollbars by default; classic ones are what the
      // layout specs need to measure (fixtures opt in with ::-webkit-scrollbar).
      ignoreDefaultArgs: ["--hide-scrollbars"],
      args: [
        `--disable-extensions-except=${REPO_ROOT}`,
        `--load-extension=${REPO_ROOT}`,
      ],
    });
    await use(context);
    await context.close();
  },

  page: async ({ context }, use) => {
    const page = context.pages()[0] || (await context.newPage());
    await use(page);
  },
});

export { expect };

// The MV3 background service worker starts on launch to register its
// top-level listeners; wait for Playwright to see it so we can drive
// chrome.storage through it.
export async function backgroundWorker(context) {
  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent("serviceworker", { timeout: 15000 });
  return worker;
}

// Seed chrome.storage.local before navigating, so feature toggles (and
// anything else a content script reads on load) are already in place.
export async function seedStorage(context, data) {
  const worker = await backgroundWorker(context);
  await worker.evaluate((d) => chrome.storage.local.set(d), data);
}

// Serve one saved fixture as the document for every github.com
// navigation. Sub-resource requests to github.com are aborted rather
// than hitting the network — fixtures are self-contained, and the
// extension's own pages load from chrome-extension:// URLs, not from
// here. `transform` (html => html) lets a test serve a variant of the
// fixture, e.g. with an anchor left out to be added back later.
export async function routeGithub(context, fixtureFile, { transform } = {}) {
  let html = fs.readFileSync(path.join(FIXTURES_DIR, fixtureFile), "utf8");
  if (transform) html = transform(html);
  await context.route("https://github.com/**", (route) => {
    if (route.request().resourceType() === "document") {
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
    }
    return route.abort();
  });
}

// Mock the extension's GitHub API boundary. `handlers` is an ordered list
// of { method?, match, json?, status? }; `match` is a RegExp tested
// against the pathname, or a (pathname, url) => boolean. The first match
// wins. Unmatched REST paths default to an empty array (safeDeps /
// safeFields degrade to "no data"), and GraphQL defaults to an issue with
// no project items (safeStatus → null) — the graceful-degradation shapes,
// so a handler is only needed for the data a test actually asserts on.
// `status` and `json` may each be a (url) => value function so a handler
// can vary its reply per call (e.g. succeed once, then fail); `status` is
// evaluated before `json`, so a counter kept in `status` is already
// current when `json` reads it. `json` also receives the Playwright request
// as its second argument, for handlers that depend on a POST body (GraphQL).
export async function routeApi(context, handlers = []) {
  await context.route("https://api.github.com/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const pathname = url.pathname;
    const method = request.method();

    for (const h of handlers) {
      if (h.method && h.method !== method) continue;
      const matched =
        typeof h.match === "function" ? h.match(pathname, url) : h.match.test(pathname);
      if (!matched) continue;
      if (h.wait) await h.wait(url, request); // a handler may hold its answer (a test releases it)
      const status = typeof h.status === "function" ? h.status(url) : h.status;
      const body = typeof h.json === "function" ? h.json(url, request) : h.json;
      const headers = typeof h.headers === "function" ? h.headers(url, request) : h.headers;
      return route.fulfill({
        status: status || 200,
        contentType: "application/json",
        ...(headers ? { headers } : {}),
        body: JSON.stringify(body ?? {}),
      });
    }

    if (pathname === "/graphql") {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: { repository: { issue: { projectItems: { nodes: [] } } } },
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
}

// Mock githubstatus.com at the extension's boundary. summary.json is answered from `json` (a value or a
// function of the call number) and logged in `log`, which stays the log of summary.json alone; incidents.json
// is answered from `incidents` (default: no incidents) and logged in `incidentsLog`; any other path of the site
// is a 404 logged in `otherLog`, so a test can assert what was (or was not) sent. `fail` / `incidentsFail`
// answer with a network error, `incidentsStatus` with another status, `incidentsBody` with a raw body.
export async function routeStatus(
  context,
  { json, status = 200, headers = {}, fail = false, log = [], delay = 0, incidents = { incidents: [] }, incidentsFail = false, incidentsStatus = 200, incidentsBody, incidentsLog = [], incidentsDelay = 0, otherLog = [] } = {},
) {
  await context.route("https://www.githubstatus.com/**", async (route) => {
    const request = route.request();
    const entry = { url: request.url(), headers: request.headers(), method: request.method() };
    const path = new URL(request.url()).pathname;
    const cors = { "access-control-allow-origin": "*" };
    if (path === "/api/v2/incidents.json") {
      incidentsLog.push(entry);
      const nth = incidentsLog.length;
      const wait = typeof incidentsDelay === "function" ? incidentsDelay(nth) : incidentsDelay;
      if (wait) await new Promise((r) => setTimeout(r, wait));
      const failNow = typeof incidentsFail === "function" ? incidentsFail(nth) : incidentsFail;
      if (failNow) return route.abort();
      const st = typeof incidentsStatus === "function" ? incidentsStatus(nth) : incidentsStatus;
      if (incidentsBody !== undefined) return route.fulfill({ status: st, contentType: "application/json", headers: cors, body: incidentsBody });
      const body = typeof incidents === "function" ? incidents(nth) : incidents;
      return route.fulfill({ status: st, contentType: "application/json", headers: cors, body: JSON.stringify(body ?? {}) });
    }
    if (path !== "/api/v2/summary.json") {
      otherLog.push(entry);
      return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
    }
    log.push(entry);
    const wait = typeof delay === "function" ? delay(log.length) : delay;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    if (fail) return route.abort();
    const body = typeof json === "function" ? json(log.length) : json;
    return route.fulfill({ status, contentType: "application/json", headers: { ...cors, ...headers }, body: JSON.stringify(body ?? {}) });
  });
  return log;
}

// An incidents.json answer built relative to now: each item is { ago (days, may be fractional), components
// (names), impact, id }. Newest first, like the real feed.
export function recentFeed(items = []) {
  const incidents = items
    .map((it, n) => {
      const at = new Date(Date.now() - (it.ago ?? 1) * 86_400_000).toISOString();
      return {
        id: it.id || "r" + n,
        name: it.name || "Incident " + n,
        status: it.open ? "investigating" : "resolved",
        impact: it.impact || "minor",
        created_at: at,
        updated_at: at,
        components: (it.components || []).map((name) => ({ id: name, name })),
      };
    })
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  return { page: { updated_at: new Date().toISOString() }, incidents };
}

// A githubstatus.com summary with the given overrides; operational by default.
export function statusFeed(over = {}) {
  const comp = (name, status = "operational") => ({ id: name, name, status });
  return {
    page: { updated_at: "2026-10-20T06:41:00Z" },
    status: { indicator: "none", description: "All Systems Operational" },
    components: ["Git Operations", "API Requests", "Issues", "Pull Requests", "Actions", "Webhooks", "Pages", "Copilot"].map((n) => comp(n)),
    incidents: [],
    scheduled_maintenances: [],
    ...over,
  };
}

export function statusIncident(over = {}) {
  return {
    id: "inc1",
    name: "Incident with Actions",
    status: "investigating",
    impact: "minor",
    shortlink: "https://www.githubstatus.com/incidents/inc1",
    updated_at: "2026-10-20T06:38:00Z",
    components: [{ name: "Actions" }],
    incident_updates: [{ body: "Some workflow runs may be delayed.", status: "investigating", updated_at: "2026-10-20T06:38:00Z" }],
    ...over,
  };
}
