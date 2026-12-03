// E2E: collapse-empty-columns while a card is dragged or moved with the
// keyboard. The fixture's inline script stands in for GitHub's dnd-kit (it marks
// the moved card aria-pressed="true", announces its steps and moves the card).
// Gate G2 of the plan found no safe way to widen a column during a GitHub drag,
// so the contract tested here is that nothing changes width while a card is held,
// the drop is untouched, and a column that lost its last card closes afterwards.
import { test, expect, routeGithub, seedStorage } from "./support/extension.js";

const BOARD_URL = "https://github.com/orgs/acme/projects/7";

async function open(context, page, query = "") {
  await page.setViewportSize({ width: 1500, height: 900 });
  await seedStorage(context, { ghceEnabled: true });
  await routeGithub(context, "board-collapse.html");
  await page.goto(BOARD_URL + query);
  await expect(page.locator(".ghce-strip")).toHaveCount(5);
  // Count the resize events a drag must not cause (dnd-kit cancels a drag on one).
  // The load itself sends synthetic resizes (Full-width board, the collapse
  // notify) a few hundred ms after the strips appear: wait for a quiet window
  // before resetting the counter, so only drag-time resizes are counted.
  await page.evaluate(() => {
    window.__resizes = 0;
    window.__lastResize = Date.now();
    window.addEventListener("resize", () => { window.__resizes += 1; window.__lastResize = Date.now(); });
  });
  await page.waitForFunction(() => Date.now() - window.__lastResize > 700, null, { polling: 100, timeout: 10000 });
  await page.evaluate(() => { window.__resizes = 0; });
}

const frame = (page, name) => page.locator(`[data-board-column="${name}"]`).first();
const box = async (loc) => (await loc.boundingBox());
const isStrip = (page, name) => frame(page, name).evaluate((e) => e.classList.contains("ghce-strip"));
const cards = (page, name) => frame(page, name).locator(".board-view-column-card").count();
const drops = (page) => page.evaluate(() => window.__drops);

// Press on the first card of `from` and move the pointer over `to`'s left edge area.
async function dragOver(page, from, to, { hold = 0 } = {}) {
  const a = await box(frame(page, from).locator(".board-view-column-card").first());
  const t = await box(frame(page, to));
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 4 });
  await page.mouse.move(t.x + Math.min(20, t.width / 2), t.y + 120, { steps: 12 });
  if (hold) await page.waitForTimeout(hold);
}

test("a strip never opens or changes width while a card is held over it, and a drop on it is left to GitHub", async ({ context, page }) => {
  await open(context, page);
  await dragOver(page, "Backlog", "QA", { hold: 700 });
  await expect(page.locator("body.ghce-dragging")).toHaveCount(1);
  expect(await isStrip(page, "QA")).toBe(true);
  expect(Math.abs((await box(frame(page, "QA"))).width - 40)).toBeLessThanOrEqual(1);
  const t = await box(frame(page, "QA"));
  await page.mouse.move(t.x + 20, t.y + 200, { steps: 4 });
  await page.mouse.up();
  // The stand-in drops the card onto the column under the pointer; the extension does not touch the move.
  await expect.poll(() => cards(page, "QA")).toBe(1);
  expect(await drops(page)).toEqual([[expect.any(String), "QA"]]);
  // The column now has an item, so it is a normal column.
  await expect(frame(page, "QA")).not.toHaveClass(/ghce-strip/);
  await expect(frame(page, "QA").locator('[data-component="CounterLabel"]')).toHaveText("1");
  await expect(page.locator("body.ghce-dragging")).toHaveCount(0);
});

test("a drag cancelled over a strip leaves every strip as it was", async ({ context, page }) => {
  await open(context, page);
  await dragOver(page, "Backlog", "QA", { hold: 300 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.waitForTimeout(500);
  await expect(page.locator(".ghce-strip")).toHaveCount(5);
  expect(await drops(page)).toEqual([]);
});

test("no resize event is sent while a card is dragged, and the synthetic one comes after it ends", async ({ context, page }) => {
  await open(context, page);
  await dragOver(page, "Ready", "Backlog", { hold: 300 });
  // Something makes a column change width mid-drag (a count update of another user).
  await page.evaluate(() => {
    const zone = document.querySelector('[data-board-column="QA"] .column-drop-zone > div');
    zone.insertAdjacentHTML("beforeend", '<div class="board-view-column-card" role="button" tabindex="0" aria-roledescription="draggable"><h3>Late arrival</h3></div>');
    window.__recount();
  });
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.__resizes)).toBe(0);
  const t = await box(frame(page, "Backlog"));
  await page.mouse.move(t.x + 100, t.y + 200, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.__resizes)).toBeGreaterThan(0);
});

test("the column that lost its last card becomes a strip after the drop, once the pointer is outside it", async ({ context, page }) => {
  await open(context, page);
  await dragOver(page, "Ready", "Backlog", { hold: 100 });
  // Ready (one card) is still a full column during the drag.
  expect(await isStrip(page, "Ready")).toBe(false);
  const t = await box(frame(page, "Backlog"));
  await page.mouse.move(t.x + 100, t.y + 200, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => cards(page, "Backlog")).toBe(3);
  await expect(frame(page, "Ready")).toHaveClass(/ghce-strip/, { timeout: 2500 });
  await expect(frame(page, "Ready").locator("button.ghce-button")).toHaveAttribute("aria-label", "Ready, 0 items. Expand column");
});

test("a column emptied by another path stays open under the pointer and closes about 600ms after the pointer leaves", async ({ context, page }) => {
  await open(context, page);
  const r = await box(frame(page, "Ready"));
  await page.mouse.move(r.x + 100, r.y + 300);
  await page.evaluate(() => {
    document.querySelector('[data-board-column="Ready"] .board-view-column-card').remove();
    window.__recount();
  });
  await page.waitForTimeout(1600);
  expect(await isStrip(page, "Ready")).toBe(false);
  const b = await box(frame(page, "Backlog"));
  const left = Date.now();
  await page.mouse.move(b.x + 100, b.y + 300, { steps: 3 });
  await expect(frame(page, "Ready")).toHaveClass(/ghce-strip/, { timeout: 3000 });
  expect(Date.now() - left).toBeGreaterThan(450);
});

test("a strip whose count becomes 1 without a drag opens at once", async ({ context, page }) => {
  await open(context, page);
  await page.evaluate(() => {
    const zone = document.querySelector('[data-board-column="QA"] .column-drop-zone > div');
    zone.insertAdjacentHTML("beforeend", '<div class="board-view-column-card" role="button" tabindex="0" aria-roledescription="draggable"><h3>Late arrival</h3></div>');
    window.__recount();
  });
  await expect(frame(page, "QA")).not.toHaveClass(/ghce-strip/, { timeout: 1500 });
  await expect(page.locator(".ghce-strip")).toHaveCount(4);
});

test("a keyboard move leaves the strips as they are, Esc cancels, Enter drops", async ({ context, page }) => {
  await open(context, page);
  const card = frame(page, "Ready").locator(".board-view-column-card").first();
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("body.ghce-dragging")).toHaveCount(1);
  await page.keyboard.press("ArrowLeft"); // over Triage, a strip
  await page.waitForTimeout(500);
  expect(await isStrip(page, "Triage")).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator("body.ghce-dragging")).toHaveCount(0);
  expect(await cards(page, "Ready")).toBe(1);
  await expect(page.locator(".ghce-strip")).toHaveCount(5);
  // Move it into the strip and drop: GitHub's move, then the column has an item.
  await card.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect.poll(() => cards(page, "Triage")).toBe(1);
  await expect(frame(page, "Triage")).not.toHaveClass(/ghce-strip/);
  expect(await drops(page)).toEqual([[expect.any(String), "Triage"]]);
});

test("the body class comes back at once after GitHub's page drops it (Esc cancel), strips stay 40px", async ({ context, page }) => {
  await open(context, page);
  await dragOver(page, "Backlog", "QA", { hold: 300 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator("body.ghce-active")).toHaveCount(1);
  expect(Math.abs((await box(frame(page, "QA"))).width - 40)).toBeLessThanOrEqual(1);
  // Any other flow that drops it is covered too.
  await page.evaluate(() => document.body.classList.remove("ghce-active"));
  await expect(page.locator("body.ghce-active")).toHaveCount(1);
  expect(Math.abs((await box(frame(page, "QA"))).width - 40)).toBeLessThanOrEqual(1);
});

test("Enter, Space or Tab during a pointer drag does not end the tracking: the drag goes on and no resize is sent", async ({ context, page }) => {
  await open(context, page);
  await dragOver(page, "Ready", "Backlog", { hold: 200 });
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.waitForTimeout(300);
  await expect(page.locator("body.ghce-dragging")).toHaveCount(1);
  await page.evaluate(() => {
    const zone = document.querySelector('[data-board-column="QA"] .column-drop-zone > div');
    zone.insertAdjacentHTML("beforeend", '<div class="board-view-column-card" role="button" tabindex="0" aria-roledescription="draggable"><h3>Late arrival</h3></div>');
    window.__recount();
  });
  await page.waitForTimeout(900);
  expect(Math.abs((await box(frame(page, "QA"))).width - 40)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => window.__resizes)).toBe(0);
  await page.mouse.up();
  await expect(page.locator("body.ghce-dragging")).toHaveCount(0);
});

test("the body class is put back after Turbo replaces <body>", async ({ context, page }) => {
  await open(context, page);
  await page.evaluate(() => {
    const nb = document.body.cloneNode(true);
    document.documentElement.replaceChild(nb, document.body);
    document.dispatchEvent(new Event("turbo:render"));
  });
  await expect(page.locator("body.ghce-active")).toHaveCount(1);
  await page.evaluate(() => document.body.classList.remove("ghce-active"));
  await expect(page.locator("body.ghce-active")).toHaveCount(1);
});

// Issue #153: on a grouped board the header row keeps its setting-off height
// during and after a drag, and the lane labels of a strip take no pointer events.
test("grouped: during and after a drag the header row keeps its height, lane labels take no pointer events, the drop is GitHub's", async ({ context, page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await seedStorage(context, { ghceEnabled: true, ghfwEnabled: false });
  await routeGithub(context, "board-collapse.html");
  await page.goto(BOARD_URL + "?grouped");
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  await page.waitForTimeout(500);
  const rowHeight = () => page.locator('[class*="horizontalGroupHeader"]').evaluate((e) => Math.round(e.getBoundingClientRect().height));
  const base = await rowHeight();
  const lanes = () => page.locator('[data-board-column="QA"]');
  const a = await box(page.locator(".board-view-column-card").first());
  const t = await box(lanes().nth(1));
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 4 });
  await page.mouse.move(t.x + 20, t.y + 60, { steps: 12 });
  await page.waitForTimeout(500);
  await expect(page.locator("body.ghce-dragging")).toHaveCount(1);
  expect(Math.abs((await rowHeight()) - base), "during the drag").toBeLessThanOrEqual(2);
  expect(await lanes().nth(1).locator(".ghce-lane-label").evaluate((e) => getComputedStyle(e).pointerEvents)).toBe("none");
  expect(Math.abs((await box(lanes().nth(1))).width - 40)).toBeLessThanOrEqual(1);
  await page.mouse.up();
  await expect(page.locator('[data-board-column="QA"].ghce-strip')).toHaveCount(0, { timeout: 3000 });
  await expect(page.locator("body.ghce-dragging")).toHaveCount(0);
  await page.waitForTimeout(400);
  const after = await rowHeight();
  expect(Math.abs(after - base), `after the drop: ${after} vs ${base}`).toBeLessThanOrEqual(2);
  expect(await drops(page)).toEqual([[expect.any(String), "QA"]]);
});
