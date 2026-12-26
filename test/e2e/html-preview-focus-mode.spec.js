// E2E: the HTML Preview focus mode (#156). An expand button in the file actions (next to Raw) turns the
// existing preview panel into a viewport-covering mode with an Exit bar; the iframe is never moved.
// Runs on blob-html.html, a live-shaped blob page (long page, container-type: inline-size ancestor,
// document-level hotkey stub, theme variables switchable at runtime).
import { test, expect, routeGithub, seedStorage } from "./support/extension.js";

const URL_HTML = "https://github.com/acme/web/blob/main/docs/index.html";
const EXPAND_NAME = "Expand preview to fill the window";

// A long document with focusable links and its own Esc listener, to read its scroll and key log.
const DOC = `<!doctype html><html><head><title>Harbor Cafe</title></head><body style="margin:0;font:16px sans-serif">
<h1 id="top">Harbor Cafe — Q3 report</h1>
<p><a id="first" href="#first">first link</a> · <a id="second" href="#second">second link</a></p>
<div style="height:3000px;background:linear-gradient(#fff,#cde)"></div>
<p><a id="last" href="#last">last link</a></p>
<script>window.__esc = 0; addEventListener("keydown", (e) => { if (e.key === "Escape") window.__esc++; });</script>
</body></html>`;

// The Contents API boundary: serves DOC (or an error), counts hits, and can hold the reply back.
async function routeContents(context, { html = DOC, status = 200, hold = null } = {}) {
  const log = { hits: 0 };
  await context.route("https://api.github.com/**", async (route) => {
    if (!/\/repos\/acme\/web\/contents\//.test(new URL(route.request().url()).pathname)) {
      return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    }
    log.hits++;
    if (hold) await hold;
    const body = status === 200
      ? { content: Buffer.from(html, "utf-8").toString("base64"), encoding: "base64", sha: "abc" }
      : { message: "Not Found" };
    return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  return log;
}

async function openPage(context, page, { width = 1280, height = 800, query = "", url = URL_HTML, contents = {}, wait = true } = {}) {
  await page.setViewportSize({ width, height });
  const log = await routeContents(context, contents);
  await routeGithub(context, "blob-html.html");
  await page.goto(url + query);
  if (wait) await expect(page.locator("#ghhp-blob-panel")).toBeVisible();
  return log;
}

const sandboxFrame = (page) => page.frames().find((f) => f.url().endsWith("sandbox.html"));
async function loaded(page) {
  await expect.poll(() => sandboxFrame(page)?.evaluate(() => !!document.getElementById("top")).catch(() => false), { timeout: 30_000 }).toBe(true);
}

// The button the user can see and use (one of two twins exists in the DOM).
const visibleExpand = (page) => page.locator("button.ghhp-expand").locator("visible=true");
const exitButton = (page) => page.getByRole("button", { name: "Exit expanded preview" });
const panel = (page) => page.locator("#ghhp-blob-panel");
const isExpanded = (page) => page.evaluate(() => !!document.querySelector("#ghhp-blob-panel.ghhp-expanded"));

async function enter(page) {
  await visibleExpand(page).click();
  await expect(panel(page)).toHaveClass(/ghhp-expanded/);
}

const rect = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);

// Everything the button promises not to disturb, measured on the file header row. `Raw item` is the
// right-hand actions item holding the Raw link (display: none below 545px); `left` is Preview | Code | Blame.
async function toolbarGeometry(page) {
  return page.evaluate(() => {
    const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom, cy: r.y + r.height / 2 }; };
    const row = document.querySelector(".Box_1__1bJV7g");
    const left = document.querySelector(".Box_2__Is-e-Y");
    const group = document.querySelector(".Box_3__OE5Y7F");
    const rawItem = document.querySelector(".react-blob-header-edit-and-raw-actions");
    const btns = [...document.querySelectorAll("button.ghhp-expand")].filter((b) => b.checkVisibility());
    const lists = [...left.querySelectorAll("ul")].filter((u) => u.checkVisibility());
    const size = document.querySelector(".react-code-size-details-in-header");
    const symbols = document.getElementById("symbols-btn");
    // Every visible control that must never be overlapped by the expand button.
    const controls = [
      ...document.querySelectorAll("#ghhp-blob-tab, ul[aria-label='File view'] button, .react-blob-header-edit-and-raw-actions, .react-blob-header-edit-and-raw-actions-combined button, #symbols-btn, button.ghhp-expand-toolbar"),
    ].filter((c) => c.checkVisibility()).map((c) => ({ name: c.id || c.textContent.trim() || c.getAttribute("aria-label") || c.className, r: R(c) }));
    const overlaps = [];
    for (let i = 0; i < controls.length; i++) for (let j = i + 1; j < controls.length; j++) {
      const a = controls[i].r, b = controls[j].r;
      if (a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5) overlaps.push(`${controls[i].name} / ${controls[j].name}`);
    }
    return {
      rowH: row.getBoundingClientRect().height,
      groupLeft: group.getBoundingClientRect().left,
      groupRight: group.getBoundingClientRect().right,
      leftRight: Math.max(...lists.map((u) => u.getBoundingClientRect().right)),
      lists: lists.map(R),
      sizeText: size?.checkVisibility() ? R(size) : null,
      visibleCount: btns.length,
      inGroup: !!btns[0] && btns[0].parentElement === group,
      inLeft: !!document.querySelector("button.ghhp-expand")?.closest(".Box_2__Is-e-Y"),
      rawVisible: !!rawItem?.checkVisibility(),
      rawItem: rawItem?.checkVisibility() ? R(rawItem) : null,
      symbols: R(symbols),
      button: R(btns[0]),
      overlaps,
      scrollW: document.documentElement.scrollWidth,
      innerW: innerWidth,
    };
  });
}

const HIDE_EXPAND = ".ghhp-expand { display: none !important; }";

test.describe("expand control", () => {
  test("expand: shown in the file actions (loaded / loading)", async ({ context, page }) => {
    await openPage(context, page);
    const btn = page.getByRole("button", { name: EXPAND_NAME });
    await expect(btn).toBeVisible();
    await expect(btn).toHaveAttribute("title", EXPAND_NAME);
    // The next sibling of the item holding Raw, in the right-hand row that also holds "Open symbols panel"; nothing in the left group.
    const where = await page.evaluate(() => {
      const b = document.querySelector("#ghhp-expand");
      const prev = b.previousElementSibling;
      return {
        afterRaw: !!prev.querySelector('a[href*="/raw/"]') && prev.textContent.includes("Raw"),
        rowHasSymbols: !!b.parentElement.querySelector("#symbols-btn"),
        inLeft: !!b.closest(".Box_2__Is-e-Y"),
        afterFileView: !!prev.matches?.('ul[aria-label="File view"]'),
      };
    });
    expect(where).toEqual({ afterRaw: true, rowHasSymbols: true, inLeft: false, afterFileView: false });
    // Code view: absent from the page's visible controls; back on Preview it returns.
    await page.evaluate(() => document.querySelector('ul[aria-label="File view"]:not(.ghhp-tab-list) button').click());
    await expect(btn).toHaveCount(0);
    await page.locator("#ghhp-blob-tab").click();
    await expect(btn).toBeVisible();
  });

  test("expand: present while loading", async ({ browser: _b, context, page }) => {
    let release;
    const hold = new Promise((r) => (release = r));
    await openPage(context, page, { contents: { hold } });
    await expect(page.getByRole("button", { name: EXPAND_NAME })).toBeVisible(); // still loading
    release();
    await loaded(page);
  });

  test("expand: a failed read while expanded falls back to the native view (404, no token)", async ({ context, page }) => {
    let release;
    const hold = new Promise((r) => (release = r));
    await openPage(context, page, { contents: { status: 404, hold } });
    await expect(page.getByRole("button", { name: EXPAND_NAME })).toBeVisible();
    await enter(page);
    release();
    // #177: the failure removes Preview, its panel and the expand buttons, closes the mode and shows Code.
    await expect(panel(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: EXPAND_NAME })).toHaveCount(0);
    await expect(page.locator(".ghhp-placeholder, .ghhp-expand-bar")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.classList.contains("ghhp-scroll-lock"))).toBe(false);
    await expect(page.locator('ul[aria-label="File view"] button').first()).toHaveAttribute("aria-pressed", "true");
  });

  for (const theme of ["light", "dark"]) {
    for (const width of [1440, 390]) {
      test(`expand: native size and spacing at ${width} (${theme}), left side unchanged`, async ({ context, page }) => {
        await openPage(context, page, { width, query: theme === "dark" ? "?dark" : "" });
        await expect(visibleExpand(page)).toHaveCount(1);
        const withBtn = await toolbarGeometry(page);
        const msg = JSON.stringify(withBtn);
        expect(withBtn.inGroup, msg).toBe(true);
        expect(withBtn.inLeft, msg).toBe(false);
        // Same size, radius, border and top as "Open symbols panel", the closest native neighbour.
        expect(withBtn.button.w).toBeCloseTo(28, 0);
        expect(withBtn.button.h).toBeCloseTo(28, 0);
        expect(Math.abs(withBtn.button.y - withBtn.symbols.y), msg).toBeLessThanOrEqual(1);
        expect(Math.abs(withBtn.button.h - withBtn.symbols.h), msg).toBeLessThanOrEqual(1);
        // The row's own 8px gap spaces it: after the Raw item (wide) and before "Open symbols panel" (both).
        expect(withBtn.rawVisible, msg).toBe(width >= 545);
        if (withBtn.rawItem) expect(Math.abs(withBtn.button.x - withBtn.rawItem.r - 8), msg).toBeLessThanOrEqual(1);
        expect(Math.abs(withBtn.symbols.x - withBtn.button.r - 8), msg).toBeLessThanOrEqual(1);
        const style = await page.evaluate(() => {
          const s = getComputedStyle(document.querySelector("#ghhp-expand")), n = getComputedStyle(document.querySelector("#symbols-btn"));
          return { r: s.borderTopLeftRadius, nr: n.borderTopLeftRadius, bw: s.borderTopWidth, nbw: n.borderTopWidth, bg: s.backgroundColor, m: s.margin };
        });
        expect(style.r).toBe(style.nr);
        expect(style.r).toBe("6px");
        expect(style.bw).toBe(style.nbw);
        expect(style.bg).toBe("rgba(0, 0, 0, 0)");
        expect(style.m).toBe("0px");
        // Without the button: Preview | Code | Blame and the size text do not move, the right group's right edge
        // does not move, its left edge is exactly 36px (28 + 8) further left with the button, the row keeps its height.
        await page.addStyleTag({ content: HIDE_EXPAND });
        const without = await toolbarGeometry(page);
        expect(without.lists, msg).toEqual(withBtn.lists);
        expect(without.sizeText, msg).toEqual(withBtn.sizeText);
        expect(Math.abs(without.groupRight - withBtn.groupRight), msg).toBeLessThanOrEqual(1);
        expect(Math.abs(without.groupLeft - withBtn.groupLeft - 36), msg).toBeLessThanOrEqual(1);
        expect(Math.abs(without.rowH - withBtn.rowH), msg).toBeLessThanOrEqual(1);
        expect(withBtn.scrollW).toBeLessThanOrEqual(withBtn.innerW);
        expect(withBtn.overlaps, msg).toEqual([]);
      });
    }
  }

  test("expand: the extension off baseline equals the extension on geometry (1440, 390)", async ({ context, page }) => {
    await seedStorage(context, { ghhpEnabled: false });
    await openPage(context, page, { width: 1440, wait: false });
    await page.waitForTimeout(1200);
    const off1440 = await toolbarGeometry(page);
    await page.setViewportSize({ width: 390, height: 800 });
    const off390 = await toolbarGeometry(page);
    await seedStorage(context, { ghhpEnabled: true });
    await page.reload();
    await expect(visibleExpand(page)).toHaveCount(1);
    for (const [width, off] of [[390, off390], [1440, off1440]]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(visibleExpand(page)).toHaveCount(1);
      const on = await toolbarGeometry(page);
      const msg = `${width}: ${JSON.stringify({ on, off })}`;
      // The extension's own Preview segment is the only change on the left; the size text and the rest are equal.
      expect(on.sizeText ? { y: on.sizeText.y, h: on.sizeText.h } : null, msg).toEqual(off.sizeText ? { y: off.sizeText.y, h: off.sizeText.h } : null);
      expect(Math.abs(on.groupRight - off.groupRight), msg).toBeLessThanOrEqual(1);
      expect(Math.abs(off.groupLeft - on.groupLeft - 36), msg).toBeLessThanOrEqual(1);
      expect(Math.abs(on.rowH - off.rowH), msg).toBeLessThanOrEqual(1);
      expect(Math.abs(on.symbols.w - off.symbols.w) + Math.abs(on.symbols.y - off.symbols.y), msg).toBeLessThanOrEqual(1);
    }
  });

  test("expand: hover, pressed and keyboard focus look native", async ({ context, page }) => {
    await openPage(context, page);
    const btn = page.locator("#ghhp-expand");
    const css = (prop) => btn.evaluate((e, p) => getComputedStyle(e)[p], prop);
    const expected = (v) => page.evaluate((x) => { const d = document.createElement("div"); d.style.background = `var(${x})`; document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; }, v);
    expect(await css("color")).toBe(await page.evaluate(() => { const d = document.createElement("div"); d.style.color = "var(--fgColor-muted)"; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }));
    await btn.hover();
    expect(await css("backgroundColor")).toBe(await expected("--control-transparent-bgColor-hover"));
    await page.mouse.down();
    expect(await css("backgroundColor")).toBe(await expected("--control-transparent-bgColor-active"));
    await page.mouse.move(5, 5);
    await page.mouse.up();
    // Keyboard focus ring: 2px solid, offset -2px. Tab from the last button of the Raw group reaches it.
    await page.locator('.react-blob-header-edit-and-raw-actions button[aria-labelledby="tt-Downloadrawfile"]').focus();
    await page.keyboard.press("Tab");
    await expect(btn).toBeFocused();
    expect(await css("outlineStyle")).toBe("solid");
    expect(await css("outlineWidth")).toBe("2px");
    expect(await css("outlineOffset")).toBe("-2px");
  });

  test("expand: anchors on the Raw item of the file actions in old and new class naming", async ({ context, page }) => {
    for (const query of ["", "?legacy", "?signedin", "?legacy&signedin"]) {
      await openPage(context, page, { query });
      await expect(visibleExpand(page)).toHaveCount(1);
      const info = await page.evaluate(() => {
        const b = document.querySelector("#ghhp-expand");
        const prev = b.previousElementSibling;
        const raw = prev.querySelector('a[href*="/raw/"]');
        const pr = prev.getBoundingClientRect();
        return {
          nextToRawItem: !!raw && raw.textContent.trim() === "Raw",
          pencilInItem: !!prev.querySelector('a[aria-label="Edit this file"]'),
          gap: Math.round(b.getBoundingClientRect().left - pr.right),
          notInPanel: !b.closest("#ghhp-blob-panel"),
          notInLeft: !b.closest(".Box_2__Is-e-Y"),
          corner: document.querySelector(".ghhp-expand-corner").checkVisibility(),
          leftChildren: [...document.querySelector(".Box_2__Is-e-Y").children].filter((c) => c.checkVisibility()).map((c) => c.className.split(" ")[0]),
        };
      });
      expect(info, query).toMatchObject({ nextToRawItem: true, pencilInItem: query.includes("signedin"), gap: 8, notInPanel: true, notInLeft: true, corner: false });
      // Nothing of ours in the left group but the Preview segment.
      expect(info.leftChildren.some((c) => /expand/.test(c)), query).toBe(false);
      await context.unroute("https://github.com/**");
      await context.unroute("https://api.github.com/**");
    }
  });

  test("expand: absent on Blame and non-HTML files", async ({ context, page }) => {
    await openPage(context, page, { url: "https://github.com/acme/web/blame/main/docs/index.html", wait: false });
    await expect(page.locator("#ghhp-blob-tab")).toBeVisible();
    await page.waitForTimeout(1200);
    await expect(page.locator("button.ghhp-expand")).toHaveCount(0);
    await page.evaluate(() => { history.pushState({}, "", "/acme/web/blob/main/README.md"); document.dispatchEvent(new Event("turbo:load")); });
    await page.waitForTimeout(1200);
    await expect(page.locator("button.ghhp-expand")).toHaveCount(0);
  });

  test("expand: does nothing without the actions row, attaches when it appears, re-attaches after a re-render", async ({ context, page }) => {
    // Without the right-hand actions: nothing is inserted anywhere, the preview itself still works.
    await openPage(context, page, { query: "?noactions" });
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => ({ any: !!document.querySelector("#ghhp-expand"), visible: [...document.querySelectorAll("button.ghhp-expand")].filter((b) => b.checkVisibility()).length }))).toEqual({ any: false, visible: 0 });
    await expect(panel(page)).toBeVisible();
    await context.unroute("https://github.com/**");
    await context.unroute("https://api.github.com/**");
    // The actions render later (SPA hydration): the button is attached on a later scan.
    await openPage(context, page, { query: "?lateactions" });
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => !!document.querySelector("#ghhp-expand"))).toBe(false);
    await page.evaluate(() => window.__restoreActions());
    await expect(visibleExpand(page)).toHaveCount(1, { timeout: 6000 });
    // GitHub re-renders the row without our button: it comes back next to Raw.
    await page.evaluate(() => document.getElementById("ghhp-expand").remove());
    await expect(visibleExpand(page)).toHaveCount(1, { timeout: 6000 });
    expect(await page.evaluate(() => document.getElementById("ghhp-expand").previousElementSibling.querySelector('a[href*="/raw/"]') !== null)).toBe(true);
  });

  test("expand: a single button across Preview, Code, Preview and history", async ({ context, page }) => {
    await openPage(context, page);
    const count = () => page.evaluate(() => ({ all: document.querySelectorAll("#ghhp-expand").length, visible: [...document.querySelectorAll("button.ghhp-expand")].filter((b) => b.checkVisibility()).length, next: document.getElementById("ghhp-expand")?.previousElementSibling?.querySelector('a[href*="/raw/"]') != null }));
    expect(await count()).toEqual({ all: 1, visible: 1, next: true });
    await page.evaluate(() => document.querySelector('ul[aria-label="File view"]:not(.ghhp-tab-list) button').click());
    expect(await count()).toEqual({ all: 1, visible: 0, next: true });
    await page.locator("#ghhp-blob-tab").click();
    expect(await count()).toEqual({ all: 1, visible: 1, next: true });
    // The Code click above is an explicit choice: for 5 s (CODE_CLICK_WINDOW_MS) the next file does not auto-select Preview.
    // Arriving inside that window left the button hidden on a fast machine, so wait it out: this tests the button, not the window.
    await page.waitForTimeout(5200);
    await page.evaluate(() => { history.pushState({}, "", "/acme/web/blob/main/docs/other.html"); document.dispatchEvent(new Event("turbo:load")); });
    await expect.poll(count, { timeout: 8000 }).toEqual({ all: 1, visible: 1, next: true });
    await page.evaluate(() => history.back());
    await expect.poll(count, { timeout: 8000 }).toEqual({ all: 1, visible: 1, next: true });
    await page.evaluate(() => history.forward());
    await expect.poll(count, { timeout: 8000 }).toEqual({ all: 1, visible: 1, next: true });
  });
});

test.describe("expand control fits at every width", () => {
  test("expand: stays visible where GitHub collapses the Raw group (544 / 390 / 360)", async ({ context, page }) => {
    await openPage(context, page, { width: 1440, query: "?signedin" });
    for (const width of [800, 700, 545, 544, 390, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(visibleExpand(page)).toHaveCount(1);
      const g = await toolbarGeometry(page);
      const msg = `${width}: ${JSON.stringify(g)}`;
      expect(g.rawVisible, msg).toBe(width >= 545);
      expect(g.inGroup, msg).toBe(true);
      expect(Math.abs(g.symbols.x - g.button.r - 8), msg).toBeLessThanOrEqual(1);
      if (g.rawItem) expect(Math.abs(g.button.x - g.rawItem.r - 8), msg).toBeLessThanOrEqual(1);
      else expect(await page.evaluate(() => document.querySelector(".react-blob-header-edit-and-raw-actions-combined").checkVisibility()), msg).toBe(true);
      expect(g.overlaps, msg).toEqual([]);
      expect(g.scrollW, msg).toBeLessThanOrEqual(width);
    }
  });

  test("expand: exactly one control visible and no overlap across the narrow sweep (360/359 switch)", async ({ context, page }) => {
    await openPage(context, page);
    // The live widths were measured without a classic scrollbar (overlay scrollbars, phones and device emulation):
    // hide this runner's 15px one so the layout width equals the viewport width, as in those measurements.
    await (await context.newCDPSession(page)).send("Emulation.setScrollbarsHidden", { hidden: true });
    for (const width of [1440, 800, 544, 390, 360, 359, 354, 345, 340, 334, 333, 330, 320, 300]) {
      await page.setViewportSize({ width, height: 800 });
      const info = await page.evaluate(() => {
        const vis = (s) => document.querySelector(s).checkVisibility();
        return { tool: vis(".ghhp-expand-toolbar"), corner: vis(".ghhp-expand-corner") };
      });
      const g = await toolbarGeometry(page);
      const msg = `${width}: ${JSON.stringify({ info, g })}`;
      expect(info.tool !== info.corner, `exactly one at ${msg}`).toBe(true);
      expect(info.tool, msg).toBe(width >= 360);
      // The fixture's left group is never narrower than live (Preview 78 + File view 129-140, ending at x 217-237).
      if (width < 545) expect(g.leftRight, msg).toBeGreaterThanOrEqual(217);
      if (info.tool) {
        expect(g.button.x - g.leftRight, msg).toBeGreaterThanOrEqual(8);
        if (width === 360) expect(g.button.x, msg).toBeGreaterThanOrEqual(245);
      }
      expect(g.overlaps, msg).toEqual([]);
      expect(g.scrollW, msg).toBeLessThanOrEqual(width);
      expect(g.rowH, msg).toBe(46);
    }
  });

  test("expand: moves to the panel corner below 360px and hides while open", async ({ context, page }) => {
    await openPage(context, page, { width: 320 });
    const corner = page.locator(".ghhp-expand-corner");
    await expect(corner).toBeVisible();
    const p = await rect(page, "#ghhp-blob-panel");
    const c = await rect(page, ".ghhp-expand-corner");
    expect(Math.abs(p.r - c.r - 8)).toBeLessThanOrEqual(1);
    expect(Math.abs(c.y - p.y - 8)).toBeLessThanOrEqual(1);
    // Nothing overlaps GitHub's right group.
    const group = await rect(page, ".Box_3__OE5Y7F");
    expect(c.y >= group.b || c.r <= group.x).toBe(true);
    await corner.click();
    await expect(panel(page)).toHaveClass(/ghhp-expanded/);
    expect(await page.evaluate(() => document.querySelector(".ghhp-expand-corner").checkVisibility())).toBe(false);
    const bar = await rect(page, ".ghhp-expand-bar");
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest(".ghhp-expand-bar") !== null, { x: bar.r - 8, y: bar.y + 4 });
    expect(hit).toBe(true);
  });
});

test.describe("focus mode", () => {
  for (const width of [1280, 390, 320]) {
    test(`focus mode: covers the viewport, not fullscreen (${width})`, async ({ context, page }) => {
      await openPage(context, page, { width });
      await loaded(page);
      await enter(page);
      const r = await rect(page, "#ghhp-blob-panel");
      const vp = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
      expect(Math.abs(r.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(r.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(r.w - vp.w)).toBeLessThanOrEqual(1);
      expect(Math.abs(r.h - vp.h)).toBeLessThanOrEqual(1);
      // Topmost at the four corners and the centre.
      const tops = await page.evaluate(({ w, h }) => [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3], [w / 2, h / 2]].map(([x, y]) => !!document.elementFromPoint(x, y)?.closest("#ghhp-blob-panel")), vp);
      expect(tops).toEqual([true, true, true, true, true]);
      expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
      // The Exit bar at every width: 44px, path, Exit, hint rule.
      const bar = await rect(page, ".ghhp-expand-bar");
      expect(Math.abs(bar.h - 44)).toBeLessThanOrEqual(1);
      const f = await rect(page, "#ghhp-blob-panel iframe");
      expect(Math.abs(f.y - bar.b)).toBeLessThanOrEqual(1);
      expect(Math.abs(f.h - (vp.h - 44))).toBeLessThanOrEqual(2);
      await expect(page.locator(".ghhp-expand-path")).toContainText("web/docs/index.html");
      expect(await page.evaluate(() => document.querySelector(".ghhp-expand-hint").checkVisibility())).toBe(width >= 480);
      await expect(exitButton(page)).toBeVisible();
      const dlg = page.locator("#ghhp-blob-panel");
      await expect(dlg).toHaveAttribute("role", "dialog");
      await expect(dlg).toHaveAttribute("aria-modal", "true");
      await expect(page.getByRole("toolbar", { name: "Expanded HTML preview" })).toBeVisible();
    });
  }

  test("focus mode: no reload, document scroll kept", async ({ context, page }) => {
    const log = await openPage(context, page);
    await loaded(page);
    const frame = () => sandboxFrame(page);
    await frame().evaluate(() => scrollTo(0, 900));
    await page.evaluate(() => { window.__iframe = document.querySelector("#ghhp-blob-panel iframe"); window.__navs = 0; });
    let navs = 0;
    page.on("framenavigated", () => navs++);
    const hitsBefore = log.hits;
    await enter(page);
    await expect.poll(() => frame().evaluate(() => scrollY)).toBeGreaterThan(800);
    await exitButton(page).click();
    await expect(panel(page)).not.toHaveClass(/ghhp-expanded/);
    expect(await frame().evaluate(() => scrollY)).toBeGreaterThan(800);
    expect(await page.evaluate(() => window.__iframe === document.querySelector("#ghhp-blob-panel iframe"))).toBe(true);
    expect(navs).toBe(0);
    expect(log.hits).toBe(hitsBefore);
    await expect(page.frameLocator("iframe.ghhp-frame").locator(".ghhp-status")).toHaveCount(0);
  });

  test("focus mode: Exit and Esc close and restore scroll and focus", async ({ context, page }) => {
    await openPage(context, page);
    await loaded(page);
    const toolbarBtn = page.locator("#ghhp-expand");
    for (const how of ["click", "Enter", "Space", "Escape", "EscapeOnBar"]) {
      await page.evaluate(() => scrollTo(0, 120));
      const before = await page.evaluate(() => scrollY);
      expect(before).toBeGreaterThan(50);
      await enter(page);
      await expect(exitButton(page)).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.classList.contains("ghhp-scroll-lock"))).toBe(true);
      if (how === "EscapeOnBar") {
        // Focus has left Exit (a click on the path text drops it to <body>): Esc must still close.
        await page.locator(".ghhp-expand-path").click();
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
      }
      if (how === "click") await exitButton(page).click();
      else if (how === "Enter") await page.keyboard.press("Enter");
      else if (how === "Space") await page.keyboard.press("Space");
      else await page.keyboard.press("Escape");
      await expect(panel(page)).not.toHaveClass(/ghhp-expanded/);
      await expect(page.locator(".ghhp-placeholder")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.classList.contains("ghhp-scroll-lock"))).toBe(false);
      expect(Math.abs((await page.evaluate(() => scrollY)) - before)).toBeLessThanOrEqual(1);
      await expect(toolbarBtn).toBeFocused();
    }
  });

  test("focus mode: focus returns to the visible expand button below 360px", async ({ context, page }) => {
    await openPage(context, page, { width: 320 });
    const corner = page.locator(".ghhp-expand-corner");
    for (const how of ["click", "Escape"]) {
      await corner.click();
      await expect(panel(page)).toHaveClass(/ghhp-expanded/);
      if (how === "click") await exitButton(page).click();
      else await page.keyboard.press("Escape");
      await expect(panel(page)).not.toHaveClass(/ghhp-expanded/);
      await expect(corner).toBeVisible();
      expect(await page.evaluate(() => document.activeElement === document.querySelector(".ghhp-expand-corner"))).toBe(true);
    }
    // Opened wide, resized to narrow while open, Esc: the corner twin gets the focus.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator("#ghhp-expand").click();
    await expect(panel(page)).toHaveClass(/ghhp-expanded/);
    await page.setViewportSize({ width: 320, height: 800 });
    await page.keyboard.press("Escape");
    await expect(panel(page)).not.toHaveClass(/ghhp-expanded/);
    expect(await page.evaluate(() => document.activeElement === document.querySelector(".ghhp-expand-corner"))).toBe(true);
  });

  test("focus mode: resize and page-length change while open", async ({ context, page }) => {
    await openPage(context, page);
    await loaded(page);
    await page.evaluate(() => scrollTo(0, 1500));
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(1400);
    await enter(page);
    const covers = async () => {
      const r = await rect(page, "#ghhp-blob-panel");
      const vp = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
      expect(Math.abs(r.w - vp.w) <= 1 && Math.abs(r.h - vp.h) <= 1 && Math.abs(r.x) <= 1 && Math.abs(r.y) <= 1).toBe(true);
      expect(await page.evaluate(() => !!document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest("#ghhp-blob-panel"))).toBe(true);
    };
    await page.setViewportSize({ width: 390, height: 700 });
    await covers();
    expect(await page.evaluate(() => document.querySelector(".ghhp-expand-hint").checkVisibility())).toBe(false);
    await page.setViewportSize({ width: 1280, height: 800 });
    await covers();
    expect(await page.evaluate(() => document.querySelector(".ghhp-expand-hint").checkVisibility())).toBe(true);
    await page.evaluate(() => window.__shorten());
    await page.keyboard.press("Escape");
    await expect(panel(page)).not.toHaveClass(/ghhp-expanded/);
    const after = await page.evaluate(() => ({ y: scrollY, max: document.documentElement.scrollHeight - innerHeight }));
    expect(Math.abs(after.y - after.max)).toBeLessThanOrEqual(1);
  });

  test("focus mode: follows a theme switch while open", async ({ context, page }) => {
    await openPage(context, page);
    await enter(page);
    const read = () => page.evaluate(() => {
      const v = (name, prop) => { const d = document.createElement("div"); d.style[prop] = `var(${name})`; document.body.append(d); const c = getComputedStyle(d)[prop]; d.remove(); return c; };
      const bar = getComputedStyle(document.querySelector(".ghhp-expand-bar"));
      const exit = getComputedStyle(document.querySelector(".ghhp-exit"));
      return {
        got: { barBg: bar.backgroundColor, barBorder: bar.borderBottomColor, exitBg: exit.backgroundColor, exitBorder: exit.borderTopColor, exitColor: exit.color },
        want: { barBg: v("--bgColor-muted", "backgroundColor"), barBorder: v("--borderColor-default", "backgroundColor"), exitBg: v("--button-default-bgColor-rest", "backgroundColor"), exitBorder: v("--button-default-borderColor-rest", "backgroundColor"), exitColor: v("--fgColor-default", "backgroundColor") },
      };
    });
    const light = await read();
    expect(light.got).toEqual(light.want);
    await page.evaluate(() => document.documentElement.setAttribute("data-color-mode", "dark"));
    const dark = await read();
    expect(dark.got).toEqual(dark.want);
    expect(dark.got.barBg).not.toBe(light.got.barBg);
    await page.evaluate(() => document.documentElement.setAttribute("data-color-mode", "light"));
    expect((await read()).got).toEqual(light.got);
  });

  test("focus mode: Esc inside the document stays with the document", async ({ context, page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openPage(context, page);
    await loaded(page);
    await enter(page);
    await sandboxFrame(page).locator("#first").focus();
    await page.keyboard.press("Escape");
    expect(await isExpanded(page)).toBe(true);
    await expect.poll(() => sandboxFrame(page).evaluate(() => window.__esc)).toBe(1);
    // Shift+Tab from the document's first focusable element reaches Exit.
    await page.keyboard.press("Shift+Tab");
    await expect(exitButton(page)).toBeFocused();
    expect(errors).toEqual([]);
  });

  test("focus mode: page underneath is locked", async ({ context, page }) => {
    await openPage(context, page);
    await loaded(page);
    await page.evaluate(() => scrollTo(0, 200));
    await enter(page);
    const y = await page.evaluate(() => scrollY);
    await page.mouse.move(200, 20);
    await page.mouse.wheel(0, 800);
    await page.keyboard.press("PageDown");
    await page.keyboard.press("End");
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => scrollY)).toBe(y);
    // Tab never leaves the panel, in both directions.
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press(i < 8 ? "Tab" : "Shift+Tab");
      // Focus crossing out of the cross-origin document takes a moment (it is another process), so
      // <body> may show for an instant; what must never appear is one of GitHub's own elements.
      const where = await page.evaluate(() => {
        const a = document.activeElement;
        return a === document.body || a === null ? "body" : a.closest("#ghhp-blob-panel") ? "panel" : `outside: ${a.tagName}#${a.id}.${a.className}`;
      });
      expect(where, `focus after key ${i}`).not.toMatch(/^outside/);
      await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("#ghhp-blob-panel")), { message: `focus settles inside the panel after key ${i}` }).toBe(true);
    }
    // GitHub's single-key shortcuts see nothing.
    await exitButton(page).focus();
    for (const k of ["t", "/", "?"]) await page.keyboard.press(k);
    expect(await page.evaluate(() => window.__hotkeys)).toEqual({ t: 0, "/": 0, "?": 0 });
    await page.keyboard.press("Escape");
    await page.keyboard.press("t");
    expect(await page.evaluate(() => window.__hotkeys.t)).toBe(1);
  });
});

test.describe("every teardown leaves nothing behind", () => {
  const clean = async (page) => {
    await expect(page.locator(".ghhp-expanded")).toHaveCount(0, { timeout: 2500 });
    await expect(page.locator(".ghhp-placeholder")).toHaveCount(0);
    await expect(page.locator("html.ghhp-scroll-lock")).toHaveCount(0);
    await expect(page.locator(".ghhp-expand-bar")).toHaveCount(0);
  };

  // The page rebuilds its controls on a navigation: wait for the new panel, not the old one still on screen.
  const rebuilt = async (page, action) => {
    await page.evaluate(() => { document.getElementById("ghhp-blob-panel").dataset.stale = "1"; });
    await action();
    await expect(page.locator("#ghhp-blob-panel:not([data-stale])")).toHaveCount(1, { timeout: 8000 });
    await expect(visibleExpand(page)).toHaveCount(1);
  };

  test("focus mode: client navigation, Back and Forward", async ({ context, page }) => {
    await openPage(context, page);
    await rebuilt(page, () => page.evaluate(() => { history.pushState({}, "", "/acme/web/blob/main/docs/other.html"); document.dispatchEvent(new Event("turbo:load")); }));
    await enter(page);
    await page.evaluate(() => { document.getElementById("ghhp-blob-panel").dataset.stale = "1"; history.back(); });
    await clean(page);
    await expect(page.locator("#ghhp-blob-panel:not([data-stale])")).toHaveCount(1, { timeout: 8000 });
    await expect(visibleExpand(page)).toHaveCount(1);
    await enter(page);
    await page.evaluate(() => { document.getElementById("ghhp-blob-panel").dataset.stale = "1"; history.forward(); });
    await clean(page);
    await expect(page.locator("#ghhp-blob-panel:not([data-stale])")).toHaveCount(1, { timeout: 8000 });
    await expect(visibleExpand(page)).toHaveCount(1);
    // Open on the new file, then a client navigation to a non-HTML file.
    await enter(page);
    await page.evaluate(() => { history.pushState({}, "", "/acme/web/blob/main/README.md"); document.dispatchEvent(new Event("turbo:load")); });
    await clean(page);
    await expect(page.locator("button.ghhp-expand")).toHaveCount(0);
  });

  test("focus mode: feature switched off, Code view and reload", async ({ context, page }) => {
    await openPage(context, page);
    await enter(page);
    await seedStorage(context, { ghhpEnabled: false });
    await clean(page);
    await expect(page.locator("button.ghhp-expand")).toHaveCount(0, { timeout: 6000 });
    await seedStorage(context, { ghhpEnabled: true });
    await expect(visibleExpand(page)).toHaveCount(1, { timeout: 6000 });
    // Code view (kept after the feature switch: a click on Code is remembered for a few seconds, so it comes last).
    await enter(page);
    await page.evaluate(() => document.querySelector('ul[aria-label="File view"]:not(.ghhp-tab-list) button').click());
    await clean(page);
    // A rescan can rebuild the controls right after the click, and within the few seconds after a Code
    // click a rebuild leaves the native view showing (the user just asked for it): click Preview again
    // until the panel is up, which is idempotent, then enter. A failure prints what the page held.
    const snapshot = () => page.evaluate(() => ({
      tabs: document.querySelectorAll("#ghhp-blob-tab").length,
      panelHidden: document.getElementById("ghhp-blob-panel")?.hidden ?? null,
      expandButtons: [...document.querySelectorAll("button.ghhp-expand")].map((b) => ({ hidden: b.hidden, connected: b.isConnected })),
    }));
    await expect(async () => {
      await page.locator("#ghhp-blob-tab").click({ timeout: 2000 });
      await expect(panel(page), JSON.stringify(await snapshot())).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 15_000 });
    await enter(page);
    await page.reload();
    await clean(page);
  });

  test("focus mode: an orphaned panel (GitHub re-render) leaves nothing behind", async ({ context, page }) => {
    await openPage(context, page);
    await enter(page);
    await page.evaluate(() => document.getElementById("ghhp-blob-panel").remove());
    await expect(page.locator("html.ghhp-scroll-lock")).toHaveCount(0, { timeout: 3000 });
    await expect(page.locator(".ghhp-placeholder")).toHaveCount(0);
  });

  test("expand: a wiped toolbar button is put back", async ({ context, page }) => {
    await openPage(context, page);
    await page.evaluate(() => document.getElementById("ghhp-expand").remove());
    await expect(visibleExpand(page)).toHaveCount(1, { timeout: 6000 });
  });
});
