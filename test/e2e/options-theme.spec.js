// E2E: light and dark each use one family of surfaces, and every colour pair of
// the page frame meets its minimum contrast (computed from the built page).
import { test, expect } from "./support/extension.js";
import { openOptions, openFeaturePanel } from "./support/options.js";

const sample = (page) => page.evaluate(() => {
  const parse = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const bg = (el) => getComputedStyle(el).backgroundColor;
  const els = { body: document.body, sidebar: document.querySelector(".sidebar"), card: document.querySelector(".card") };
  const out = {};
  for (const [k, el] of Object.entries(els)) out[k] = lum(parse(bg(el)));
  const t = lum(parse(getComputedStyle(document.body).color));
  const L = Math.max(out.card, t), D = Math.min(out.card, t);
  out.contrast = (L + 0.05) / (D + 0.05);
  out.gradients = [...document.querySelectorAll("*")].filter((e) => getComputedStyle(e).backgroundImage !== "none").length;
  return out;
});

// The contrast of a pair, from computed colours (an element's colour or background, resolved through its ancestors).
const contrastOf = (page, fg, bgSel) => page.evaluate(([fgSel, bgSelector]) => {
  const parse = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const colour = (spec) => { const [sel, prop] = spec.split("|"); const el = document.querySelector(sel); return parse(getComputedStyle(el)[prop]); };
  const a = lum(colour(fgSel)), b = lum(colour(bgSelector));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}, [fg, bgSel]);

for (const scheme of ["light", "dark"]) {
  test(`${scheme}: sidebar, body and panels share one theme; no gradients`, async ({ context, page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openOptions(context, page);
    const s = await sample(page);
    for (const k of ["body", "sidebar", "card"]) {
      if (scheme === "light") expect(s[k], k).toBeGreaterThan(0.5);
      else expect(s[k], k).toBeLessThan(0.1);
    }
    expect(s.contrast).toBeGreaterThanOrEqual(4.5);
    expect(s.gradients).toBe(0);
  });

  test(`${scheme}: the header band, the switch that is on, the focus ring, the menu bar and the highlighted row meet their contrast`, async ({ context, page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openOptions(context, page);
    const pageBg = "body|backgroundColor";
    // Header text on the header band: 4.5:1.
    expect(await contrastOf(page, ".topbar|color", ".topbar|backgroundColor")).toBeGreaterThanOrEqual(4.5);
    // Switch that is on against the page background: 3:1 (an On switch: Dependency graph defaults on).
    await expect(page.locator("#feature-ghdg")).toHaveAttribute("aria-checked", "true");
    expect(await contrastOf(page, "#feature-ghdg .switch-track|backgroundColor", pageBg)).toBeGreaterThanOrEqual(3);
    // The selected menu item's bar and the focus ring: 3:1 against the page background.
    await page.locator("#feature-ghdg").focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    expect(await contrastOf(page, "#feature-ghdg|outlineColor", pageBg)).toBeGreaterThanOrEqual(3);
    const bar = await page.locator(".nav a[aria-current=page]").evaluate((e) => getComputedStyle(e).boxShadow);
    const ring = await page.locator("#feature-ghdg").evaluate((e) => getComputedStyle(e).outlineColor);
    expect(bar).toContain(ring.replace(/, 1\)$/, ")").replace("rgba", "rgb"));
    // Highlighted row: text on its background, 4.5:1.
    await openFeaturePanel(page, "ghsm");
    expect(await contrastOf(page, '.row[data-feature="ghsm"] .row-title|color', '.row[data-feature="ghsm"]|backgroundColor')).toBeGreaterThanOrEqual(4.5);
    expect(await contrastOf(page, '.row[data-feature="ghsm"] .row-desc|color', '.row[data-feature="ghsm"]|backgroundColor')).toBeGreaterThanOrEqual(4.5);
  });
}

test("the header colours are the issue's values in each theme", async ({ context, page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openOptions(context, page);
  expect(await page.locator(".topbar").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(194, 65, 12)");
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await page.locator(".topbar").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(154, 52, 18)");
  // The track animates its background (0.15s) after the scheme changes: wait for the settled colour.
  await expect.poll(() => page.locator("#feature-ghdg .switch-track").evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(189, 86, 29)");
});

test("switching the scheme on an open page re-themes everything", async ({ context, page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openOptions(context, page);
  expect((await sample(page)).sidebar).toBeGreaterThan(0.5);
  await page.emulateMedia({ colorScheme: "dark" });
  const s = await sample(page);
  expect(s.sidebar).toBeLessThan(0.1);
  expect(s.body).toBeLessThan(0.1);
  expect(s.card).toBeLessThan(0.1);
});

test("switch off state keeps 3:1 contrast against the card", async ({ context, page }) => {
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await openOptions(context, page);
    const c = await page.locator("#feature-ghbd .switch-track").evaluate((t) => {
      const lum = (s) => { const [r, g, b] = s.match(/[\d.]+/g).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const a = lum(getComputedStyle(t).backgroundColor), b = lum(getComputedStyle(t.closest(".card")).backgroundColor);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    expect(c, scheme).toBeGreaterThanOrEqual(3);
  }
});

test("the first feature row is above the fold on a laptop screen; Repository and Report an issue links are present", async ({ context, page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openOptions(context, page);
  const box = await page.locator("#features .row").first().boundingBox();
  expect(box.y).toBeLessThan(330);
  await expect(page.locator(".page-foot a")).toHaveText(["Repository", "Report an issue"]);
});
