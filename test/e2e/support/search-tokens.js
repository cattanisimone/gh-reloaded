// Shared helpers for the "Issue search tokens" specs. github.com is served from repo-issues-search.html (one document
// for every URL; its router shim does the client-side navigations), nothing leaves the machine. `variant` flags go
// through the fixture's __VARIANT__ placeholder; `rename` serves the same fixture with other class names.
import fs from "node:fs";
import path from "node:path";
import { routeGithub, routeApi, seedStorage, FIXTURES_DIR } from "./extension.js";

export const BASE = "https://github.com/acme/web";
export const ISSUES = `${BASE}/issues`;
export const FIXTURE = "repo-issues-search.html";

export const q = (text) => `${ISSUES}?q=${encodeURIComponent(text)}`;
export const COMPOSED = "is:issue state:open (label:bug OR label:enhancement) -label:stale no:assignee sort:updated-desc";
// Three lines at 800 px in the test font (the composed query with its OR group takes four there)
export const THREE = "is:issue state:open label:bug -label:stale no:assignee sort:updated-desc";
export const FULL = "is:issue state:open (label:bug OR label:enhancement) -label:stale no:assignee sort:updated-desc reactions:>5 flaky";

// The classes of the live page (probed 2026-12-12) and the same elements under other names: a different hash, the
// previous prefixed CSS-module naming, and plain names. The feature reads none of them.
const LIVE = ["Box_2__ubxFA4", "leftRounded__zB4I6t", "hasSubmit__j6O00I", "Box_1__B8qj_A", "Box_1__kjXarr", "styled-input-content", "FilterContainer__efqRO4", "FilterRow__n0f_hW", "FilterField__Nx5IKu", "Box_0__uisqP0", "Box_3__EZ1k1_"];
export const NAMING = {
  live: null,
  hash: ["Box_2__Qr7T2c", "leftRounded__a9Kx0P", "hasSubmit__m3Zt81", "Box_1__Wd5sYe", "Box_1__pLq2Vh", "styled-input-content", "FilterContainer__x7Gn4B", "FilterRow__c1Hu9R", "FilterField__e8Jw3M", "Box_0__tY6bNk", "Box_3__Lm0Qz2"],
  prefixed: ["Box-module__box2--ubxFA", "TextInput-module__leftRounded--zB4I6", "TextInput-module__hasSubmit--j6O00", "Box-module__box1--B8qjA", "Box-module__box1--kjXar", "styled-input-content", "Filter-module__filterContainer--efqRO", "Filter-module__filterRow--n0f_h", "Filter-module__filterField--Nx5IK", "Box-module__box0--uisqP", "Box-module__box3--EZ1k1"],
  plain: ["field-box", "left-rounded", "has-submit", "field-row", "input-content", "input-content-plain", "holding-column", "search-row", "search-landmark", "field-grid", "raw-text"],
};

export function transformFor({ variant = {}, naming = "live", font = true, tweak } = {}) {
  // flags: true → data-name, "value" → data-name="value"; the pinned-issues block is on unless a test turns it off
  const flags = Object.entries({ pinned: true, ...variant }).filter(([, v]) => v).map(([k, v]) => (v === true ? `data-${k}` : `data-${k}="${v}"`)).join(" ");
  return (html) => {
    let out = html.split("__VARIANT__").join(flags);
    if (variant.dark) out = out.replace('data-color-mode="light"', 'data-color-mode="dark"');
    const names = NAMING[naming];
    if (names) LIVE.forEach((c, i) => { out = out.split(c).join(names[i]); });
    if (font) {
      const b64 = (f) => fs.readFileSync(path.join(FIXTURES_DIR, "fonts", f)).toString("base64");
      const css = `@font-face{font-family:"GHR Test";font-weight:400;src:url(data:font/ttf;base64,${b64("DejaVuSans.ttf")})}@font-face{font-family:"GHR Test";font-weight:600;src:url(data:font/ttf;base64,${b64("DejaVuSans-Bold.ttf")})}body,body *{font-family:"GHR Test" !important}`;
      out = out.replace("</head>", `<style>${css}</style></head>`);
    }
    return tweak ? tweak(out) : out;
  };
}

// Opens `url` with the feature on (storage ghstEnabled true unless `enabled` is false). Returns the API calls.
// The content script runs at document_idle, after the load event: with the feature on, wait until it has drawn its
// layer, so a spec reading the tokens right away does not race it (`ready: false` for a page where nothing is drawn).
export async function open(context, page, url, { enabled = true, ready = enabled, storage = {}, variant = {}, naming = "live", font = true, viewport, tweak } = {}) {
  const apiCalls = [];
  context.on("request", (r) => { if (r.url().startsWith("https://api.github.com/")) apiCalls.push(r.url()); });
  // Remembered list order shares this page and slot: off unless a test is about the two together
  await seedStorage(context, { ghsoEnabled: false, ...(enabled ? { ghstEnabled: true } : {}), ...storage });
  await routeApi(context, []);
  await routeGithub(context, FIXTURE, { transform: transformFor({ variant, naming, font, tweak }) });
  if (viewport) await page.setViewportSize(viewport);
  await page.goto(url);
  if (ready) await page.waitForSelector(".ghst-layer", { state: "attached" });
  if (font) await page.evaluate(async () => { await document.fonts.load('14px "GHR Test"'); await document.fonts.load('600 14px "GHR Test"'); await document.fonts.ready; });
  return { apiCalls };
}

export const layer = (page) => page.locator(".ghst-layer");
export const tokens = (page) => page.locator(".ghst-layer .ghst-token");
export const tok = (page, name) => page.getByRole("button", { name, exact: true });
export const input = (page) => page.getByRole("combobox", { name: "Search issues" });
export const editor = (page) => page.locator(".ghst-editor");
// The editor's Field and Operator are groups of choice buttons: a click or Enter chooses, moving through them does not
export const choose = (page, group, name) => editor(page).getByRole("group", { name: group }).getByRole("button", { name, exact: true }).click();
export const pressed = (page, group) => editor(page).getByRole("group", { name: group }).locator('[aria-pressed="true"]');
export const qOf = (page) => new URL(page.url()).searchParams.get("q");
export const historyLength = (page) => page.evaluate(() => history.length);
export const fieldText = (page) => input(page).inputValue();
export const names = async (page) => (await tokens(page).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label"))));

// A rect as plain numbers.
export const rect = (locator) => locator.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; });

// Everything the layout contract measures, in one read.
export async function geometry(page) {
  return page.evaluate(() => {
    const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; };
    const lm = document.querySelector('[role="search"]');
    const inp = lm.querySelector('input[role="combobox"]');
    let box = inp.parentElement;
    while (box && parseFloat(getComputedStyle(box).borderTopWidth) < 1) box = box.parentElement;
    const clear = [...box.querySelectorAll("button")].find((b) => !b.closest(".ghst-layer"));
    const search = lm.querySelector(".searchbtn");
    const row = lm.parentElement;
    const layerEl = document.querySelector(".ghst-layer");
    const reset = document.querySelector(".ghst-reset");
    const first = layerEl && layerEl.querySelector(".ghst-token, .ghst-text");
    const list = document.querySelector(".listWrap");
    return {
      landmark: r(lm), box: r(box), clear: clear ? r(clear) : null, search: r(search), row: r(row), rowStyle: row.getAttribute("style"), boxStyle: box.getAttribute("style"),
      saveview: r(document.querySelector(".saveview")), layer: layerEl && getComputedStyle(layerEl).display !== "none" ? r(layerEl) : null,
      first: first ? r(first) : null, reset: r(reset), resetRow: r(document.querySelector(".ghst-reset-row")), list: r(list), input: r(inp),
      scrollWidth: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth,
    };
  });
}

export async function lineCount(page) {
  // rows of the layer: direct children clustered by the centre of their box (an OR group is a little taller than a token)
  return page.evaluate(() => {
    const ys = [...document.querySelectorAll(".ghst-layer > *")].map((e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }).sort((a, b) => a - b);
    return ys.reduce((n, y, i) => (i === 0 || y - ys[i - 1] > 8 ? n + 1 : n), 0);
  });
}

// Starts a press and release on a locator with no click side effect checks; returns the field box height.
export const boxHeight = (page) => page.evaluate(() => {
  const inp = document.querySelector('[role="search"] input[role="combobox"]');
  let box = inp.parentElement;
  while (box && parseFloat(getComputedStyle(box).borderTopWidth) < 1) box = box.parentElement;
  return box.getBoundingClientRect().height;
});
