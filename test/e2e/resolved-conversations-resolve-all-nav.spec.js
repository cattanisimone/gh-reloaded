// E2E: Resolve all (N) on Files changed across in-page navigation (Turbo-style): A -> B -> A, back and
// forward, a Turbo snapshot clone with no listeners, a run that navigation or the switch stops.
import { test, expect } from "./support/extension.js";
import { FILES, ctl, setup, rall, rpanel, rwrap, pbtn, resolveClicks } from "./support/resolved-files.js";

test.setTimeout(180_000);

const summary = (page) => rpanel(page).locator('[data-part="summary"]');

test("one control for the page shown across tabs, back and forward; panels close with the page; a Turbo snapshot clone is rebuilt and works", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto(`${FILES}?open=3`);
  await expect(rall(page)).toHaveText("Resolve all (3)");
  // A confirmation is open when the page changes: it closes with the page and does not come back.
  await rall(page).click();
  await expect(rpanel(page)).toBeVisible();
  await page.evaluate(() => history.pushState({}, "", "/acme/web/pull/7/commits"));
  await expect(rwrap(page)).toHaveCount(0);
  await expect(rpanel(page)).toHaveCount(0);
  await page.evaluate(() => history.pushState({}, "", "/acme/web/pull/7/changes"));
  await expect(rwrap(page)).toHaveCount(1);
  await expect(rall(page)).toHaveText("Resolve all (3)");
  await expect(rpanel(page)).toHaveCount(0);
  await page.evaluate(() => history.pushState({}, "", "/acme/web/pull/7"));
  await expect(rwrap(page)).toHaveCount(0);
  await page.goBack();
  await expect(rwrap(page)).toHaveCount(1);
  await page.goForward();
  await expect(rwrap(page)).toHaveCount(0);
  await page.goBack();
  await expect(rwrap(page)).toHaveCount(1);
  await expect(ctl(page)).toHaveCount(1);
  // N is recomputed for what the page holds now: a thread resolved elsewhere meanwhile.
  await page.evaluate(() => history.pushState({}, "", "/acme/web/pull/7/commits"));
  await expect(rwrap(page)).toHaveCount(0);
  await page.evaluate(() => window.__resolveElsewhere(["t1"]));
  await page.evaluate(() => history.pushState({}, "", "/acme/web/pull/7/files"));
  await expect(rall(page)).toHaveText("Resolve all (2)");

  // What Turbo restores from its snapshot: the markup of the control, without its listeners.
  const main = await page.evaluate(() => document.querySelector("main").outerHTML);
  await page.evaluate((h) => {
    history.pushState({}, "", "/acme/web/pull/7");
    document.querySelector("main").outerHTML = h;
    document.dispatchEvent(new Event("turbo:render"));
    document.dispatchEvent(new Event("turbo:load"));
  }, main);
  await expect(rwrap(page)).toHaveCount(0);
  await page.evaluate((h) => {
    history.pushState({}, "", "/acme/web/pull/7/files");
    document.querySelector("main").outerHTML = h;
    document.dispatchEvent(new Event("turbo:render"));
    document.dispatchEvent(new Event("turbo:load"));
  }, main);
  await expect(rwrap(page)).toHaveCount(1);
  await expect(rall(page)).toHaveText("Resolve all (2)");
  await rall(page).click(); // the clone had no listeners: the rebuilt control works
  await expect(rpanel(page)).toBeVisible();
  await expect(rpanel(page).locator(".ghrra-title")).toHaveText("Resolve 2 conversations?");
});

test("a Turbo render or soft reload on the same path closes the panels and stops a run; the control is rebuilt and the focus is not taken", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto(`${FILES}?open=6&rdelay=400`);
  await expect(rall(page)).toHaveText("Resolve all (6)");
  await rall(page).click();
  await expect(rpanel(page)).toBeVisible();
  const swap = () =>
    page.evaluate(() => {
      document.querySelector("main").outerHTML = document.querySelector("main").outerHTML; // the snapshot, without listeners
      document.dispatchEvent(new Event("turbo:render"));
      document.dispatchEvent(new Event("turbo:load"));
    });
  await swap();
  await expect(rwrap(page)).toHaveCount(1);
  await page.waitForTimeout(500);
  await expect(rpanel(page)).toHaveCount(0); // not opened again
  await expect(rall(page)).not.toBeFocused(); // and no focus taken
  await rall(page).click(); // the rebuilt control works
  await pbtn(page, "confirm").click();
  await expect(rall(page)).toContainText("Resolving");
  await swap();
  await expect(rall(page)).not.toContainText("Resolving");
  const stopped = await resolveClicks(page);
  expect(Object.keys(stopped).length).toBeLessThan(6);
  await page.waitForTimeout(2000);
  expect(await resolveClicks(page)).toEqual(stopped); // not resumed on the new page
  await expect(rpanel(page)).toHaveCount(0);
});

test("navigation in the middle of a run stops it at the current thread: nothing more is pressed, no result on the new page, and the control returns on its own", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto(`${FILES}?open=6&rdelay=400`);
  await expect(rall(page)).toHaveText("Resolve all (6)");
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await expect(rall(page)).toContainText("Resolving");
  await page.evaluate(() => history.pushState({}, "", "/acme/web/pull/7/commits"));
  await expect(rwrap(page)).toHaveCount(0);
  const stopped = await resolveClicks(page);
  expect(Object.keys(stopped).length).toBeGreaterThanOrEqual(1);
  expect(Object.keys(stopped).length).toBeLessThan(6);
  await page.waitForTimeout(2500);
  expect(await resolveClicks(page)).toEqual(stopped); // never resumed, nothing more pressed
  await page.evaluate(() => history.pushState({}, "", "/acme/web/pull/7/files"));
  await expect(rwrap(page)).toHaveCount(1);
  await expect(rpanel(page)).toHaveCount(0); // no result is carried to the new page
  await expect(rall(page)).not.toContainText("Resolving");
  await page.waitForTimeout(1500);
  expect(await resolveClicks(page)).toEqual(stopped);
  // The threads already resolved stay resolved (the press in flight lands anyway): N counts what is still open.
  await expect(rall(page)).toHaveText(`Resolve all (${6 - Object.keys(stopped).length})`);
});

test("switching Resolved conversations off in the middle of a run removes the control and stops the run", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto(`${FILES}?open=6&rdelay=400`);
  await expect(rall(page)).toHaveText("Resolve all (6)");
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await expect(rall(page)).toContainText("Resolving");
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() => chrome.storage.local.set({ ghrcEnabled: false }));
  await expect(rwrap(page)).toHaveCount(0);
  await expect(ctl(page)).toHaveCount(0);
  const stopped = await resolveClicks(page);
  expect(Object.keys(stopped).length).toBeLessThan(6);
  await page.waitForTimeout(2500);
  expect(await resolveClicks(page)).toEqual(stopped);
  await expect(rpanel(page)).toHaveCount(0);
  await worker.evaluate(() => chrome.storage.local.set({ ghrcEnabled: true }));
  await expect(rwrap(page)).toHaveCount(1);
  await expect(rall(page)).not.toContainText("Resolving");
  await expect(summary(page)).toHaveCount(0);
});
