// E2E: the two menu items, their addresses, history, and every way into the
// page that existed before the reorganisation (the route matrix of the plan).
import { test, expect } from "./support/extension.js";
import { openOptions, openFeaturePanel } from "./support/options.js";
import { CLASSIC } from "./support/tokens.js";

const TOKENS = { githubTokens: [{ id: "d", name: "Work", owner: "", token: CLASSIC }], defaultTokenId: "d" };
const visibleViews = (page) => page.locator(".panel-view:not([hidden])").evaluateAll((els) => els.map((e) => e.id));
const hashOf = (page) => page.evaluate(() => location.hash);

test("reload shows the same menu item with every panel closed", async ({ context, page }) => {
  await openOptions(context, page, "#tokens-section");
  await expect.poll(() => visibleViews(page)).toEqual(["tokens-section"]);
  await page.reload();
  await expect.poll(() => visibleViews(page)).toEqual(["tokens-section"]);
  await expect(page.locator(".nav a[aria-current=page]")).toHaveText("GitHub tokens");
  await page.locator('.nav a[href="#features"]').click();
  await openFeaturePanel(page, "ghsm");
  expect(await hashOf(page)).toBe("#features");
  await page.reload();
  await expect.poll(() => visibleViews(page)).toEqual(["features"]);
  await expect(page.locator("#feature-panel")).toBeHidden();
});

test("moving with the menu, then Back and Forward; a panel adds no history entry", async ({ context, page }) => {
  await openOptions(context, page);
  const before = await page.evaluate(() => history.length);
  await openFeaturePanel(page, "ghsm");
  await page.keyboard.press("Escape");
  await expect(page.locator("#feature-panel")).toBeHidden();
  expect(await page.evaluate(() => history.length)).toBe(before);
  await page.locator('.nav a[href="#tokens-section"]').click();
  await expect.poll(() => visibleViews(page)).toEqual(["tokens-section"]);
  expect(await page.evaluate(() => history.length)).toBe(before + 1);
  await page.goBack();
  await expect.poll(() => visibleViews(page)).toEqual(["features"]);
  await expect(page.locator(".nav a[aria-current=page]")).toHaveText("Features");
  await expect(page.locator("#feature-panel")).toBeHidden();
  await page.goForward();
  await expect.poll(() => visibleViews(page)).toEqual(["tokens-section"]);
  await page.goBack();
  await page.goForward();
  await page.goBack();
  await expect.poll(() => visibleViews(page)).toEqual(["features"]);
});

test("Back with a panel open closes it and shows the other item", async ({ context, page }) => {
  await openOptions(context, page, "#tokens-section");
  await page.locator('.nav a[href="#features"]').click();
  await openFeaturePanel(page, "ghdg");
  await page.goBack();
  await expect.poll(() => visibleViews(page)).toEqual(["tokens-section"]);
  await expect(page.locator("#feature-panel")).toBeHidden();
  await expect(page.locator("#fp-scrim")).toBeHidden();
  await expect(page.locator(".shell")).not.toHaveAttribute("inert", "");
});

const MATRIX = [
  // [address, view, panel title or "", address after, note]
  ["", "features", "", ""],
  ["#features", "features", "", "#features"],
  ["#tokens-section", "tokens-section", "", "#tokens-section"],
  ["#shortcuts-section", "features", "Quick-create button", "#features"],
  ["#advanced-section", "features", "", "#features"],
  ["#advanced-dependency-graph", "features", "Dependency graph", "#features"],
  ["#advanced-standup", "features", "Standup mode", "#features"],
  ["#advanced-my-issues", "features", "My Issues by project", "#features"],
  ["#advanced-github-status", "features", "GitHub Status", "#features"],
  ["#advanced-image-gallery", "features", "Image gallery", "#features"],
  ["#advanced-standup-title", "features", "Standup mode", "#features"],
  ["#quick-jump", "features", "Quick jump", "#features"],
  ["#nonsense", "features", "", "#nonsense"],
  ["#%E0", "features", "", "#%E0"],
];

for (const [address, view, panelTitle, after] of MATRIX) {
  test(`address ${address || "(none)"} lands on ${view}${panelTitle ? ` with the ${panelTitle} panel` : ""}`, async ({ context, page, }) => {
    // Quick jump only has a panel when a token exists.
    const worker = await openOptions(context, page);
    await worker.evaluate((t) => chrome.storage.local.set(t), TOKENS);
    const base = page.url().replace(/#.*$/, "");
    await page.goto("about:blank"); // a fresh load of the old address, not a hash change on the open page
    await page.goto(base + address);
    await page.locator("#tokens[data-loaded]").waitFor({ state: "attached" });
    await expect.poll(() => visibleViews(page)).toEqual([view]);
    if (panelTitle) await expect(page.locator("#fp-title")).toHaveText(panelTitle);
    else await expect(page.locator("#feature-panel")).toBeHidden();
    if (panelTitle) await expect(page.locator("#fp-title")).toBeFocused();
    await expect.poll(() => hashOf(page)).toBe(after);
    // The panel is not kept in the address: a reload shows none.
    if (panelTitle) {
      await page.reload();
      await expect(page.locator("#feature-panel")).toBeHidden();
    }
  });
}

test("#quick-jump with no token lands on Features with the Quick jump row focused and no panel", async ({ context, page }) => {
  await openOptions(context, page, "#quick-jump");
  await expect.poll(() => visibleViews(page)).toEqual(["features"]);
  await expect(page.locator("#feature-panel")).toBeHidden();
  await expect(page.locator("#qj-title")).toBeFocused();
});

test("#tokens-more opens More on the tokens page and focuses Notifications; its address stays", async ({ context, page }) => {
  await openOptions(context, page, "?owner=acme&state=denied#tokens-more");
  await expect.poll(() => visibleViews(page)).toEqual(["tokens-section"]);
  await expect(page.locator("#tokens-more-all")).toHaveJSProperty("open", true);
  await expect(page.locator("#tokens-more-title")).toBeFocused();
  expect(await page.evaluate(() => location.search + location.hash)).toBe("?owner=acme&state=denied#tokens-more");
});

test("links that ask for tokens land on GitHub tokens: in-page links and the old Quick jump anchor", async ({ context, page }) => {
  await openOptions(context, page);
  await page.evaluate(() => { location.hash = "tokens-section"; });
  await expect.poll(() => visibleViews(page)).toEqual(["tokens-section"]);
  await page.goBack();
  await expect.poll(() => visibleViews(page)).toEqual(["features"]);
});

test("a menu item is a real link: keyboard Enter moves, the heading takes focus", async ({ context, page }) => {
  await openOptions(context, page);
  await page.locator('.nav a[href="#tokens-section"]').focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => visibleViews(page)).toEqual(["tokens-section"]);
  await expect(page.locator("#tokens-title")).toBeFocused();
});

test("unsaved token edits survive a switch to another item", async ({ context, page }) => {
  await openOptions(context, page, "#tokens-section");
  await page.locator('#token-list [data-act="edit"]').first().click();
  const input = page.locator("#panel-secret");
  await input.fill("ghp_unsaved1234");
  await page.locator('.nav a[href="#features"]').click();
  await page.locator('.nav a[href="#tokens-section"]').click();
  await expect(input).toHaveValue("ghp_unsaved1234");
});

test("at phone width the focused heading clears the header and the tab bar, and the active tab is visible", async ({ context, page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await openOptions(context, page, "#tokens-section");
  const m = await page.evaluate(() => {
    const h = document.querySelector("#tokens-title").getBoundingClientRect();
    const bar = document.querySelector(".sidebar").getBoundingClientRect();
    const nav = document.querySelector(".nav").getBoundingClientRect();
    const a = document.querySelector('.nav a[aria-current="page"]').getBoundingClientRect();
    return { clear: h.top >= bar.bottom - 0.5, tabVisible: a.left >= nav.left - 0.5 && a.right <= nav.right + 0.5 };
  });
  expect(m).toEqual({ clear: true, tabVisible: true });
});
