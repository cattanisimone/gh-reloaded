// E2E: remembered list order on a repository's Pull requests and Issues lists. A remembered order is applied once per
// arrival (one replaced history entry, filters kept), a one-line strip says which order is showing, and the actions
// store, switch or clear it. Criteria of cattanisimone/gh-reloaded#151 are named in the test titles.
import { test, expect } from "./support/extension.js";
import { open, strip, qOf, read, PULLS, ISSUES } from "./support/sort-order.js";

const UPDATED = { pulls: { repos: { "acme/web": "updated-desc" } }, issues: { repos: { "acme/web": "updated-desc" } } };

test("1: applies the repository order on /pulls, replacing the entry, with the Applied strip", async ({ context, page }) => {
  const { requests } = await open(context, page, PULLS, { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  expect(qOf(page)).toBe("is:pr state:open sort:updated-desc");
  expect(new URL(page.url()).pathname).toBe("/acme/web/pulls");
  await expect(strip(page).locator(".ghso-text")).toHaveText("Your order for pull requests in web is applied: Last updated, newest first.");
  await expect(strip(page).locator(".ghso-actions button")).toHaveText(["Change order ▾", "Reset to Newest"]);
  expect(requests.length).toBe(2); // the arrival and the one navigation of ours
  await page.goBack();
  expect(page.url()).not.toContain("github.com/acme/web/pulls"); // one history entry: Back leaves the list
});

test("2: the same on /issues", async ({ context, page }) => {
  await open(context, page, ISSUES, { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  expect(qOf(page)).toBe("is:issue state:open sort:updated-desc");
  await expect(strip(page).locator(".ghso-text")).toHaveText("Your order for issues in web is applied: Last updated, newest first.");
});

test("3: a filter in q is kept byte for byte", async ({ context, page }) => {
  await open(context, page, `${PULLS}?q=is%3Apr+is%3Aopen+author%3Aalice&x=1%2B2`, { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  expect(new URL(page.url()).search).toBe("?q=is%3Apr+is%3Aopen+author%3Aalice+sort%3Aupdated-desc&x=1%2B2");
});

test("3: an alias route /pulls/<login> ends on the list with GitHub's own expansion", async ({ context, page }) => {
  await open(context, page, `${PULLS}/alice`, { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/acme/web/pulls");
  expect(qOf(page)).toBe("is:pr state:open author:alice sort:updated-desc");
  for (const [alias, qualifier] of [["assigned/bob", "assignee:bob"], ["mentioned/bob", "mentions:bob"], ["review-requested/bob", "review-requested:bob"]]) {
    await context.unrouteAll();
    await open(context, page, `${PULLS}/${alias}`, { stored: UPDATED });
    await expect(strip(page)).toBeVisible();
    expect(qOf(page), alias).toBe(`is:pr state:open ${qualifier} sort:updated-desc`);
  }
});

test("5: the global order fills a repository with no entry, and the scope says so; its own entry wins", async ({ context, page }) => {
  const stored = { pulls: { global: "comments-desc", repos: { "acme/own": "created-asc" } } };
  await open(context, page, "https://github.com/acme/web/pulls", { stored });
  await expect(strip(page)).toBeVisible();
  expect(qOf(page)).toBe("is:pr state:open sort:comments-desc");
  await expect(strip(page).locator(".ghso-text")).toHaveText("Your order for pull requests in all repositories is applied: Most comments first.");
  const p2 = await context.newPage();
  await p2.goto("https://github.com/acme/own/pulls");
  await expect(p2.locator("#ghso-strip")).toBeVisible();
  expect(new URL(p2.url()).searchParams.get("q")).toBe("is:pr state:open sort:created-asc");
});

test("6: Remember after a native pick stores it and the next arrival applies it", async ({ context, page }) => {
  await open(context, page, PULLS);
  await page.waitForTimeout(400);
  await expect(strip(page)).toHaveCount(0); // first use: nothing stored, no strip
  await page.evaluate(() => window.__nativeSort("sort:updated-desc"));
  await expect(strip(page)).toBeVisible();
  await expect(strip(page).locator(".ghso-text")).toHaveText("Sorted by Last updated, newest first for this visit.");
  await strip(page).getByRole("button", { name: "Remember for pull requests in web" }).click();
  await expect.poll(() => read(context)).toMatchObject({ pulls: { repos: { "acme/web": "updated-desc" } } });
  await expect(strip(page).locator(".ghso-text")).toHaveText("Your order for pull requests in web is applied: Last updated, newest first.");
  const p2 = await context.newPage();
  await p2.goto(PULLS);
  await expect(p2.locator("#ghso-strip")).toBeVisible();
  expect(new URL(p2.url()).searchParams.get("q")).toBe("is:pr state:open sort:updated-desc");
});

test("7: Reset to Newest without a global order removes the entry and shows Cleared; the next arrival shows no strip", async ({ context, page }) => {
  await open(context, page, PULLS, { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  await strip(page).getByRole("button", { name: "Reset to Newest" }).click();
  await expect.poll(() => qOf(page)).toBe("is:pr state:open");
  await expect(strip(page)).toBeVisible();
  await expect(strip(page).locator(".ghso-text")).toHaveText("Back to GitHub's default order (Newest) for pull requests in web.");
  await expect(strip(page).locator(".ghso-actions button")).toHaveText(["Remember an order ▾"]);
  expect((await read(context)).pulls.repos).toEqual({});
  const p2 = await context.newPage();
  await p2.goto(PULLS);
  await p2.waitForTimeout(500);
  await expect(p2.locator("#ghso-strip")).toHaveCount(0);
  expect(new URL(p2.url()).search).toBe("");
});

test("9: a URL whose q has any sort: is never changed (reactions, created-desc, duplicates)", async ({ context, page }) => {
  for (const q of ["is:pr sort:reactions-+1-desc", "is:pr sort:created-desc", "is:pr sort:updated-desc sort:created-asc"]) {
    const url = `${PULLS}?q=${encodeURIComponent(q).replace(/%20/g, "+")}`;
    const { requests } = await open(context, page, url, { stored: UPDATED });
    await page.waitForTimeout(500);
    expect(page.url(), q).toBe(url);
    expect(requests.length).toBe(1);
    await expect(strip(page)).toHaveCount(0);
    await context.unrouteAll();
  }
});

test("10: saved views, a pull request, an issue and the global dashboards are never touched", async ({ context, page }) => {
  for (const p of ["/acme/web/issues/views", "/acme/web/issues/views/3", "/acme/web/issues/12", "/acme/web/pull/12", "/acme/web/issues/new", "/orgs/acme/pulls"]) {
    const { requests } = await open(context, page, `https://github.com${p}`, { stored: UPDATED, list: "issues" });
    await page.waitForTimeout(400);
    expect(new URL(page.url()).pathname + new URL(page.url()).search, p).toBe(p);
    expect(requests.length, p).toBe(1);
    await expect(strip(page), p).toHaveCount(0);
    await context.unrouteAll();
  }
});

test("11: page=2 or higher is never changed; the strip says Not applied and Use <E> drops the page", async ({ context, page }) => {
  const { requests } = await open(context, page, `${PULLS}?page=2`, { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  expect(page.url()).toBe(`${PULLS}?page=2`);
  expect(requests.length).toBe(1);
  await expect(strip(page).locator(".ghso-text")).toHaveText("Showing GitHub's default order (Newest). Your order for pull requests in web is Last updated, newest first.");
  await strip(page).getByRole("button", { name: "Use Last updated" }).click();
  await expect.poll(() => new URL(page.url()).search).toBe("?q=is%3Apr+state%3Aopen+sort%3Aupdated-desc");
});

test("14: no link on the page is modified", async ({ context, page }) => {
  await open(context, page, PULLS);
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => [...document.querySelectorAll("a")].map((a) => a.getAttribute("href")));
  await page.evaluate(() => window.__nativeSort("sort:created-asc"));
  await expect(strip(page)).toBeVisible();
  const after = await page.evaluate(() => [...document.querySelectorAll("a")].map((a) => a.getAttribute("href")));
  expect(after).toEqual(before);
});

test("15: no request leaves the page for api.github.com and nothing is written to GitHub", async ({ context, page }) => {
  const { apiCalls, requests } = await open(context, page, PULLS, { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  await strip(page).getByRole("button", { name: "Change order" }).click();
  await page.keyboard.press("Escape");
  expect(apiCalls).toEqual([]);
  const posts = [];
  page.on("request", (r) => r.method() !== "GET" && posts.push(r.url()));
  await page.waitForTimeout(300);
  expect(posts).toEqual([]);
  expect(requests.length).toBe(2);
});

test("16: with no element of role search, nothing is added and nothing navigates", async ({ context, page }) => {
  const { requests } = await open(context, page, PULLS, { stored: UPDATED, variant: { tweak: (h) => h.replace('role="search" aria-label="Pull requests"', 'aria-label="Pull requests"') } });
  await page.waitForTimeout(600);
  expect(page.url()).toBe(PULLS);
  expect(requests.length).toBe(1);
  await expect(strip(page)).toHaveCount(0);
});

test("16: with no list labelled by its heading, nothing is added and nothing navigates", async ({ context, page }) => {
  const { requests } = await open(context, page, PULLS, { stored: UPDATED, variant: { tweak: (h) => h.replace(/aria-labelledby="[^"]*"/, "").replace(/<h2 id="_R_pl5m5_-list-view-container-title"[^>]*>[^<]*<\/h2>/, "") } });
  await page.waitForTimeout(600);
  expect(page.url()).toBe(PULLS);
  expect(requests.length).toBe(1);
  await expect(strip(page)).toHaveCount(0);
});

test("17: Reset with a global order stores Newest for the repository: Default kept, no navigation, other repositories still get it", async ({ context, page }) => {
  const stored = { pulls: { global: "comments-desc", repos: {} } };
  await open(context, page, PULLS, { stored });
  await expect(strip(page)).toBeVisible();
  expect(qOf(page)).toBe("is:pr state:open sort:comments-desc");
  await strip(page).getByRole("button", { name: "Reset to Newest" }).click();
  await expect.poll(() => qOf(page)).toBe("is:pr state:open");
  await expect(strip(page).locator(".ghso-text")).toHaveText("Back to GitHub's default order (Newest) for pull requests in web. Your order for all repositories (Most comments first) no longer applies here.");
  expect((await read(context)).pulls.repos).toEqual({ "acme/web": "newest" });
  const p2 = await context.newPage();
  const requests = [];
  p2.on("request", (r) => r.isNavigationRequest() && requests.push(r.url()));
  await p2.goto(PULLS);
  await expect(p2.locator("#ghso-strip")).toBeVisible();
  expect(requests.length).toBe(1);
  await expect(p2.locator("#ghso-strip .ghso-text")).toHaveText("GitHub's default order (Newest) is kept for pull requests in web.");
  const p3 = await context.newPage();
  await p3.goto("https://github.com/acme/other/pulls");
  await expect(p3.locator("#ghso-strip")).toBeVisible();
  expect(new URL(p3.url()).searchParams.get("q")).toBe("is:pr state:open sort:comments-desc");
});

test("18: a native pick of Newest shows Not applied and Use <E> navigates once to the order", async ({ context, page }) => {
  const { requests } = await open(context, page, PULLS, { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  const n = requests.length;
  await page.evaluate(() => window.__nativeSort(null));
  await expect(strip(page).locator(".ghso-text")).toContainText("Showing GitHub's default order (Newest).");
  expect(requests.length).toBe(n); // 12: a native pick never navigates by the extension
  await page.waitForTimeout(400);
  expect(requests.length).toBe(n);
  await strip(page).getByRole("button", { name: "Use Last updated" }).click();
  await expect.poll(() => qOf(page)).toBe("is:pr state:open sort:updated-desc");
  expect(requests.length).toBe(n + 1);
});

test("19: a native pick of another order shows Differs with the short labels and no mention of a link", async ({ context, page }) => {
  await open(context, page, PULLS, { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  await page.evaluate(() => window.__nativeSort(null));
  await page.evaluate(() => window.__nativeSort("sort:created-asc"));
  await expect(strip(page).locator(".ghso-text")).toContainText("Showing Oldest first.");
  await expect(strip(page).locator(".ghso-text")).toHaveText("Showing Oldest first. Your order for pull requests in web is Last updated, newest first.");
  await expect(strip(page).locator(".ghso-actions button")).toHaveText(["Make Oldest my order", "Use Last updated"]);
  await strip(page).getByRole("button", { name: "Make Oldest my order" }).click();
  await expect.poll(() => read(context)).toMatchObject({ pulls: { repos: { "acme/web": "created-asc" } } });
  await expect(strip(page).locator(".ghso-text")).toHaveText("Your order for pull requests in web is applied: Oldest first.");
});

test("20: an explicit sort: with nothing stored shows Offer, with the same order stored shows Applied", async ({ context, page }) => {
  const url = `${PULLS}?q=is%3Apr+is%3Aopen+sort%3Acreated-asc`;
  await open(context, page, url);
  await expect(strip(page)).toBeVisible();
  await expect(strip(page).locator(".ghso-text")).toHaveText("Sorted by Oldest first for this visit.");
  await context.unrouteAll();
  await open(context, page, url, { stored: { pulls: { repos: { "acme/web": "created-asc" } } } });
  await expect(strip(page).locator(".ghso-text")).toContainText("is applied");
  expect(page.url()).toBe(url);
});

test("21: the repository key ignores letter case, and an empty ?q= is no q", async ({ context, page }) => {
  await open(context, page, "https://github.com/Acme/WEB/pulls?q=", { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  expect(qOf(page)).toBe("is:pr state:open sort:updated-desc");
  expect(new URL(page.url()).pathname).toBe("/Acme/WEB/pulls");
});

test("13: the extension navigates at most once, also when GitHub normalises the URL", async ({ context, page }) => {
  // The fixture is served for every URL, but GitHub (here: the page) drops the sort: token again.
  const { requests } = await open(context, page, PULLS, {
    stored: UPDATED,
    variant: { tweak: (h) => h.replace("<script>", '<script>if (location.search.includes("sort")) history.replaceState(null, "", location.pathname);') },
  });
  await expect(strip(page)).toBeVisible();
  await page.waitForTimeout(1200);
  expect(requests.length).toBe(2);
  await expect(strip(page).locator(".ghso-text")).toContainText("is applied");
});

test("an empty Issues result (the list loses its label, the heading stays) is still the list: the order applies and the strip shows", async ({ context, page }) => {
  const tweak = (h) => h.replace(/aria-labelledby="[^"]*"/, "");
  await open(context, page, `${ISSUES}?q=is%3Aissue+label%3Afoo`, { stored: UPDATED, variant: { tweak } });
  await expect(strip(page)).toBeVisible();
  expect(qOf(page)).toBe("is:issue label:foo sort:updated-desc");
});
