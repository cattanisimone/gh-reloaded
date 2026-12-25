// E2E: PR dependencies — the Dependencies card above the merge box of an open pull request (acme/web#7), with every
// api.github.com call answered at the extension's boundary. Rows, groups, counts, folding, the three signals, the
// pages that get no card, the feature switch and "never writes". Failure states live in pr-dependencies-states.spec.js,
// navigation in -nav, geometry in -layout, the buttons in -controls.
import { test, expect } from "./support/extension.js";
import { CARD, openPr, routeDeps, standard, table, pr, issue, pull, requests } from "./support/pr-deps.js";

const rows = (page) => page.locator(`${CARD} .ghpd-row:not(.ghpd-notchecked)`);

test("Depends-On #N open: one row above the merge box with link, Open pill (icon and text), source and an amber header", async ({ context, page }) => {
  const body = "Depends-On: #5";
  await routeDeps(context, standard({ body, targets: { 5: pull(5, { title: "Payments: add the refund endpoint" }) } }));
  await openPr(context, page, { body });
  const card = page.locator(CARD);
  await expect(card).toHaveCount(1);
  await expect(rows(page)).toHaveCount(1);
  const row = rows(page).first();
  await expect(row.locator(".ghpd-title")).toHaveText("Payments: add the refund endpoint");
  await expect(row.locator(".ghpd-num")).toHaveText("#5");
  await expect(row.locator("a.ghpd-title")).toHaveAttribute("href", "https://github.com/acme/web/pull/5");
  await expect(row.locator("a.ghpd-num")).toHaveAttribute("href", "https://github.com/acme/web/pull/5");
  await expect(row.locator(".ghpd-pill")).toHaveText("Open");
  await expect(row.locator(".ghpd-pill svg")).toHaveCount(1);
  await expect(row.locator(".ghpd-source")).toHaveText("Depends-On line in the description");
  await expect(card.locator(".ghpd-counts")).toHaveText("1 open");
  await expect(card).toHaveAttribute("data-tone", "amber");
  await expect(card).toHaveAttribute("data-open", "true");
  // the card is directly above the merge box's wrapper, a sibling of it (the merge box is not in .discussion-timeline-actions)
  const where = await page.evaluate((sel) => {
    const c = document.querySelector(sel);
    return { before: c.nextElementSibling === document.querySelector(".merge-pr"), above: c.getBoundingClientRect().bottom <= document.querySelector(".branch-action").getBoundingClientRect().top, notInActions: !c.closest(".discussion-timeline-actions") };
  }, CARD);
  expect(where).toEqual({ before: true, above: true, notInActions: true });
});

test("phrases and forms: each form gives a row, a phrase with no reference gives none, the same target twice is one row", async ({ context, page }) => {
  const body = "depends on #5\nblocked by acme/web#6\nDepends-On: https://github.com/acme/web/pull/8\ndepends on the refund work\nDepends-On: #5";
  await routeDeps(context, standard({ body, targets: { 5: pull(5), 6: issue(6), 8: pull(8) } }));
  await openPr(context, page, { body });
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).locator(".ghpd-source")).toHaveText(['"depends on" reference in the description', '"blocked by" reference in the description', "Depends-On line in the description"]);
});

test("a description with only a phrase that names nothing renders nothing and asks for nothing more than the pull request", async ({ context, page }) => {
  const body = "This depends on the refund work, and it is blocked by a flaky test.";
  const log = await routeDeps(context, standard({ body }));
  await openPr(context, page, { body });
  await expect.poll(() => requests(log).length).toBe(1);
  await page.waitForTimeout(400);
  await expect(page.locator(CARD)).toHaveCount(0);
});

test("a blocker of an issue this pull request closes: the row names the closing issue", async ({ context, page }) => {
  const log = await routeDeps(context, table([
    ["/repos/acme/web/pulls/7", { json: pr() }],
    [/\/repos\/acme\/web\/issues\/12\/dependencies\/blocked_by\?per_page=100$/, { json: [issue(20, { title: "Ledger export times out" })] }],
  ]));
  await openPr(context, page, { dev: [{ number: 12, title: "Refund report" }] });
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().locator(".ghpd-title")).toHaveText("Ledger export times out");
  await expect(rows(page).first().locator(".ghpd-source")).toHaveText("Blocks #12 (Refund report), which this pull request closes");
  expect(requests(log).map((r) => r.pathname)).toEqual(["/repos/acme/web/pulls/7", "/repos/acme/web/issues/12/dependencies/blocked_by"]);
});

test("a '## Development' section in the description is not the Development field of the sidebar", async ({ context, page }) => {
  const log = await routeDeps(context, standard({}));
  await openPr(context, page, { body: '<h2>Development</h2><a data-hovercard-type="issue" href="/acme/web/issues/99">Not a closing issue</a>' });
  await expect.poll(() => requests(log).length).toBe(1);
  await page.waitForTimeout(500);
  await expect(page.locator(CARD)).toHaveCount(0);
  expect(requests(log).some((r) => r.pathname.includes("/issues/99"))).toBe(false);
});

test("mixed states: open, draft, closed without merge (amber warning), merged (dimmed); header '2 open · 1 closed without merge · 1 merged'", async ({ context, page }) => {
  const body = "Depends-On: #1\nDepends-On: #2\nDepends-On: #3\nDepends-On: #4";
  await routeDeps(context, standard({ body, targets: {
    1: pull(1, { title: "Open one" }),
    2: pull(2, { title: "Draft one", draft: true }),
    3: pull(3, { title: "Closed one", state: "closed" }),
    4: pull(4, { title: "Merged one", state: "closed", pull_request: { merged_at: "2026-12-01T00:00:00Z" } }),
  } }));
  await openPr(context, page, { body });
  await expect(rows(page)).toHaveCount(4);
  await expect(rows(page).locator(".ghpd-title")).toHaveText(["Open one", "Draft one", "Closed one", "Merged one"]);
  await expect(rows(page).locator(".ghpd-pill")).toHaveText(["Open", "Draft", "Closed", "Merged"]);
  await expect(rows(page).nth(2).locator(".ghpd-warning")).toHaveText("Closed without merging: check it is still needed");
  await expect(rows(page).nth(3)).toHaveClass(/ghpd-dimmed/);
  await expect(page.locator(`${CARD} .ghpd-counts`)).toHaveText("2 open · 1 closed without merge · 1 merged");
});

test("closed issues: completed is resolved, not planned and duplicate need a check, a missing state reason is reason unknown", async ({ context, page }) => {
  const body = "Depends-On: #1\nDepends-On: #2\nDepends-On: #3\nDepends-On: #4";
  await routeDeps(context, standard({ body, targets: {
    1: issue(1, { state: "closed", state_reason: "completed" }),
    2: issue(2, { state: "closed", state_reason: "not_planned" }),
    3: issue(3, { state: "closed", state_reason: "duplicate" }),
    4: issue(4, { state: "closed" }),
  } }));
  await openPr(context, page, { body });
  await expect(rows(page)).toHaveCount(4);
  await expect(page.locator(`${CARD} .ghpd-warning-text`)).toHaveText(["Closed as not planned: check it is still needed", "Closed as duplicate: check it is still needed", "Closed: check it is still needed"]);
  await expect(page.locator(`${CARD} .ghpd-counts`)).toHaveText("2 closed as not planned · 1 closed, reason unknown · 1 completed");
});

test("many dependencies: with 7 open references 5 rows show and 2 fold under 'Show 2 more'", async ({ context, page }) => {
  const nums = [1, 2, 3, 4, 5, 6, 8];
  const body = nums.map((n) => `Depends-On: #${n}`).join("\n");
  await routeDeps(context, standard({ body, targets: Object.fromEntries(nums.map((n) => [n, pull(n)])) }));
  await openPr(context, page, { body });
  await expect(page.locator(`${CARD} .ghpd-row:visible`)).toHaveCount(5);
  await expect(page.locator(`${CARD} .ghpd-counts`)).toHaveText("7 open");
  const more = page.getByRole("button", { name: "Show 2 more" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(`${CARD} .ghpd-row:visible`)).toHaveCount(7);
});

test("beyond five rows the resolved ones fold under 'N resolved'; a card with everything resolved is one collapsed grey line", async ({ context, page }) => {
  const merged = (n) => pull(n, { state: "closed", pull_request: { merged_at: "2026-12-01T00:00:00Z" } });
  const nums = [1, 2, 3, 4, 5, 6];
  const body = nums.map((n) => `Depends-On: #${n}`).join("\n");
  await routeDeps(context, standard({ body, targets: { 1: pull(1), 2: pull(2), 3: merged(3), 4: merged(4), 5: merged(5), 6: merged(6) } }));
  await openPr(context, page, { body });
  await expect(page.locator(`${CARD} .ghpd-row:visible`)).toHaveCount(2);
  const fold = page.getByRole("button", { name: "4 resolved" });
  await fold.click();
  await expect(page.locator(`${CARD} .ghpd-row:visible`)).toHaveCount(6);
});

test("every dependency resolved and nothing not checked: 'All 2 dependencies resolved', neutral and collapsed", async ({ context, page }) => {
  const body = "Depends-On: #1\nDepends-On: #2";
  await routeDeps(context, standard({ body, targets: { 1: pull(1, { state: "closed", pull_request: { merged_at: "2026-12-01T00:00:00Z" } }), 2: issue(2, { state: "closed", state_reason: "completed" }) } }));
  await openPr(context, page, { body });
  const card = page.locator(CARD);
  await expect(card.locator(".ghpd-counts")).toHaveText("All 2 dependencies resolved");
  await expect(card).toHaveAttribute("data-tone", "neutral");
  await expect(card).toHaveAttribute("data-open", "false");
  await expect(card.locator(".ghpd-body")).toBeHidden();
  await card.getByRole("button", { name: /^Dependencies/ }).click();
  await expect(rows(page)).toHaveCount(2);
});

test("a target that does not exist in the pull request's own repository is a 'not found' row, with no token remedy", async ({ context, page }) => {
  const body = "Depends-On: #99";
  await routeDeps(context, standard({ body }));
  await openPr(context, page, { body });
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().locator(".ghpd-title")).toHaveText("#99: not found");
  await expect(rows(page).first().locator(".ghpd-reason")).toHaveText("No pull request or issue #99 could be read in acme/web. Check the reference in the description.");
  await expect(page.locator(`${CARD} .ghpd-counts`)).toHaveText("1 not found");
  await expect(page.locator(`${CARD} .ghpd-remedy`)).toHaveCount(0);
});

test("manual stack: the base branch is the head of another open pull request, on a page without the native stack badge", async ({ context, page }) => {
  const log = await routeDeps(context, table([
    ["/repos/acme/web/pulls/7", { json: pr({ base: { ref: "feat-a", repo: { default_branch: "main" } } }) }],
    ["/repos/acme/web/pulls", { json: [{ ...pull(3, { title: "Refund core" }), head: { ref: "feat-a", repo: { full_name: "acme/web" } } }] }],
  ]));
  await openPr(context, page, { base: "feat-a" });
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().locator(".ghpd-source")).toHaveText("This pull request is based on its branch, feat-a (stacked by hand, not a GitHub stack)");
  expect(requests(log).some((r) => r.path.includes("head=acme%3Afeat-a"))).toBe(true);
});

for (const [name, badgeClass] of [["new naming", "stackBadge__a1b2c3"], ["old module naming", "StackBadge-module__stackBadge--x9"]]) {
  test(`native stack (${name}): no base-branch row and no list request, an explicit reference is still listed`, async ({ context, page }) => {
    const body = "Depends-On: #5";
    const log = await routeDeps(context, table([
      ["/repos/acme/web/pulls/7", { json: pr({ body, base: { ref: "feat-a", repo: { default_branch: "main" } } }) }],
      ["/repos/acme/web/pulls", { json: [{ ...pull(3), head: { ref: "feat-a", repo: { full_name: "acme/web" } } }] }],
      ["/repos/acme/web/issues/5", { json: pull(5) }],
    ]));
    await openPr(context, page, { base: "feat-a", badge: 3, badgeClass, body });
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first().locator(".ghpd-num")).toHaveText("#5");
    expect(requests(log).some((r) => r.pathname === "/repos/acme/web/pulls")).toBe(false);
  });
}

test("nothing found: no card, no placeholder, the merge box stays where it was; one request", async ({ context, page }) => {
  const log = await routeDeps(context, standard({}));
  await openPr(context, page, {});
  await expect.poll(() => requests(log).length).toBe(1);
  await page.waitForTimeout(500);
  await expect(page.locator(CARD)).toHaveCount(0);
  expect(await page.locator(".merge-pr").evaluate((e) => e.previousElementSibling.className)).toContain("discussion-timeline-actions");
});

test("a draft pull request gets the card; a merged or closed one gets nothing and sends no request, also with a Depends-On line", async ({ context, page }) => {
  const body = "Depends-On: #5";
  const log = await routeDeps(context, standard({ body, targets: { 5: pull(5) } }));
  await openPr(context, page, { state: "Draft", body });
  await expect(rows(page)).toHaveCount(1);
  for (const state of ["Merged", "Closed"]) {
    const before = requests(log).length;
    await openPr(context, page, { state, body });
    await page.waitForTimeout(600);
    await expect(page.locator(CARD)).toHaveCount(0);
    expect(requests(log).length).toBe(before);
  }
});

test("the other tabs of a pull request get no card and no request", async ({ context, page }) => {
  const body = "Depends-On: #5";
  const log = await routeDeps(context, standard({ body, targets: { 5: pull(5) } }));
  for (const tab of ["commits", "checks", "files"]) {
    await openPr(context, page, { url: `/acme/web/pull/7/${tab}`, body });
    await page.waitForTimeout(500);
    await expect(page.locator(CARD)).toHaveCount(0);
  }
  expect(requests(log)).toHaveLength(0);
});

test("the Overview layout has no GitHub container: no card, no request, no error", async ({ context, page }) => {
  const body = "Depends-On: #5";
  const log = await routeDeps(context, standard({ body, targets: { 5: pull(5) } }));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openPr(context, page, { overview: true, body });
  await page.waitForTimeout(600);
  await expect(page.locator(CARD)).toHaveCount(0);
  expect(requests(log)).toHaveLength(0);
  expect(errors).toEqual([]);
});

test("switch off: no card and no request; switching it back on shows the card", async ({ context, page }) => {
  const body = "Depends-On: #5";
  const log = await routeDeps(context, standard({ body, targets: { 5: pull(5) } }));
  await openPr(context, page, { body, storage: { ghpdEnabled: false } });
  await page.waitForTimeout(600);
  await expect(page.locator(CARD)).toHaveCount(0);
  expect(requests(log)).toHaveLength(0);
  const worker = context.serviceWorkers()[0];
  await worker.evaluate(() => chrome.storage.local.set({ ghpdEnabled: true }));
  await expect(rows(page)).toHaveCount(1);
});

test("never writes: every request is a GET, and the merge box keeps its markup", async ({ context, page }) => {
  const body = "Depends-On: #5";
  const log = await routeDeps(context, standard({ body, targets: { 5: pull(5) } }));
  const before = await (async () => {
    await openPr(context, page, { body: "" });
    return page.locator(".branch-action").evaluate((e) => e.outerHTML);
  })();
  await openPr(context, page, { body });
  await expect(rows(page)).toHaveCount(1);
  expect(requests(log).every((r) => r.method === "GET")).toBe(true);
  expect(await page.locator(".branch-action").evaluate((e) => e.outerHTML)).toBe(before);
});
