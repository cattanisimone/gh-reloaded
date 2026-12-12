import { test } from "./support/extension.js";
import { seedStorage } from "./support/extension.js";

const URLS = [
  "https://github.com/cli/cli/issues?q=is%3Aissue%20state%3Aopen%20%28label%3Abug%20OR%20label%3Aenhancement%29%20-label%3Astale%20no%3Aassignee%20sort%3Aupdated-desc%20reactions%3A%3E5%20flaky",
  "https://github.com/cli/cli/issues",
  "https://github.com/microsoft/vscode/issues?q=is%3Aissue%20state%3Aopen%20label%3Abug%20-label%3Afeature-request",
  "https://github.com/nodejs/node/issues?q=is%3Aissue%20state%3Aopen%20label%3Abuild",
];
const measure = () => {
  const lm = document.querySelector('[role="search"][aria-label="Issues"]');
  const i = lm && lm.querySelector('input[role="combobox"]');
  if (!i) return "NO FIELD";
  let box = i.parentElement;
  while (box && parseFloat(getComputedStyle(box).borderTopWidth) < 1) box = box.parentElement;
  const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; };
  const clear = [...box.querySelectorAll("button")].find((b) => !b.closest(".ghst-layer"));
  const layer = document.querySelector(".ghst-layer");
  return JSON.stringify({
    box: r(box), clear: r(clear), search: r(lm.querySelector("button.IconButton_0__SSIi47, button[class*=IconButton]:not([class*=clear])")), layer: layer && getComputedStyle(layer).display !== "none" ? r(layer) : null,
    tokens: [...document.querySelectorAll(".ghst-token")].map((t) => t.getAttribute("aria-label")), text: [...document.querySelectorAll(".ghst-text")].map((t) => t.textContent),
    reset: r(document.querySelector(".ghst-reset")), scrollW: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth,
    listTop: r(document.querySelector("ul[role=list]"))?.[1], style: box.getAttribute("style"), nodes: document.querySelectorAll('[class*="ghst-"]').length,
  });
};
for (const w of [1280, 390]) {
  test(`live ${w}`, async ({ context, page }) => {
    test.setTimeout(240000);
    await seedStorage(context, { ghstEnabled: true, ghsoEnabled: false });
    await page.setViewportSize({ width: w, height: 900 });
    for (const [n, url] of URLS.entries()) {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[role="search"][aria-label="Issues"] input', { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(3500);
      console.log("LIVE", w, n, await page.evaluate(measure));
      if (n === 0) await page.screenshot({ path: `.role/live-${w}.png`, clip: { x: 0, y: 150, width: w, height: 420 } });
    }
    // real clicks on the first URL: a token click opens the editor; × removes and navigates softly
    await page.goto(URLS[0], { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".ghst-layer", { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(2000);
    await page.evaluate(() => { window.__marker = 1; });
    const len = await page.evaluate(() => history.length);
    await page.locator('.ghst-remove[aria-label="Remove Label is not stale"]').click().catch((e) => console.log("LIVE click err", e.message.slice(0, 120)));
    await page.waitForTimeout(4000);
    console.log("LIVE after remove", w, await page.evaluate(() => JSON.stringify({ url: location.search, marker: window.__marker, hist: history.length, tokens: [...document.querySelectorAll(".ghst-token")].map((t) => t.getAttribute("aria-label")) })), len);
    await page.goBack();
    await page.waitForTimeout(3000);
    console.log("LIVE after back", w, await page.evaluate(() => JSON.stringify({ url: location.search.slice(0, 60), marker: window.__marker, n: document.querySelectorAll(".ghst-token").length })));
  });
}
