// E2E: Quick-create shortcuts in the Quick-create button panel: explicit save,
// and the unsaved-edits notice on Esc, a click outside, × and Back.
import { test, expect } from "./support/extension.js";
import { openOptions, openFeaturePanel, optionsButton } from "./support/options.js";

const SAVED = [{ label: "New bug", url: "https://github.com/acme/app/issues/new/choose", project: "", color: "#0969da", icon: "plus" }];
const stored = (worker) => worker.evaluate(() => chrome.storage.local.get("quickCreateShortcuts"));

async function start(context, page, shortcuts = SAVED) {
  const worker = await openOptions(context, page);
  if (shortcuts) await worker.evaluate((s) => chrome.storage.local.set({ quickCreateShortcuts: s }), shortcuts);
  await page.reload();
  await page.locator("#tokens[data-loaded]").waitFor({ state: "attached" });
  await openFeaturePanel(page, "quick-create");
  if (shortcuts) await expect(page.locator(".sc-label").first()).toBeVisible();
  return worker;
}
const edit = async (page) => { await page.locator(".sc-label").first().fill("Changed"); };
const notice = (page) => page.locator("#qc-notice");

test("add, save and reload a shortcut", async ({ context, page }) => {
  const worker = await start(context, page, null);
  await page.locator("#add-shortcut").click();
  await page.locator(".sc-label").fill("New bug");
  await page.locator(".sc-url").fill("https://github.com/acme/app/issues/new/choose");
  await page.locator(".sc-swatch").nth(1).click();
  await expect(page.locator("#qc-unsaved")).toBeVisible();
  await page.locator("#save-shortcuts").click();
  await expect(page.locator("#shortcuts-status")).toHaveText("Saved 1 shortcut.");
  await expect(page.locator("#qc-unsaved")).toBeHidden();
  expect((await stored(worker)).quickCreateShortcuts).toEqual(SAVED);
  await page.reload();
  await openFeaturePanel(page, "quick-create");
  await expect(page.locator(".sc-label")).toHaveValue("New bug");
  await expect(page.locator(".sc-swatch.is-selected")).toHaveAttribute("data-color", "#0969da");
});

test("a shortcut without an http(s) link is rejected and the panel keeps the edit", async ({ context, page }) => {
  await start(context, page, null);
  await page.locator("#add-shortcut").click();
  await page.locator(".sc-label").fill("Bad");
  await page.locator(".sc-url").fill("ftp://x");
  await page.locator("#save-shortcuts").click();
  await expect(page.locator("#shortcuts-status")).toContainText("needs a full http(s) URL");
  await expect(page.locator("#qc-unsaved")).toBeVisible();
});

test("with no unsaved edits Esc, a click outside and × close the panel at once", async ({ context, page }) => {
  await start(context, page);
  await page.keyboard.press("Escape");
  await expect(page.locator("#feature-panel")).toBeHidden();
  await expect(optionsButton(page, "quick-create")).toBeFocused();
  await openFeaturePanel(page, "quick-create");
  await page.mouse.click(120, 500);
  await expect(page.locator("#feature-panel")).toBeHidden();
  await openFeaturePanel(page, "quick-create");
  await page.locator("#fp-close").click();
  await expect(page.locator("#feature-panel")).toBeHidden();
  await expect(notice(page)).toBeHidden();
});

for (const way of ["Escape", "outside", "close button"]) {
  test(`${way} with an unsaved edit keeps the panel open with the edit and shows the notice, focused`, async ({ context, page }) => {
    await start(context, page);
    await edit(page);
    await expect(page.locator("#qc-unsaved")).toHaveText("Unsaved changes");
    if (way === "Escape") await page.keyboard.press("Escape");
    else if (way === "outside") await page.mouse.click(120, 500);
    else await page.locator("#fp-close").click();
    await expect(page.locator("#feature-panel")).toBeVisible();
    await expect(notice(page)).toBeVisible();
    await expect(page.locator("#qc-notice-text")).toHaveText("You have unsaved shortcut changes.");
    await expect(notice(page)).toBeFocused();
    await expect(page.locator(".sc-label")).toHaveValue("Changed");
    await expect(page.locator("#save-shortcuts")).toBeHidden();
  });
}

test("Save and close saves like Save shortcuts, closes, returns focus and survives a reload", async ({ context, page }) => {
  const worker = await start(context, page);
  await edit(page);
  await page.keyboard.press("Escape");
  await page.locator("#qc-save-close").click();
  await expect(page.locator("#feature-panel")).toBeHidden();
  await expect(optionsButton(page, "quick-create")).toBeFocused();
  expect((await stored(worker)).quickCreateShortcuts[0].label).toBe("Changed");
  await page.reload();
  await openFeaturePanel(page, "quick-create");
  await expect(page.locator(".sc-label")).toHaveValue("Changed");
  await expect(notice(page)).toBeHidden();
});

test("Discard changes restores the last saved shortcuts, closes and returns focus", async ({ context, page }) => {
  const worker = await start(context, page);
  await edit(page);
  await page.locator("#fp-close").click();
  await page.locator("#qc-discard").click();
  await expect(page.locator("#feature-panel")).toBeHidden();
  await expect(optionsButton(page, "quick-create")).toBeFocused();
  expect((await stored(worker)).quickCreateShortcuts).toEqual(SAVED);
  await openFeaturePanel(page, "quick-create");
  await expect(page.locator(".sc-label")).toHaveValue("New bug");
  await expect(page.locator("#qc-unsaved")).toBeHidden();
  await expect(notice(page)).toBeHidden();
});

test("a second Esc while the notice is shown dismisses it and keeps the panel open with the edit", async ({ context, page }) => {
  await start(context, page);
  await edit(page);
  await page.keyboard.press("Escape");
  await expect(notice(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(notice(page)).toBeHidden();
  await expect(page.locator("#feature-panel")).toBeVisible();
  await expect(page.locator(".sc-label")).toHaveValue("Changed");
  await expect(page.locator("#save-shortcuts")).toBeVisible();
  await expect(page.locator("#qc-unsaved")).toBeVisible();
});

test("a failed save keeps the panel open with today's error message and the edit", async ({ context, page }) => {
  await start(context, page);
  await page.locator(".sc-url").first().fill("ftp://nope");
  await page.keyboard.press("Escape");
  await page.locator("#qc-save-close").click();
  await expect(page.locator("#feature-panel")).toBeVisible();
  await expect(page.locator("#shortcuts-status")).toContainText("needs a full http(s) URL");
  await expect(page.locator(".sc-url").first()).toHaveValue("ftp://nope");
  await expect(notice(page)).toBeHidden();
});

test("Back with unsaved edits keeps the page where it is and shows the same notice; Discard then goes back", async ({ context, page }) => {
  await openOptions(context, page);
  await page.locator('.nav a[href="#tokens-section"]').click();
  await page.locator('.nav a[href="#features"]').click();
  await openFeaturePanel(page, "quick-create");
  await page.locator("#add-shortcut").click();
  await page.locator(".sc-label").fill("Unsaved");
  await page.goBack();
  await expect(notice(page)).toBeVisible();
  await expect(page.locator("#feature-panel")).toBeVisible();
  await expect(page.locator(".panel-view:not([hidden])")).toHaveAttribute("id", "features");
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#features");
  await expect(page.locator(".sc-label")).toHaveValue("Unsaved");
  await page.locator("#qc-discard").click();
  await expect(page.locator("#feature-panel")).toBeHidden();
  await expect(page.locator(".panel-view:not([hidden])")).toHaveAttribute("id", "tokens-section");
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#tokens-section");
});

test("Back with unsaved edits, then Save and close: the edit is saved and the page goes back", async ({ context, page }) => {
  const worker = await openOptions(context, page);
  await page.locator('.nav a[href="#tokens-section"]').click();
  await page.locator('.nav a[href="#features"]').click();
  await openFeaturePanel(page, "quick-create");
  await page.locator("#add-shortcut").click();
  await page.locator(".sc-label").fill("Unsaved");
  await page.locator(".sc-url").last().fill("https://github.com/acme-demo/app/issues/new");
  await page.goBack();
  await expect(notice(page)).toBeVisible();
  await page.locator("#qc-save-close").click();
  await expect(page.locator("#feature-panel")).toBeHidden();
  await expect(page.locator(".panel-view:not([hidden])")).toHaveAttribute("id", "tokens-section");
  expect((await stored(worker)).quickCreateShortcuts.map((x) => x.label)).toContain("Unsaved");
});
