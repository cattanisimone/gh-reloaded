// E2E: Issue search tokens, lifecycle: sibling routes A → B → A (8c), degraded anchors (14, 14b), off by default and
// switched off (16), and the coexistence with Remembered list order.
import { test, expect } from "./support/extension.js";
import { open, q, COMPOSED, THREE, layer, tokens, input, qOf, historyLength, geometry, names, boxHeight } from "./support/search-tokens.js";

const near = (a, b, d = 1) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(d);
const ours = (page) => page.evaluate(() => document.querySelectorAll('[class*="ghst-"]').length);
const counts = (page) => page.evaluate(() => ({ layer: document.querySelectorAll(".ghst-layer").length, reset: document.querySelectorAll(".ghst-reset-row").length, live: document.querySelectorAll("div.ghst-live").length }));

// The extension's own listeners on document and window, by type and capture, through DOMDebugger.
async function listenerCounts(context, page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Debugger.enable");
  const out = {};
  for (const expr of ["document", "window"]) {
    const { result } = await cdp.send("Runtime.evaluate", { expression: expr });
    const { listeners } = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId });
    for (const l of listeners) {
      if (!/search-tokens\/content\.js/.test(l.scriptId ? scripts.get(l.scriptId) || "" : "")) continue;
      const key = `${expr}:${l.type}:${l.useCapture}`;
      out[key] = (out[key] || 0) + 1;
    }
  }
  await cdp.detach();
  return out;
}
const scripts = new Map();

for (const mode of ["replace", "late"]) {
  test(`8c: sibling route (${mode}): list → issue → Back → Forward → Back leaves nothing on the issue page and draws once on each return`, async ({ context, page }) => {
    page.on("console", () => {});
    const cdp = await context.newCDPSession(page);
    cdp.on("Debugger.scriptParsed", (e) => scripts.set(e.scriptId, e.url));
    await cdp.send("Debugger.enable");
    await open(context, page, q(THREE), { variant: { saveview: true, late: mode === "late" }, viewport: { width: 800, height: 900 } });
    await expect(layer(page)).toBeVisible();
    const A = { names: await names(page), geo: await geometry(page), counts: await counts(page) };
    expect(A.counts).toEqual({ layer: 1, reset: 1, live: 0 });
    await page.getByRole("button", { name: "Remove Sort updated-desc" }).hover(); // no announcement yet
    const L = await listenerCounts(context, page);
    const len0 = await historyLength(page);
    // → B: a client-side navigation to the issue page
    await page.locator(".issues a.title").first().click();
    expect(await historyLength(page)).toBe(len0 + 1);
    await expect.poll(() => ours(page), { timeout: 5000 }).toBe(0);
    if (mode === "late") {
      // the old list is still in the page, visible, and nothing of ours is left on it
      const old = await page.evaluate(() => {
        const box = document.querySelector("#issues-index-filter-input")?.closest(".Box_2__ubxFA4");
        const row = document.querySelector(".FilterRow__n0f_hW");
        return box ? { still: true, minHeight: box.style.minHeight, align: row?.style.alignItems, h: box.getBoundingClientRect().height, top: (() => { const i = document.querySelector("#issues-index-filter-input"); const r = i.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === i; })() } : { still: false };
      });
      if (old.still) {
        expect(old.minHeight).toBe("");
        expect(old.align).toBe("");
        near(old.h, 32, 0);
        expect(old.top).toBe(true);
      }
    }
    await expect(page.locator("h1")).toHaveText(/Issue \d+/);
    expect(await ours(page)).toBe(0);
    // Back → A
    await page.goBack();
    await expect(layer(page)).toBeVisible();
    await expect.poll(() => names(page)).toEqual(A.names);
    expect(await counts(page)).toEqual({ layer: 1, reset: 1, live: 0 });
    const g = await geometry(page);
    for (const k of ["layer", "box", "clear", "search", "saveview", "resetRow"]) for (const f of ["x", "y", "w", "h"]) near(g[k][f], A.geo[k][f], 0);
    // Forward → B: nothing of ours
    await page.goForward();
    await expect.poll(() => ours(page), { timeout: 5000 }).toBe(0);
    // Back → A again: once, and no duplicated listener
    await page.goBack();
    await expect(layer(page)).toBeVisible();
    expect(await counts(page)).toEqual({ layer: 1, reset: 1, live: 0 });
    await expect.poll(() => names(page)).toEqual(A.names);
    expect(await listenerCounts(context, page)).toEqual(L);
    // one click on a × is exactly one navigation and one announcement; one click on a token opens exactly one editor
    const pushes = await page.evaluate(() => window.__pushes);
    await page.getByRole("button", { name: "Remove Sort updated-desc" }).click();
    await expect.poll(() => page.evaluate(() => window.__pushes)).toBe(pushes + 1);
    await expect.poll(() => qOf(page)).not.toContain("sort:");
    await expect(page.locator("div.ghst-live")).toHaveCount(1);
    await expect(page.locator("div.ghst-live")).toHaveText("Removed Sort updated-desc");
    await expect(input(page)).toBeFocused(); // the removed token was the last: focus goes to the text; leave it
    await page.locator("h1").click();
    await page.getByRole("button", { name: "Type is issue", exact: true }).click();
    await expect(page.locator(".ghst-editor")).toHaveCount(1);
  });
}

test("16: off by default draws nothing and leaves the page as GitHub renders it; on applies at the next navigation; off restores the native field", async ({ context, page }) => {
  await open(context, page, q(THREE), { enabled: false, variant: { saveview: true }, viewport: { width: 800, height: 900 } });
  await page.waitForTimeout(700);
  expect(await ours(page)).toBe(0);
  const off = await geometry(page);
  expect(off.boxStyle).toBeNull();
  expect(off.rowStyle).toBeNull();
  near(off.box.h, 32, 0);
  // switched on in storage: the next navigation draws
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => chrome.storage.local.set({ ghstEnabled: true }));
  await expect(layer(page)).toBeVisible();
  expect(await boxHeight(page)).toBeGreaterThan(80);
  // switched off: everything of ours goes and the inline styles are exactly what they were
  await worker.evaluate(() => chrome.storage.local.set({ ghstEnabled: false }));
  await expect.poll(() => ours(page)).toBe(0);
  const back = await geometry(page);
  expect(back.boxStyle).toBeNull();
  expect(back.rowStyle).toBeNull();
  for (const k of ["box", "clear", "search", "saveview", "list"]) for (const f of ["x", "y", "w", "h"]) near(back[k][f], off[k][f], 0);
});

test("14: no highlight layer, a renamed landmark, or text with no ⊗: nothing is drawn, the field is untouched, the query is never changed", async ({ context, page }) => {
  for (const [name, variant, tweak] of [
    ["no highlight layer", { nohl: true }, undefined],
    ["renamed landmark", {}, (html) => html.replace('aria-label="Issues"', 'aria-label="Tickets"')],
    ["text but no clear button", { noclear: true }, undefined],
  ]) {
    const p = await context.newPage();
    await open(context, p, q(COMPOSED), { ready: false, variant: { saveview: true, ...variant }, tweak, viewport: { width: 1280, height: 900 } });
    await p.waitForTimeout(800);
    expect(await ours(p), name).toBe(0);
    const g = await geometry(p);
    expect(g.boxStyle, name).toBeNull();
    expect(g.rowStyle, name).toBeNull();
    near(g.box.h, 32, 0);
    expect(new URL(p.url()).searchParams.get("q"), name).toBe(COMPOSED);
    expect((await p.locator("#issues-index-filter-input").inputValue()).trim(), name).toBe(COMPOSED);
    await p.close();
  }
});

test("14: the primary anchors are used on current markup: the layer ends at the ⊗'s left edge and starts at the text start", async ({ context, page }) => {
  await open(context, page, q(THREE), { viewport: { width: 1280, height: 900 } });
  await expect(layer(page)).toBeVisible();
  const g = await geometry(page);
  near(g.layer.r, g.clear.x, 1);
  expect(g.clear.x).toBeGreaterThan(g.box.r - 40);
});

for (const holding of ["row", "grid", "block", "flat"]) {
  test(`14b: Reset anchor missing (${holding}): the tokens are drawn, no Reset is inserted anywhere, nothing else moves; restored markup draws Reset in its slot`, async ({ context, page }) => {
    const one = "is:issue label:bug";
    const variant = holding === "flat" ? { flat: true } : { saveview: true, holding };
    const off = await (async () => {
      const p = await context.newPage();
      await open(context, p, q(one), { enabled: false, variant, viewport: { width: 1280, height: 900 } });
      await p.waitForTimeout(500);
      const g = await geometry(p);
      await p.close();
      return g;
    })();
    await open(context, page, q(one), { variant, viewport: { width: 1280, height: 900 } });
    await expect(layer(page)).toBeVisible();
    await page.waitForTimeout(500);
    expect(await page.locator(".ghst-reset-row, .ghst-reset").count()).toBe(0);
    const g = await geometry(page);
    near(g.box.h, 32, 0);
    expect(g.rowStyle).toBe(off.rowStyle);
    if (holding !== "flat") {
      for (const f of ["x", "y", "w", "h"]) near(g.search[f], off.search[f], 0);
      if (g.saveview) for (const f of ["x", "y", "w", "h"]) near(g.saveview[f], off.saveview[f], 0);
    }
    // undo the variant in the page: the next scan finds the slot and draws Reset as the search row's next sibling
    await page.evaluate((h) => {
      if (h === "flat") {
        const lm = document.querySelector('[role="search"]');
        const row = document.createElement("div");
        row.className = "FilterRow__n0f_hW";
        lm.before(row);
        row.append(lm);
      } else document.documentElement.removeAttribute("data-holding");
    }, holding);
    await expect(page.locator(".ghst-reset-row")).toHaveCount(1);
    const slot = await page.evaluate(() => { const lm = document.querySelector('[role="search"]'); const row = lm.parentElement; return [row.nextElementSibling?.className, row.contains(document.querySelector(".ghst-reset-row")), lm.contains(document.querySelector(".ghst-reset-row"))]; });
    expect(slot).toEqual(["ghst-reset-row", false, false]);
  });
}

test("coexistence: with Remembered list order on, Reset sits below its strip in the holding column, 12px apart, no placement loop", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug sort:updated-desc"), { storage: { ghsoEnabled: true }, viewport: { width: 1280, height: 900 } });
  await expect(layer(page)).toBeVisible();
  await expect(page.locator("#ghso-strip")).toBeVisible();
  await expect(page.locator(".ghst-reset-row")).toHaveCount(1);
  const order = await page.evaluate(() => [...document.querySelector(".FilterContainer__efqRO4").children].map((c) => c.id || c.className.split(" ")[0]));
  expect(order).toEqual(["pinned", "FilterRow__n0f_hW", "ghso-strip", "ghst-reset-row"]);
  const [row, strip, reset] = await page.evaluate(() => ["FilterRow__n0f_hW", "ghso-strip", "ghst-reset-row"].map((c) => { const e = document.getElementById(c) || document.querySelector("." + c); const r = e.getBoundingClientRect(); return { y: r.y, b: r.bottom }; }));
  near(strip.y - row.b, 12, 1);
  near(reset.y - strip.b, 12, 1);
  // no placement loop: nothing of either feature moves in two seconds
  const moves = await page.evaluate(() => new Promise((resolve) => {
    let n = 0;
    const mo = new MutationObserver((rs) => { for (const r of rs) for (const x of [...r.addedNodes, ...r.removedNodes]) if (x.id === "ghso-strip" || (x.classList && x.classList.contains("ghst-reset-row"))) n += 1; });
    mo.observe(document.querySelector(".FilterContainer__efqRO4"), { childList: true });
    setTimeout(() => resolve(n), 2000);
  }));
  expect(moves).toBe(0);
  // removing the Sort token is not undone by the remembered order
  await page.getByRole("button", { name: "Remove Sort updated-desc" }).click();
  await expect.poll(() => qOf(page)).toBe("is:issue label:bug");
});
