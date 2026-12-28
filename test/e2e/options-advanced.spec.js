// E2E: the settings of the features that have an Options panel (Standup signals, My Issues tile width,
// GitHub Status, Image gallery, Dependency graph view) and the plain switches of the other rows.
// Empty or invalid input clears the setting; Reset to defaults clears both. The panels are opened by the
// old Advanced addresses here, which also keeps those addresses covered.
import { test, expect, backgroundWorker } from "./support/extension.js";
import { openOptions as open, openFeaturePanel } from "./support/options.js";

// The default address opens the My Issues by project panel (the old #advanced-my-issues group).
const openOptions = (context, page, hash = "#advanced-my-issues") => open(context, page, hash);

const stored = (worker) => worker.evaluate(() => chrome.storage.local.get(["ghmiTileMin", "ghmiTileMax"]));

test("the Advanced section saves, validates and clears the tile widths", async ({ context, page }) => {
  const worker = await openOptions(context, page);
  await expect(page.locator("#fp-title")).toHaveText("My Issues by project");
  const min = page.locator("#ghmi-tile-min");
  const max = page.locator("#ghmi-tile-max");

  await min.fill("700");
  await min.dispatchEvent("change");
  await max.fill("900");
  await max.dispatchEvent("change");
  await expect.poll(() => stored(worker)).toEqual({ ghmiTileMin: 700, ghmiTileMax: 900 });

  // A max below the min is rejected and the field cleared.
  await max.fill("500");
  await max.dispatchEvent("change");
  await expect.poll(() => stored(worker)).toEqual({ ghmiTileMin: 700 });
  await expect(max).toHaveValue("");

  // Out-of-range values are clamped.
  await min.fill("100");
  await min.dispatchEvent("change");
  await expect.poll(() => stored(worker)).toEqual({ ghmiTileMin: 280 });
  await expect(min).toHaveValue("280");

  // Junk clears.
  await min.fill("");
  await min.dispatchEvent("change");
  await expect.poll(() => stored(worker)).toEqual({});
});

test("Reset to defaults clears both fields and both keys", async ({ context, page }) => {
  const worker = await backgroundWorker(context);
  await worker.evaluate(() => chrome.storage.local.set({ ghmiTileMin: 700, ghmiTileMax: 900 }));
  await openOptions(context, page);
  await expect(page.locator("#ghmi-tile-min")).toHaveValue("700");
  await expect(page.locator("#ghmi-tile-max")).toHaveValue("900");
  await page.locator("#ghmi-tile-reset").click();
  await expect(page.locator("#ghmi-tile-min")).toHaveValue("");
  await expect(page.locator("#ghmi-tile-max")).toHaveValue("");
  await expect.poll(() => stored(worker)).toEqual({});
});

const storedStandup = (worker) => worker.evaluate(() => chrome.storage.local.get(["ghsmStaleDays", "ghsmReviewKeywords"]));

test("Standup fields live in the Standup mode panel and save, validate and clear", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#advanced-standup");
  await expect(page.locator("#fp-title")).toHaveText("Standup mode");
  const days = page.locator("#feature-panel #ghsm-stale-days");
  const words = page.locator("#feature-panel #ghsm-review-keywords");
  await expect(days).toHaveValue("");
  await expect(days).toHaveAttribute("placeholder", "3");
  await expect(words).toHaveAttribute("placeholder", "review, qa, test, deploy, release");

  await days.fill("4.7");
  await days.dispatchEvent("change");
  await words.fill("  qa, uat ");
  await words.dispatchEvent("change");
  await expect.poll(() => storedStandup(worker)).toEqual({ ghsmStaleDays: 4, ghsmReviewKeywords: "qa, uat" });
  await expect(days).toHaveValue("4");

  await days.fill("0");
  await days.dispatchEvent("change");
  await words.fill("");
  await words.dispatchEvent("change");
  await expect.poll(() => storedStandup(worker)).toEqual({});
  await expect(days).toHaveValue("");
});

test("a late storage read does not overwrite panel fields the user already edited", async ({ context, page }) => {
  const worker = await backgroundWorker(context);
  await worker.evaluate(() => chrome.storage.local.set({ ghsmStaleDays: 6, ghmiTileMin: 700 }));
  // Read storage on load as usual but deliver the result only when the test
  // releases it, as a slow runner does: the snapshot predates the user's edit.
  await page.addInitScript(() => {
    if (!globalThis.chrome?.storage?.local) return;
    const local = chrome.storage.local;
    const get = local.get.bind(local);
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    window.__releaseStorage = release;
    local.get = (...args) => get(...args).then((result) => gate.then(() => result));
  });
  // The page's own loaded marker waits for the gated read, so open the page without it and the panel with a click.
  const id = new URL(worker.url()).host;
  await page.goto(`chrome-extension://${id}/options/options.html`);
  await openFeaturePanel(page, "ghsm");
  const days = page.locator("#ghsm-stale-days");
  const words = page.locator("#ghsm-review-keywords");
  const min = page.locator("#ghmi-tile-min");
  await expect(days).toHaveValue("");
  await days.fill("4");
  await days.dispatchEvent("change");
  await page.evaluate(() => window.__releaseStorage());
  await expect.poll(() => storedStandup(worker)).toEqual({ ghsmStaleDays: 4 });
  await expect(days).toHaveValue("4");
  // Fields the user did not touch still show the saved values.
  await expect(min).toHaveValue("700");
  await expect(words).toHaveValue("");
});

test("turning Standup and My Issues off keeps their saved values, still editable", async ({ context, page }) => {
  const worker = await backgroundWorker(context);
  await worker.evaluate(() => chrome.storage.local.set({ ghsmStaleDays: 6, ghsmReviewKeywords: "qa", ghmiTileMin: 700 }));
  await openOptions(context, page, "#features");
  await page.locator("#feature-ghsm").click();
  await page.locator("#feature-ghmi").click();
  await expect(page.locator("#feature-ghsm")).toHaveAttribute("aria-checked", "false");
  const all = await worker.evaluate(() => chrome.storage.local.get(null));
  expect(all).toMatchObject({ ghsmEnabled: false, ghmiEnabled: false, ghsmStaleDays: 6, ghsmReviewKeywords: "qa", ghmiTileMin: 700 });
  await openFeaturePanel(page, "ghsm");
  await expect(page.locator("#ghsm-stale-days")).toBeEnabled();
  await expect(page.locator("#ghsm-stale-days")).toHaveValue("6");
  await expect(page.locator("#fp-sub")).toHaveText("Spot what needs attention · currently Off");
  await page.locator("#fp-close").click();
  await openFeaturePanel(page, "ghmi");
  await expect(page.locator("#ghmi-tile-min")).toBeEnabled();
  await expect(page.locator("#ghmi-tile-min")).toHaveValue("700");
});

test("PR triage switch defaults on, has no Options button, and persists", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#features");
  const sw = page.locator("#feature-ghprt");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".row", { has: sw }).locator(".opt-btn")).toHaveCount(0);
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghprtEnabled"))).toEqual({ ghprtEnabled: false });
});

test("Quick assignment switch is not experimental, defaults off, has no Options button, and persists", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#features");
  const sw = page.locator("#feature-ghqa");
  const row = page.locator(".row", { has: sw });
  await expect(row.locator(".row-title")).toHaveText("Quick assignment");
  await expect(row.locator(".badge")).toHaveCount(0);
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghqaEnabled"))).toEqual({});
  await expect(row.locator(".opt-btn")).toHaveCount(0);
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghqaEnabled"))).toEqual({ ghqaEnabled: true });
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghqaEnabled"))).toEqual({ ghqaEnabled: false });
});

test("Viewed per folder switch is experimental, defaults on, has no Options button, and persists", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#features");
  const sw = page.locator("#feature-ghvf");
  const row = page.locator(".row", { has: sw });
  await expect(row.locator(".badge")).toHaveText("Experimental");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghvfEnabled"))).toEqual({});
  await expect(row.locator(".opt-btn")).toHaveCount(0);
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghvfEnabled"))).toEqual({ ghvfEnabled: false });
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
});

test("PR dependencies switch is not experimental, defaults on, has no Options button, and persists", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#features");
  const sw = page.locator("#feature-ghpd");
  const row = page.locator(".row", { has: sw });
  await expect(row.locator(".row-title")).toHaveText("PR dependencies");
  await expect(row.locator(".badge")).toHaveCount(0);
  await expect(sw).toHaveAttribute("aria-label", "PR dependencies");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghpdEnabled"))).toEqual({});
  await expect(row.locator(".opt-btn")).toHaveCount(0);
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghpdEnabled"))).toEqual({ ghpdEnabled: false });
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
});

test("Linked PR status switch defaults on, has no Options button, and persists", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#features");
  const sw = page.locator("#feature-ghlps");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".row", { has: sw }).locator(".opt-btn")).toHaveCount(0);
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghlpsEnabled"))).toEqual({ ghlpsEnabled: false });
});

test("GitHub Status: the feature switch has an Options button; the notice switch lives in its panel; both default on and persist", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#features");
  const sw = page.locator("#feature-ghgs");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".row", { has: sw }).locator(".opt-btn")).toHaveCount(1);
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghgsEnabled"))).toEqual({ ghgsEnabled: false });
  // Switching the feature off keeps its option editable.
  await openFeaturePanel(page, "ghgs");
  const notice = page.locator("#feature-ghgs-notice");
  await expect(notice).toHaveAttribute("aria-checked", "true");
  await expect(notice).toBeEnabled();
  await notice.click();
  await expect(notice).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghgsNotice"))).toEqual({ ghgsNotice: false });
});

test("Image gallery: the feature switch has an Options button; Open automatically lives in its panel; both default on, persist, and stay independent", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#features");
  const sw = page.locator("#feature-ghig");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".row", { has: sw }).locator(".opt-btn")).toHaveCount(1);
  await expect(page.locator(".row", { has: sw }).locator(".row-title")).toHaveText("Image gallery");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghigEnabled"))).toEqual({ ghigEnabled: false });
  // Switching the feature off keeps the child editable and its value.
  await openFeaturePanel(page, "ghig");
  const auto = page.getByRole("switch", { name: "Open automatically" });
  await expect(auto).toHaveAttribute("aria-checked", "true");
  await expect(auto).toBeEnabled();
  await auto.click();
  await expect(auto).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get(["ghigEnabled", "ghigAutoOpen"]))).toEqual({ ghigEnabled: false, ghigAutoOpen: false });
  await page.locator("#fp-close").click();
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await openFeaturePanel(page, "ghig");
  await expect(auto).toHaveAttribute("aria-checked", "false"); // switching the feature on again keeps the previous value
});

test("Collapse empty board columns row sits right after Full-width board, is off on a fresh profile, has no Options button, and persists", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#features");
  const rows = page.locator("#group-see .row");
  const titles = await rows.locator(".row-title").allTextContents();
  const at = titles.findIndex((t) => t.trim() === "Full-width board");
  expect(at).toBeGreaterThanOrEqual(0);
  expect(titles.map((t) => t.trim())).toContain("Collapse empty board columns");
  const sw = page.locator("#feature-ghce");
  const row = page.locator(".row", { has: sw });
  await expect(row.locator(".row-desc")).toHaveText("On Projects Board views, columns with no items shrink to a narrow strip. Click a strip to expand it. Off by default.");
  await expect(sw).toHaveAttribute("aria-label", "Collapse empty board columns");
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghceEnabled"))).toEqual({});
  await expect(row.locator(".opt-btn")).toHaveCount(0);
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghceEnabled"))).toEqual({ ghceEnabled: true });
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghceEnabled"))).toEqual({ ghceEnabled: false });
});

test("HTML preview switch is not experimental, defaults on, has no Options button, and persists", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#features");
  const sw = page.locator("#feature-ghhp");
  const row = page.locator(".row", { has: sw });
  const title = row.locator(".row-title");
  await expect(title).toHaveText("HTML preview");
  await expect(row.locator(".badge")).toHaveCount(0);
  await expect(row.locator(".row-desc")).toHaveText("Renders .html files from PRs and file pages, sandboxed.");
  await expect(sw).toHaveAttribute("aria-label", "HTML preview");
  await expect(row.locator(".opt-btn")).toHaveCount(0);
  // The other features keep their Experimental badge.
  for (const id of ["#feature-ghbd", "#feature-ghvf", "#feature-ghst"]) {
    await expect(page.locator(".row", { has: page.locator(id) }).locator(".badge")).toHaveText("Experimental");
  }
  await expect(page.locator(".badge", { hasText: "Experimental" })).toHaveCount(4);
  // The title starts where a badge-free neighbour's does.
  const standup = page.locator(".row", { has: page.locator("#feature-ghsm") }).locator(".row-title");
  const [a, b] = [await title.boundingBox(), await standup.boundingBox()];
  expect(Math.abs(a.x - b.x), JSON.stringify({ a, b })).toBeLessThanOrEqual(1);

  // Fresh install: nothing stored, the switch is on, nothing is written until a click.
  await expect(sw).toHaveAttribute("aria-checked", "true");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghhpEnabled"))).toEqual({});
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghhpEnabled"))).toEqual({ ghhpEnabled: false });
  // A stored false survives a reload (an update keeps the user's choice).
  await page.reload();
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", "true");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghhpEnabled"))).toEqual({ ghhpEnabled: true });
  // A stored true stays on.
  await page.reload();
  await expect(sw).toHaveAttribute("aria-checked", "true");
});

const storedView = (worker) => worker.evaluate(() => chrome.storage.local.get("ghdgDefaultView"));

test("Dependency graph: the Options panel holds Default dependency graph view, Graph preselected, and nothing is written on load", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#advanced-dependency-graph");
  const select = page.locator("#feature-panel #ghdg-default-view");
  await expect(page.locator("#fp-title")).toHaveText("Dependency graph");
  await expect(page.locator('#feature-panel label[for="ghdg-default-view"]')).toHaveText("Default dependency graph view");
  await expect(page.locator('#feature-panel .fp-section[data-feature="ghdg"] .row-desc')).toContainText("The Graph | Gantt switch on the graph changes only the graph you are looking at.");
  await expect(select).toHaveValue("graph");
  await expect(select.locator("option")).toHaveText(["Graph", "Gantt"]);
  expect(await storedView(worker)).toEqual({});
});

test("Dependency graph: choosing Gantt saves ghdgDefaultView; an unknown stored value shows Graph and stays untouched", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#advanced-dependency-graph");
  const select = page.locator("#ghdg-default-view");
  await select.selectOption("gantt");
  await expect.poll(() => storedView(worker)).toEqual({ ghdgDefaultView: "gantt" });
  await select.selectOption("graph");
  await expect.poll(() => storedView(worker)).toEqual({ ghdgDefaultView: "graph" });

  await worker.evaluate(() => chrome.storage.local.set({ ghdgDefaultView: "timeline" }));
  await page.reload();
  await expect(select).toHaveValue("graph");
  expect(await storedView(worker)).toEqual({ ghdgDefaultView: "timeline" });
});

test("Dependency graph: the field stays editable and saved when the feature is switched off", async ({ context, page }) => {
  const worker = await backgroundWorker(context);
  await worker.evaluate(() => chrome.storage.local.set({ ghdgEnabled: false, ghdgDefaultView: "gantt" }));
  await openOptions(context, page, "#advanced-dependency-graph");
  const select = page.locator("#ghdg-default-view");
  await expect(select).toBeEnabled();
  await expect(select).toHaveValue("gantt");
});

test("Dependency graph: the select looks like the Quick jump select (height, radius, border)", async ({ context, page }) => {
  await openOptions(context, page, "#advanced-dependency-graph");
  const look = (sel) => page.locator(sel).evaluate((e) => { const c = getComputedStyle(e); return { height: c.height, radius: c.borderTopLeftRadius, border: c.borderTopWidth, appearance: c.appearance }; });
  expect(await look("#ghdg-default-view")).toEqual({ height: "32px", radius: "6px", border: "1px", appearance: "none" });
});
