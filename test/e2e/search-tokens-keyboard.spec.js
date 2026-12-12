// E2E: Issue search tokens, keyboard path and accessible names (11, 11b, 12) and pointer presses (8, 10).
import { test, expect } from "./support/extension.js";
import { open, q, COMPOSED, THREE, layer, tokens, tok, input, editor, choose, qOf, historyLength, boxHeight, geometry } from "./support/search-tokens.js";

const Q = "is:issue label:bug -label:stale";

test("11: Tab enters the field in typing mode, then the token group, + Add, ⊗, search, Reset, the list; Shift+Tab goes back", async ({ context, page }) => {
  await open(context, page, q(Q));
  await expect(layer(page)).toBeVisible();
  await page.locator("h1").click();
  await page.keyboard.press("Tab"); // the New issue link
  await page.keyboard.press("Tab"); // the pinned block is not focusable; next is the input
  await expect(input(page)).toBeFocused();
  await expect(layer(page)).toBeHidden(); // typing mode: the native field as today
  await page.keyboard.press("Tab");
  await expect(tokens(page).first()).toBeFocused();
  await expect(tokens(page).first()).toHaveAttribute("tabindex", "0");
  await page.keyboard.press("Tab");
  await expect(layer(page).getByRole("button", { name: "+ Add condition" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator(".clearButton__zWB3bC")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator(".searchbtn")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Reset to default view" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("a.oc").first()).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+Tab"); // Reset, search, ⊗
  await expect(page.locator(".clearButton__zWB3bC")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(layer(page).getByRole("button", { name: "+ Add condition" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(tokens(page).first()).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(input(page)).toBeFocused();
});

test("11: arrows move between tokens (group members are stops), Right past the last or Esc return to the text, Enter and Space open the editor, Esc closes it, Delete removes", async ({ context, page }) => {
  await open(context, page, q("is:issue (label:bug OR label:perf) -label:stale"));
  await input(page).focus();
  await page.keyboard.press("Tab");
  await expect(tok(page, "Type is issue")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tok(page, "Label is bug")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tok(page, "Label is perf")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(tok(page, "Label is bug")).toBeFocused();
  // Enter opens the editor, Esc closes it and returns focus to the token
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveCount(0);
  await expect(tok(page, "Label is bug")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(editor(page)).toBeVisible();
  await page.keyboard.press("Escape");
  // Esc on a token returns to the text in typing mode
  await page.keyboard.press("Escape");
  await expect(input(page)).toBeFocused();
  await expect(layer(page)).toBeHidden();
  // Right past the last token too
  await page.keyboard.press("Tab");
  await tok(page, "Label is not stale").focus();
  await page.keyboard.press("ArrowRight");
  await expect(input(page)).toBeFocused();
  // Delete removes the focused token; focus goes to the next token
  await page.keyboard.press("Tab");
  await tok(page, "Type is issue").focus();
  await page.keyboard.press("Delete");
  await expect.poll(() => qOf(page)).toBe("(label:bug OR label:perf) -label:stale");
  await expect(tok(page, "Label is bug")).toBeFocused();
  // Backspace on the last token returns focus to the text
  await tok(page, "Label is not stale").focus();
  await page.keyboard.press("Backspace");
  await expect.poll(() => qOf(page)).toBe("(label:bug OR label:perf)");
  await expect(input(page)).toBeFocused();
});

test("11: in the editor Up and Down move through the options and Enter chooses one", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug"));
  await input(page).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const value = editor(page).getByRole("combobox", { name: "Value" });
  await expect(value).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  const active = await editor(page).locator(".ghst-active").innerText();
  expect(active).not.toBe("");
  await page.keyboard.press("Enter");
  await expect.poll(() => qOf(page)).toBe(`is:issue label:${active.includes(" ") ? `"${active}"` : active}`);
});

test("11b: Tab and Shift+Tab out of the input with GitHub's suggestion list open draw the layer at once and land on the token group", async ({ context, page }) => {
  await open(context, page, q(THREE), { viewport: { width: 800, height: 900 } });
  await expect(layer(page)).toBeVisible();
  await input(page).focus();
  await page.keyboard.type("x");
  await expect(input(page)).toHaveAttribute("aria-expanded", "true");
  await expect(layer(page)).toBeHidden();
  // the same task: Tab → focus on the token group, layer drawn, field at its at-rest height, list closed
  const state = await page.evaluate(() => new Promise((resolve) => {
    const i = document.querySelector("#issues-index-filter-input");
    i.addEventListener("keydown", () => {}, { once: true });
    i.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    const l = document.querySelector(".ghst-layer");
    resolve({ layer: getComputedStyle(l).display, h: document.querySelector(".saveview, .searchbtn").parentElement.getBoundingClientRect().height });
  }));
  expect(state.layer).not.toBe("none");
  await page.keyboard.press("Tab");
  await expect(layer(page)).toBeVisible();
  await expect(input(page)).toHaveAttribute("aria-expanded", "false");
  // Shift+Tab with the list open draws it at once too
  await input(page).focus();
  await page.keyboard.type("y");
  await expect(input(page)).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Shift+Tab");
  await expect(layer(page)).toBeVisible();
});

test("12: the token group, token names, × names and polite announcements; the input keeps its role and name", async ({ context, page }) => {
  await open(context, page, q("is:issue -label:enhancement"));
  await expect(page.getByRole("group", { name: "Active conditions" })).toHaveCount(1);
  await expect(input(page)).toHaveAttribute("role", "combobox");
  await expect(tok(page, "Label is not enhancement")).toBeVisible();
  const live = page.locator(".ghst-live");
  await page.getByRole("button", { name: "Remove Label is not enhancement" }).click();
  await expect(live).toHaveAttribute("role", "status");
  await expect(live).toHaveAttribute("aria-live", "polite");
  await expect(live).toHaveText("Removed Label is not enhancement");
  await expect(page.locator(".ghst-live")).toHaveCount(1);
  // the list is navigated and the focus goes back to the text once the new query is drawn (the last token was removed);
  // leave the field only after that, or the click on the heading races the deferred focus and the layer stays hidden
  await expect(input(page)).toBeFocused();
  await page.locator("h1").click();
  await expect(layer(page)).toBeVisible();
  await tok(page, "Type is issue").click();
  await choose(page, "Field", "State");
  await editor(page).getByRole("combobox", { name: "Value" }).fill("closed");
  await page.keyboard.press("Enter");
  await expect(live).toHaveText("Applied State is closed");
});

test("8/10: typing in the field, pressing and releasing on an issue link: the list does not move before the release and the click reaches the link (one line)", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug"), { viewport: { width: 1280, height: 900 } });
  await pointerPress(page, ".issues li:last-child a.title", 32);
});

test("8/10: the same press on a field that has grown (three lines at 800 px): the field stays in typing mode and the list does not move", async ({ context, page }) => {
  await open(context, page, q(THREE), { variant: { saveview: true }, viewport: { width: 800, height: 900 } });
  await expect(layer(page)).toBeVisible();
  await expect.poll(() => boxHeight(page)).toBeGreaterThan(80);
  await pointerPress(page, ".issues li:last-child a.title", 32);
});

test("8/10: the same press on the Open link and on a native suggestion option", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug"), { viewport: { width: 1280, height: 900 } });
  await pointerPress(page, "a.oc >> nth=1", 32, { closeList: true });
  await open(context, page, q("is:issue label:bug"), { viewport: { width: 1280, height: 900 } });
  await input(page).focus();
  await page.keyboard.type("a");
  await expect(input(page)).toHaveAttribute("aria-expanded", "true");
  const opt = page.getByRole("option").first();
  const list = await page.locator(".listWrap").boundingBox();
  const b = await opt.boundingBox();
  await page.mouse.move(b.x + 5, b.y + 5);
  await page.mouse.down();
  // the option blurred the input while held: the layer and the field height stay as they were
  expect(await boxHeight(page)).toBe(32);
  await expect(layer(page)).toBeHidden();
  expect((await page.locator(".listWrap").boundingBox()).y).toBe(list.y);
  await page.mouse.up();
  await expect(input(page)).toBeFocused(); // GitHub wrote the value and focused the input again: still typing mode
  await expect(layer(page)).toBeHidden();
  expect((await input(page).inputValue()).trim()).toMatch(/label:bug label:bug$|label:bug\s+label:/);
});

// The suggestion popup covers the top of the list, as GitHub's does: a row below it is pressed while the list is open
// (aria-expanded true), a header link after closing the list with Esc (the input keeps the focus).
async function pointerPress(page, selector, atRestH, { closeList = false } = {}) {
  const link = page.locator(selector).first();
  await input(page).focus();
  await page.keyboard.type("z");
  await expect(layer(page)).toBeHidden();
  if (closeList) {
    await page.keyboard.press("Escape");
    await expect(input(page)).toHaveAttribute("aria-expanded", "false");
    await expect(input(page)).toBeFocused();
  }
  const before = await link.boundingBox();
  const h0 = await boxHeight(page);
  expect(h0).toBe(atRestH);
  const clicks0 = await page.evaluate(() => window.__clicks);
  await page.mouse.move(before.x + 4, before.y + 4);
  await page.mouse.down();
  // pressed: the field is still the native one-line field and the list has not moved
  expect(await boxHeight(page)).toBe(atRestH);
  await page.waitForTimeout(150);
  const during = await link.boundingBox();
  expect(during).toEqual(before);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.__clicks)).toBe(clicks0 + 1); // the click reached the link
}
