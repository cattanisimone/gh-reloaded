// E2E: the strip and its menu for keyboard and assistive technology: a named region, native buttons, the menu-button
// pattern (Enter, Space or Arrow opens, arrows move, Escape closes and returns focus), aria-checked, visible focus,
// contrast in light and dark, and the menu inside the window.
import { test, expect } from "./support/extension.js";
import { open, strip, qOf, read, PULLS } from "./support/sort-order.js";

const UPDATED = { pulls: { repos: { "acme/web": "updated-desc" } } };
const menu = (page) => page.getByRole("menu");
const changeBtn = (page) => strip(page).getByRole("button", { name: "Change order" });

async function ready(context, page, o = {}) {
  await open(context, page, o.url || PULLS, { stored: UPDATED, ...o });
  await expect(strip(page)).toBeVisible();
}

test("the strip is a region named List order, the Applied text is a status, every action is a native button, focus is not moved on arrival", async ({ context, page }) => {
  await ready(context, page);
  await expect(page.getByRole("region", { name: "List order" })).toBeVisible();
  await expect(strip(page).getByRole("status")).toHaveText("Your order for pull requests in web is applied: Last updated, newest first.");
  expect(await strip(page).locator(".ghso-actions").evaluate((el) => [...el.children].map((c) => c.tagName))).toEqual(["BUTTON", "BUTTON"]);
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await page.evaluate(() => window.__nativeSort(null));
  await expect(strip(page).locator(".ghso-text")).toContainText("Showing GitHub's default order");
  expect(await strip(page).locator(".ghso-text").getAttribute("role")).toBeNull(); // Not applied is plain text
});

test("Enter opens the menu on the checked item; arrows move; Escape closes and returns focus to the button", async ({ context, page }) => {
  await ready(context, page);
  await changeBtn(page).focus();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toBeVisible();
  await expect(changeBtn(page)).toHaveAttribute("aria-expanded", "true");
  await expect(changeBtn(page)).toHaveAttribute("aria-haspopup", "menu");
  await expect(menu(page)).toHaveAccessibleName("Order for pull requests in web");
  const focused = () => page.evaluate(() => document.activeElement.textContent);
  expect(await focused()).toBe("Last updated"); // the checked item of Sort by
  await page.keyboard.press("ArrowDown");
  expect(await focused()).toBe("Total comments");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  expect(await focused()).toBe("Created on");
  await page.keyboard.press("End");
  expect(await focused()).toBe("Reset to Newest");
  await page.keyboard.press("Home");
  expect(await focused()).toBe("Created on");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(changeBtn(page)).toHaveAttribute("aria-expanded", "false");
  await expect(changeBtn(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu(page)).toHaveCount(0);
});

test("the checked items follow the order showing: aria-checked on one Sort by and one Order item", async ({ context, page }) => {
  await ready(context, page);
  await changeBtn(page).click();
  const checked = () => menu(page).locator('[aria-checked="true"]').allInnerTexts();
  expect(await checked()).toEqual(["Last updated", "Newest"]);
  await page.keyboard.press("Escape");
  // A native pick of another order (Differs has no menu button), then back to the stored one.
  await page.evaluate(() => { window.__nativeSort(null); window.__nativeSort("sort:comments-asc"); });
  await expect(strip(page).locator(".ghso-text")).toContainText("Showing Fewest comments first.");
  await page.evaluate(() => { window.__nativeSort(null); window.__nativeSort("sort:updated-desc"); });
  await expect(strip(page).locator(".ghso-text")).toContainText("is applied");
  await changeBtn(page).click();
  expect(await checked()).toEqual(["Last updated", "Newest"]);
});

test("a pick applies at once: one navigation, stored for the repository, without the page parameter", async ({ context, page }) => {
  await ready(context, page, { url: `${PULLS}?q=is%3Apr+is%3Aopen&page=1` });
  await expect.poll(() => qOf(page)).toBe("is:pr is:open sort:updated-desc");
  await changeBtn(page).click();
  await menu(page).getByRole("menuitemradio", { name: "Oldest" }).click();
  await expect.poll(() => qOf(page)).toBe("is:pr is:open sort:updated-asc");
  await expect.poll(() => read(context)).toMatchObject({ pulls: { repos: { "acme/web": "updated-asc" } } });
  await expect(strip(page).locator(".ghso-text")).toContainText("Last updated, oldest first");
});

test("picking Created on + Newest does what Reset to Newest does", async ({ context, page }) => {
  await ready(context, page);
  await changeBtn(page).click();
  await menu(page).getByRole("menuitemradio", { name: "Created on" }).click();
  await expect.poll(() => qOf(page)).toBe("is:pr state:open");
  await expect(strip(page).locator(".ghso-text")).toHaveText("Back to GitHub's default order (Newest) for pull requests in web.");
  expect((await read(context)).pulls.repos).toEqual({});
  await strip(page).getByRole("button", { name: "Remember an order" }).click();
  await expect(menu(page)).toBeVisible();
  await menu(page).getByRole("menuitem", { name: "Reset to Newest" }).focus();
});

test("Use for all repositories: a checkbox, disabled for Newest, writes the global order and keeps the menu open", async ({ context, page }) => {
  await ready(context, page);
  await changeBtn(page).click();
  const box = menu(page).getByRole("menuitemcheckbox", { name: "Use for all repositories" });
  await expect(box).toHaveAttribute("aria-checked", "false");
  await expect(menu(page)).toContainText("Only fills repositories that have no order of their own.");
  await box.click();
  await expect(box).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => read(context)).toMatchObject({ pulls: { global: "updated-desc", repos: { "acme/web": "updated-desc" } } });
  await expect(menu(page)).toBeVisible();
  await box.click();
  await expect(box).toHaveAttribute("aria-checked", "false");
  await expect.poll(async () => (await read(context)).pulls.global).toBeNull();
  // Disabled while the order showing is Newest.
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.__nativeSort(null));
  await strip(page).getByRole("button", { name: "Change order" }).click();
  await expect(menu(page).getByRole("menuitemcheckbox")).toHaveAttribute("aria-disabled", "true");
  await menu(page).getByRole("menuitemcheckbox").click({ force: true });
  expect((await read(context)).pulls.global).toBeNull();
});

test("an outside click closes the menu; the focus ring of a button is 2px", async ({ context, page }) => {
  await ready(context, page);
  await changeBtn(page).click();
  await expect(menu(page)).toBeVisible();
  await page.locator("h2").first().click();
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press("Tab");
  await changeBtn(page).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  const ring = await changeBtn(page).evaluate((el) => { const s = getComputedStyle(el); return { w: s.outlineWidth, style: s.outlineStyle, off: s.outlineOffset }; });
  expect(ring).toEqual({ w: "2px", style: "solid", off: "-2px" });
});

test("8: the menu stays inside the window: right edge on the button's right edge at 1280, under the button at 390", async ({ context, page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await ready(context, page, { variant: { signed: true } });
  await changeBtn(page).click();
  let r = await page.evaluate(() => { const m = document.querySelector(".ghso-menu").getBoundingClientRect(); const b = document.querySelector('[data-action="change"]').getBoundingClientRect(); return { mL: m.left, mR: m.right, bL: b.left, bR: b.right, bB: b.bottom, mT: m.top, vw: document.documentElement.clientWidth }; });
  expect(Math.abs(r.mR - r.bR)).toBeLessThanOrEqual(1);
  expect(r.mR).toBeLessThanOrEqual(r.vw - 8);
  expect(r.mT - r.bB).toBeGreaterThanOrEqual(2);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 800 });
  await changeBtn(page).click();
  r = await page.evaluate(() => { const m = document.querySelector(".ghso-menu").getBoundingClientRect(); const b = document.querySelector('[data-action="change"]').getBoundingClientRect(); return { mL: m.left, mR: m.right, bL: b.left, vw: document.documentElement.clientWidth }; });
  expect(Math.abs(r.mL - r.bL)).toBeLessThanOrEqual(1); // wrapped: the button is at the left and the menu starts under it
  expect(r.mL).toBeGreaterThanOrEqual(8);
  expect(r.mR).toBeLessThanOrEqual(r.vw - 8);
});

for (const dark of [false, true]) {
  test(`contrast of the text and the buttons is at least 4.5:1 in ${dark ? "dark" : "light"}`, async ({ context, page }) => {
    await ready(context, page, { variant: { dark } });
    const ratios = await page.evaluate(() => {
      const parse = (c) => c.match(/[\d.]+/g).map(Number);
      const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
      const st = document.getElementById("ghso-strip");
      const bg = parse(getComputedStyle(st).backgroundColor);
      const text = parse(getComputedStyle(st.querySelector(".ghso-text")).color);
      const strong = parse(getComputedStyle(st.querySelector("strong")).color);
      const link = parse(getComputedStyle(st.querySelector('[data-action="reset"]')).color);
      const def = st.querySelector('[data-action="change"]');
      return { text: ratio(text, bg), strong: ratio(strong, bg), link: ratio(link, bg), def: ratio(parse(getComputedStyle(def).color), parse(getComputedStyle(def).backgroundColor)) };
    });
    for (const [k, v] of Object.entries(ratios)) expect(v, k).toBeGreaterThanOrEqual(4.5);
  });
}

test("Enter on the order already showing stores nothing: no repository entry shadows the global order", async ({ context, page }) => {
  await open(context, page, PULLS, { stored: { pulls: { global: "updated-desc", repos: {} } } });
  await expect(strip(page)).toBeVisible();
  await expect(strip(page).locator(".ghso-text")).toContainText("pull requests in all repositories");
  await changeBtn(page).focus();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Enter"); // the focused item is the checked Last updated
  await expect(menu(page)).toHaveCount(0);
  await expect(changeBtn(page)).toBeFocused();
  expect((await read(context)).pulls.repos).toEqual({});
});

test("unchecking Use for all repositories can change the strip: the menu closes and focus lands on a strip button, not on the page", async ({ context, page }) => {
  await open(context, page, PULLS, { stored: { pulls: { global: "updated-desc", repos: {} } } });
  await expect(strip(page)).toBeVisible();
  await changeBtn(page).focus();
  await page.keyboard.press("Enter");
  const box = menu(page).getByRole("menuitemcheckbox", { name: "Use for all repositories" });
  await box.focus();
  await page.keyboard.press("Enter");
  await expect(strip(page).locator(".ghso-text")).toHaveText("Sorted by Last updated, newest first for this visit.");
  await expect(menu(page)).toHaveCount(0);
  expect(await page.evaluate(() => !!document.activeElement.closest("#ghso-strip"))).toBe(true);
});

test("the strip re-rendering under an open menu keeps its button expanded", async ({ context, page }) => {
  await open(context, page, PULLS, { stored: { pulls: { global: "updated-desc", repos: { "acme/web": "comments-desc" } } } });
  await expect(strip(page)).toBeVisible();
  await strip(page).getByRole("button", { name: "Reset to Newest" }).click();
  await expect(strip(page).locator(".ghso-text")).toContainText("no longer applies here");
  await strip(page).getByRole("button", { name: "Remember an order" }).click();
  await expect(menu(page)).toBeVisible();
  // The global order changes elsewhere (another tab, Settings): the sentence, and so every strip button, is rebuilt.
  await context.serviceWorkers()[0].evaluate(() => chrome.storage.local.set({ ghsoOrders: { pulls: { global: "comments-desc", repos: { "acme/web": "newest" } }, issues: { global: null, repos: {} } } }));
  await expect(strip(page).locator(".ghso-text")).toContainText("Most comments first");
  await expect(menu(page)).toBeVisible();
  await expect(strip(page).getByRole("button", { name: "Remember an order" })).toHaveAttribute("aria-expanded", "true");
});
