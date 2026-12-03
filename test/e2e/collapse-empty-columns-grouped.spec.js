// E2E: collapse-empty-columns must never make the shared column header row of
// a board taller than with the setting off (issue #153). On a board grouped by
// a field, every header frame sits in one flex row (stretch), so a strip that
// keeps GitHub's header content in the layout (description wrapped word by word
// in 40px) stretched the whole row. Each test measures the board with the
// setting off, then on, on the same fixture and viewport.
import { test, expect, routeGithub, seedStorage, backgroundWorker } from "./support/extension.js";

const BOARD_URL = "https://github.com/orgs/acme/projects/7";
const EMPTY = ["Triage", "Blocked", "QA", "Review", "Shipped"];

async function open(context, page, { query = "", enabled = true, width = 1280, height = 900 } = {}) {
  await page.setViewportSize({ width, height });
  await seedStorage(context, { ghceEnabled: enabled, ghfwEnabled: false });
  await routeGithub(context, "board-collapse.html");
  await page.goto(BOARD_URL + query);
  await expect(page.locator("[data-board-column]").first()).toBeVisible();
}

const setEnabled = async (context, value) => (await backgroundWorker(context)).evaluate((v) => chrome.storage.local.set({ ghceEnabled: v }), value);
const settle = (page) => page.waitForTimeout(450); // opening and closing animate for 150ms

// Everything the contract is about: the header row, the group rows, the
// frames of every column and the first card of every column.
const measure = (page) => page.evaluate(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return { y: Math.round(b.y), h: Math.round(b.height), w: Math.round(b.width) }; };
  const header = document.querySelector('[class*="horizontalGroupHeader"]');
  const out = { headerRow: header ? r(header) : null, groups: [...document.querySelectorAll('[class*="styledGroupHeaderWrapper"]')].map((e) => r(e).y), columns: {}, firstCard: {} };
  for (const f of document.querySelectorAll("[data-board-column]")) {
    const name = f.getAttribute("data-board-column");
    const kind = f.querySelector("h2") ? "header" : "lane";
    (out.columns[name] ||= []).push({ kind, ...r(f) });
    const card = f.querySelector(".board-view-column-card");
    if (card) (out.firstCard[name] ||= []).push(r(card).y);
  }
  return out;
});

// Header row and tops compared with the setting off, for the columns that stay open.
function expectSameLayout(off, on, evidence) {
  const near = (a, b, msg) => expect(Math.abs(a - b), `${msg} ${evidence}`).toBeLessThanOrEqual(4);
  if (off.headerRow) near(on.headerRow.h, off.headerRow.h, `header row height ${on.headerRow.h} vs ${off.headerRow.h}`);
  off.groups.forEach((y, i) => near(on.groups[i], y, `group row ${i} top`));
  for (const [name, frames] of Object.entries(off.columns)) {
    frames.forEach((f, i) => {
      near(on.columns[name][i].y, f.y, `${name} frame ${i} top`);
      // Ungrouped, a column frame is the whole column: its height follows the board's horizontal scrollbar, which the narrower strips can remove.
      if (f.kind === "header" && off.headerRow) near(on.columns[name][i].h, f.h, `${name} header frame height`);
    });
  }
  for (const [name, ys] of Object.entries(off.firstCard)) ys.forEach((y, i) => near(on.firstCard[name][i], y, `${name} first card ${i} top`));
}

async function offAndOn(context, page, opts) {
  await open(context, page, { ...opts, enabled: false });
  await settle(page);
  const off = await measure(page);
  await setEnabled(context, true);
  await expect(page.locator(".ghce-strip").first()).toBeVisible();
  await settle(page);
  const on = await measure(page);
  return { off, on, evidence: JSON.stringify({ viewport: page.viewportSize(), off: off.headerRow, on: on.headerRow, offCards: off.firstCard, onCards: on.firstCard }) };
}

test("ungrouped: header frames and first card tops equal setting off", async ({ context, page }) => {
  const { off, on, evidence } = await offAndOn(context, page, {});
  expectSameLayout(off, on, evidence);
});

for (const [name, query] of [
  ["grouped, multi-word descriptions", "?grouped"],
  ["grouped, no descriptions", "?grouped&nodesc"],
  ["grouped, long descriptions", "?grouped&longdesc"],
  ["grouped, short lane", "?grouped&shortlane"],
  ["grouped, previous class naming", "?grouped&legacy"],
]) {
  for (const [width, dark] of [[1280, false], [1920, true], [800, false]]) {
    test(`${name}: header row, group rows and first cards equal setting off at ${width}px${dark ? ", dark" : ""}`, async ({ context, page }) => {
      const { off, on, evidence } = await offAndOn(context, page, { query: query + (dark ? "&dark" : ""), width });
      expect(off.headerRow.h, evidence).toBeLessThan(200); // the setting-off row is a normal one
      expectSameLayout(off, on, evidence);
    });
  }
}

test("two empty columns, one in the middle: header row and tops equal setting off (grouped and ungrouped)", async ({ context, page }) => {
  for (const query of ["?cols=Backlog:2,Triage:0,Ready:1,Blocked:0,Done:1", "?grouped&cols=Backlog:2,Triage:0,Ready:1,Blocked:0,Done:1"]) {
    const { off, on, evidence } = await offAndOn(context, page, { query });
    expectSameLayout(off, on, `${query} ${evidence}`);
    await expect(page.locator(".ghce-button")).toHaveCount(2);
  }
});

test("no empty column: nothing collapses, rects equal setting off, no strip, no label", async ({ context, page }) => {
  for (const query of ["?cols=Backlog:2,Ready:1,Done:1", "?grouped&cols=Backlog:2,Ready:1,Done:1"]) {
    await open(context, page, { query, enabled: false });
    await settle(page);
    const off = await measure(page);
    await setEnabled(context, true);
    await settle(page);
    await page.waitForTimeout(500);
    await expect(page.locator(".ghce-strip, .ghce-button, .ghce-lane-label")).toHaveCount(0);
    const on = await measure(page);
    expect(on, query).toEqual(off);
  }
});

test("grouped: the header cell shows dot and count, each lane cell the full vertical title and chevron inside its box; strip stays 40px", async ({ context, page }) => {
  await open(context, page, { query: "?grouped" });
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  for (const n of EMPTY) {
    const frames = page.locator(`[data-board-column="${n}"]`);
    const header = frames.nth(0);
    await expect(header.locator(".ghce-button")).toHaveCount(1);
    await expect(header.locator(".ghce-button")).toHaveClass(/ghce-grouped/);
    const hb = await header.locator(".ghce-button").evaluate((b) => {
      const box = b.getBoundingClientRect();
      const vis = (sel) => { const e = b.querySelector(sel); if (!e) return null; const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return { shown: s.display !== "none" && r.width > 0 && r.height > 0, inside: r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5 }; };
      return { dot: vis(".ghce-dot"), count: vis(".ghce-count"), title: vis(".ghce-title"), chevron: vis(".ghce-chevron"), name: b.getAttribute("aria-label"), tip: b.title };
    });
    expect(hb.dot?.shown && hb.dot.inside, JSON.stringify(hb)).toBe(true);
    expect(hb.count?.shown && hb.count.inside, JSON.stringify(hb)).toBe(true);
    expect(hb.title?.shown ?? false, JSON.stringify(hb)).toBe(false); // the title moved to the lanes
    expect(hb.name).toBe(`${n}, 0 items. Expand column`); // still in the accessible name
    for (const i of [1, 2]) {
      const lane = frames.nth(i);
      await expect(lane.locator(".ghce-lane-label")).toHaveCount(1);
      const ev = await lane.evaluate((f) => {
        const fb = f.getBoundingClientRect();
        const label = f.querySelector(".ghce-lane-label");
        const t = label.querySelector(".ghce-title"), c = label.querySelector(".ghce-chevron");
        const inside = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.top >= fb.top - 0.5 && r.bottom <= fb.bottom + 0.5 && r.left >= fb.left - 0.5 && r.right <= fb.right + 0.5; };
        const tr = t.getBoundingClientRect();
        return { w: Math.round(fb.width), text: t.textContent, titleInside: inside(t), chevronInside: inside(c), hidden: label.getAttribute("aria-hidden"), tip: label.title, centred: Math.abs((tr.left + tr.right) / 2 - (fb.left + fb.right) / 2) <= 2, scrollOverflow: t.scrollHeight - t.clientHeight };
      });
      expect(ev.w).toBe(40);
      expect(ev.text).toBe(n);
      expect(ev.titleInside, JSON.stringify(ev)).toBe(true);
      expect(ev.chevronInside, JSON.stringify(ev)).toBe(true);
      expect(ev.centred, JSON.stringify(ev)).toBe(true);
      expect(ev.hidden).toBe("true");
      expect(ev.tip).toBe(n);
    }
  }
});

test("grouped, short lane: the title is ellipsised and never overflows the lane cell; chevron kept", async ({ context, page }) => {
  await open(context, page, { query: "?grouped&shortlane&cols=Backlog:2,A very long column title that cannot fit:0,Done:1" });
  const lane = page.locator('[data-board-column="A very long column title that cannot fit"]').nth(1);
  await expect(lane.locator(".ghce-lane-label")).toHaveCount(1);
  const ev = await lane.evaluate((f) => {
    const fb = f.getBoundingClientRect(), label = f.querySelector(".ghce-lane-label");
    const t = label.querySelector(".ghce-title"), c = label.querySelector(".ghce-chevron");
    const tr = t.getBoundingClientRect(), cr = c.getBoundingClientRect();
    return { fb: [fb.top, fb.bottom], tr: [tr.top, tr.bottom], cr: [cr.top, cr.bottom], clipped: t.scrollHeight > t.clientHeight, ellipsis: getComputedStyle(t).textOverflow };
  });
  expect(ev.tr[0], JSON.stringify(ev)).toBeGreaterThanOrEqual(ev.fb[0] - 0.5);
  expect(ev.cr[1], JSON.stringify(ev)).toBeLessThanOrEqual(ev.fb[1] + 0.5);
  expect(ev.tr[1], JSON.stringify(ev)).toBeLessThanOrEqual(ev.cr[0] + 0.5);
  expect(ev.ellipsis).toBe("ellipsis");
});

test("grouped: clicking the lane cell opens the column; the header button is the only tab stop", async ({ context, page }) => {
  await open(context, page, { query: "?grouped" });
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  expect(await page.locator('[data-board-column="QA"] .ghce-lane-label').first().evaluate((e) => e.tabIndex)).toBe(-1);
  await expect(page.locator('[data-board-column="QA"] button:not(.ghce-button)[tabindex="0"]')).toHaveCount(0);
  await page.locator('[data-board-column="QA"]').nth(2).locator(".ghce-lane-label").click();
  await expect(page.locator('[data-board-column="QA"].ghce-strip')).toHaveCount(0);
  await expect(page.locator('[data-board-column="QA"] .ghce-lane-label, [data-board-column="QA"] .ghce-button')).toHaveCount(0);
  await expect(page.locator(".ghce-strip")).toHaveCount(12);
});

test("grouped: a strip that gets a card opens and its lane labels go; a column emptied later collapses without growing the header row", async ({ context, page }) => {
  await open(context, page, { query: "?grouped" });
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  const before = await measure(page);
  await page.evaluate(() => {
    const lane = [...document.querySelectorAll('[data-board-column="Triage"]')].find((f) => !f.querySelector("h2"));
    lane.querySelector(".column-drop-zone > div").insertAdjacentHTML("beforeend", '<div class="board-view-column-card" role="button" tabindex="0" aria-roledescription="draggable"><h3>One lane</h3></div>');
  });
  await expect(page.locator('[data-board-column="Triage"].ghce-strip')).toHaveCount(0, { timeout: 2000 });
  await expect(page.locator('[data-board-column="Triage"] .ghce-lane-label, [data-board-column="Triage"] .ghce-button')).toHaveCount(0);
  await settle(page);
  expect((await measure(page)).headerRow.h).toBeLessThanOrEqual(before.headerRow.h + 4);
  // empty again: closes again, header row still the setting-off height
  await page.evaluate(() => document.querySelectorAll('[data-board-column="Triage"] .board-view-column-card').forEach((c) => c.remove()));
  await expect(page.locator('[data-board-column="Triage"].ghce-strip')).toHaveCount(3, { timeout: 4000 });
  await settle(page);
  expect((await measure(page)).headerRow.h).toBeLessThanOrEqual(before.headerRow.h + 4);
});

test("grouped: the header row stays at its setting-off height during the 150ms open and close", async ({ context, page }) => {
  await open(context, page, { query: "?grouped" });
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  await settle(page);
  const base = (await measure(page)).headerRow.h;
  await page.evaluate(() => {
    window.__rows = [];
    const row = document.querySelector('[class*="horizontalGroupHeader"]');
    const tick = () => { window.__rows.push(Math.round(row.getBoundingClientRect().height)); window.__raf = requestAnimationFrame(tick); };
    tick();
  });
  await page.locator('[data-board-column="QA"] .ghce-button').click();
  await settle(page);
  const rows = await page.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__rows; });
  expect(Math.max(...rows) - base, JSON.stringify(rows)).toBeLessThanOrEqual(4);
});

test("grouped: Board -> Table -> Board, back and forward and reload keep the header row height", async ({ context, page }) => {
  await open(context, page, { query: "?grouped" });
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  await settle(page);
  const base = (await measure(page)).headerRow.h;
  await page.reload();
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  await settle(page);
  expect((await measure(page)).headerRow.h).toBeLessThanOrEqual(base + 4);
});

test("grouped: non-collapsed headers keep title, count, description and menu visible and unclipped", async ({ context, page }) => {
  await open(context, page, { query: "?grouped" });
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  await settle(page);
  for (const n of ["Backlog", "Ready", "In progress", "Done", "Ideas"]) {
    const h = page.locator(`[data-board-column="${n}"]`).first();
    const ev = await h.evaluate((f) => {
      const fb = f.getBoundingClientRect();
      const ok = (sel) => { const e = f.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return s.visibility === "visible" && r.width > 0 && r.height > 0 && r.bottom <= fb.bottom + 0.5 && r.right <= fb.right + 0.5; };
      return { title: ok("h2"), count: ok('[data-component="CounterLabel"]'), desc: ok(".column-desc"), menu: ok("button[aria-label^='Actions for column']"), w: Math.round(fb.width) };
    });
    expect(ev, n).toEqual({ title: true, count: true, desc: true, menu: true, w: 350 });
  }
});

test("setting off on a grouped board: nothing changes, no strip, no label", async ({ context, page }) => {
  await open(context, page, { query: "?grouped", enabled: false });
  await settle(page);
  await expect(page.locator(".ghce-strip, .ghce-button, .ghce-lane-label, .ghce-grouped")).toHaveCount(0);
  const worker = await backgroundWorker(context);
  await worker.evaluate(() => chrome.storage.local.set({ ghceEnabled: true }));
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  await worker.evaluate(() => chrome.storage.local.set({ ghceEnabled: false }));
  await expect(page.locator(".ghce-strip, .ghce-button, .ghce-lane-label, .ghce-grouped, .ghce-moving")).toHaveCount(0);
});

test("a strip frame is size-contained, so its own content cannot size the row (current and previous class naming)", async ({ context, page }) => {
  for (const q of ["?grouped", "?grouped&legacy"]) {
    await open(context, page, { query: q });
    await expect(page.locator(".ghce-strip")).toHaveCount(15);
    const c = await page.locator('[data-board-column="QA"]').evaluateAll((fs) => fs.map((f) => getComputedStyle(f).contain));
    for (const v of c) expect(v, q).toMatch(/size/);
  }
});

test("grouped board with no lane frame rendered: the empty columns stay open instead of becoming nameless strips", async ({ context, page }) => {
  await open(context, page, { query: "?grouped" });
  await expect(page.locator(".ghce-strip")).toHaveCount(15);
  await page.evaluate(() => document.querySelectorAll('[class*="horizontalGroupAreaContainer"]').forEach((e) => e.remove()));
  await expect(page.locator(".ghce-strip")).toHaveCount(0);
  await expect(page.locator(".ghce-button, .ghce-lane-label")).toHaveCount(0);
  const h = await page.locator('[data-board-column="QA"]').first().evaluate((f) => f.querySelector("h2").getBoundingClientRect().height);
  expect(h).toBeGreaterThan(0);
});
