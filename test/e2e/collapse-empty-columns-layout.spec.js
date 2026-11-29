// E2E: the geometry and look of the strips (collapse-empty-columns) at the
// widths of the visual contract, with Full-width board off and on, in the dark
// theme, with Standup mode, with the previous class naming, and the motion.
import { test, expect, routeGithub, seedStorage } from "./support/extension.js";

const BOARD_URL = "https://github.com/orgs/acme/projects/7";

async function open(context, page, { query = "", storage = { ghceEnabled: true }, width = 1500, fixture = "board-collapse.html", reducedMotion } = {}) {
  await page.setViewportSize({ width, height: 900 });
  if (reducedMotion) await page.emulateMedia({ reducedMotion });
  await seedStorage(context, storage);
  await routeGithub(context, fixture);
  await page.goto(BOARD_URL + query);
  await expect(page.locator("[data-board-column]").first()).toBeVisible();
}

const frame = (page, name) => page.locator(`[data-board-column="${name}"]`).first();
const rect = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; });
const ORDER = ["Backlog", "Triage", "Ready", "Blocked", "In progress", "QA", "Review", "Done", "Shipped", "Ideas"];
const EMPTY = ["Triage", "Blocked", "QA", "Review", "Shipped"];

for (const width of [1500, 1100, 800]) {
  for (const fw of [false, true]) {
    test(`strips are 40px with the neighbour's edges and the native 8px gap at ${width}px, Full-width board ${fw ? "on" : "off"}`, async ({ context, page }) => {
      await open(context, page, { width, storage: { ghceEnabled: true, ghfwEnabled: fw } });
      await expect(page.locator(".ghce-strip")).toHaveCount(5);
      const rects = {};
      for (const n of ORDER) rects[n] = await rect(frame(page, n));
      const evidence = JSON.stringify({ width, fw, viewport: page.viewportSize(), rects: Object.fromEntries(ORDER.map((n) => [n, [Math.round(rects[n].x), Math.round(rects[n].w), Math.round(rects[n].y), Math.round(rects[n].h)]])) });
      const full = rects.Backlog;
      for (const n of EMPTY) {
        const s = rects[n];
        expect(Math.abs(s.w - 40), evidence).toBeLessThanOrEqual(1);
        expect(Math.abs(s.y - full.y), evidence).toBeLessThanOrEqual(1);
        expect(Math.abs(s.b - full.b), evidence).toBeLessThanOrEqual(1);
      }
      for (let i = 1; i < ORDER.length; i += 1) {
        const a = rects[ORDER[i - 1]], b = rects[ORDER[i]];
        expect(Math.abs(b.x - a.r - 8), `${ORDER[i - 1]} -> ${ORDER[i]} ${evidence}`).toBeLessThanOrEqual(1); // the native gap, no overlap
      }
      if (!fw) for (const n of ["Backlog", "Ready", "In progress", "Done", "Ideas"]) expect(Math.abs(rects[n].w - 350), evidence).toBeLessThanOrEqual(1);
      else for (const n of ["Backlog", "Ready", "In progress", "Done", "Ideas"]) expect(rects[n].w, evidence).toBeGreaterThanOrEqual(149);
    });
  }
}

test("at 390px a strip is the same and the board still scrolls sideways", async ({ context, page }) => {
  await open(context, page, { width: 390, storage: { ghceEnabled: true, ghfwEnabled: false } });
  const s = await rect(frame(page, "Triage"));
  expect(Math.abs(s.w - 40)).toBeLessThanOrEqual(1);
  const sc = await page.locator("#project-items-region").evaluate((e) => [e.scrollWidth, e.clientWidth]);
  expect(sc[0], JSON.stringify(sc)).toBeGreaterThan(sc[1]);
  const first = await rect(frame(page, "Backlog"));
  const next = await rect(frame(page, "Triage"));
  expect(next.x).toBeGreaterThanOrEqual(first.r + 7);
});

test("the setting does not change the non-empty columns' widths (Full-width board off)", async ({ context, page }) => {
  await open(context, page, { storage: { ghfwEnabled: false } });
  const off = await rect(frame(page, "Ready"));
  const worker = (await import("./support/extension.js")).backgroundWorker;
  const w = await worker(context);
  await w.evaluate(() => chrome.storage.local.set({ ghceEnabled: true }));
  await expect(page.locator(".ghce-strip")).toHaveCount(5);
  await expect.poll(async () => (await rect(frame(page, "Ready"))).w).toBeCloseTo(off.w, 0);
});

test("the strip's border, radius and fill are GitHub's own frame, and the title is vertical, bottom to top", async ({ context, page }) => {
  await open(context, page, { storage: { ghceEnabled: true, ghfwEnabled: false } });
  const look = (name) => frame(page, name).evaluate((e) => { const s = getComputedStyle(e); return [s.borderTopWidth, s.borderTopColor, s.borderTopLeftRadius, s.backgroundColor]; });
  expect(await look("Triage")).toEqual(await look("Backlog"));
  const t = await frame(page, "Triage").locator(".ghce-title").evaluate((e) => { const s = getComputedStyle(e); return [s.writingMode, s.transform, s.textOverflow, s.fontWeight]; });
  expect(t[0]).toMatch(/vertical/);
  expect(t[1]).not.toBe("none");
  expect(t[2]).toBe("ellipsis");
});

for (const height of [500, 900]) {
  test(`the vertical title sits right under the count and the chevron stays at the bottom, at ${height}px height`, async ({ context, page }) => {
    await open(context, page, { storage: { ghceEnabled: true, ghfwEnabled: false } });
    await page.setViewportSize({ width: 1500, height });
    const btn = frame(page, "Triage").locator("button.ghce-button");
    await expect(btn).toBeVisible();
    const b = await rect(btn), n = await rect(btn.locator(".ghce-count")), t = await rect(btn.locator(".ghce-title")), c = await rect(btn.locator(".ghce-chevron"));
    // The painted text, not the box: a box that grows to fill the column would hide a title sitting far from the count.
    const text = await btn.locator(".ghce-title").evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const q = r.getBoundingClientRect(); return { y: q.y, b: q.bottom }; });
    const evidence = JSON.stringify({ height, button: [b.y, b.b], count: [n.y, n.b], titleBox: [t.y, t.b], titleText: [text.y, text.b], chevron: [c.y, c.b] });
    expect(text.y - n.b, evidence).toBeGreaterThanOrEqual(0);
    expect(text.y - n.b, evidence).toBeLessThanOrEqual(12);
    expect(b.b - c.b, evidence).toBeLessThanOrEqual(12);
    expect(c.y, evidence).toBeGreaterThanOrEqual(t.b - 1);
  });
}

test("a long title ends in an ellipsis; the full title is the tooltip and in the accessible name", async ({ context, page }) => {
  const long = "A very long column name that cannot fit in a strip of a board 680 pixels high at all and not even close";
  await open(context, page, { query: `?cols=Todo:2,${encodeURIComponent(long)}:0,Done:1`, storage: { ghceEnabled: true, ghfwEnabled: false } });
  const btn = page.locator("button.ghce-button");
  await expect(btn).toHaveCount(1);
  await expect(btn).toHaveAttribute("aria-label", `${long}, 0 items. Expand column`);
  await expect(btn).toHaveAttribute("title", long);
  const o = await btn.locator(".ghce-title").evaluate((e) => [e.scrollHeight > e.clientHeight, e.getBoundingClientRect().height]);
  expect(o[0]).toBe(true);
  const b = await rect(btn), t = await rect(btn.locator(".ghce-title")), c = await rect(btn.locator(".ghce-chevron"));
  expect(t.b).toBeLessThanOrEqual(c.y + 1);
  expect(b.b).toBeGreaterThanOrEqual(c.b);
});

test("dark theme: the strip's colours are Primer tokens (no light value is hard-coded) and the focus ring is #0969da", async ({ context, page }) => {
  await open(context, page, { query: "?dark", storage: { ghceEnabled: true, ghfwEnabled: false } });
  const read = () => page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const tok = (n) => css.getPropertyValue(n).trim();
    const f = document.querySelector('[data-board-column="Triage"]');
    const b = f.querySelector(".ghce-button");
    return {
      tokens: { fg: tok("--fgColor-default"), muted: tok("--fgColor-muted"), border: tok("--borderColor-default"), fill: tok("--bgColor-muted") },
      title: getComputedStyle(b.querySelector(".ghce-title")).color,
      chev: getComputedStyle(b.querySelector(".ghce-chevron")).color,
      count: getComputedStyle(b.querySelector(".ghce-count")).color,
      border: getComputedStyle(f).borderTopColor,
      fill: getComputedStyle(f).backgroundColor,
    };
  });
  const r = await read();
  const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`; };
  expect(r.title).toBe(rgb(r.tokens.fg));
  expect(r.chev).toBe(rgb(r.tokens.muted));
  expect(r.count).toBe(rgb(r.tokens.muted));
  expect(r.border).toBe(rgb(r.tokens.border));
  expect(r.fill).toBe(rgb(r.tokens.fill));
  for (const light of ["rgb(31, 35, 40)", "rgb(89, 99, 110)", "rgb(209, 217, 224)", "rgb(246, 248, 250)"]) expect([r.title, r.chev, r.border, r.fill]).not.toContain(light);
  await page.getByRole("button", { name: "Triage, 0 items. Expand column" }).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return [s.outlineWidth, s.outlineStyle, s.outlineColor, s.outlineOffset]; });
  expect(ring).toEqual(["2px", "solid", "rgb(9, 105, 218)", "-2px"]);
});

test("the strip button darkens its fill on hover and has no margin", async ({ context, page }) => {
  await open(context, page, { storage: { ghceEnabled: true, ghfwEnabled: false } });
  const btn = page.locator('[data-board-column="Triage"] button.ghce-button');
  const rest = await btn.evaluate((e) => getComputedStyle(e).backgroundColor);
  await btn.hover();
  await expect.poll(() => btn.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(rest);
  expect(await btn.evaluate((e) => getComputedStyle(e).margin)).toBe("0px");
});

test("the width change takes 150ms and is instant with prefers-reduced-motion", async ({ context, page }) => {
  await open(context, page);
  const dur = () => frame(page, "Triage").evaluate((e) => getComputedStyle(e).transitionDuration);
  expect(await dur()).toBe("0.15s");
  const seen = [];
  await page.evaluate(() => {
    window.__widths = [];
    const f = document.querySelector('[data-board-column="Triage"]');
    const tick = () => { window.__widths.push(Math.round(f.getBoundingClientRect().width)); if (window.__widths.length < 40) requestAnimationFrame(tick); };
    f.querySelector("button.ghce-button").click();
    tick();
  });
  await page.waitForTimeout(800);
  const w = await page.evaluate(() => window.__widths);
  seen.push(...w);
  expect(new Set(seen).size, JSON.stringify(seen)).toBeGreaterThan(3); // it animated through intermediate widths
});

test("with prefers-reduced-motion the strip opens in one step and has no transition", async ({ context, page }) => {
  await open(context, page, { reducedMotion: "reduce" });
  expect(await frame(page, "Triage").evaluate((e) => getComputedStyle(e).transitionDuration)).toBe("0s");
  await page.evaluate(() => {
    window.__widths = [];
    const f = document.querySelector('[data-board-column="Triage"]');
    new ResizeObserver(() => window.__widths.push(Math.round(f.getBoundingClientRect().width))).observe(f);
    f.querySelector("button.ghce-button").click();
  });
  await expect(frame(page, "Triage")).not.toHaveClass(/ghce-strip/);
  await page.waitForTimeout(400);
  const w = await page.evaluate(() => window.__widths);
  expect(w.length, JSON.stringify(w)).toBeLessThanOrEqual(2);
});

test("the previous class naming (column-frame-module__, Board-module__) collapses too", async ({ context, page }) => {
  await open(context, page, { query: "?legacy" });
  await expect(page.locator(".ghce-strip")).toHaveCount(5);
  await expect(frame(page, "Triage").locator("button.ghce-button")).toHaveAttribute("aria-label", "Triage, 0 items. Expand column");
  expect(await frame(page, "Triage").evaluate((e) => /column-frame-module__Box__/.test(e.className))).toBe(true);
});

test("the current class naming collapses too, anchored on the attribute and not on a class prefix", async ({ context, page }) => {
  await open(context, page);
  expect(await frame(page, "Triage").evaluate((e) => /ColumnFrame__/.test(e.className))).toBe(true);
  await expect(page.locator(".ghce-strip")).toHaveCount(5);
});

test("Standup mode with Full-width board on: a strip stays 40px, the full columns keep their widths, exiting Standup keeps the strip, a resize follows open and close", async ({ context, page }) => {
  await open(context, page, { fixture: "board-collapse.html", storage: { ghceEnabled: true, ghfwEnabled: true, ghsmEnabled: true } });
  await page.evaluate(() => { window.__resizes = 0; window.addEventListener("resize", () => { window.__resizes += 1; }); });
  // The board's widths settle after the first layout pass (a scrollbar can appear
  // once the strips are in): measure "before" only when two reads agree.
  let before = await rect(frame(page, "Ready"));
  await expect.poll(async () => { const r = await rect(frame(page, "Ready")); const same = Math.abs(r.w - before.w) < 0.5; before = r; return same; }, { timeout: 5000 }).toBe(true);
  // Standup's own class on the body (its layout rules for the columns apply).
  await page.evaluate(() => document.body.classList.add("ghsm-active"));
  let s, during;
  await expect.poll(async () => {
    s = await rect(frame(page, "Triage"));
    during = await rect(frame(page, "Ready"));
    return Math.abs(s.w - 40) <= 1 && Math.abs(during.w - before.w) <= 2;
  }, { timeout: 3000, message: () => JSON.stringify({ strip: s?.w, before: before.w, during: during?.w, vw: 1500 }) }).toBe(true);
  await page.evaluate(() => document.body.classList.remove("ghsm-active"));
  await page.waitForTimeout(300);
  expect(Math.abs((await rect(frame(page, "Triage"))).w - 40)).toBeLessThanOrEqual(1);
  const base = await page.evaluate(() => window.__resizes);
  await frame(page, "Triage").locator("button.ghce-button").click();
  await expect.poll(() => page.evaluate(() => window.__resizes)).toBeGreaterThan(base);
});

for (const query of ["", "?legacy"]) {
  test(`Standup mode with Full-width board off: a strip stays 40px (${query || "current naming"})`, async ({ context, page }) => {
    await open(context, page, { fixture: "board-collapse.html", query, storage: { ghceEnabled: true, ghfwEnabled: false, ghsmEnabled: true } });
    await page.evaluate(() => document.body.classList.add("ghsm-active"));
    await page.waitForTimeout(300);
    // Standup's own column rules (flex 1 1 0, min-width 150px) apply to the frames.
    const s = await rect(frame(page, "Triage"));
    expect(Math.abs(s.w - 40), JSON.stringify({ strip: s.w })).toBeLessThanOrEqual(1);
  });
}
