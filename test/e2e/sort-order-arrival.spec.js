// E2E: what counts as an arrival for "Remembered list order": a full load, or a client-side navigation to a list from
// another path (repository tab, another repository, Back and Forward, a page restored from the back/forward cache).
// A change of q on the same list is never one. GitHub's own navigations are simulated by the fixture's pushState helpers.
import { test, expect } from "./support/extension.js";
import { open, strip, qOf, read, PULLS, BASE } from "./support/sort-order.js";

const UPDATED = { pulls: { repos: { "acme/web": "updated-desc", "acme/other": "comments-desc" } } };

test("4: arriving from the Code tab by a client-side navigation applies the order once", async ({ context, page }) => {
  const { requests } = await open(context, page, BASE, { stored: UPDATED, list: "pulls" });
  await page.waitForTimeout(400);
  await expect(strip(page)).toHaveCount(0); // the repository root is not a list
  await page.evaluate(() => window.__go("/acme/web/pulls"));
  await expect(strip(page)).toBeVisible();
  expect(qOf(page)).toBe("is:pr state:open sort:updated-desc");
  await page.waitForTimeout(800);
  expect(requests.length).toBe(2); // the first load and the one navigation of ours
});

test("A to the list to A to the list applies again each time, and not when the q has a sort", async ({ context, page }) => {
  const { requests } = await open(context, page, BASE, { stored: UPDATED, list: "pulls" });
  await page.evaluate(() => window.__go("/acme/web/pulls"));
  await expect.poll(() => qOf(page)).toBe("is:pr state:open sort:updated-desc");
  await page.evaluate(() => window.__go("/acme/web"));
  await expect(strip(page)).toHaveCount(0);
  const n = requests.length;
  await page.evaluate(() => window.__go("/acme/web/pulls"));
  await expect.poll(() => qOf(page)).toBe("is:pr state:open sort:updated-desc");
  expect(requests.length).toBe(n + 1);
  await page.evaluate(() => window.__go("/acme/web"));
  await page.evaluate(() => window.__go("/acme/web/pulls?q=is%3Apr+sort%3Acreated-asc"));
  await expect(strip(page)).toBeVisible();
  await page.waitForTimeout(500);
  expect(qOf(page)).toBe("is:pr sort:created-asc");
  expect(requests.length).toBe(n + 1);
});

test("another repository is another arrival with its own order", async ({ context, page }) => {
  await open(context, page, PULLS, { stored: UPDATED });
  await expect.poll(() => qOf(page)).toBe("is:pr state:open sort:updated-desc");
  await page.evaluate(() => window.__go("/acme/other/pulls"));
  await expect.poll(() => qOf(page)).toBe("is:pr state:open sort:comments-desc");
  await expect(strip(page).locator(".ghso-text")).toContainText("pull requests in all repositories".replace("all repositories", "other"));
});

test("Back and Forward: the replaced entry keeps its order, no second navigation", async ({ context, page }) => {
  const { requests } = await open(context, page, BASE, { stored: UPDATED, list: "pulls" });
  await page.evaluate(() => window.__go("/acme/web/pulls"));
  await expect.poll(() => qOf(page)).toBe("is:pr state:open sort:updated-desc");
  const n = requests.length;
  await page.goBack();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/acme/web");
  await expect(strip(page)).toHaveCount(0);
  await page.goForward();
  await expect(strip(page)).toBeVisible();
  expect(qOf(page)).toBe("is:pr state:open sort:updated-desc");
  await page.waitForTimeout(600);
  // Back and Forward cross the load that location.replace made: two loads by the browser, none by the extension.
  expect(requests.length).toBe(n + 2);
  expect(requests[requests.length - 1]).toContain("sort%3Aupdated-desc");
});

test("12: a change of q on the same list (search, native Sort, page) never navigates", async ({ context, page }) => {
  const { requests } = await open(context, page, PULLS, { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  const n = requests.length;
  for (const step of [
    () => window.__nativeSort(null),
    () => window.__nativeSort("sort:created-asc"),
    () => history.pushState(null, "", "/acme/web/pulls?q=is%3Apr+is%3Aclosed"),
    () => history.pushState(null, "", "/acme/web/pulls?q=is%3Apr+is%3Aopen&page=2"),
  ]) {
    await page.evaluate(step);
    await page.waitForTimeout(450);
  }
  expect(requests.length).toBe(n);
  expect(page.url()).toContain("page=2");
});

test("a page restored from the back/forward cache is a new arrival", async ({ context, page }) => {
  const { requests } = await open(context, page, `${PULLS}?page=2`, { stored: UPDATED });
  await expect(strip(page)).toBeVisible();
  await page.evaluate(() => history.pushState(null, "", "/acme/web/pulls"));
  await page.waitForTimeout(500);
  expect(requests.length).toBe(1); // same path: not an arrival
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect.poll(() => qOf(page)).toBe("is:pr state:open sort:updated-desc");
});

// The landmark loses its role until the test releases it, so the late anchor does not depend on the host's speed.
const LATE = (h) =>
  h.replace('role="search" aria-label="Pull requests"', 'data-late aria-label="Pull requests"')
    .replace("<script>", '<script>const lateTimer = setInterval(() => { if (window.__release) { document.querySelector("[data-late]").setAttribute("role", "search"); clearInterval(lateTimer); } }, 40);');

test("an anchor that comes late: the arrival stays pending, then applies once", async ({ context, page }) => {
  const { requests } = await open(context, page, PULLS, { stored: UPDATED, variant: { tweak: LATE } });
  await page.waitForTimeout(600);
  expect(requests.length).toBe(1);
  await page.evaluate(() => { window.__release = true; });
  await expect.poll(() => qOf(page), { timeout: 15000 }).toBe("is:pr state:open sort:updated-desc");
  expect(requests.length).toBe(2);
});

test("the strip changes with the list: Pull requests to Issues removes the old strip", async ({ context, page }) => {
  await open(context, page, PULLS, { stored: { ...UPDATED, issues: { repos: { "acme/web": "created-asc" } } } });
  await expect(strip(page)).toBeVisible();
  await page.evaluate(() => window.__go("/acme/web"));
  await expect(strip(page)).toHaveCount(0);
  expect(await read(context)).toBeTruthy();
});

test("a change of q while the arrival still waits for its anchors ends the arrival: no navigation after the user's search", async ({ context, page }) => {
  const { requests } = await open(context, page, PULLS, { stored: UPDATED, variant: { tweak: LATE } });
  await page.waitForTimeout(600);
  await page.evaluate(() => history.pushState(null, "", "/acme/web/pulls?q=is%3Apr+label%3Abar"));
  await page.waitForTimeout(500);
  await page.evaluate(() => { window.__release = true; });
  await expect(strip(page)).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(800);
  expect(page.url()).toBe(`${PULLS}?q=is%3Apr+label%3Abar`);
  expect(requests.length).toBe(1);
});
