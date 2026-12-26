// E2E: Resolve all (N), the first click during page load. The first click opens the confirmation and keeps it
// open, whatever GitHub does around the button in the first second: it re-renders the counter box beside the
// control and rewrites /files to /changes. Both used to replace the control or close the panel under the reader's
// pointer (a lost first click on the live page).
import { test, expect } from "./support/extension.js";
import { FILES, setup, rall, rpanel, rwrap, pbtn } from "./support/resolved-files.js";

test.setTimeout(120_000);

const summary = (page) => rpanel(page).locator('[data-part="summary"]');
const wide = (page) => page.setViewportSize({ width: 1500, height: 900 });

// What a re-render of the toolbar around the control amounts to: the counter box is replaced by a fresh copy and a
// new element lands between the control and the counter box, so the control is no longer right before its anchor.
const swapCounter = (page) =>
  page.evaluate(() => {
    const sr = [...document.querySelectorAll(".sr-only")].find((s) => /files viewed/.test(s.textContent));
    const box = sr.parentElement;
    box.replaceWith(box.cloneNode(true));
    const fresh = [...document.querySelectorAll(".sr-only")].find((s) => /files viewed/.test(s.textContent)).parentElement;
    fresh.before(document.createElement("span"));
  });

// What GitHub does in the first second after the button appears: re-render the counter, rewrite the URL.
const settle = (page, ms) =>
  page.evaluate((delay) => {
    return new Promise((resolve) =>
      setTimeout(() => {
        const sr = [...document.querySelectorAll(".sr-only")].find((s) => /files viewed/.test(s.textContent));
        if (sr) {
          const box = sr.parentElement;
          const copy = box.cloneNode(true);
          box.replaceWith(copy);
          copy.before(document.createElement("span"));
        }
        history.replaceState(history.state, "", location.pathname.replace(/\/files(?=\/|$)/, "/changes"));
        resolve(true);
      }, delay),
    );
  }, ms);

for (const delay of [0, 120, 400, 900]) {
  test("the first click at the first enabled render opens the confirmation and keeps it open when the counter is re-rendered and /files becomes /changes, " + delay + " ms later", async ({ context, page }) => {
    await setup(context);
    await wide(page);
    await page.goto(`${FILES}?open=3`);
    await expect(rall(page)).toHaveText("Resolve all (3)");
    await expect(rall(page)).not.toHaveAttribute("aria-disabled", "true");
    const node = await rall(page).evaluateHandle((b) => b);
    await settle(page, delay);
    await rall(page).click();
    await expect(rpanel(page)).toBeVisible();
    await page.waitForTimeout(600);
    await expect(rpanel(page)).toBeVisible();
    await expect(rpanel(page).locator(".ghrra-title")).toHaveText("Resolve 3 conversations?");
    // One control node all along: the page's re-render moved it back, never replaced it.
    expect(await node.evaluate((b) => b.isConnected)).toBe(true);
    await expect(rwrap(page)).toHaveCount(1);
  });
}

test("a pointer pressed on the button while GitHub re-renders the counter beside it still produces a click", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=3`);
  await expect(rall(page)).toHaveText("Resolve all (3)");
  const b = await rall(page).boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await swapCounter(page);
  await page.waitForTimeout(400); // longer than a rescan
  await page.mouse.up();
  await expect(rpanel(page)).toBeVisible();
  await page.waitForTimeout(600);
  await expect(rpanel(page)).toBeVisible();
});

test("an open confirmation stays open, with the focus on Cancel, when the page re-renders the toolbar around the control after the click", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=3&rdelay=300`);
  await expect(rall(page)).toHaveText("Resolve all (3)");
  await rall(page).click();
  await expect(rpanel(page)).toBeVisible();
  await swapCounter(page); // the control is moved back before its anchor: a popover inside it is hidden by the move
  await page.waitForTimeout(600);
  await expect(rpanel(page)).toBeVisible();
  await expect(pbtn(page, "cancel")).toBeFocused();
  await expect(rwrap(page)).toHaveCount(1);
  await pbtn(page, "confirm").click();
  await expect(summary(page)).toHaveText("3 resolved, 0 failed, 0 excluded", { timeout: 15_000 });
  await swapCounter(page); // and the result panel too
  await page.waitForTimeout(600);
  await expect(rpanel(page)).toBeVisible();
  await expect(summary(page)).toHaveText("3 resolved, 0 failed, 0 excluded");
});

test("an open confirmation survives the /files to /changes rewrite and a Turbo event that left the control in place; a run goes on across the rewrite", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=3&rdelay=300`);
  await expect(rall(page)).toHaveText("Resolve all (3)");
  await rall(page).click();
  await expect(rpanel(page)).toBeVisible();
  await page.evaluate(() => {
    history.replaceState(history.state, "", "/acme/web/pull/7/changes");
    document.dispatchEvent(new Event("turbo:load"));
    document.dispatchEvent(new Event("turbo:render"));
  });
  await page.waitForTimeout(600);
  await expect(rpanel(page)).toBeVisible();
  await pbtn(page, "confirm").click();
  await page.evaluate(() => history.replaceState(history.state, "", "/acme/web/pull/7/files"));
  await expect(summary(page)).toHaveText("3 resolved, 0 failed, 0 excluded", { timeout: 15_000 });
});

// What a re-render of the whole toolbar amounts to: the container is replaced by a copy of itself, our control
// included (a copy has the markup, not the listeners), or by a copy without it.
const rebuildToolbar = (page, { keepControl }) =>
  page.evaluate((keep) => {
    const wrap = document.querySelector('[data-ghrra="wrap"]');
    const parent = wrap.parentElement;
    const copy = parent.cloneNode(true);
    if (!keep) copy.querySelector('[data-ghrra="wrap"]').remove();
    parent.replaceWith(copy);
  }, keepControl);

// A quick press: GitHub rebuilds the toolbar between the two halves and the release comes before the script's own
// rescan would have built a working control (0 ms), or after it (400 ms). A copy of the control has the markup but
// not the listeners, so what the test checks is the outcome: the confirmation, and still there 600 ms later.
for (const gap of [0, 400]) {
  test("a press that goes down on the button and comes up " + gap + " ms after GitHub rebuilt the whole toolbar still opens the confirmation and keeps it open", async ({ context, page }) => {
    await setup(context);
    await wide(page);
    await page.goto(`${FILES}?open=3`);
    await expect(rall(page)).toHaveText("Resolve all (3)");
    await expect(rall(page)).not.toHaveAttribute("aria-disabled", "true");
    const b = await rall(page).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await rebuildToolbar(page, { keepControl: true });
    await page.evaluate(() => history.replaceState(history.state, "", location.pathname.replace(/\/files(?=\/|$)/, "/changes")));
    if (gap) await page.waitForTimeout(gap);
    await page.mouse.up();
    await expect(rpanel(page)).toBeVisible();
    await page.waitForTimeout(600);
    await expect(rpanel(page)).toBeVisible();
    await expect(rpanel(page).locator(".ghrra-title")).toHaveText("Resolve 3 conversations?");
    await expect(rwrap(page)).toHaveCount(1);
  });
}

test("a Turbo render that replaces the page content on the same path closes an open confirmation even when no copy of the control is left", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=3`);
  await expect(rall(page)).toHaveText("Resolve all (3)");
  await rall(page).click();
  await expect(rpanel(page)).toBeVisible();
  await page.evaluate(() => {
    const main = document.querySelector("main");
    const copy = main.cloneNode(true); // what the server renders: no control in it
    copy.querySelector('[data-ghrra="wrap"]').remove();
    main.replaceWith(copy);
    document.dispatchEvent(new Event("turbo:render"));
    document.dispatchEvent(new Event("turbo:load"));
  });
  await expect(rwrap(page)).toHaveCount(1);
  await page.waitForTimeout(500);
  await expect(rpanel(page)).toHaveCount(0);
  await expect(rall(page)).not.toBeFocused();
});

test("an open confirmation is shown again when GitHub rebuilds the toolbar without the control and fires its render events", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=3`);
  await expect(rall(page)).toHaveText("Resolve all (3)");
  await rall(page).click();
  await expect(rpanel(page)).toBeVisible();
  await rebuildToolbar(page, { keepControl: false });
  await page.evaluate(() => {
    document.dispatchEvent(new Event("turbo:render"));
    document.dispatchEvent(new Event("turbo:load"));
  });
  await expect(rwrap(page)).toHaveCount(1);
  await expect(rpanel(page)).toBeVisible();
  await page.waitForTimeout(600);
  await expect(rpanel(page)).toBeVisible();
  await expect(rpanel(page).locator(".ghrra-title")).toHaveText("Resolve 3 conversations?");
});
