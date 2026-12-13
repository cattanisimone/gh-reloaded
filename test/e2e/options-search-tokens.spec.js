// E2E: the Issue search tokens switch in Settings → Features: experimental badge, off by default with nothing stored,
// no Configure link, and it persists.
import { test, expect } from "./support/extension.js";
import { openOptions } from "./support/options.js";

const sw = (page) => page.locator("#feature-ghst");

test("the switch is off by default with nothing stored, is experimental, named, and has no Configure link", async ({ context, page }) => {
  const worker = await openOptions(context, page);
  const row = page.locator("#features .row", { has: sw(page) });
  await expect(sw(page)).toHaveAttribute("aria-checked", "false");
  await expect(row.locator(".row-title")).toContainText("Issue search tokens");
  await expect(row.locator(".badge")).toHaveText("Experimental");
  await expect(page.locator("#features").getByRole("switch", { name: "Issue search tokens" })).toHaveCount(1);
  await expect(row.locator("a.cfg")).toHaveCount(0);
  expect((await worker.evaluate(() => chrome.storage.local.get("ghstEnabled"))).ghstEnabled).toBeUndefined();
});

test("switching it on then off writes ghstEnabled true, then false", async ({ context, page }) => {
  const worker = await openOptions(context, page);
  await sw(page).click();
  await expect(sw(page)).toHaveAttribute("aria-checked", "true");
  expect((await worker.evaluate(() => chrome.storage.local.get("ghstEnabled"))).ghstEnabled).toBe(true);
  await sw(page).click();
  await expect(sw(page)).toHaveAttribute("aria-checked", "false");
  expect((await worker.evaluate(() => chrome.storage.local.get("ghstEnabled"))).ghstEnabled).toBe(false);
});
