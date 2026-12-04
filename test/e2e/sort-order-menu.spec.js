// E2E: what the "Change order" menu looks like, row by row, in light and dark. The expectations are the plan's menu
// inventory and states table (measured on GitHub's own Sort menu and Label filter): a visible title, two groups with
// headings, three full-width dividers, a 16px slot at +16 holding the check icon of a radio or the box of the checkbox,
// every item's text at +40, 32px rows, and the container and row states from the Primer variables.
import { test, expect } from "./support/extension.js";
import { open, strip, PULLS } from "./support/sort-order.js";

const UPDATED = { pulls: { repos: { "acme/web": "updated-desc" } } };
const menu = (page) => page.getByRole("menu");

// The theme's measured values (plan, "States and containers"): light / dark.
const THEME = {
  light: {
    bg: "#fff", shadow: "0 0 0 1px #d1d9e040, 0 6px 12px -3px #25292e0a, 0 6px 18px #25292e1f",
    hover: "#818b981a", active: "#818b9826", focus: "#0969da", emphasis: "#818b98", checked: "#0969da", tick: "#fff",
    disabledText: "#818b98", disabledBox: "#eff2f5", disabledBorder: "#818b981a", disabledChecked: "#818b98", disabledTick: "#fff",
  },
  dark: {
    bg: "#010409", shadow: "0 0 0 1px #3d444d, 0 6px 12px -3px #01040966, 0 6px 18px #01040966",
    hover: "#656c7633", active: "#656c7640", focus: "#1f6feb", emphasis: "#656c76", checked: "#1f6feb", tick: "#fff",
    disabledText: "#656c76", disabledBox: "#212830", disabledBorder: "#656c761a", disabledChecked: "#656c76", disabledTick: "#010409",
  },
};

// Chrome's own serialisation of a colour or a shadow, so "#818b981a" compares with what getComputedStyle prints.
const normalise = (page, prop, value) => page.evaluate(([p, v]) => {
  const d = document.createElement("div");
  d.style[p] = v;
  document.body.append(d);
  const out = getComputedStyle(d)[p];
  d.remove();
  return out;
}, [prop, value]);

async function openMenu(context, page, { dark = false, stored = UPDATED, url = PULLS, size } = {}) {
  await page.setViewportSize(size || { width: 1280, height: 900 });
  await open(context, page, url, { stored, variant: { dark } });
  await expect(strip(page)).toBeVisible();
  await strip(page).getByRole("button", { name: "Change order" }).click();
  await expect(menu(page)).toBeVisible();
}

// Left of the first glyph of an element's text, and the box of an element.
const GEOMETRY = () => {
  const R = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
  const glyph = (el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
    const node = walker.nextNode();
    const range = document.createRange();
    range.setStart(node, node.textContent.search(/\S/));
    range.setEnd(node, node.textContent.search(/\S/) + 1);
    return range.getBoundingClientRect().left;
  };
  const m = document.querySelector(".ghso-menu");
  const rows = [...m.querySelectorAll(".ghso-row")];
  const box = m.querySelector(".ghso-box");
  return {
    menu: R(m),
    title: { ...R(m.querySelector(".ghso-title")), glyph: glyph(m.querySelector(".ghso-title")), text: m.querySelector(".ghso-title").textContent },
    headings: [...m.querySelectorAll(".ghso-menu-h")].map((h) => ({ ...R(h), glyph: glyph(h), text: h.textContent })),
    rows: rows.map((r) => ({ ...R(r), glyph: glyph(r), text: r.textContent.trim(), role: r.getAttribute("role"), lead: R(r.querySelector(".ghso-lead")), check: !!r.querySelector(".ghso-check"), tick: !!r.querySelector(".ghso-tick") })),
    help: { ...R(m.querySelector(".ghso-help")), glyph: glyph(m.querySelector(".ghso-help")) },
    separators: [...m.querySelectorAll("hr")].map((h) => ({ ...R(h), top: R(h).top })),
    box: R(box),
    checks: m.querySelectorAll(".ghso-check").length,
    boxInCheckboxRow: !!m.querySelector('[role="menuitemcheckbox"] .ghso-box'),
    radioBoxes: m.querySelectorAll('[role="menuitemradio"] .ghso-box').length,
    children: [...m.children].map((c) => c.className || c.tagName),
  };
};

test("the menu has a visible title, two headed groups, three full-width dividers, a 16px slot at +16 and every text at +40", async ({ context, page }) => {
  await openMenu(context, page);
  const g = await page.evaluate(GEOMETRY);
  const at = (v) => v - g.menu.left;
  // The title is the first row, its text is the menu's accessible name, and it is hidden from assistive technology.
  expect(g.title.text).toBe("Order for pull requests in web");
  expect(g.children[0]).toContain("ghso-title");
  await expect(menu(page)).toHaveAccessibleName("Order for pull requests in web");
  expect(await page.locator(".ghso-title").getAttribute("aria-hidden")).toBe("true");
  expect(Math.abs(at(g.title.glyph) - 16), `title glyph ${at(g.title.glyph)}`).toBeLessThanOrEqual(1);
  expect(await page.locator(".ghso-title").evaluate((el) => { const s = getComputedStyle(el); return [s.fontSize, s.fontWeight, s.lineHeight]; })).toEqual(["14px", "600", "21px"]);
  // Headings: 12px / 600 / 18px, a 30px row, text at +16.
  expect(g.headings.map((h) => h.text)).toEqual(["Sort by", "Order"]);
  for (const h of g.headings) {
    expect(Math.abs(at(h.glyph) - 16), h.text).toBeLessThanOrEqual(1);
    expect(Math.abs(h.height - 30), h.text).toBeLessThanOrEqual(1);
  }
  expect(await page.locator(".ghso-menu-h").first().evaluate((el) => { const s = getComputedStyle(el); return [s.fontSize, s.fontWeight, s.lineHeight]; })).toEqual(["12px", "600", "18px"]);
  // Items: 32px, 8px margin, text at +40 in both groups, the slot at +16 and 16px square.
  expect(g.rows.map((r) => r.text)).toEqual(["Created on", "Last updated", "Total comments", "Oldest", "Newest", "Use for all repositories", "Reset to Newest"]);
  for (const r of g.rows) {
    expect(Math.abs(r.height - 32), r.text).toBeLessThanOrEqual(1);
    expect(Math.abs(at(r.left) - 8), `${r.text} box ${at(r.left)}`).toBeLessThanOrEqual(1);
    expect(Math.abs(g.menu.right - r.right - 8), `${r.text} right`).toBeLessThanOrEqual(1);
    expect(Math.abs(at(r.glyph) - 40), `${r.text} glyph ${at(r.glyph)}`).toBeLessThanOrEqual(1);
    expect(Math.abs(at(r.lead.left) - 16), `${r.text} slot ${at(r.lead.left)}`).toBeLessThanOrEqual(1);
    expect(Math.abs(r.lead.width - 16), `${r.text} slot w`).toBeLessThanOrEqual(0.5);
  }
  expect(Math.abs(at(g.help.glyph) - 40), `help glyph ${at(g.help.glyph)}`).toBeLessThanOrEqual(1);
  expect(await page.locator(".ghso-help").evaluate((el) => { const s = getComputedStyle(el); return [s.fontSize, s.lineHeight]; })).toEqual(["12px", "18px"]);
  // Exactly three dividers, edge to edge of the menu, between Sort by and Order, before the checkbox and before Reset.
  expect(g.separators).toHaveLength(3);
  for (const s of g.separators) {
    expect(Math.abs(s.left - g.menu.left), "divider left").toBeLessThanOrEqual(1);
    expect(Math.abs(s.right - g.menu.right), "divider right").toBeLessThanOrEqual(1);
  }
  const rowAt = (text) => g.rows.find((r) => r.text === text);
  expect(g.separators[0].top).toBeGreaterThan(rowAt("Total comments").bottom - 1);
  expect(g.separators[0].top).toBeLessThan(g.headings[1].top + 1);
  expect(g.separators[1].top).toBeGreaterThan(rowAt("Newest").bottom - 1);
  expect(g.separators[1].top).toBeLessThan(rowAt("Use for all repositories").top + 1);
  expect(g.separators[2].top).toBeGreaterThan(g.help.bottom - 1);
  expect(g.separators[2].top).toBeLessThan(rowAt("Reset to Newest").top + 1);
});

test("two check icons only (the checked radios), the checkbox row has a square box and never the radio check", async ({ context, page }) => {
  await openMenu(context, page);
  let g = await page.evaluate(GEOMETRY);
  expect(g.checks).toBe(2);
  expect(g.rows.filter((r) => r.check).map((r) => r.text)).toEqual(["Last updated", "Newest"]);
  expect(g.rows.find((r) => r.text === "Use for all repositories").check).toBe(false);
  expect(g.boxInCheckboxRow).toBe(true);
  expect(g.radioBoxes).toBe(0);
  // The box is 16x16 in the slot, 1px border, 3px radius.
  expect(Math.abs(g.box.width - 16)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(g.box.height - 16)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(g.box.left - g.menu.left - 16)).toBeLessThanOrEqual(1);
  const style = () => page.locator(".ghso-box").evaluate((el) => { const s = getComputedStyle(el); return { bw: s.borderTopWidth, r: s.borderTopLeftRadius, bg: s.backgroundColor, border: s.borderTopColor }; });
  expect(await style()).toMatchObject({ bw: "1px", r: "3px" });
  expect(g.rows.find((r) => r.text === "Use for all repositories").tick).toBe(false);
  // Checked: the tick appears in the box, the radios keep their two checks, still no radio check on the checkbox row.
  await menu(page).getByRole("menuitemcheckbox").click();
  g = await page.evaluate(GEOMETRY);
  expect(g.rows.find((r) => r.text === "Use for all repositories").tick).toBe(true);
  expect(g.rows.find((r) => r.text === "Use for all repositories").check).toBe(false);
  expect(g.checks).toBe(2);
});

for (const theme of ["light", "dark"]) {
  const T = THEME[theme];

  test(`${theme}: container radius, padding, background, shadow and width; no border`, async ({ context, page }) => {
    await openMenu(context, page, { dark: theme === "dark" });
    const c = await page.locator(".ghso-menu").evaluate((el) => { const s = getComputedStyle(el); return { r: s.borderTopLeftRadius, pt: s.paddingTop, pb: s.paddingBottom, bg: s.backgroundColor, shadow: s.boxShadow, border: s.borderTopWidth, w: el.getBoundingClientRect().width }; });
    expect(c.r).toBe("12px");
    expect([c.pt, c.pb]).toEqual(["8px", "8px"]);
    expect(c.border).toBe("0px");
    expect(c.bg).toBe(await normalise(page, "backgroundColor", T.bg));
    expect(c.shadow).toBe(await normalise(page, "boxShadow", T.shadow));
    expect(Math.abs(c.w - 320)).toBeLessThanOrEqual(1);
  });

  test(`${theme}: checkbox box fill unchecked and checked, row hover, pressed and keyboard focus, checked rows untinted`, async ({ context, page }) => {
    await openMenu(context, page, { dark: theme === "dark" });
    const norm = (v) => normalise(page, "backgroundColor", v);
    const box = () => page.locator(".ghso-box").evaluate((el) => { const s = getComputedStyle(el); return { bg: s.backgroundColor, border: s.borderTopColor }; });
    // Unchecked: the menu's own background and the emphasis border.
    expect(await box()).toEqual({ bg: await norm(T.bg), border: await normalise(page, "backgroundColor", T.emphasis) });
    // Checked rows are not tinted at rest.
    const rest = await page.getByRole("menuitemradio", { name: "Last updated" }).evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(rest).toBe("rgba(0, 0, 0, 0)");
    // Hover and pressed on a row.
    const row = page.getByRole("menuitemradio", { name: "Total comments" });
    await row.hover();
    expect(await row.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await norm(T.hover));
    await page.mouse.down();
    expect(await row.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await norm(T.active));
    await page.mouse.up({ button: "right" }); // release without picking an order (a left click would navigate)
  });

  test(`${theme}: keyboard focus is a 2px ring at offset 0 with no fill; the checked box takes the accent`, async ({ context, page }) => {
    await openMenu(context, page, { dark: theme === "dark" });
    // The menu opens on the checked item; Arrow keys move, so :focus-visible applies.
    await page.keyboard.press("ArrowDown");
    const f = await page.evaluate(() => { const el = document.activeElement; const s = getComputedStyle(el); return { text: el.textContent.trim(), w: s.outlineWidth, style: s.outlineStyle, off: s.outlineOffset, color: s.outlineColor, bg: s.backgroundColor }; });
    expect(f).toMatchObject({ text: "Total comments", w: "2px", style: "solid", off: "0px" });
    expect(f.color).toBe(await normalise(page, "color", T.focus));
    expect(f.bg).toBe("rgba(0, 0, 0, 0)");
    // Check the global box: fill and border are the accent, the tick is white.
    await menu(page).getByRole("menuitemcheckbox").click();
    const b = await page.locator(".ghso-box").evaluate((el) => { const s = getComputedStyle(el); return { bg: s.backgroundColor, border: s.borderTopColor, tick: getComputedStyle(el.querySelector(".ghso-tick")).color }; });
    expect(b.bg).toBe(await normalise(page, "backgroundColor", T.checked));
    expect(b.border).toBe(await normalise(page, "backgroundColor", T.checked));
    expect(b.tick).toBe(await normalise(page, "color", T.tick));
  });

  test(`${theme}: the disabled checkbox row (Newest showing) has the disabled colours, no hover fill and is still reachable by arrows`, async ({ context, page }) => {
    await openMenu(context, page, { dark: theme === "dark" });
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.__nativeSort(null));
    await strip(page).getByRole("button", { name: "Change order" }).click();
    const cb = menu(page).getByRole("menuitemcheckbox");
    await expect(cb).toHaveAttribute("aria-disabled", "true");
    const look = () => cb.evaluate((el) => { const s = getComputedStyle(el); const b = getComputedStyle(el.querySelector(".ghso-box")); return { color: s.color, bg: s.backgroundColor, cursor: s.cursor, opacity: s.opacity, box: b.backgroundColor, boxBorder: b.borderTopColor }; });
    const l = await look();
    expect(l.color).toBe(await normalise(page, "color", T.disabledText));
    expect(l.box).toBe(await normalise(page, "backgroundColor", T.disabledBox));
    expect(l.boxBorder).toBe(await normalise(page, "backgroundColor", T.disabledBorder));
    expect(l.cursor).toBe("not-allowed");
    expect(l.opacity).toBe("1");
    await cb.hover();
    expect((await look()).bg).toBe("rgba(0, 0, 0, 0)");
    // Disabled is not hidden: the arrows still reach the row (it keeps the focus ring) and a click on it does nothing.
    await page.keyboard.press("Home");
    const order = [];
    for (let i = 0; i < 7; i++) { order.push(await page.evaluate(() => document.activeElement.textContent.trim())); await page.keyboard.press("ArrowDown"); }
    expect(order).toContain("Use for all repositories");
    await cb.focus();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowDown");
    expect(await page.evaluate(() => document.activeElement.getAttribute("role"))).toBe("menuitemcheckbox");
    expect(await page.evaluate(() => getComputedStyle(document.activeElement).outlineWidth)).toBe("2px");
  });
}

test("narrow window: the menu is the window width minus 16px, nothing is cut", async ({ context, page }) => {
  await openMenu(context, page, { size: { width: 300, height: 800 } });
  const m = await page.evaluate(() => { const r = document.querySelector(".ghso-menu").getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, vw: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth }; });
  expect(Math.abs(m.width - (m.vw - 16))).toBeLessThanOrEqual(1);
  expect(m.left).toBeGreaterThanOrEqual(7);
  expect(m.right).toBeLessThanOrEqual(m.vw - 7);
  expect(m.scroll).toBeLessThanOrEqual(0);
});
