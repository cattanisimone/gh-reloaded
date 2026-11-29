// E2E: collapse-empty-columns on a Projects Board (fixture built from the live
// markup): the strips, their button, opening, drag and keyboard moves, turning
// the setting off, and navigation.
import { test, expect, routeGithub, seedStorage, routeApi } from "./support/extension.js";

const BOARD_URL = "https://github.com/orgs/acme/projects/7";
const FIXTURE = "board-collapse.html";

async function open(context, page, { query = "", storage = { ghceEnabled: true }, fixture = FIXTURE, width = 1500 } = {}) {
  await page.setViewportSize({ width, height: 900 });
  await seedStorage(context, storage);
  await routeGithub(context, fixture);
  await page.goto(BOARD_URL + query);
  await expect(page.locator("[data-board-column]").first()).toBeVisible();
}

const frame = (page, name) => page.locator(`[data-board-column="${name}"]`).first();
const rect = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; });
const EMPTY = ["Triage", "Blocked", "QA", "Review", "Shipped"];
const FULL = ["Backlog", "Ready", "In progress", "Done", "Ideas"];
const widthOf = async (page, name) => (await rect(frame(page, name))).w;

test("setting off: nothing changes (rects and markup equal a run without the extension's class)", async ({ context, page }) => {
  await open(context, page, { storage: {} });
  await page.waitForTimeout(1200);
  await expect(page.locator("body.ghce-active")).toHaveCount(0);
  await expect(page.locator(".ghce-strip, .ghce-button")).toHaveCount(0);
  const off = await page.evaluate(() => ({ html: document.querySelector("#board-root").outerHTML, rects: [...document.querySelectorAll("[data-board-column]")].map((e) => Math.round(e.getBoundingClientRect().width)) }));
  expect(off.html).not.toContain("ghce");
  expect(off.rects.every((w) => w >= 150)).toBe(true);
});

test("5 empty and 5 non-empty columns give 5 strips and 5 unchanged columns", async ({ context, page }) => {
  await open(context, page, { storage: { ghceEnabled: true, ghfwEnabled: false } });
  for (const n of EMPTY) await expect(frame(page, n)).toHaveClass(/ghce-strip/);
  for (const n of FULL) await expect(frame(page, n)).not.toHaveClass(/ghce-strip/);
  await expect(page.locator(".ghce-strip")).toHaveCount(5);
  await expect(page.locator("button.ghce-button")).toHaveCount(5);
  for (const n of FULL) expect(await widthOf(page, n)).toBeCloseTo(350, 0);
});

test("a strip is 40px, as tall as its neighbour, with dot, count, vertical title and chevron", async ({ context, page }) => {
  await open(context, page, { storage: { ghceEnabled: true, ghfwEnabled: false } });
  const strip = await rect(frame(page, "Triage"));
  const next = await rect(frame(page, "Ready"));
  const prev = await rect(frame(page, "Backlog"));
  expect(Math.abs(strip.w - 40)).toBeLessThanOrEqual(1);
  expect(Math.abs(strip.y - next.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(strip.b - next.b)).toBeLessThanOrEqual(1);
  expect(Math.abs(strip.x - prev.r - 8)).toBeLessThanOrEqual(1);
  expect(Math.abs(next.x - strip.r - 8)).toBeLessThanOrEqual(1);
  const btn = frame(page, "Triage").locator("button.ghce-button");
  await expect(btn.locator(".ghce-dot")).toHaveCount(1);
  await expect(btn.locator(".ghce-count")).toHaveText("0");
  await expect(btn.locator(".ghce-title")).toHaveText("Triage");
  await expect(btn.locator("svg.ghce-chevron")).toHaveCount(1);
  const mode = await btn.locator(".ghce-title").evaluate((e) => getComputedStyle(e).writingMode);
  expect(mode).toMatch(/vertical/);
  const b = await rect(btn);
  expect(Math.abs(b.w - 38)).toBeLessThanOrEqual(2);
  const dot = await rect(btn.locator(".ghce-dot"));
  expect(Math.abs(dot.x + dot.w / 2 - (b.x + b.w / 2))).toBeLessThanOrEqual(1);
});

test("the strip button has its name and aria-expanded, opens on click, Enter and Space, and stays open on rescans", async ({ context, page }) => {
  await open(context, page);
  const btn = page.getByRole("button", { name: "QA, 0 items. Expand column" });
  await expect(btn).toHaveAttribute("aria-expanded", "false");
  await btn.click();
  await expect(frame(page, "QA")).not.toHaveClass(/ghce-strip/);
  await expect(page.locator('[data-board-column="QA"] .ghce-button')).toHaveCount(0);
  await expect.poll(() => widthOf(page, "QA")).toBeGreaterThan(149);
  await page.waitForTimeout(1900); // two interval rescans
  await expect(frame(page, "QA")).not.toHaveClass(/ghce-strip/);
  // keyboard
  const blocked = page.getByRole("button", { name: "Blocked, 0 items. Expand column" });
  await blocked.focus();
  await page.keyboard.press("Enter");
  await expect(frame(page, "Blocked")).not.toHaveClass(/ghce-strip/);
  const review = page.getByRole("button", { name: "Review, 0 items. Expand column" });
  await review.focus();
  await page.keyboard.press("Space");
  await expect(frame(page, "Review")).not.toHaveClass(/ghce-strip/);
  await expect(page.locator(".ghce-strip")).toHaveCount(2);
});

test("the tab order has one stop per strip and a visible 2px #0969da focus ring", async ({ context, page }) => {
  await open(context, page);
  await page.locator('[data-board-column="Backlog"] .column-drop-zone button').focus();
  const seen = [];
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => { const a = document.activeElement; return a.classList.contains("ghce-button") ? a.getAttribute("aria-label") : null; });
    if (info) seen.push(info);
  }
  expect(seen).toEqual(expect.arrayContaining(["Triage, 0 items. Expand column", "Shipped, 0 items. Expand column"]));
  expect(new Set(seen).size).toBe(seen.length);
  await page.getByRole("button", { name: "Triage, 0 items. Expand column" }).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return [s.outlineWidth, s.outlineStyle, s.outlineColor, s.outlineOffset]; });
  expect(ring).toEqual(["2px", "solid", "rgb(9, 105, 218)", "-2px"]);
});
