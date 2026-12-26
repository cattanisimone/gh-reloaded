// E2E: Resolve all (N) on Files changed, layout. The control is measured against the native gear
// button of the same toolbar row (a default small Primer button) and every native control is
// compared before (feature switched off) and after, at the widths of the plan's visual contract, in
// light and dark. The fixture's layout mirrors the live toolbar (a flex row with an 8px gap whose
// title gives way, a counter box that goes below 400px); the panels live in the top layer. Each
// assertion that compares positions prints the rectangles it compares.
import { test, expect } from "./support/extension.js";
import { FILES, ctl, gear, setup, rall, rpanel, rwrap, pbtn } from "./support/resolved-files.js";

test.setTimeout(180_000);

const summary = (page) => rpanel(page).locator('[data-part="summary"]');
const tip = (page) => page.locator('[data-ghrra="tip"]');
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
      return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
    };
    const tb = document.querySelector("section[class*='stickyHeader']");
    const find = (sel) => tb.querySelector(sel);
    const label = (txt) => [...tb.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || b.textContent).trim().startsWith(txt));
    const b = find('button[data-ghrra="btn"]');
    const cs = b && getComputedStyle(b);
    const wrap = find('[data-ghrra="wrap"]');
    let next = wrap && wrap.nextElementSibling;
    while (next && getComputedStyle(next).display === "none") next = next.nextElementSibling;
    return {
      toolbar: r(tb),
      btn: r(b),
      collapse: r(find('button[data-ghrcf="btn"]')),
      next: r(next),
      icon: b && { display: getComputedStyle(b.querySelector(".ghrra-icon")).display },
      text: b && b.textContent,
      tip: b && b.getAttribute("data-tip"),
      compactAttr: b && b.hasAttribute("data-compact"),
      style: cs && { radius: cs.borderTopLeftRadius, border: cs.borderTopWidth, mL: cs.marginLeft, mR: cs.marginRight, font: cs.fontFamily, size: cs.fontSize, weight: cs.fontWeight },
      tree: r(label("Show file tree")),
      review: r(find("[data-review]")),
      gear: r(find("[data-gear]")),
      comments: r(find("button.comments")),
      overflow: { toolbar: tb.scrollWidth - tb.clientWidth, doc: document.documentElement.scrollWidth - window.innerWidth },
    };
  });

async function pass(page, sizes, on) {
  const out = {};
  for (const s of sizes) {
    await page.setViewportSize({ width: s.w, height: s.h });
    const url = `${FILES}?open=3${s.panel ? "&panelall" : ""}`;
    if (!page.url().endsWith(url.replace(FILES, ""))) await page.goto(url);
    if (on) {
      await expect(rall(page)).toHaveText("Resolve all (3)");
      await expect(ctl(page)).toHaveCount(1);
      if (s.compact) await expect(rall(page)).toHaveAttribute("data-compact", "true");
      else await expect(rall(page)).not.toHaveAttribute("data-compact", /.*/);
    } else {
      await expect(rwrap(page)).toHaveCount(0);
      await expect(ctl(page)).toHaveCount(0);
    }
    await page.waitForTimeout(250); // the 150ms rescan and the row's own reflow
    out[`${s.w}${s.panel ? "p" : ""}`] = await geometry(page);
  }
  return out;
}

test("every width: the button is a native-looking small button 8px from its neighbours, and nothing native moves, clips or overflows", async ({ context, page }) => {
  await setup(context);
  const on = await pass(page, SIZES, true);
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() => chrome.storage.local.set({ ghrcEnabled: false }));
  const off = await pass(page, SIZES, false);
  for (const s of SIZES) {
    const k = `${s.w}${s.panel ? "p" : ""}`;
    const a = on[k];
    const b = off[k];
    const tag = `${k}px`;
    // Look: same height as the gear, 6px radius, 1px border, no margin, the page's font.
    expect(Math.abs(a.btn.h - a.gear.h), `${tag} height equals the gear's ${JSON.stringify([a.btn, a.gear])}`).toBeLessThanOrEqual(0.5);
    expect(a.btn.h, tag).toBeCloseTo(28, 0);
    expect(a.style, tag).toMatchObject({ radius: "6px", border: "1px", mL: "0px", mR: "0px", size: "12px", weight: "500" });
    expect(a.icon.display, `${tag} the check icon is visible in both forms`).toBe("block");
    expect(a.text, tag).toBe("Resolve all (3)");
    expect(a.compactAttr, tag).toBe(s.compact);
    if (s.compact) {
      expect(Math.abs(a.btn.w - a.btn.h), `${tag} icon-only is square ${JSON.stringify(a.btn)}`).toBeLessThanOrEqual(0.5);
      expect(a.tip, tag).toBe("Resolve all (3)");
    } else {
      // 16px icon + 4px gap + label + 12px padding each side + 1px border each side.
      expect(a.btn.w, `${tag} label form hugs its content`).toBeGreaterThan(110);
      expect(a.btn.w, tag).toBeLessThan(150);
    }
    // The gaps: the toolbar's own 8px, never doubled by a margin.
    expect(Math.abs(a.btn.x - a.collapse.right - 8), `${tag} gap to Collapse ${JSON.stringify([a.collapse, a.btn])}`).toBeLessThanOrEqual(1);
    expect(Math.abs(a.next.x - a.btn.right - 8), `${tag} gap to the next control ${JSON.stringify([a.btn, a.next])}`).toBeLessThanOrEqual(1);
    // Nothing native moved or changed width; only the title gave way. Toolbar height and overflow are unchanged.
    for (const n of ["tree", "review", "gear", "comments"]) {
      expect(Math.abs(a[n].x - b[n].x), `${tag} ${n} x ${JSON.stringify([b[n], a[n]])}`).toBeLessThanOrEqual(1);
      expect(Math.abs(a[n].w - b[n].w), `${tag} ${n} width`).toBeLessThanOrEqual(1);
    }
    expect(Math.abs(a.toolbar.h - b.toolbar.h), `${tag} toolbar height`).toBeLessThanOrEqual(0.5);
    expect(a.overflow.toolbar, `${tag} toolbar overflow`).toBeLessThanOrEqual(b.overflow.toolbar);
    expect(a.overflow.doc, `${tag} document overflow`).toBeLessThanOrEqual(0);
  }
});

// Colours of a state: wait until they differ from the previous state's (the browser may take frames to
// apply :hover or :active under load), then until two reads in a row agree (the 80ms transition).
const read = (loc) =>
  loc.evaluate((e) => {
    const s = getComputedStyle(e);
    return { bg: s.backgroundColor, border: s.borderTopColor, fg: s.color };
  });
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
  test(`${dark ? "dark" : "light"}: rest, hover, pressed and focus equal the gear button's; the panels use the overlay colours; disabled looks disabled`, async ({ context, page }) => {
    await setup(context);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${FILES}?open=3&rdelay=40${dark ? "&dark" : ""}`);
    await expect(rall(page)).toHaveText("Resolve all (3)");
    const state = {};
    await page.mouse.move(5, 500);
    state.rest = { b: await colours(rall(page)), gear: await colours(gear(page)) };
    await rall(page).hover();
    const hoverB = await colours(rall(page), state.rest.b);
    await gear(page).hover();
    state.hover = { b: hoverB, gear: await colours(gear(page), state.rest.gear) };
    await rall(page).hover();
    await page.mouse.down();
    const pressedB = await colours(rall(page), [state.rest.b, state.hover.b]);
    await page.mouse.move(5, 500); // released away from the button: no click
    await page.mouse.up();
    await gear(page).hover();
    await page.mouse.down();
    state.pressed = { b: pressedB, gear: await colours(gear(page), [state.rest.gear, state.hover.gear]) };
    await page.mouse.move(5, 500);
    await page.mouse.up();
    for (const k of ["rest", "hover", "pressed"]) expect(state[k].b, `${k} equals the gear button's`).toEqual(state[k].gear);
    expect(new Set([state.rest.b.bg, state.hover.b.bg, state.pressed.b.bg]).size).toBe(3);
    if (!dark) {
      expect(luminance(state.hover.b.bg)).toBeLessThan(luminance(state.rest.b.bg));
      expect(luminance(state.pressed.b.bg)).toBeLessThan(luminance(state.hover.b.bg));
    }
    await expect(rpanel(page)).toHaveCount(0); // nothing was activated by the pointer games above

    // Keyboard focus: the 2px ring at offset -2px.
    await page.keyboard.press("Tab");
    await rall(page).focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(rall(page)).toBeFocused();
    expect(await rall(page).evaluate((e) => ({ w: getComputedStyle(e).outlineWidth, off: getComputedStyle(e).outlineOffset, style: getComputedStyle(e).outlineStyle }))).toEqual({ w: "2px", off: "-2px", style: "solid" });

    // The confirmation and the result use the overlay colours and the 12px radius; Cancel is a medium default button, the other primary.
    await rall(page).click();
    await expect(rpanel(page)).toBeVisible();
    const css = await rpanel(page).evaluate((p) => {
      const s = getComputedStyle(p);
      const probe = document.createElement("div");
      probe.style.background = "var(--overlay-bgColor)";
      document.body.append(probe);
      const overlay = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const c = getComputedStyle(p.querySelector('[data-role="confirm"]'));
      const k = getComputedStyle(p.querySelector('[data-role="cancel"]'));
      return { bg: s.backgroundColor, overlay, radius: s.borderTopLeftRadius, cancelH: k.height, cancelRadius: k.borderTopLeftRadius, primaryBg: c.backgroundColor, primaryFg: c.color };
    });
    expect(css.bg).toBe(css.overlay);
    expect(css).toMatchObject({ radius: "12px", cancelH: "32px", cancelRadius: "6px", primaryFg: "rgb(255, 255, 255)", primaryBg: dark ? "rgb(35, 134, 54)" : "rgb(31, 136, 61)" });
    await pbtn(page, "confirm").click();
    await expect(summary(page)).toHaveText("3 resolved, 0 failed, 0 excluded", { timeout: 15_000 });
    // Disabled now (nothing left): the disabled colours, not the rest ones, and no hover change.
    await expect(rall(page)).toHaveAttribute("aria-disabled", "true");
    const dis = await colours(rall(page));
    await rall(page).hover();
    await page.waitForTimeout(250);
    expect(await read(rall(page))).toEqual(dis);
    expect(dis.fg, "disabled text is dimmed").not.toBe(state.rest.b.fg);
  });
}

test("the row keeps still during a run: the width is held from the first progress label to the last, then released", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${FILES}?open=12&rdelay=120`);
  await expect(rall(page)).toHaveText("Resolve all (12)");
  await expect(ctl(page)).toHaveCount(1);
  // Rects of the controls of the row at every label the button takes.
  await page.evaluate(() => {
    const tb = document.querySelector("section[class*='stickyHeader']");
    const rect = (e) => {
      const b = e.getBoundingClientRect();
      return { x: Math.round(b.x * 10) / 10, w: Math.round(b.width * 10) / 10 };
    };
    const snap = () => ({
      label: document.querySelector('[data-ghrra="btn"]').textContent.trim(),
      btn: rect(document.querySelector('[data-ghrra="btn"]')),
      collapse: rect(tb.querySelector('[data-ghrcf="btn"]')),
      counter: rect(tb.querySelector("[class*='file-controls']")),
      review: rect(tb.querySelector("[data-review]")),
      gear: rect(tb.querySelector("[data-gear]")),
      inline: document.querySelector('[data-ghrra="btn"]').style.width,
    });
    window.__snaps = [];
    window.__idle = snap();
    new MutationObserver(() => {
      const s = snap();
      const last = window.__snaps[window.__snaps.length - 1];
      if (!last || last.label !== s.label) window.__snaps.push(s);
    }).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  });
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await expect(rpanel(page)).toBeVisible({ timeout: 30_000 });
  const { snaps, idle } = await page.evaluate(() => ({ snaps: window.__snaps, idle: window.__idle }));
  const running = snaps.filter((s) => s.label.startsWith("Resolving"));
  expect(running.map((s) => s.label)).toEqual(Array.from({ length: 12 }, (_, i) => `Resolving ${i + 1} of 12…`));
  for (const s of running) {
    expect(Math.abs(s.btn.x - running[0].btn.x), `button left at ${s.label} ${JSON.stringify([running[0].btn, s.btn])}`).toBeLessThanOrEqual(1);
    expect(Math.abs(s.btn.w - running[0].btn.w), `button width at ${s.label}`).toBeLessThanOrEqual(1);
    // Right of the button nothing ever moves; Collapse, on its left, moves once when the width is held at the start
    // (the progress label is wider than the idle one) and then keeps still until the run ends.
    for (const n of ["counter", "review", "gear"]) expect(Math.abs(s[n].x - idle[n].x), `${n} x at ${s.label} ${JSON.stringify([idle[n], s[n]])}`).toBeLessThanOrEqual(1);
    expect(Math.abs(s.collapse.x - running[0].collapse.x), `collapse x at ${s.label} ${JSON.stringify([running[0].collapse, s.collapse])}`).toBeLessThanOrEqual(1);
  }
  // The width is the wider of the idle label and the progress label, released at the end.
  expect(running[0].inline).toMatch(/^\d+px$/);
  await expect(rall(page)).toHaveText("Resolve all (0)");
  expect(await rall(page).evaluate((b) => b.style.width)).toBe("");
});

test("the held width follows the form: an icon-only toolbar during a run is a 28px square, and the hold comes back when it widens", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${FILES}?open=8&rdelay=500`);
  await expect(rall(page)).toHaveText("Resolve all (8)");
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await expect(rall(page)).toContainText("Resolving");
  const labelled = await rall(page).evaluate((b) => b.getBoundingClientRect().width);
  expect(labelled).toBeGreaterThan(110);
  await page.setViewportSize({ width: 800, height: 900 }); // the toolbar drops below 900px mid-run
  await expect(rall(page)).toHaveAttribute("data-compact", "true");
  await expect.poll(() => rall(page).evaluate((b) => b.getBoundingClientRect().width)).toBeLessThanOrEqual(28.5);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(rall(page)).not.toHaveAttribute("data-compact", /.*/);
  await expect.poll(() => rall(page).evaluate((b) => Math.abs(b.getBoundingClientRect().width - 0))).toBeGreaterThan(110);
  await expect(rpanel(page)).toBeVisible({ timeout: 30_000 });
  expect(await rall(page).evaluate((b) => b.style.width)).toBe("");
});

test("the panels follow the button: N recounted under an open confirmation, and a result placed after the final label", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1280, height: 900 });
  const place = async () => {
    const b = await rall(page).evaluate((e) => e.getBoundingClientRect().toJSON());
    const p = await rpanel(page).evaluate((e) => e.getBoundingClientRect().toJSON());
    return { b, p, dx: p.left - b.left, dy: p.top - b.bottom };
  };
  await page.goto(`${FILES}?open=10`);
  await expect(rall(page)).toHaveText("Resolve all (10)");
  await rall(page).click();
  await expect(rpanel(page)).toBeVisible();
  const first = await place();
  expect(Math.abs(first.dx), JSON.stringify(first)).toBeLessThanOrEqual(1);
  expect(Math.abs(first.dy - 4), JSON.stringify(first)).toBeLessThanOrEqual(1);
  expect(first.p.width).toBeGreaterThanOrEqual(319);
  expect(first.p.width).toBeLessThanOrEqual(481);
  // One thread resolved elsewhere: 10 -> 9, the button gets narrower, the panel follows and says 9.
  await page.evaluate(() => window.__resolveElsewhere(["t1"]));
  await expect(rall(page)).toHaveText("Resolve all (9)");
  await expect(rpanel(page).locator(".ghrra-title")).toHaveText("Resolve 9 conversations?");
  await expect.poll(async () => Math.abs((await place()).dx)).toBeLessThanOrEqual(1);
  const moved = await place();
  expect(Math.abs(moved.dy - 4), JSON.stringify(moved)).toBeLessThanOrEqual(1);
  expect(moved.b.width, "the button changed width").toBeLessThan(first.b.width + 0.5);

  // The result is placed against the final label: two errors leave N = 2 and the button is shorter than while running.
  await page.goto(`${FILES}?open=4&rerror=t3,t4&rdelay=40`);
  await expect(rall(page)).toHaveText("Resolve all (4)");
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await expect(summary(page)).toHaveText("2 resolved, 2 failed, 0 excluded", { timeout: 20_000 });
  await expect(rall(page)).toHaveText("Resolve all (2)");
  const result = await place();
  expect(Math.abs(result.dx), JSON.stringify(result)).toBeLessThanOrEqual(1);
  expect(Math.abs(result.dy - 4), JSON.stringify(result)).toBeLessThanOrEqual(1);
  expect(result.p.width).toBeGreaterThanOrEqual(319);
  expect(result.p.width).toBeLessThanOrEqual(641);
});

for (const w of [390, 320]) {
  test(`${w}px viewport: icon-only button, both panels shift inside the viewport and wrap, no horizontal scroll`, async ({ context, page }) => {
    await setup(context);
    await page.setViewportSize({ width: w, height: 800 });
    await page.goto(`${FILES}?open=3&rerror=t3&rdelay=40`);
    await expect(rall(page)).toHaveAttribute("data-compact", "true");
    await expect(rall(page)).toHaveText("Resolve all (3)");
    const inside = async (tag) => {
      const p = await rpanel(page).evaluate((e) => e.getBoundingClientRect().toJSON());
      expect(p.left, `${tag} left ${JSON.stringify(p)}`).toBeGreaterThanOrEqual(7);
      expect(p.right, `${tag} right ${JSON.stringify(p)}`).toBeLessThanOrEqual(w - 7);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${tag} document overflow`).toBeLessThanOrEqual(0);
      const b = await rall(page).evaluate((e) => e.getBoundingClientRect().toJSON());
      expect(Math.abs(p.top - b.bottom - 4), `${tag} top`).toBeLessThanOrEqual(1);
    };
    await rall(page).click();
    await expect(rpanel(page)).toBeVisible();
    await inside("confirmation");
    expect(await rpanel(page).evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true); // the text wraps
    // Hover tooltip of the icon-only button: dark, with the label.
    await pbtn(page, "confirm").click();
    await expect(summary(page)).toHaveText("2 resolved, 1 failed, 0 excluded", { timeout: 20_000 });
    await inside("result");
    await pbtn(page, "close").click();
    await rall(page).hover();
    await expect(tip(page)).toBeVisible();
    await expect(tip(page)).toHaveText(/^Resolve all \(\d+\)$/); // one failed, one is left to retry
  });
}

// The tooltip is fully visible at the narrow widths: the label of the icon-only button and the reason of a disabled
// one (the longest text it shows), by hover and by keyboard focus. Each assertion prints the rectangles it compares.
for (const w of [390, 360, 320]) {
  for (const kind of ["label", "reason"]) {
    test(`${w}px viewport: the ${kind} tooltip is fully inside the viewport, by hover and by keyboard focus`, async ({ context, page }) => {
      await setup(context);
      await page.setViewportSize({ width: w, height: 800 });
      await page.goto(`${FILES}?${kind === "label" ? "open=3" : "none"}`);
      await expect(rall(page)).toHaveAttribute("data-compact", "true");
      const inside = async (tag) => {
        await expect(tip(page)).toBeVisible();
        const want = kind === "label" ? "Resolve all (3)" : "Resolve all (0). No open conversations are loaded.";
        await expect(tip(page)).toHaveText(want);
        const t = await tip(page).evaluate((e) => e.getBoundingClientRect().toJSON());
        const b = await rall(page).evaluate((e) => e.getBoundingClientRect().toJSON());
        const box = JSON.stringify({ tip: t, btn: b, vw: w });
        expect(t.left, `${tag} left ${box}`).toBeGreaterThanOrEqual(7);
        expect(t.right, `${tag} right ${box}`).toBeLessThanOrEqual(w - 7);
        expect(t.bottom, `${tag} bottom ${box}`).toBeLessThanOrEqual(800);
        expect(Math.abs(t.top - b.bottom - 6), `${tag} 6px under the button ${box}`).toBeLessThanOrEqual(1);
        // Nothing of the text is cut: the box holds its content.
        expect(await tip(page).evaluate((e) => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1), `${tag} text not clipped ${box}`).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${tag} document overflow`).toBeLessThanOrEqual(0);
      };
      await rall(page).hover();
      await inside("hover");
      await page.mouse.move(2, 400);
      await expect(tip(page)).toBeHidden();
      for (let i = 0; i < 20 && !(await rall(page).evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
      await expect(rall(page)).toBeFocused();
      await inside("focus");
      await page.keyboard.press("Shift+Tab");
      await expect(tip(page)).toBeHidden();
    });
  }
}
