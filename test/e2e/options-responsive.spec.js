// E2E: no sideways scroll or clipping on either menu item, in any open panel or
// token state, light and dark, desktop to phone; the panel is full width below
// the header on a phone and scrolls inside.
import { test, expect } from "./support/extension.js";
import { openOptions, openFeaturePanel, PANEL_FEATURES } from "./support/options.js";
import { CLASSIC } from "./support/tokens.js";

const SEED = {
  githubTokens: [{ id: "d", name: "Work", owner: "", token: CLASSIC }, { id: "o", name: "Acme", owner: "acme-org", token: CLASSIC }],
  defaultTokenId: "d",
  ghqjEnabled: true,
  quickCreateShortcuts: [{ label: "New bug", url: "https://github.com/a/b/issues/new", project: "a/1", color: "#0969da", icon: "plus" }],
};

const overflow = (page) => page.evaluate(() => {
  const vw = window.innerWidth;
  const off = [...document.querySelectorAll(".panel-view:not([hidden]) :is(button, input, select, .switch, .opt-btn), .nav a, #feature-panel:not([hidden]) :is(button, input, select, .switch)")]
    .filter((e) => e.getClientRects().length)
    .filter((e) => {
      if (e.closest(".nav") && getComputedStyle(e.closest(".nav")).overflowX === "auto") return false;
      const r = e.getBoundingClientRect();
      return r.left < -0.5 || r.right > vw + 0.5;
    })
    .map((e) => e.id || e.className || e.textContent);
  const fp = document.getElementById("feature-panel");
  return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, panel: fp.hidden ? 0 : fp.scrollWidth - fp.clientWidth, off };
});

for (const scheme of ["light", "dark"]) {
  for (const width of [1280, 800, 390, 320]) {
    test(`${scheme} ${width}px: Features, every panel and the tokens page fit`, async ({ context, page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 800 });
      const worker = await openOptions(context, page);
      await worker.evaluate((s) => chrome.storage.local.set(s), SEED);
      await page.reload();
      await page.locator("#tokens[data-loaded]").waitFor({ state: "attached" });
      expect(await overflow(page), `features ${width}`).toEqual({ page: 0, panel: 0, off: [] });
      for (const f of Object.keys(PANEL_FEATURES)) {
        await openFeaturePanel(page, f);
        expect(await overflow(page), `${f} at ${width}`).toEqual({ page: 0, panel: 0, off: [] });
        if (width <= 720) {
          const g = await page.evaluate(() => { const p = document.getElementById("feature-panel"); const r = p.getBoundingClientRect(); const h = document.querySelector(".topbar").getBoundingClientRect(); return { share: r.width / document.documentElement.clientWidth, top: r.top - h.bottom, footIn: document.getElementById("fp-foot").getBoundingClientRect().bottom <= window.innerHeight + 0.5 }; });
          expect(g.share).toBeGreaterThanOrEqual(0.99);
          expect(Math.abs(g.top)).toBeLessThanOrEqual(1);
          expect(g.footIn).toBe(true);
        }
        await page.keyboard.press("Escape");
      }
      await page.locator('.nav a[href="#tokens-section"]').click();
      expect(await overflow(page), `tokens ${width}`).toEqual({ page: 0, panel: 0, off: [] });
      await page.locator("#tokens-more-all > summary").click();
      expect(await overflow(page), `tokens more ${width}`).toEqual({ page: 0, panel: 0, off: [] });
      await page.locator('#token-list [data-act="edit"]').click();
      await expect(page.locator("#token-panel")).toBeVisible();
      expect(await overflow(page), `token panel ${width}`).toEqual({ page: 0, panel: 0, off: [] });
      if (width <= 1023) {
        const g = await page.evaluate(() => { const r = document.getElementById("token-panel").getBoundingClientRect(); const h = document.querySelector(".topbar").getBoundingClientRect(); return { share: r.width / document.documentElement.clientWidth, top: r.top - h.bottom }; });
        expect(g.share).toBeGreaterThanOrEqual(0.99);
        expect(Math.abs(g.top)).toBeLessThanOrEqual(1);
      }
    });
  }
}

test("a feature row at 320px wraps its description above Options and the switch; nothing is crushed", async ({ context, page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openOptions(context, page);
  const m = await page.evaluate(() => {
    const row = document.querySelector('.row[data-feature="ghsm"]');
    const t = row.querySelector(".row-text").getBoundingClientRect();
    const o = row.querySelector(".opt-btn").getBoundingClientRect();
    const s = row.querySelector(".switch").getBoundingClientRect();
    return { stacked: o.top >= t.bottom - 1, sameLine: Math.abs(o.top + o.height / 2 - (s.top + s.height / 2)) <= 2, optionsWidth: o.width, switchWidth: s.width, textWidth: t.width };
  });
  expect(m.stacked).toBe(true);
  expect(m.sameLine).toBe(true);
  expect(m.optionsWidth).toBeGreaterThan(60);
  expect(m.switchWidth).toBeGreaterThan(50);
  expect(m.textWidth).toBeGreaterThan(200);
});

test("a long unbroken status does not scroll the page just above the tab breakpoint", async ({ context, page }) => {
  await page.setViewportSize({ width: 760, height: 800 });
  await openOptions(context, page, "#tokens-section");
  const scroll = await page.evaluate(() => {
    const s = document.querySelector("#tokens-status");
    s.className = "status error";
    s.textContent = "Token cannot access " + "a".repeat(120);
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
  expect(scroll).toBe(0);
});

test("the panel footer stays visible while a tall panel scrolls inside", async ({ context, page }) => {
  await page.setViewportSize({ width: 390, height: 500 });
  const worker = await openOptions(context, page);
  await worker.evaluate((s) => chrome.storage.local.set(s), { quickCreateShortcuts: Array.from({ length: 6 }, (_, i) => ({ label: `S${i}`, url: "https://github.com/a/b/issues/new", project: "", color: "#0969da", icon: "plus" })) });
  await page.reload();
  await openFeaturePanel(page, "quick-create");
  const m = await page.evaluate(() => {
    const body = document.querySelector(".fp-body");
    const foot = document.getElementById("fp-foot").getBoundingClientRect();
    return { scrolls: body.scrollHeight > body.clientHeight, footBottom: foot.bottom, vh: window.innerHeight };
  });
  expect(m.scrolls).toBe(true);
  expect(m.footBottom).toBeLessThanOrEqual(m.vh + 0.5);
  await expect(page.locator("#save-shortcuts")).toBeInViewport();
});
