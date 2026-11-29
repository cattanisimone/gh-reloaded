// E2E: collapse-empty-columns on a Projects Board (fixture built from the live
// markup): the strips, their button, opening, drag and keyboard moves, turning
// the setting off, and navigation.
import { test, expect, routeGithub, seedStorage, backgroundWorker } from "./support/extension.js";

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

test("every column empty: nothing collapses", async ({ context, page }) => {
  await open(context, page, { query: "?allEmpty" });
  await page.waitForTimeout(1200);
  await expect(page.locator(".ghce-strip, .ghce-button")).toHaveCount(0);
});

test("a count that cannot be read is not empty: nothing collapses on a field-sum or hidden count", async ({ context, page }) => {
  await open(context, page, { query: "?sumOnly" });
  await page.waitForTimeout(1200);
  await expect(page.locator(".ghce-strip")).toHaveCount(0);
});

test("without a count pill nothing collapses", async ({ context, page }) => {
  await open(context, page, { query: "?nocount" });
  await page.waitForTimeout(1200);
  await expect(page.locator(".ghce-strip")).toHaveCount(0);
});

test("a count with a column limit (0 / 5) is read as 0", async ({ context, page }) => {
  await open(context, page, { query: "?limit" });
  await expect(page.locator(".ghce-strip")).toHaveCount(5);
});

test("only the columns GitHub renders are touched (hidden columns have no node)", async ({ context, page }) => {
  await open(context, page, { query: "?cols=Todo:2,Review:0,Done:1" });
  await expect(page.locator("[data-board-column]")).toHaveCount(3);
  await expect(page.locator(".ghce-strip")).toHaveCount(1);
  await expect(frame(page, "Review")).toHaveClass(/ghce-strip/);
  // Same board with the empty column hidden by GitHub: nothing is added anywhere.
  await open(context, page, { query: "?cols=Todo:2,Done:1" });
  await page.waitForTimeout(800);
  await expect(page.locator("[data-board-column]")).toHaveCount(2);
  await expect(page.locator(".ghce-strip, .ghce-button")).toHaveCount(0);
});

test("grouped board: a column empty in every lane collapses its header and lane frames, with one button per column", async ({ context, page }) => {
  await open(context, page, { query: "?grouped", storage: { ghceEnabled: true, ghfwEnabled: false } });
  await expect(page.locator(".ghce-button")).toHaveCount(5);
  // 5 columns x (1 header + 2 lanes) frames
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  for (const n of EMPTY) {
    const frames = page.locator(`[data-board-column="${n}"]`);
    await expect(frames).toHaveCount(3);
    for (let i = 0; i < 3; i += 1) await expect(frames.nth(i)).toHaveClass(/ghce-strip/);
    await expect(frames.locator(".ghce-button")).toHaveCount(1);
    await expect(frames.nth(0).locator(".ghce-button")).toHaveCount(1); // in the header row
    const w = await frames.evaluateAll((fs) => fs.map((f) => Math.round(f.getBoundingClientRect().width)));
    expect(w).toEqual([40, 40, 40]);
  }
  for (const n of FULL) await expect(page.locator(`[data-board-column="${n}"].ghce-strip`)).toHaveCount(0);
});

test("grouped board: a column with a card in one lane only is not collapsed", async ({ context, page }) => {
  await open(context, page, { query: "?grouped" });
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  await page.evaluate(() => {
    const lane = [...document.querySelectorAll('[data-board-column="Triage"]')].find((f) => !f.querySelector("h2"));
    lane.querySelector(".column-drop-zone > div").insertAdjacentHTML("beforeend", '<div class="board-view-column-card" role="button" tabindex="0" aria-roledescription="draggable"><h3>One lane</h3></div>');
  });
  await expect(page.locator('[data-board-column="Triage"].ghce-strip')).toHaveCount(0, { timeout: 2000 });
  await expect(page.locator(".ghce-button")).toHaveCount(4);
});

test("grouped board whose header counts cannot be read: nothing collapses", async ({ context, page }) => {
  await open(context, page, { query: "?grouped&nocount" });
  await page.waitForTimeout(1200);
  await expect(page.locator(".ghce-strip")).toHaveCount(0);
});

test("turning the setting off restores every frame at once and makes no request", async ({ context, page }) => {
  const api = [];
  context.on("request", (r) => { if (/api\.github\.com/.test(r.url())) api.push(r.url()); });
  await open(context, page, { storage: { ghceEnabled: true, ghfwEnabled: false } });
  const worker = await backgroundWorker(context);
  const baseline = await page.evaluate(() => [...document.querySelectorAll("[data-board-column]")].map((f) => f.className.replace(/ ?ghce-[a-z]+/g, "")));
  await frame(page, "QA").locator("button.ghce-button").click();
  await expect(page.locator(".ghce-strip")).toHaveCount(4);
  await worker.evaluate(() => chrome.storage.local.set({ ghceEnabled: false }));
  await expect(page.locator(".ghce-strip, .ghce-button, .ghce-moving")).toHaveCount(0);
  await expect(page.locator("body.ghce-active")).toHaveCount(0);
  const after = await page.evaluate(() => [...document.querySelectorAll("[data-board-column]")].map((f) => [f.className, f.getAttribute("style"), Math.round(f.getBoundingClientRect().width)]));
  expect(after.map((a) => a[0])).toEqual(baseline);
  expect(after.every((a) => a[1] === null || a[1] === "")).toBe(true);
  expect(after.every((a) => a[2] === 350)).toBe(true);
  expect(api).toEqual([]);
  // and on again
  await worker.evaluate(() => chrome.storage.local.set({ ghceEnabled: true }));
  await expect(page.locator(".ghce-strip")).toHaveCount(5);
});

test("a Table layout is untouched, and Board -> Table -> Board applies and removes the strips without a reload, also with back and forward", async ({ context, page }) => {
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { window.__orig = document.getElementById("board-root")?.innerHTML; window.__navs = 0; }));
  await open(context, page);
  await expect(page.locator(".ghce-strip")).toHaveCount(5);
  await frame(page, "QA").locator("button.ghce-button").click();
  await expect(page.locator(".ghce-strip")).toHaveCount(4);
  const toTable = () => page.evaluate(() => {
    history.pushState(null, "", "/orgs/acme/projects/7/views/1");
    const tabs = document.querySelectorAll('nav[aria-label="Select view"] [role="tab"]');
    tabs[0].setAttribute("aria-selected", "true"); tabs[0].classList.add("selected");
    tabs[1].setAttribute("aria-selected", "false"); tabs[1].classList.remove("selected");
    document.getElementById("board-root").innerHTML = "<table><tr><td>row</td></tr></table>";
  });
  const toBoard = () => page.evaluate(() => {
    history.pushState(null, "", "/orgs/acme/projects/7/views/2");
    const tabs = document.querySelectorAll('nav[aria-label="Select view"] [role="tab"]');
    tabs[1].setAttribute("aria-selected", "true"); tabs[1].classList.add("selected");
    tabs[0].setAttribute("aria-selected", "false"); tabs[0].classList.remove("selected");
    document.getElementById("board-root").innerHTML = window.__orig;
  });
  await toTable();
  await expect(page.locator("body.ghce-active")).toHaveCount(0, { timeout: 3000 });
  await expect(page.locator(".ghce-strip, .ghce-button")).toHaveCount(0);
  await toBoard();
  // A new board load: the strips are back, and the column the user opened is a strip again.
  await expect(page.locator(".ghce-strip")).toHaveCount(5, { timeout: 4000 });
  await expect(frame(page, "QA")).toHaveClass(/ghce-strip/);
  // Back to the table, forward to the board.
  await toTable();
  await expect(page.locator("body.ghce-active")).toHaveCount(0, { timeout: 3000 });
  await page.evaluate(() => { document.getElementById("board-root").innerHTML = window.__orig; history.back(); });
  await page.evaluate(() => {
    const tabs = document.querySelectorAll('nav[aria-label="Select view"] [role="tab"]');
    tabs[1].setAttribute("aria-selected", "true"); tabs[1].classList.add("selected");
    tabs[0].setAttribute("aria-selected", "false"); tabs[0].classList.remove("selected");
  });
  await expect(page.locator(".ghce-strip")).toHaveCount(5, { timeout: 4000 });
});

test("a Table view on first load gets nothing", async ({ context, page }) => {
  await seedStorage(context, { ghceEnabled: true });
  await routeGithub(context, "board-collapse.html", { transform: (h) => h.replace('<div role="tab" aria-selected="false">', '<div role="tab" aria-selected="TMP">').replace('<div role="tab" aria-selected="true" class="selected">', '<div role="tab" aria-selected="false">').replace('aria-selected="TMP"', 'aria-selected="true" class="selected"') });
  await page.goto(BOARD_URL);
  await expect(page.locator("[data-board-column]").first()).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.locator(".ghce-strip, body.ghce-active")).toHaveCount(0);
});
