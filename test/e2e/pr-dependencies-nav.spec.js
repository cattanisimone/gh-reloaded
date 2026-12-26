// E2E: PR dependencies — GitHub changes pull request and tab without reloading the page. At most one card, always
// for the pull request in the address bar; a late answer for another pull request is dropped; a reload gives the same
// card; results are reused for the same pull request in the same tab.
import { test, expect } from "./support/extension.js";
import { CARD, openPr, routeDeps, table, pr, pull, requests } from "./support/pr-deps.js";

// What Turbo does after a visit: the address and the page title change, then turbo:load. On back and forward Turbo
// restores the page it had for that address, title included, and renders it: the same title swap runs on popstate.
const goTo = (page, path) => page.evaluate((p) => {
  const showTitle = () => {
    const m = /\/pull\/(\d+)/.exec(location.pathname);
    if (m) document.title = document.title.replace(/Pull Request #\d+/, `Pull Request #${m[1]}`);
  };
  if (!window.__ghprdPop) {
    window.__ghprdPop = true;
    window.addEventListener("popstate", () => {
      showTitle();
      document.dispatchEvent(new Event("turbo:render"));
    });
  }
  history.pushState({}, "", p);
  showTitle();
  document.dispatchEvent(new Event("turbo:load"));
}, path);

const answers = (extra = []) => table([
  ...extra,
  ["/repos/acme/web/pulls/7", { json: pr({ body: "Depends-On: #5" }) }],
  ["/repos/acme/web/pulls/8", { json: pr({ number: 8, body: "" }) }],
  ["/repos/acme/web/issues/5", { json: pull(5, { title: "Refund core" }) }],
]);

const count = (log, p) => requests(log).filter((r) => r.pathname === p).length;

test("A to B to A: no card on B, exactly one card back on A, from the reused answer", async ({ context, page }) => {
  const log = await routeDeps(context, answers());
  await openPr(context, page, { body: "Depends-On: #5" });
  await expect(page.locator(CARD)).toHaveCount(1);
  await goTo(page, "/acme/web/pull/8");
  await expect(page.locator(CARD)).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(page.locator(CARD)).toHaveCount(0);
  await goTo(page, "/acme/web/pull/7");
  await expect(page.locator(CARD)).toHaveCount(1);
  await expect(page.locator(`${CARD} .ghpd-title`)).toHaveText("Refund core");
  expect(count(log, "/repos/acme/web/pulls/7")).toBe(1); // reused within five minutes
  expect(count(log, "/repos/acme/web/pulls/8")).toBe(1);
});

test("Conversation to Files changed and back: no card on Files changed, one card on Conversation", async ({ context, page }) => {
  await routeDeps(context, answers());
  await openPr(context, page, { body: "Depends-On: #5" });
  await expect(page.locator(CARD)).toHaveCount(1);
  await goTo(page, "/acme/web/pull/7/files");
  await expect(page.locator(CARD)).toHaveCount(0);
  await goTo(page, "/acme/web/pull/7");
  await expect(page.locator(CARD)).toHaveCount(1);
});

test("browser back and forward follow the address bar", async ({ context, page }) => {
  await routeDeps(context, answers());
  await openPr(context, page, { body: "Depends-On: #5" });
  await expect(page.locator(CARD)).toHaveCount(1);
  await goTo(page, "/acme/web/pull/8");
  await expect(page.locator(CARD)).toHaveCount(0);
  await page.goBack();
  await expect(page.locator(CARD)).toHaveCount(1);
  await page.goForward();
  await expect(page.locator(CARD)).toHaveCount(0);
});

test("a reload gives the same card", async ({ context, page }) => {
  await routeDeps(context, answers());
  await openPr(context, page, { body: "Depends-On: #5" });
  await expect(page.locator(`${CARD} .ghpd-title`)).toHaveText("Refund core");
  await page.reload();
  await expect(page.locator(CARD)).toHaveCount(1);
  await expect(page.locator(`${CARD} .ghpd-title`)).toHaveText("Refund core");
});

test("a late answer for A is dropped when the reader already moved to B", async ({ context, page }) => {
  let release;
  const gate = new Promise((r) => (release = r));
  await routeDeps(context, answers([["/repos/acme/web/pulls/7", { json: pr({ body: "Depends-On: #5" }), wait: gate }]]));
  await openPr(context, page, { body: "Depends-On: #5" });
  await page.waitForTimeout(300);
  await expect(page.locator(CARD)).toHaveCount(0); // nothing while the read is in flight
  await goTo(page, "/acme/web/pull/8");
  await page.waitForTimeout(400);
  release();
  await page.waitForTimeout(800);
  await expect(page.locator(CARD)).toHaveCount(0);
});

test("a description edited in place drops the answer and reads again", async ({ context, page }) => {
  const log = await routeDeps(context, answers());
  await openPr(context, page, { body: "Depends-On: #5" });
  await expect(page.locator(CARD)).toHaveCount(1);
  await page.evaluate(() => { document.querySelector(".js-comment-body").textContent = "Depends-On: #5 (edited)"; });
  await expect.poll(() => count(log, "/repos/acme/web/pulls/7")).toBe(2);
  await expect(page.locator(CARD)).toHaveCount(1);
});

test("a pull request merged from its own page: the card goes away with the merge box state", async ({ context, page }) => {
  await routeDeps(context, answers());
  await openPr(context, page, { body: "Depends-On: #5" });
  await expect(page.locator(CARD)).toHaveCount(1);
  await page.evaluate(() => {
    const label = document.querySelector('[class*="StateLabel"]');
    label.replaceChildren(document.createTextNode("Merged"));
  });
  await expect(page.locator(CARD)).toHaveCount(0);
});

test("GitHub re-rendering the container removes the card; the next scan puts it back without a new request", async ({ context, page }) => {
  const log = await routeDeps(context, answers());
  await openPr(context, page, { body: "Depends-On: #5" });
  await expect(page.locator(CARD)).toHaveCount(1);
  await page.evaluate(() => {
    // the merge area is re-rendered (new elements) and the card, a sibling in front of it, goes with the old content
    const area = document.querySelector(".merge-area");
    area.replaceWith(area.cloneNode(true));
    document.querySelector("[data-ghr-pr-dependencies]")?.remove();
  });
  await expect(page.locator(CARD)).toHaveCount(1);
  expect(count(log, "/repos/acme/web/pulls/7")).toBe(1);
});

test("the address changes before the new page renders: nothing is read for B from A's page", async ({ context, page }) => {
  const log = await routeDeps(context, answers());
  await openPr(context, page, { body: "Depends-On: #5" });
  await expect(page.locator(CARD)).toHaveCount(1);
  // the address says B, the page on screen (header, sidebar, merge box) is still A's
  await page.evaluate(() => history.pushState({}, "", "/acme/web/pull/8"));
  await page.waitForTimeout(800);
  await expect(page.locator(CARD)).toHaveCount(0);
  expect(count(log, "/repos/acme/web/pulls/8")).toBe(0);
  // B renders: its title names it, and now it is read
  await page.evaluate(() => { document.title = document.title.replace(/Pull Request #\d+/, "Pull Request #8"); document.dispatchEvent(new Event("turbo:load")); });
  await expect.poll(() => count(log, "/repos/acme/web/pulls/8")).toBe(1);
});
