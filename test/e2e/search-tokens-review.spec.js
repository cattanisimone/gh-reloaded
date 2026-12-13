// E2E: regressions found by the adversarial review of the Issue search tokens: arrow keys in the editor change nothing,
// a search that keeps the input focused draws the tokens again, the focus after Delete waits for the new text, a deferred
// redraw after leaving the list, and a press ended by the window losing focus.
import { test, expect } from "./support/extension.js";
import { open, q, THREE, layer, tokens, tok, input, editor, choose, pressed, qOf, boxHeight } from "./support/search-tokens.js";

test("arrow keys on the editor's Field and Operator move the focus only; Enter chooses", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug"));
  await tok(page, "Label is bug").click();
  const op = editor(page).getByRole("group", { name: "Operator" });
  await op.getByRole("button", { name: "is", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(op.getByRole("button", { name: "is not", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(op.getByRole("button", { name: "is any of", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(op.getByRole("button", { name: "none", exact: true })).toBeFocused();
  await page.waitForTimeout(400);
  expect(qOf(page)).toBe("is:issue label:bug"); // nothing applied by moving
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect.poll(() => qOf(page)).toBe("is:issue -label:bug");
  // the Field group moves its focus without choosing too
  await page.locator("h1").click();
  await tok(page, "Label is not bug").click();
  const field = editor(page).getByRole("group", { name: "Field" });
  await field.getByRole("button", { name: "Label", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(field.getByRole("button", { name: "Author", exact: true })).toBeFocused();
  await expect(pressed(page, "Field")).toHaveText("Label");
});

test("a search that runs while the input keeps the focus draws the tokens again", async ({ context, page }) => {
  await open(context, page, q("is:issue"), { variant: { keepinput: true } });
  await expect(layer(page)).toBeVisible();
  await input(page).focus();
  await expect(layer(page)).toBeHidden();
  await page.keyboard.press("End");
  await page.keyboard.type("label:docs ");
  await page.keyboard.press("Enter");
  await expect.poll(() => qOf(page)).toBe("is:issue label:docs");
  await expect(layer(page)).toBeVisible();
  await expect(tok(page, "Label is docs")).toBeVisible();
  await expect(page.locator(".ghst-reset")).toHaveCount(1);
});

test("Delete: the focus waits for the new text and lands on the next token, not on the removed one", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug -label:stale"), { variant: { slowfield: true } });
  await expect(layer(page)).toBeVisible();
  await input(page).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await expect(tok(page, "Label is bug")).toBeFocused();
  await page.keyboard.press("Delete");
  await expect.poll(() => qOf(page)).toBe("is:issue -label:stale");
  await expect(tok(page, "Label is not stale")).toBeFocused();
  await expect(tokens(page)).toHaveCount(2);
  // a second Delete works
  await page.keyboard.press("Delete");
  await expect.poll(() => qOf(page)).toBe("is:issue");
});

test("a deferred redraw after a click that left the list never grows the old list's field", async ({ context, page }) => {
  await open(context, page, q(THREE), { variant: { late: true, saveview: true }, viewport: { width: 800, height: 900 } });
  await expect(layer(page)).toBeVisible();
  await input(page).focus();
  await page.keyboard.type("z");
  await expect(layer(page)).toBeHidden();
  const link = page.locator(".issues li:last-child a.title");
  const b = await link.boundingBox();
  await page.mouse.move(b.x + 4, b.y + 4);
  await page.mouse.down();
  await page.mouse.up();
  // the URL is the issue's; the old list stays for a second: our min-height and align-items never appear on it
  await expect.poll(() => page.evaluate(() => location.pathname)).toMatch(/issues\/\d+$/);
  const seen = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 900) {
    seen.push(await page.evaluate(() => { const bx = document.querySelector(".Box_2__ubxFA4"); const row = document.querySelector(".FilterRow__n0f_hW"); return bx ? `${bx.style.minHeight}|${row?.style.alignItems}` : "gone"; }));
    await page.waitForTimeout(60);
  }
  expect(seen.filter((v) => v !== "gone" && v !== "|")).toEqual([]);
  expect(await page.evaluate(() => document.querySelectorAll('[class*="ghst-"]').length)).toBe(0);
});

test("a press that ends with the window losing focus still draws the tokens again", async ({ context, page }) => {
  await open(context, page, q(THREE), { viewport: { width: 800, height: 900 } });
  await expect(layer(page)).toBeVisible();
  await input(page).focus();
  await page.keyboard.type("z");
  await expect(layer(page)).toBeHidden();
  const h = await page.locator("h1").boundingBox();
  await page.mouse.move(h.x + 4, h.y + 4);
  await page.mouse.down();
  expect(await boxHeight(page)).toBe(32); // pressed: nothing moves
  await page.evaluate(() => window.dispatchEvent(new Event("blur"))); // the user switched away before releasing
  await expect(layer(page)).toBeVisible();
  await page.mouse.up();
});
