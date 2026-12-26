// E2E: PR dependencies — the interactive controls against the small invisible buttons of GitHub: size, radius,
// padding and font, hover and pressed backgrounds, the keyboard focus ring (reached by pressing Tab from the preceding
// element, never by element.focus() on the control alone), aria-expanded / aria-controls, an accessible name, Enter and
// Space, and the fold label starting at the row title's text.
import { test, expect } from "./support/extension.js";
import { CARD, openPr, routeDeps, standard, pull } from "./support/pr-deps.js";

const SEVEN = [1, 2, 3, 4, 5, 6, 8];
const BODY = SEVEN.map((n) => `Depends-On: #${n}`).join("\n");

async function open(context, page) {
  await routeDeps(context, standard({ body: BODY, targets: Object.fromEntries(SEVEN.map((n) => [n, pull(n, { title: `Refund step ${n}` })])) }));
  await openPr(context, page, { body: BODY });
  await expect(page.locator(CARD)).toHaveCount(1);
}

const style = (loc, props) => loc.evaluate((el, ps) => Object.fromEntries(ps.map((p) => [p, getComputedStyle(el)[p]])), props);

// The control nearest before the card in tab order is the head branch link of GitHub's header.
async function tabTo(page, target) {
  await page.locator('#partial-discussion-header a.commit-ref').last().focus();
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error("the control was not reached by Tab");
}

test("the collapse button copies the small invisible icon button: 28 x 28, 6px radius, transparent 1px border, no margin", async ({ context, page }) => {
  await open(context, page);
  const toggle = page.getByRole("button", { name: /^Dependencies/ });
  const box = await toggle.boundingBox();
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([28, 28]);
  expect(await style(toggle, ["borderTopLeftRadius", "borderTopWidth", "borderTopColor", "marginLeft", "marginRight", "backgroundColor"])).toEqual({
    borderTopLeftRadius: "6px", borderTopWidth: "1px", borderTopColor: "rgba(0, 0, 0, 0)", marginLeft: "0px", marginRight: "0px", backgroundColor: "rgba(0, 0, 0, 0)",
  });
});

test("hover and pressed darken the collapse button's background; the focus ring shows only from the keyboard", async ({ context, page }) => {
  await open(context, page);
  const toggle = page.getByRole("button", { name: /^Dependencies/ });
  await toggle.hover();
  expect((await style(toggle, ["backgroundColor"])).backgroundColor).toBe("rgba(208, 215, 222, 0.32)");
  await page.mouse.down();
  expect((await style(toggle, ["backgroundColor"])).backgroundColor).toBe("rgba(208, 215, 222, 0.48)");
  await page.mouse.move(5, 5); // release elsewhere: a click would collapse the card
  await page.mouse.up();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect((await style(toggle, ["outlineStyle"])).outlineStyle).toBe("none");
  await tabTo(page, toggle);
  expect(await style(toggle, ["outlineStyle", "outlineWidth", "outlineColor", "outlineOffset"])).toEqual({ outlineStyle: "solid", outlineWidth: "2px", outlineColor: "rgb(9, 105, 218)", outlineOffset: "-2px" });
});

test("the collapse button: aria-expanded, aria-controls, an accessible name with the counts, Enter and Space, focus stays", async ({ context, page }) => {
  await open(context, page);
  const toggle = page.getByRole("button", { name: "Dependencies 7 open" });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const controls = await toggle.getAttribute("aria-controls");
  const body = page.locator(`#${controls}`);
  await expect(body).toBeVisible();
  await tabTo(page, toggle);
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(body).toBeHidden();
  expect(await toggle.evaluate((el) => el === document.activeElement)).toBe(true);
  await page.keyboard.press("Space");
  await expect(page.locator(`#${controls}`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Dependencies 7 open" })).toHaveAttribute("aria-expanded", "true");
  expect(await page.getByRole("button", { name: "Dependencies 7 open" }).evaluate((el) => el === document.activeElement)).toBe(true);
});

test("'Show 2 more' copies the small invisible text button and its label starts at the row titles' text", async ({ context, page }) => {
  await open(context, page);
  const fold = page.getByRole("button", { name: "Show 2 more" });
  const s = await style(fold, ["height", "paddingLeft", "paddingRight", "borderTopLeftRadius", "borderTopWidth", "fontSize", "fontWeight", "lineHeight", "fontFamily", "backgroundColor", "color"]);
  expect(s).toMatchObject({ height: "28px", paddingLeft: "8px", paddingRight: "8px", borderTopLeftRadius: "6px", borderTopWidth: "1px", fontSize: "12px", fontWeight: "500", backgroundColor: "rgba(0, 0, 0, 0)" });
  const bodyFont = await page.evaluate(() => getComputedStyle(document.querySelector(".ghpd-card")).fontFamily);
  expect(s.fontFamily).toBe(bodyFont); // font-family: inherit
  const [labelLeft, titleLeft] = await page.evaluate(() => [document.querySelector(".ghpd-fold-label").getBoundingClientRect().left, document.querySelector(".ghpd-row .ghpd-title").getBoundingClientRect().left]);
  expect(Math.abs(labelLeft - titleLeft)).toBeLessThanOrEqual(1);
  await fold.hover();
  expect((await style(fold, ["backgroundColor", "textDecorationLine"]))).toEqual({ backgroundColor: "rgba(208, 215, 222, 0.32)", textDecorationLine: "none" });
});

test("'Show 2 more': aria-expanded and aria-controls, Enter and Space, a constant label, a focus ring from the keyboard", async ({ context, page }) => {
  await open(context, page);
  const fold = page.getByRole("button", { name: "Show 2 more" });
  const controls = await fold.getAttribute("aria-controls");
  await expect(page.locator(`#${controls}`)).toBeHidden();
  await tabTo(page, page.getByRole("button", { name: /^Dependencies/ }));
  await page.keyboard.press("Tab"); // the first row's title link
  for (let i = 0; i < 20; i++) {
    if (await fold.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  expect(await fold.evaluate((el) => el === document.activeElement)).toBe(true);
  expect(await style(fold, ["outlineStyle", "outlineWidth", "outlineColor", "outlineOffset"])).toEqual({ outlineStyle: "solid", outlineWidth: "2px", outlineColor: "rgb(9, 105, 218)", outlineOffset: "-2px" });
  await page.keyboard.press("Enter");
  await expect(page.locator(`#${controls}`)).toBeVisible();
  const again = page.getByRole("button", { name: "Show 2 more" });
  await expect(again).toHaveAttribute("aria-expanded", "true");
  expect(await again.evaluate((el) => el === document.activeElement)).toBe(true);
  await page.keyboard.press("Space");
  await expect(page.locator(`#${controls}`)).toBeHidden();
  await expect(page.getByRole("button", { name: "Show 2 more" })).toHaveAttribute("aria-expanded", "false");
});

test("row links: underline on hover and a focus ring from the keyboard", async ({ context, page }) => {
  await open(context, page);
  const link = page.locator(`${CARD} a.ghpd-title`).first();
  expect((await style(link, ["textDecorationLine"])).textDecorationLine).toBe("none");
  await link.hover();
  expect((await style(link, ["textDecorationLine"])).textDecorationLine).toBe("underline");
  await tabTo(page, page.getByRole("button", { name: /^Dependencies/ }));
  await page.keyboard.press("Tab");
  expect(await link.evaluate((el) => el === document.activeElement)).toBe(true);
  expect(await style(link, ["outlineStyle", "outlineWidth", "outlineOffset"])).toEqual({ outlineStyle: "solid", outlineWidth: "2px", outlineOffset: "1px" });
});

test("every state label is an icon and a word: the header's counts are in words, never colour alone", async ({ context, page }) => {
  await open(context, page);
  await expect(page.locator(`${CARD} .ghpd-counts`)).toHaveText("7 open");
  expect(await page.locator(`${CARD} .ghpd-pill`).count()).toBeGreaterThan(0);
  for (const pill of await page.locator(`${CARD} .ghpd-pill`).all()) {
    await expect(pill.locator("svg")).toHaveCount(1);
    await expect(pill.locator(".ghpd-pill-text")).not.toBeEmpty();
  }
});
