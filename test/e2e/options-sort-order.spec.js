// E2E: the Remembered list order switch in Settings → Features, and what the switch does on a list page.
import { test, expect } from "./support/extension.js";
import { openOptions } from "./support/options.js";
import { open, strip, read, PULLS, orders } from "./support/sort-order.js";

const sw = (page) => page.locator("#feature-ghso");

test("the switch is on by default, with nothing stored, and has an accessible name and no Configure link", async ({ context, page }) => {
  const worker = await openOptions(context, page);
  await expect(sw(page)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#features").getByRole("switch", { name: "Remembered list order" })).toHaveCount(1);
  expect((await worker.evaluate(() => chrome.storage.local.get("ghsoEnabled"))).ghsoEnabled).toBeUndefined();
  await expect(page.locator("#features .row", { hasText: "Remembered list order" }).locator("a.cfg")).toHaveCount(0);
});

test("switching it off then on writes ghsoEnabled false, then true", async ({ context, page }) => {
  const worker = await openOptions(context, page);
  await sw(page).click();
  await expect(sw(page)).toHaveAttribute("aria-checked", "false");
  expect((await worker.evaluate(() => chrome.storage.local.get("ghsoEnabled"))).ghsoEnabled).toBe(false);
  await sw(page).click();
  await expect(sw(page)).toHaveAttribute("aria-checked", "true");
  expect((await worker.evaluate(() => chrome.storage.local.get("ghsoEnabled"))).ghsoEnabled).toBe(true);
});

test("disabled state: no strip, no navigation, and the stored orders are kept", async ({ context, page }) => {
  const stored = { pulls: { repos: { "acme/web": "updated-desc" } } };
  const { requests } = await open(context, page, PULLS, { stored, storage: { ghsoEnabled: false } });
  await page.waitForTimeout(700);
  expect(page.url()).toBe(PULLS);
  expect(requests.length).toBe(1);
  await expect(strip(page)).toHaveCount(0);
  expect(await read(context)).toEqual(orders(stored).ghsoOrders);
});

test("switching it off on an open list removes the strip, switching it on brings it back", async ({ context, page }) => {
  await open(context, page, PULLS, { stored: { pulls: { repos: { "acme/web": "updated-desc" } } } });
  await expect(strip(page)).toBeVisible();
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => chrome.storage.local.set({ ghsoEnabled: false }));
  await expect(strip(page)).toHaveCount(0);
  await worker.evaluate(() => chrome.storage.local.set({ ghsoEnabled: true }));
  await expect(strip(page)).toBeVisible();
});

test("switching it on while a list is open is not an arrival: no navigation, the strip says Not applied", async ({ context, page }) => {
  const stored = { pulls: { repos: { "acme/web": "updated-desc" } } };
  const { requests } = await open(context, page, PULLS, { stored, storage: { ghsoEnabled: false } });
  await page.waitForTimeout(500);
  await expect(strip(page)).toHaveCount(0);
  await context.serviceWorkers()[0].evaluate(() => chrome.storage.local.set({ ghsoEnabled: true }));
  await expect(strip(page)).toBeVisible();
  await expect(strip(page).locator(".ghso-text")).toContainText("Showing GitHub's default order (Newest).");
  expect(page.url()).toBe(PULLS);
  expect(requests.length).toBe(1);
});
