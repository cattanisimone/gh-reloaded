// E2E: Resolved conversations on Files changed, layout. The control is measured against the
// native gear button of the same toolbar row (a default small Primer button) and every native
// control is compared before (feature switched off) and after, at the widths of the visual
// contract, in light and dark. The fixture's layout mirrors the live toolbar: a flex row with an
// 8px gap whose title gives way, a counter box that goes below 400px.
import { test, expect } from "./support/extension.js";
import { FILES, ctl, region, gear, toolbar, setup } from "./support/resolved-files.js";

test.setTimeout(60_000);

const SIZES = [
  { w: 1500, h: 900, compact: false },
  { w: 1280, h: 900, compact: false },
  { w: 1100, h: 900, compact: false },
  { w: 1280, h: 900, compact: true, panel: true },
  { w: 800, h: 900, compact: true },
  { w: 768, h: 900, compact: true },
  { w: 390, h: 800, compact: true },
  { w: 320, h: 800, compact: true },
];

// Every control of the toolbar row, by what it is.
const geometry = (page) =>
  page.evaluate(() => {
    const r = (e) => {
      if (!e) return null;
      const b = e.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right };
    };
    const tb = document.querySelector("section[class*='stickyHeader']");
    const find = (sel) => tb.querySelector(sel);
    const label = (txt) => [...tb.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || b.textContent).trim().startsWith(txt));
    const c = find('button[data-ghrcf="btn"]');
    const cs = c && getComputedStyle(c);
    return {
      toolbar: r(tb),
      ctl: r(c),
      rall: r(find('button[data-ghrra="btn"]')), // Resolve all (N), Collapse's right neighbour since #190
      icon: (() => {
        const i = c && c.querySelector(".ghrcf-icon");
        const b = i && i.getBoundingClientRect();
        return i ? { display: getComputedStyle(i).display, w: b.width, h: b.height } : null;
      })(),
      label: (() => {
        const l = c && c.querySelector(".ghrcf-label");
        if (!l) return null;
        const range = document.createRange();
        range.selectNodeContents(l);
        return { text: range.getBoundingClientRect().width, padL: cs.paddingLeft, padR: cs.paddingRight };
      })(),
      style: cs && { radius: cs.borderTopLeftRadius, border: cs.borderTopWidth, mL: cs.marginLeft, mR: cs.marginRight, fontFamily: cs.fontFamily },
      tree: r(label("Show file tree")),
      counter: r(find("[class*='file-controls']")),
      afterCounter: (() => {
        let n = find("[class*='file-controls']");
        n = n && n.nextElementSibling;
        while (n && getComputedStyle(n).display === "none") n = n.nextElementSibling;
        return r(n);
      })(),
      review: r(find("[data-review]")),
      gear: r(find("[data-gear]")),
      comments: r(find("button.comments")),
      overflow: { toolbar: tb.scrollWidth - tb.clientWidth, doc: document.documentElement.scrollWidth - window.innerWidth },
    };
  });

for (const dark of [false, true]) {
  for (const s of SIZES) {
    if (dark && ![1280, 768, 320].includes(s.w)) continue;
    const name = `${s.w}px${s.panel ? " with the Comments panel" : ""}, ${dark ? "dark" : "light"}: ${s.compact ? "icon-only" : "label"}, native controls keep their place`;
    test(name, async ({ context, page }) => {
      await setup(context, { storage: { ghrcEnabled: false } });
      await page.setViewportSize({ width: s.w, height: s.h });
      await page.goto(`${FILES}?lines=40${s.panel ? "&panel" : ""}${dark ? "&dark" : ""}`);
      await expect(toolbar(page)).toBeVisible();
      await page.waitForTimeout(300);
      await expect(ctl(page)).toHaveCount(0);
      const before = await geometry(page);
      const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
      await worker.evaluate(() => chrome.storage.local.set({ ghrcEnabled: true }));
      await expect(ctl(page)).toHaveCount(1);
      await expect(ctl(page)).toBeVisible();
      const after = await geometry(page);
      const ctx = JSON.stringify({ w: s.w, ctl: after.ctl, counter: after.counter, review: after.review });

      // Native-looking: the gear button's height, the Primer radius and border, no margin, inherited font.
      expect(Math.abs(after.ctl.h - after.gear.h), `height ${ctx}`).toBeLessThanOrEqual(0.5);
      expect(Math.abs(after.ctl.h - 28), `28px ${ctx}`).toBeLessThanOrEqual(0.5);
      expect(after.style.radius).toBe("6px");
      expect(after.style.border).toBe("1px");
      expect(after.style.mL).toBe("0px");
      expect(after.style.mR).toBe("0px");
      const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
      expect(after.style.fontFamily).toBe(bodyFont);

      // Label or icon, decided by the toolbar's own width (the panel narrows the toolbar, not the window).
      expect(after.toolbar.w < 900, `toolbar ${after.toolbar.w}`).toBe(s.compact);
      if (s.compact) expect(Math.abs(after.ctl.w - after.ctl.h), `square ${ctx}`).toBeLessThanOrEqual(0.5);
      else expect(after.ctl.w, `hugs the label ${ctx}`).toBeGreaterThan(110);
      if (!s.compact) expect(after.ctl.w).toBeLessThan(180);
      if (s.compact) {
        // Icon-only: the icon is shown at 16px.
        expect(after.icon.display, `icon ${ctx}`).toBe("block");
        expect(after.icon.w).toBe(16);
      } else {
        // Labelled: text only (the icon would repeat the label), 0 12px padding, 1px border.
        expect(after.icon.display, `no icon next to the label ${ctx}`).toBe("none");
        expect(after.icon.w).toBe(0);
        expect(after.label.padL).toBe("12px");
        expect(after.label.padR).toBe("12px");
        expect(after.ctl.w, `no wider than text + 24px padding + 2px border ${ctx}`).toBeLessThanOrEqual(after.label.text + 24 + 2 + 1);
      }
      await expect(page.getByRole("button", { name: "Collapse all resolved", exact: true })).toHaveCount(1);

      // The toolbar keeps its height and nothing overflows; every native control keeps its x.
      expect(after.toolbar.h).toBe(before.toolbar.h);
      expect(after.toolbar.y).toBe(before.toolbar.y);
      expect(after.overflow.toolbar).toBeLessThanOrEqual(0);
      expect(after.overflow.doc).toBeLessThanOrEqual(0);
      for (const k of ["tree", "counter", "review", "gear", "comments"]) {
        expect(Math.abs(after[k].x - before[k].x), `${k} x ${ctx}`).toBeLessThanOrEqual(1);
        expect(Math.abs(after[k].w - before[k].w), `${k} width ${ctx}`).toBeLessThanOrEqual(1);
      }

      // The parent's gap spaces it: Collapse's right neighbour is Resolve all (N) (#190), 8px away, and the counter box
      // (an empty flex item of the row when GitHub hides the counter) is 8px after that, as the toolbar keeps between its own controls.
      const next = after.counter;
      expect(Math.abs(after.rall.x - after.ctl.right - 8), `gap to Resolve all ${ctx}`).toBeLessThanOrEqual(1);
      expect(Math.abs(next.x - after.rall.right - 8), `Resolve all's gap to the counter ${ctx}`).toBeLessThanOrEqual(1);
      expect(Math.abs(after.afterCounter.x - after.counter.right - 8), "the counter's own gap to its right neighbour").toBeLessThanOrEqual(1);
      expect(after.ctl.right, `no overlap ${ctx}`).toBeLessThanOrEqual(after.rall.x);
    });
  }
}

test("icon-only: the label is the accessible name and the tooltip shows on hover and on keyboard focus only", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 768, height: 800 });
  await page.goto(FILES);
  await expect(ctl(page)).toHaveAttribute("data-compact", "true");
  await expect(page.getByRole("button", { name: "Collapse all resolved", exact: true })).toHaveCount(1);
  const tip = () => ctl(page).evaluate((b) => ({ visibility: getComputedStyle(b, "::after").visibility, text: getComputedStyle(b, "::after").content }));
  expect((await tip()).visibility).toBe("hidden");
  await ctl(page).hover();
  await expect.poll(async () => (await tip()).visibility).toBe("visible");
  expect((await tip()).text).toContain("Collapse all resolved");
  await page.mouse.move(5, 400);
  await expect.poll(async () => (await tip()).visibility).toBe("hidden");
  await page.getByRole("button", { name: "All commits" }).focus().catch(() => {});
  await page.keyboard.press("Tab");
  await expect(ctl(page)).toBeFocused();
  await expect.poll(async () => (await tip()).visibility).toBe("visible");
  // After Expand the name follows the label.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Expand all resolved", exact: true })).toHaveCount(1);
});

test("the status region adds nothing: filled after an action, every control keeps its x and the gap", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(FILES);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  const before = await geometry(page);
  await ctl(page).click();
  await expect(region(page)).toHaveText("3 resolved conversations collapsed");
  await expect(ctl(page)).toHaveText("Expand all resolved");
  const after = await geometry(page);
  // The label changed width; only what is left of the control may move (the title gives way).
  for (const k of ["tree", "counter", "review", "gear", "comments"]) expect(Math.abs(after[k].x - before[k].x), k).toBeLessThanOrEqual(0.5);
  expect(Math.abs(after.rall.x - after.ctl.right - 8)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(after.counter.x - after.rall.right - 8)).toBeLessThanOrEqual(0.5);
  // Collapse's own label never moves Resolve all (N): the row is right-packed and Collapse is on its left.
  expect(Math.abs(after.rall.x - before.rall.x), "Resolve all x").toBeLessThanOrEqual(0.5);
  expect(Math.abs(after.rall.w - before.rall.w), "Resolve all width").toBeLessThanOrEqual(0.5);
  expect(await region(page).evaluate((e) => getComputedStyle(e).position)).toBe("absolute");
  const pos = await region(page).evaluate((e) => ({ w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height }));
  expect(pos).toEqual({ w: 1, h: 1 });
  expect(await ctl(page).evaluate((b) => b.previousElementSibling === document.querySelector('[data-ghrcf="status"]'))).toBe(true);
});

test("the sticky toolbar after scrolling keeps the control in the same place", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${FILES}?lines=150`);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  const top = await geometry(page);
  await page.evaluate(() => window.scrollTo(0, 2000));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1900);
  const stuck = await geometry(page);
  expect(stuck.toolbar.y).toBe(0);
  expect(Math.abs(stuck.ctl.x - top.ctl.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(stuck.ctl.y - top.ctl.y)).toBeLessThanOrEqual(1);
  await expect(ctl(page)).toHaveCount(1);
  await expect(ctl(page)).toBeInViewport();
});

// States, in each theme: the control's computed colours equal the native gear button's in the
// same state (Primer's variables decide the direction, darker in light and lighter in dark), the
// three states differ from one another, and only in light "darker" is asserted.
const read = (loc) =>
  loc.evaluate((e) => {
    const s = getComputedStyle(e);
    return { bg: s.backgroundColor, border: s.borderTopColor };
  });
// The colours of a new state: wait until they differ from the previous state's (the browser may take
// frames to apply :hover or :active under load), then until two reads in a row agree (the 80ms transition).
async function colours(loc, previous) {
  const seen = [].concat(previous || []).map((c) => c.bg);
  if (seen.length) await expect.poll(async () => seen.includes((await read(loc)).bg), { timeout: 8000 }).toBe(false);
  let last = await read(loc);
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const now = await read(loc);
    if (now.bg === last.bg && now.border === last.border) return now;
    last = now;
  }
  return last;
}
const luminance = (rgb) => {
  const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

for (const dark of [false, true]) {
  test(`${dark ? "dark" : "light"}: rest, hover and pressed equal the gear button's and differ from one another`, async ({ context, page }) => {
    await setup(context);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${FILES}${dark ? "?dark" : "?x"}`);
    await expect(ctl(page)).toHaveText("Collapse all resolved");
    const state = {};
    await page.mouse.move(5, 500);
    state.rest = { ctl: await colours(ctl(page)), gear: await colours(gear(page)) };
    await ctl(page).hover();
    const hoverCtl = await colours(ctl(page), state.rest.ctl);
    await gear(page).hover();
    state.hover = { ctl: hoverCtl, gear: await colours(gear(page), state.rest.gear) };
    await ctl(page).hover();
    await page.mouse.down();
    const pressedCtl = await colours(ctl(page), [state.rest.ctl, state.hover.ctl]);
    await page.mouse.move(5, 500); // released away from the button: no click
    await page.mouse.up();
    await gear(page).hover();
    await page.mouse.down();
    state.pressed = { ctl: pressedCtl, gear: await colours(gear(page), [state.rest.gear, state.hover.gear]) };
    await page.mouse.move(5, 500);
    await page.mouse.up();
    for (const k of ["rest", "hover", "pressed"]) expect(state[k].ctl, `${k} equals the gear button's`).toEqual(state[k].gear);
    const bgs = [state.rest.ctl.bg, state.hover.ctl.bg, state.pressed.ctl.bg];
    expect(new Set(bgs).size, `three different states ${bgs}`).toBe(3);
    if (!dark) {
      expect(luminance(state.hover.ctl.bg)).toBeLessThan(luminance(state.rest.ctl.bg));
      expect(luminance(state.pressed.ctl.bg)).toBeLessThan(luminance(state.hover.ctl.bg));
    }
    // Nothing was activated by the pointer games above.
    await expect(ctl(page)).toHaveText("Collapse all resolved");
  });
}
