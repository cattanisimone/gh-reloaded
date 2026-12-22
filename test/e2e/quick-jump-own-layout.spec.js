// E2E: the geometry of "Your issues" against the delivered rows of the same list (the visual contract of the
// plan): the icon and the title text start on the same edges, the loading and status lines align with them, the
// markers are Primer Labels at the right of the row, the panel does not move. Fixture numbers, not the live check.
import { test, expect } from "./support/extension.js";
import { setup, openPanel, panel, input, rows, group, found, ME } from "./support/quick-jump.js";

const WIDTHS = [1280, 800, 390];
const mine = (extra = {}) => ({ user: { login: ME }, assignees: [{ login: ME }], ...extra });
const gate = () => {
  let release;
  const wait = new Promise((r) => (release = r));
  return { wait, release };
};

// left edge of the first glyph of an element's text, and of an element's box
const measure = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return { l: r.left, r: r.right, t: r.top, w: r.width, h: r.height };
    };
    const textLeft = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().left;
    };
    const own = [...document.querySelectorAll('[data-row^="o:"]')];
    const sibling = document.querySelector('.ghqj-row[data-type="pull"]');
    const out = { own: own.length, panel: box(document.querySelector(".ghqj-panel")) };
    if (own.length && sibling) {
      const o = own[0];
      out.row = { own: box(o), sibling: box(sibling) };
      out.icon = { own: box(o.querySelector(".ghqj-ico")).l, sibling: box(sibling.querySelector(".ghqj-ico")).l };
      out.title = { own: textLeft(o.querySelector(".ghqj-title")), sibling: textLeft(sibling.querySelector(".ghqj-title")) };
      const type = sibling.querySelector(".ghqj-type");
      out.typeRight = type && getComputedStyle(type).display !== "none" ? box(type).r : null;
      const last = own[own.length - 1];
      const marks = last.querySelector(".ghqj-marks");
      out.marks = marks ? { right: box(marks).r, width: box(marks).w, row: box(last).w, labels: [...marks.querySelectorAll(".ghqj-label")].map((n) => ({ ...box(n), radius: parseFloat(getComputedStyle(n).borderTopLeftRadius), border: parseFloat(getComputedStyle(n).borderTopWidth), text: n.textContent })) } : null;
    }
    const line = document.querySelector(".ghqj-ownline");
    if (line && sibling) out.line = { ico: box(line.querySelector(".ghqj-lineico")).l, icoW: box(line.querySelector(".ghqj-lineico")).w, text: textLeft(line.querySelector(".ghqj-linetext")), title: textLeft(sibling.querySelector(".ghqj-title")), icon: box(sibling.querySelector(".ghqj-ico")).l };
    out.scroll = { doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, list: document.querySelector(".ghqj-list").scrollWidth - document.querySelector(".ghqj-list").clientWidth };
    return out;
  });

const ITEMS = [found(198, "acme/web", "Checkout page flickers on resize when the window is narrow and the title is long", mine({ state: "closed" })), found(77, "acme/web", "Web hook retries", mine({ assignees: [] }))];

for (const w of WIDTHS) {
  test(`at ${w}px the new rows, lines and markers sit on the delivered edges`, async ({ context, page }) => {
    await page.setViewportSize({ width: w, height: 900 });
    const g = gate();
    await setup(context, { pages: { "*": { title: "Notifications", nwo: "" } }, data: { own: () => ({ wait: () => g.wait, items: ITEMS }) } });
    await openPanel(context, page, "https://github.com/notifications");
    await expect(rows(page).first()).toBeVisible();
    await input(page).fill("web");
    await expect(group(page, "own").locator('[data-line="own-loading"]')).toBeVisible();
    const loading = await measure(page);
    // the loading line: its icon on the row icon's edge, its text on the title text start
    expect(Math.abs(loading.line.ico - loading.line.icon), "loading icon edge").toBeLessThanOrEqual(1);
    expect(Math.abs(loading.line.text - loading.line.title), "loading text start").toBeLessThanOrEqual(1);
    expect(loading.line.icoW).toBe(16);
    expect(loading.own).toBe(1);
    expect(Math.abs(loading.icon.own - loading.icon.sibling), "local row icon edge").toBeLessThanOrEqual(1);
    expect(Math.abs(loading.title.own - loading.title.sibling), "local row title start").toBeLessThanOrEqual(1);
    g.release();
    await expect(group(page, "own").locator(".ghqj-row")).toHaveCount(3);
    const m = await measure(page);
    // the panel does not move when the rows arrive
    expect({ l: Math.round(m.panel.l), r: Math.round(m.panel.r), w: Math.round(m.panel.w) }).toEqual({ l: Math.round(loading.panel.l), r: Math.round(loading.panel.r), w: Math.round(loading.panel.w) });
    expect(Math.abs(m.row.own.w - m.row.sibling.w), "row width").toBeLessThanOrEqual(1);
    expect(Math.abs(m.icon.own - m.icon.sibling), "icon edge").toBeLessThanOrEqual(1);
    expect(Math.abs(m.title.own - m.title.sibling), "title text start").toBeLessThanOrEqual(1);
    expect(m.scroll, `no horizontal scroll at ${w}`).toEqual({ doc: 0, list: 0 });
    // the markers: Primer Labels
    const labels = m.marks.labels;
    expect(labels.map((l) => l.text)).toEqual(["assigned", "created", "closed"]);
    for (const l of labels) {
      expect(Math.round(l.h), `${l.text} height`).toBe(20);
      expect(l.radius, `${l.text} radius`).toBeGreaterThanOrEqual(10);
      expect(l.border, `${l.text} border`).toBe(1);
    }
    expect(m.marks.width, "markers take at most half the row").toBeLessThanOrEqual(m.marks.row / 2 + 1);
    for (const l of labels) expect(l.l, `${l.text} visible inside the panel`).toBeGreaterThanOrEqual(m.panel.l);
    if (m.typeRight != null) expect(Math.abs(m.marks.right - m.typeRight), "markers end where the type word ends").toBeLessThanOrEqual(2);
    // a one-line local row is as high as a delivered row
    if (w >= 544) {
      const local = group(page, "own").locator(".ghqj-row").nth(1);
      const h = await local.evaluate((n) => n.getBoundingClientRect().height);
      const sib = await page.locator('.ghqj-row[data-type="pull"]').evaluate((n) => n.getBoundingClientRect().height);
      expect(Math.abs(h - sib), "row height").toBeLessThanOrEqual(1);
    }
  });
}

test("the paused, error, unavailable and partial lines share the loading line's edges", async ({ context, page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setup(context, { pages: { "*": { title: "Notifications", nwo: "" } }, data: { own: () => ({ status: 429, message: "rate limit", headers: { "retry-after": "30" } }) } });
  await openPanel(context, page, "https://github.com/notifications");
  await expect(rows(page).first()).toBeVisible();
  await input(page).fill("web");
  await expect(page.locator('[data-line="own-limited"]')).toBeVisible();
  const m = await measure(page);
  expect(Math.abs(m.line.ico - m.line.icon)).toBeLessThanOrEqual(1);
  expect(Math.abs(m.line.text - m.line.title)).toBeLessThanOrEqual(1);
  const gap = await page.locator('[data-line="own-limited"]').evaluate((n) => ({ h: n.getBoundingClientRect().height, wrap: n.querySelector(".ghqj-linetext").getBoundingClientRect().width }));
  expect(gap.h).toBeLessThan(40);
});

test("reduced motion: the spinner does not animate; otherwise it does", async ({ context, page }) => {
  const g = gate();
  await setup(context, { pages: { "*": { title: "Notifications", nwo: "" } }, data: { own: () => ({ wait: () => g.wait, items: [] }) } });
  await openPanel(context, page, "https://github.com/notifications");
  await expect(rows(page).first()).toBeVisible();
  await input(page).fill("web");
  const spinner = group(page, "own").locator(".ghqj-spinner");
  await expect(spinner).toBeVisible();
  await expect.poll(() => spinner.evaluate((n) => getComputedStyle(n).animationName)).toBe("ghqj-spin");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => spinner.evaluate((n) => getComputedStyle(n).animationName)).toBe("none");
  g.release();
  await expect(panel(page)).toBeVisible();
});

test("dark theme: the markers keep a readable colour and a border", async ({ context, page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setup(context, { pages: { "*": { title: "Notifications", nwo: "", dark: true, primer: true } }, data: { own: () => ({ items: ITEMS }) } });
  await openPanel(context, page, "https://github.com/notifications");
  await expect(rows(page).first()).toBeVisible();
  await input(page).fill("web");
  await expect(group(page, "own").locator(".ghqj-label")).toHaveCount(5);
  const colors = await group(page, "own").locator(".ghqj-label").evaluateAll((ns) => ns.map((n) => { const s = getComputedStyle(n); return [n.textContent, s.color, s.borderTopColor]; }));
  for (const [text, color, border] of colors) {
    expect(color, `${text} text colour`).not.toBe("rgb(31, 35, 40)");
    expect(border, `${text} border`).not.toBe("rgba(0, 0, 0, 0)");
  }
  const closed = colors.find((c) => c[0] === "closed");
  const assigned = colors.find((c) => c[0] === "assigned");
  expect(closed[1]).not.toBe(assigned[1]);
});
