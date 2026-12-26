// E2E: Resolved conversations on Files changed across in-page navigation (Turbo-style), the
// keyboard, and where exactly the control goes (primary anchor, designed fallback, no anchor).
import { test, expect } from "./support/extension.js";
import { PR, bar } from "./support/resolved.js";
import { FILES, ctl, thread, body, setup } from "./support/resolved-files.js";
import fs from "node:fs";
import path from "node:path";
import { FIXTURES_DIR } from "./support/extension.js";

test.setTimeout(60_000);

// What Turbo does: swap the page body, push the history entry, fire its events.
const visit = (page, url, html) =>
  page.evaluate(
    ([u, h]) => {
      history.pushState({}, "", u);
      document.querySelector("main").outerHTML = h;
      document.dispatchEvent(new Event("turbo:render"));
      document.dispatchEvent(new Event("turbo:load"));
    },
    [url, html],
  );

// The Conversation tab markup of the Resolved conversations fixture, with its resolved threads.
async function conversationMain(context) {
  const html = fs.readFileSync(path.join(FIXTURES_DIR, "pr-conversation-resolved.html"), "utf8");
  const p = await context.newPage();
  await p.route("https://github.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html }));
  await p.goto(PR);
  await expect(bar(p)).toBeVisible();
  const main = await p.evaluate(() => {
    document.querySelectorAll(".ghrc-bar").forEach((b) => b.remove());
    return document.querySelector("main").outerHTML;
  });
  await p.close();
  return main;
}

test("Conversation → Files changed → Conversation: one control on Files changed only, the #136 bar only on the Conversation tab", async ({ context, page }) => {
  await setup(context);
  const conversation = await conversationMain(context);
  await page.goto(FILES);
  await expect(ctl(page)).toHaveCount(1);
  const files = await page.evaluate(() => document.querySelector("main").outerHTML); // includes the control, without its listeners
  expect(files).toContain("ghrcf-btn");
  await visit(page, "/acme/web/pull/7", conversation);
  await expect(ctl(page)).toHaveCount(0);
  await expect(page.locator('[data-ghrcf="status"]')).toHaveCount(0);
  await expect(bar(page)).toHaveCount(1);
  await visit(page, "/acme/web/pull/7/files", files);
  await expect(ctl(page)).toHaveCount(1);
  await expect(bar(page)).toHaveCount(0);
  // The rebuilt control works: the snapshot's copy had no listeners.
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  await expect(body(page, "t1")).toBeHidden();
});

test("the control left in the DOM of another route goes at the next scan and comes back with it", async ({ context, page }) => {
  await setup(context);
  await page.goto(FILES);
  await expect(ctl(page)).toHaveCount(1);
  await page.evaluate(() => history.pushState({}, "", "/acme/web/pull/7/commits"));
  await expect(ctl(page)).toHaveCount(0);
  await page.evaluate(() => history.pushState({}, "", "/acme/web/pull/7/changes"));
  await expect(ctl(page)).toHaveCount(1);
  await page.evaluate(() => history.pushState({}, "", "/acme/web/pull/7"));
  await expect(ctl(page)).toHaveCount(0);
  await page.goBack();
  await expect(ctl(page)).toHaveCount(1);
  await page.goForward();
  await expect(ctl(page)).toHaveCount(0);
});

test("another pull request, then back and forward: always exactly one control for the page shown", async ({ context, page }) => {
  await setup(context);
  await page.goto(FILES);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  const pageA = await page.evaluate(() => document.querySelector("main").outerHTML);
  // Pull request B has other threads: one resolved thread open, two closed.
  const pageB = await page.evaluate(() => window.__buildMain({ permalink: true }));
  await visit(page, "/acme/web/pull/8/files", pageB);
  await expect(ctl(page)).toHaveCount(1);
  await visit(page, "/acme/web/pull/7/files", pageA);
  await expect(ctl(page)).toHaveCount(1);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  // Pull request C has none.
  const pageC = await page.evaluate(() => window.__buildMain({ none: true }));
  await visit(page, "/acme/web/pull/9/files", pageC);
  await expect(ctl(page)).toHaveCount(0);
  await visit(page, "/acme/web/pull/7/files", pageA);
  await expect(ctl(page)).toHaveCount(1);
});

test("keyboard: Tab reaches the control right after All commits and right before Submit review; Enter and Space activate it; 2px focus ring", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(FILES);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  await page.getByRole("button", { name: "All commits" }).focus();
  await page.keyboard.press("Tab");
  await expect(ctl(page)).toBeFocused();
  const ring = await ctl(page).evaluate((b) => {
    const s = getComputedStyle(b);
    return { style: s.outlineStyle, width: s.outlineWidth, colour: s.outlineColor, offset: s.outlineOffset };
  });
  expect(ring).toEqual({ style: "solid", width: "2px", colour: "rgb(9, 105, 218)", offset: "-2px" });
  await page.keyboard.press("Enter");
  await expect(ctl(page)).toHaveText("Expand all resolved");
  await expect(ctl(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  await expect(ctl(page)).toBeFocused();
  // Resolve all (N) (#190) is the next stop, then Submit review; and back.
  await page.keyboard.press("Tab");
  await expect(page.locator('button[data-ghrra="btn"]')).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Submit review" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator('button[data-ghrra="btn"]')).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(ctl(page)).toBeFocused();
});

test.describe("where the control goes", () => {
  const where = (page) =>
    ctl(page).evaluate((b) => {
      // Resolve all (N) (#190) sits between Collapse and its anchor: look past its wrapper.
      let next = b.nextElementSibling;
      if (next.getAttribute("data-ghrra") === "wrap") next = next.nextElementSibling;
      return { parent: b.parentElement.tagName.toLowerCase() + "." + b.parentElement.className, next: next.tagName.toLowerCase() + "." + (next.className || "") + (next.dataset.review !== undefined ? "[review]" : ""), prev: b.previousElementSibling.getAttribute("data-ghrcf") };
    });

  for (const naming of ["", "&naming=legacy"]) {
    test(`primary anchor on current markup${naming ? " and on the old module naming" : ""}: before the counter box, in the toolbar section`, async ({ context, page }) => {
      await setup(context);
      await page.goto(`${FILES}?x${naming}`);
      await expect(ctl(page)).toHaveCount(1);
      const w = await where(page);
      expect(w.next).toMatch(/^div\.d-flex (file-controls__C6Wwfn|FileControls-module__fileControls--u8Wz1)$/);
      expect(w.parent).toMatch(/^section\.(stickyHeader__OQ39Id toolbar__UgdeAp|StickyHeader-module__stickyHeader--k3Fq9 Toolbar-module__toolbar--p4Zr8)$/);
      expect(w.prev).toBe("status");
      // Never inside the left controls, never after Submit review.
      const order = await page.evaluate(() => {
        const kids = [...document.querySelector("section[class*='stickyHeader']").children];
        const i = kids.findIndex((k) => k.dataset.ghrcf === "btn");
        const review = kids.findIndex((k) => k.dataset.review !== undefined);
        const all = kids.findIndex((k) => k.textContent.includes("All commits"));
        return { i, review, all };
      });
      expect(order.i).toBeGreaterThan(order.all);
      expect(order.i).toBeLessThan(order.review);
    });
  }

  test("?deep: the counter box one level deeper: the control sits before the extra wrapper, in the toolbar section", async ({ context, page }) => {
    await setup(context);
    await page.goto(`${FILES}?deep`);
    await expect(ctl(page)).toHaveCount(1);
    const w = await where(page);
    expect(w.next).toBe("div.deep-wrap");
    expect(w.parent).toMatch(/^section\./);
  });

  test("?grouped: Submit review inside the counter's group: the climb stops at the counter's own box", async ({ context, page }) => {
    await setup(context);
    await page.goto(`${FILES}?grouped`);
    await expect(ctl(page)).toHaveCount(1);
    const w = await where(page);
    expect(w.next).toMatch(/^div\.d-flex flex-row flex-items-center hide-viewed-progress-on-small/);
    expect(w.parent).toMatch(/^div\.d-flex file-controls/);
  });

  test("?nocounter: the designed fallback, the previous sibling of Submit review in its own parent", async ({ context, page }) => {
    await setup(context);
    await page.goto(`${FILES}?nocounter`);
    await expect(ctl(page)).toHaveCount(1);
    const w = await where(page);
    expect(w.next).toBe("button.native-btn primary[review]");
    expect(w.parent).toMatch(/^section\./);
  });

  test("?noanchor: neither counter nor Review button: no control, no error", async ({ context, page }) => {
    await setup(context);
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`${FILES}?noanchor`);
    await page.waitForTimeout(600);
    await expect(ctl(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("threads of the Comments panel are not counted: a panel with a resolved card and no thread in a diff shows no control", async ({ context, page }) => {
    await setup(context);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${FILES}?none&panel`);
    await expect(thread(page, "c1")).toHaveCount(1);
    await page.waitForTimeout(600);
    await expect(ctl(page)).toHaveCount(0);
    // With threads in the diffs the panel's cards are never pressed.
    await page.goto(`${FILES}?panel`);
    await expect(ctl(page)).toHaveCount(1);
    await ctl(page).click();
    await expect(ctl(page)).toHaveText("Expand all resolved");
    const clicks = await page.evaluate(() => window.__clicks);
    expect(clicks.c1).toBeUndefined();
    expect(clicks.c2).toBeUndefined();
  });
});
