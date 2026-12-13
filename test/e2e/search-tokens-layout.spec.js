// E2E: Issue search tokens, layout contract (13) on a fixture whose box structure mirrors the live probe: anchor,
// width, heights, 24x24 targets, the native buttons' sizes and centring, Save view, the Reset row, the empty field,
// no horizontal scroll, and the same geometry on four class namings.
import { test, expect } from "./support/extension.js";
import { open, q, COMPOSED, THREE, geometry, lineCount, layer, tokens, input, editor, NAMING, boxHeight } from "./support/search-tokens.js";

const SAVE = { saveview: true };
const near = (a, b, d = 1) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(d);

async function textStart(page) {
  return page.evaluate(() => {
    const i = document.querySelector("#issues-index-filter-input");
    const cs = getComputedStyle(i);
    return i.getBoundingClientRect().left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
  });
}

// What the contract says for one state of the page: `lines` is checked first so a fixture that wraps differently fails loudly.
async function contract(page, lines, opts = {}) {
  if (opts.exact !== false) expect(await lineCount(page)).toBe(lines);
  const g = await geometry(page);
  const H = g.box.h;
  if (lines === 1) near(H, 32, 0);
  else if (opts.exact !== false) near(H, 32 + 28 * (lines - 1), 2 + (lines - 1) * 2);
  else near(H, g.layer.h + 2, 1); // a wrapped OR group makes the line count nominal: the box holds the layer
  // anchor: the first item's left border box is the native text start; the layer's top sits inside the field's top border
  near(g.first.x, await textStart(page), 1);
  near(g.layer.y - g.box.y, 1, 1);
  // width: from the text start to the clear button's left edge
  near(g.layer.r, g.clear.x, 1);
  expect(g.layer.w / (g.clear.x - (await textStart(page)))).toBeGreaterThanOrEqual(0.98);
  // native buttons: size unchanged, vertically centred, neither stretched nor pinned to the top
  near(g.clear.w, 28, 0);
  near(g.clear.h, 28, 0);
  near(g.search.w, 32, 0);
  near(g.search.h, 32, 0);
  near(g.clear.y - g.box.y, (H - 28) / 2, 1);
  near(g.search.y - g.box.y, (H - 32) / 2, 1);
  // Save view keeps 32px and is centred
  if (g.saveview) {
    near(g.saveview.h, 32, 0);
    near(g.saveview.y - g.row.y, (H - 32) / 2, 1);
    if (H > 32.5) expect(g.rowStyle).toContain("align-items: center");
  }
  // targets: × 24x24 over the token's top, right and bottom border; token 24 high; Add 24 high
  const t = await page.evaluate(() => [...document.querySelectorAll(".ghst-token")].map((tk) => {
    const a = tk.getBoundingClientRect();
    const x = tk.querySelector(".ghst-remove").getBoundingClientRect();
    return { th: a.height, xw: x.width, xh: x.height, dt: x.top - a.top, dr: x.right - a.right, db: x.bottom - a.bottom, radius: getComputedStyle(tk).borderTopLeftRadius, border: getComputedStyle(tk).borderTopWidth };
  }));
  expect(t.length).toBeGreaterThan(0);
  for (const k of t) {
    near(k.th, 24, 0);
    near(k.xw, 24, 0);
    near(k.xh, 24, 0);
    near(k.dt, 0, 0);
    near(k.dr, 0, 0);
    near(k.db, 0, 0);
    expect(k.radius).toBe("6px");
    expect(k.border).toBe("1px");
  }
  const add = await page.locator(".ghst-add").evaluate((e) => { const r = e.getBoundingClientRect(); return [r.width, r.height]; });
  near(add[1], 24, 0);
  expect(add[0]).toBeGreaterThanOrEqual(24);
  // nothing scrolls sideways; the list is below the field
  expect(g.scrollWidth).toBe(g.viewport);
  expect(g.list.y).toBeGreaterThanOrEqual(g.box.b);
  // Reset: right edge = the landmark's, 24 high, one column gap (12px) under the search row
  near(g.reset.r, g.row.r, 1); // the search row's right edge: the landmark's when signed out, the Save view button's when signed in
  near(g.reset.h, 24, 0);
  near(g.resetRow.y - g.row.b, 12, 1);
  // the native text is covered: the layer's background is opaque
  expect(await layer(page).evaluate((e) => getComputedStyle(e).backgroundColor)).not.toMatch(/rgba\(.*,\s*0\)|transparent/);
  return g;
}

test("13: 1280 px, composed query: two lines, anchor, width, targets, centred native buttons, Save view and Reset", async ({ context, page }) => {
  await open(context, page, q(COMPOSED), { variant: SAVE, viewport: { width: 1280, height: 900 } });
  await expect(layer(page)).toBeVisible();
  await contract(page, 2);
});

test("13: 800 px: three lines, H = 88, ⊗ and search at 30 / 28, Reset under the field, popover editor", async ({ context, page }) => {
  await open(context, page, q(THREE), { variant: SAVE, viewport: { width: 800, height: 900 } });
  await expect(layer(page)).toBeVisible();
  const g = await contract(page, 3);
  near(g.box.h, 88, 3);
  near(g.clear.y - g.box.y, 30, 1);
  near(g.search.y - g.box.y, 28, 1);
  near(g.saveview.y - g.row.y, 28, 1);
  await tokens(page).first().click();
  await expect(editor(page)).toBeVisible();
  await expect(editor(page)).not.toHaveClass(/ghst-card/);
});

test("13: 390 px: five or more lines, nothing cut, no horizontal scroll, the editor is a full-width card", async ({ context, page }) => {
  await open(context, page, q(COMPOSED), { variant: SAVE, viewport: { width: 390, height: 900 } });
  await expect(layer(page)).toBeVisible();
  const lines = await lineCount(page);
  expect(lines).toBeGreaterThanOrEqual(5);
  await contract(page, lines, { exact: false });
  // no token, × or parenthesis is cut: every item sits inside the layer's box
  const cut = await page.evaluate(() => {
    const l = document.querySelector(".ghst-layer").getBoundingClientRect();
    return [...document.querySelectorAll(".ghst-layer *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < l.left - 0.5 || r.right > l.right + 0.5); }).length;
  });
  expect(cut).toBe(0);
  await tokens(page).first().click();
  await expect(editor(page)).toHaveClass(/ghst-card/);
  const [e, lm] = await page.evaluate(() => [document.querySelector(".ghst-editor").getBoundingClientRect().width, document.querySelector('[role="search"]').getBoundingClientRect().width]);
  near(e, lm, 1);
});

test("13: one line, 1280 px: default view keeps the native 32px field and the row exactly as without the feature", async ({ context, page }) => {
  await open(context, page, "https://github.com/acme/web/issues", { variant: SAVE, viewport: { width: 1280, height: 900 } });
  await expect(layer(page)).toBeVisible();
  const g = await geometry(page);
  near(g.box.h, 32, 0);
  expect(g.rowStyle).toBeNull();
  expect(g.boxStyle).toBeNull();
  near(g.saveview.y - g.row.y, 0, 0);
  near(g.clear.y - g.box.y, 2, 1);
  near(g.search.y - g.box.y, 0, 1);
});

test("13: an emptied field has no ⊗: the layer holds only + Add condition and ends at the field's inner right edge; the ⊗ comes back with text", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug"), { viewport: { width: 1280, height: 900 } });
  await expect(layer(page)).toBeVisible();
  await input(page).focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Delete");
  await expect(page.locator(".clearButton__zWB3bC")).toHaveCount(0);
  await page.locator("h1").click();
  await expect(layer(page)).toBeVisible();
  await expect(tokens(page)).toHaveCount(0);
  await expect(layer(page).getByRole("button", { name: "+ Add condition" })).toBeVisible();
  const g = await geometry(page);
  near(g.layer.r, g.box.r - 2, 1);
  await input(page).focus();
  await page.keyboard.type("is:issue ");
  await expect(page.locator(".clearButton__zWB3bC")).toHaveCount(1);
  await page.locator("h1").click();
  await expect(tokens(page)).toHaveCount(1);
  const g2 = await geometry(page);
  near(g2.layer.r, g2.clear.x, 1);
});

test("13: the same geometry on the live class names, a different hash, the old prefixed naming and plain names", async ({ context, page }) => {
  const runs = {};
  for (const naming of Object.keys(NAMING)) {
    const p = await context.newPage();
    await open(context, p, q(COMPOSED), { naming, variant: SAVE, viewport: { width: 1280, height: 900 } });
    await expect(p.locator(".ghst-layer")).toBeVisible();
    const g = await geometry(p);
    runs[naming] = { names: await p.locator(".ghst-token").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label"))), layer: g.layer, first: g.first, h: g.box.h, clear: g.clear, search: g.search };
    await p.close();
  }
  for (const naming of ["hash", "prefixed", "plain"]) {
    expect(runs[naming].names).toEqual(runs.live.names);
    for (const key of ["layer", "first", "clear", "search"]) {
      for (const k of ["x", "y", "w", "h"]) near(runs[naming][key][k], runs.live[key][k], 0.5);
    }
    near(runs[naming].h, runs.live.h, 0);
  }
});

test("13b: states of the token, ×, + Add condition and Reset, light and dark: the Primer values; the focus ring is 2px at offset -2px", async ({ context, page }) => {
  test.slow(); // light and dark, every state of four controls: about 23s alone, over the 30s default on a busy runner
  const VALUES = {
    light: { hover: "rgba(129, 139, 152, 0.1)", active: "rgba(129, 139, 152, 0.15)", border: "rgb(209, 217, 224)", bg: "rgb(255, 255, 255)", muted: "rgb(89, 99, 110)", def: "rgb(31, 35, 40)", accent: "rgb(9, 105, 218)", ring: "rgb(9, 105, 218)" },
    dark: { hover: "rgba(101, 108, 118, 0.2)", active: "rgba(101, 108, 118, 0.25)", border: "rgb(61, 68, 77)", bg: "rgb(13, 17, 23)", muted: "rgb(145, 152, 161)", def: "rgb(240, 246, 252)", accent: "rgb(68, 147, 248)", ring: "rgb(31, 111, 235)" },
  };
  for (const theme of ["light", "dark"]) {
    const v = VALUES[theme];
    const p = theme === "light" ? page : await context.newPage();
    await open(context, p, q("is:issue label:bug"), { variant: { dark: theme === "dark" }, viewport: { width: 1280, height: 900 } });
    await expect(p.locator(".ghst-layer")).toBeVisible();
    const token = p.locator(".ghst-token").nth(1);
    const x = token.locator(".ghst-remove");
    const add = p.locator(".ghst-add");
    const read = (loc, props) => loc.evaluate((e, ps) => Object.fromEntries(ps.map((k) => [k, getComputedStyle(e)[k]])), props);
    // rest
    expect(await read(token, ["backgroundColor", "borderTopColor", "color"])).toMatchObject({ backgroundColor: v.bg, borderTopColor: v.border });
    expect(await read(x, ["backgroundColor", "color"])).toMatchObject({ backgroundColor: "rgba(0, 0, 0, 0)", color: v.muted });
    expect(await read(add, ["backgroundColor", "borderTopStyle", "color"])).toMatchObject({ backgroundColor: "rgba(0, 0, 0, 0)", borderTopStyle: "dashed", color: v.muted });
    expect((await read(p.locator(".ghst-reset"), ["color", "textDecorationLine"]))).toMatchObject({ color: v.accent, textDecorationLine: "none" });
    // hover
    await token.locator(".ghst-f").hover();
    expect((await read(token, ["backgroundColor"])).backgroundColor).toBe(v.hover);
    await x.hover();
    expect((await read(x, ["backgroundColor", "color"]))).toMatchObject({ backgroundColor: v.hover, color: v.def });
    expect((await read(token, ["backgroundColor"])).backgroundColor).toBe(v.bg); // not tinted while its × is hovered
    await add.hover();
    expect((await read(add, ["backgroundColor", "color"]))).toMatchObject({ backgroundColor: v.hover, color: v.def });
    await p.locator(".ghst-reset").hover();
    expect((await read(p.locator(".ghst-reset"), ["textDecorationLine"])).textDecorationLine).toBe("underline");
    // pressed: read while the button is down, then release away from the control (no click)
    await token.locator(".ghst-f").hover();
    await p.mouse.down();
    expect((await read(token, ["backgroundColor"])).backgroundColor).toBe(v.active);
    await p.mouse.move(5, 5);
    await p.mouse.up();
    await x.hover();
    await p.mouse.down();
    expect((await read(x, ["backgroundColor"])).backgroundColor).toBe(v.active);
    await p.mouse.move(5, 5);
    await p.mouse.up();
    await add.hover();
    await p.mouse.down();
    expect((await read(add, ["backgroundColor"])).backgroundColor).toBe(v.active);
    await p.mouse.move(5, 5);
    await p.mouse.up();
    expect(new URL(p.url()).searchParams.get("q")).toBe("is:issue label:bug");
    await expect(p.locator(".ghst-editor")).toHaveCount(0);
    // keyboard focus: Tab from the input to the token group, to + Add and on to Reset: a 2px ring at offset -2px
    await p.locator("#issues-index-filter-input").focus();
    await p.keyboard.press("Tab");
    const ring = (loc) => loc.evaluate((e) => { const s = getComputedStyle(e); return [s.outlineStyle, s.outlineWidth, s.outlineOffset, s.outlineColor]; });
    expect(await ring(p.locator(".ghst-token").first())).toEqual(["solid", "2px", "-2px", v.ring]);
    await p.keyboard.press("Tab");
    await expect(add).toBeFocused();
    expect(await ring(add)).toEqual(["solid", "2px", "-2px", v.ring]);
    await p.keyboard.press("Tab"); // ⊗
    await p.keyboard.press("Tab"); // search
    await p.keyboard.press("Tab"); // Reset
    await expect(p.locator(".ghst-reset")).toBeFocused();
    expect(await ring(p.locator(".ghst-reset"))).toEqual(["solid", "2px", "-2px", v.ring]);
    // no Tab or arrow key ever focuses a ×; a pointer click shows no ring
    expect(await p.evaluate(() => document.activeElement?.classList.contains("ghst-remove"))).toBe(false);
    if (p !== page) await p.close();
  }
});
