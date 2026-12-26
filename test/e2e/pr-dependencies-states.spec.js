// E2E: PR dependencies — what could not be read. Every failure ends as a not-checked row with the reason of its cause,
// never as "no dependency", "no stack" or "no closing issue": access, the request limit (signed out and with a token), a
// hand-stacked pull request, a 10 s timeout, GitHub errors (REST and GraphQL), complete lists, a transferred target and
// the request budget.
import { test, expect } from "./support/extension.js";
import { CARD, openPr, routeDeps, standard, table, pr, issue, pull, requests, RATE, withToken } from "./support/pr-deps.js";

const notChecked = (page) => page.locator(`${CARD} .ghpd-notchecked`);
const REPO = "/repos/acme/web";

test("a repository the access cannot read: the access row, counted, never 'no dependency'", async ({ context, page }) => {
  const body = "Depends-On: acme-ledger/core#42";
  await routeDeps(context, table([[`${REPO}/pulls/7`, { json: pr({ body }) }], ["/repos/acme-ledger/core/issues/42", { status: 404 }], ["/repos/acme-ledger/core", { status: 404 }]]));
  await openPr(context, page, { body });
  await expect(notChecked(page)).toHaveCount(1);
  await expect(notChecked(page).locator(".ghpd-nc-title")).toHaveText("acme-ledger/core#42: not checked");
  await expect(notChecked(page).locator(".ghpd-reason")).toHaveText('Named in the Depends-On line, but your access cannot read that repository, so its state is unknown. It is not shown as "no dependency".');
  await expect(notChecked(page).locator(".ghpd-remedy")).toHaveText("Add a GitHub token that can read acme-ledger in the extension settings, or open it on GitHub.");
  await expect(notChecked(page).locator(".ghpd-remedy a")).toHaveAttribute("href", "https://github.com/acme-ledger/core/issues/42");
  await expect(page.locator(`${CARD} .ghpd-counts`)).toHaveText("1 not checked");
  await expect(page.locator(CARD)).toHaveAttribute("data-tone", "amber");
});

test("the same reference in a repository that is readable is 'not found', with no token remedy", async ({ context, page }) => {
  const body = "Depends-On: acme/other#3";
  await routeDeps(context, table([[`${REPO}/pulls/7`, { json: pr({ body }) }], ["/repos/acme/other/issues/3", { status: 404 }], ["/repos/acme/other", { json: { name: "other" } }]]));
  await openPr(context, page, { body });
  await expect(page.locator(`${CARD} .ghpd-title`)).toHaveText("acme/other#3: not found");
  await expect(notChecked(page)).toHaveCount(0);
});

test("request limit, signed out: one row naming 60 an hour and the reset time, with the token remedy", async ({ context, page }) => {
  const body = "Depends-On: #5\nDepends-On: #6";
  const log = await routeDeps(context, table([[`${REPO}/pulls/7`, { json: pr({ body }) }], [/\/issues\//, { status: 403, headers: RATE, json: { message: "API rate limit exceeded" } }]]));
  await openPr(context, page, { body });
  await expect(notChecked(page)).toHaveCount(1);
  await expect(notChecked(page).locator(".ghpd-nc-title")).toHaveText("Dependencies not checked: GitHub request limit reached");
  await expect(notChecked(page).locator(".ghpd-reason")).toContainText('Without a token GitHub allows 60 requests an hour and they are used up. Nothing here means "no dependency". The limit resets at ');
  await expect(notChecked(page).locator(".ghpd-remedy")).toHaveText("Add a GitHub token in the extension settings to check dependencies without this limit.");
  // it stops at the limit: the second reference is not requested once the first hit it
  expect(requests(log).filter((r) => r.pathname.includes("/issues/")).length).toBeLessThanOrEqual(2);
});

test("request limit with a token names the token's own limit", async ({ context, page }) => {
  const body = "Depends-On: #5";
  await routeDeps(context, table([[`${REPO}/pulls/7`, { json: pr({ body }) }], [/\/issues\//, { status: 403, headers: { ...RATE, "x-ratelimit-limit": "5000" }, json: { message: "API rate limit exceeded" } }]]));
  await openPr(context, page, { body, storage: withToken });
  await expect(notChecked(page).locator(".ghpd-reason")).toContainText("Your token's limit of 5000 requests an hour is used up.");
});

test("the first read hits the limit: a card only when a candidate exists (phrase, or a base that is not the default branch)", async ({ context, page }) => {
  const limited = table([[/.*/, { status: 403, headers: RATE, json: { message: "API rate limit exceeded" } }]]);
  await routeDeps(context, limited);
  // a phrase in the rendered description: the row is shown
  await openPr(context, page, { body: "Depends-On: #5" });
  await expect(notChecked(page).locator(".ghpd-nc-title")).toHaveText("Dependencies not checked: GitHub request limit reached");
  // a hand-stacked pull request: the default branch of the repository is not known yet, so a candidate cannot be ruled out
  await openPr(context, page, { base: "feat-a" });
  await expect(notChecked(page)).toHaveCount(1);
});

test("a read that never answers ends as 'GitHub did not answer in time.' after 10 seconds", async ({ context, page }) => {
  test.setTimeout(45000);
  const body = "Depends-On: #5";
  await routeDeps(context, table([[`${REPO}/pulls/7`, { json: pr({ body }) }], [`${REPO}/issues/5`, { hang: true }]]));
  await openPr(context, page, { body });
  await expect(page.locator(CARD)).toHaveCount(0); // nothing is rendered while the read is in flight
  await expect(notChecked(page)).toHaveCount(1, { timeout: 20000 });
  await expect(notChecked(page).locator(".ghpd-nc-title")).toHaveText("#5: not checked");
  await expect(notChecked(page).locator(".ghpd-reason")).toHaveText("GitHub did not answer in time.");
  await expect(notChecked(page).locator(".ghpd-remedy")).toHaveText("Reload the page to check again.");
});

test("a GitHub error on a reference is 'GitHub could not be read.' with the reload remedy", async ({ context, page }) => {
  const body = "Depends-On: #5";
  await routeDeps(context, table([[`${REPO}/pulls/7`, { json: pr({ body }) }], [`${REPO}/issues/5`, { status: 502, json: { message: "Bad Gateway" } }]]));
  await openPr(context, page, { body });
  await expect(notChecked(page).locator(".ghpd-reason")).toHaveText("GitHub could not be read.");
  await expect(notChecked(page).locator(".ghpd-remedy")).toHaveText("Reload the page to check again.");
});

test("hand-stacked, signed out: a limit on the list read is the limit row, never 'no base-branch dependency'", async ({ context, page }) => {
  await routeDeps(context, table([[`${REPO}/pulls/7`, { json: pr({ base: { ref: "feat-a", repo: { default_branch: "main" } } }) }], [`${REPO}/pulls`, { status: 403, headers: RATE, json: { message: "API rate limit exceeded" } }]]));
  await openPr(context, page, { base: "feat-a" });
  await expect(notChecked(page).locator(".ghpd-nc-title")).toHaveText("Dependencies not checked: GitHub request limit reached");
});

test("hand-stacked, the list answers an error: 'Base branch feat-a: not checked'", async ({ context, page }) => {
  await routeDeps(context, table([[`${REPO}/pulls/7`, { json: pr({ base: { ref: "feat-a", repo: { default_branch: "main" } } }) }], [`${REPO}/pulls`, { status: 500, json: {} }]]));
  await openPr(context, page, { base: "feat-a" });
  await expect(notChecked(page).locator(".ghpd-nc-title")).toHaveText("Base branch feat-a: not checked");
  await expect(notChecked(page).locator(".ghpd-reason")).toHaveText("GitHub could not be read.");
});

test("a header without the stack badge is 'no stack': the base-branch candidate is listed and GraphQL is not asked, with a token too", async ({ context, page }) => {
  const log = await routeDeps(context, table([
    [`${REPO}/pulls/7`, { json: pr({ base: { ref: "feat-a", repo: { default_branch: "main" } } }) }],
    [`${REPO}/pulls`, { json: [{ ...pull(3), head: { ref: "feat-a", repo: { full_name: "acme/web" } } }] }],
  ]));
  await openPr(context, page, { base: "feat-a", storage: withToken });
  await expect(page.locator(`${CARD} .ghpd-row`)).toHaveCount(1);
  expect(requests(log).some((r) => r.pathname === "/graphql")).toBe(false);
});

test("closed issues with a token and an unreadable Development field: GraphQL errors are the closed-issues row, only on a card another row makes", async ({ context, page }) => {
  const body = "Depends-On: #5";
  await routeDeps(context, table([
    [`${REPO}/pulls/7`, { json: pr({ body }) }],
    [`${REPO}/issues/5`, { json: pull(5) }],
    ["/graphql", { json: { errors: [{ type: "undefinedField", message: "x" }] } }],
  ]));
  await openPr(context, page, { body, storage: withToken, noDevelopment: true });
  await expect(page.locator(`${CARD} .ghpd-notchecked .ghpd-nc-title`)).toHaveText("Issues closed by this pull request: not checked", { timeout: 15000 });
  await expect(page.locator(`${CARD} .ghpd-notchecked .ghpd-reason`)).toHaveText("GitHub could not be read.");
  await expect(page.locator(`${CARD} .ghpd-counts`)).toHaveText("1 open · 1 not checked");
});

test("closed issues unreadable and no other row: nothing is rendered", async ({ context, page }) => {
  await routeDeps(context, standard({}));
  await openPr(context, page, { noDevelopment: true });
  await page.waitForTimeout(7500); // the Development field is waited for before the read
  await expect(page.locator(CARD)).toHaveCount(0);
});

test("blocked_by page 2 fails: the blocker of page 1 stays, plus the closed-issues row; the header counts it and stays amber", async ({ context, page }) => {
  await routeDeps(context, table([
    [`${REPO}/pulls/7`, { json: pr() }],
    [/page=2/, { status: 500, json: {} }],
    [/\/issues\/12\/dependencies\/blocked_by\?per_page=100$/, { json: [issue(20)], headers: { link: '<https://api.github.com/repositories/9/issues/12/dependencies/blocked_by?per_page=100&page=2>; rel="next"' } }],
  ]));
  await openPr(context, page, { dev: [{ number: 12, title: "Refund report" }] });
  await expect(page.locator(`${CARD} .ghpd-row:not(.ghpd-notchecked)`)).toHaveCount(1);
  await expect(notChecked(page).locator(".ghpd-nc-title")).toHaveText("Issues closed by this pull request: not checked");
  await expect(notChecked(page).locator(".ghpd-reason")).toHaveText("GitHub could not be read.");
  await expect(page.locator(`${CARD} .ghpd-counts`)).toHaveText("1 open · 1 not checked");
  await expect(page.locator(CARD)).toHaveAttribute("data-tone", "amber");
});

test("blocked_by page 2 answers: both pages are rows and there is no not-checked row", async ({ context, page }) => {
  await routeDeps(context, table([
    [`${REPO}/pulls/7`, { json: pr() }],
    [/page=2/, { json: [issue(21)] }],
    [/\/issues\/12\/dependencies\/blocked_by\?per_page=100$/, { json: [issue(20)], headers: { link: '<https://api.github.com/repositories/9/issues/12/dependencies/blocked_by?per_page=100&page=2>; rel="next"' } }],
  ]));
  await openPr(context, page, { dev: [{ number: 12, title: "Refund report" }] });
  await expect(page.locator(`${CARD} .ghpd-row:not(.ghpd-notchecked)`)).toHaveCount(2);
  await expect(notChecked(page)).toHaveCount(0);
});

test("a transferred target: Depends-On #5 answers a redirect to acme/billing#41 which is also named directly: one row, as the target of the response", async ({ context, page }) => {
  const body = "Depends-On: #5\nblocked by acme/billing#41";
  const moved = issue(41, { title: "Refund API", repository_url: "https://api.github.com/repos/acme/billing", html_url: "https://github.com/acme/billing/issues/41" });
  await routeDeps(context, table([
    [`${REPO}/pulls/7`, { json: pr({ body }) }],
    [`${REPO}/issues/5`, { json: moved }], // what the followed redirect answers
    ["/repos/acme/billing/issues/41", { json: moved }],
  ]));
  await openPr(context, page, { body });
  await expect(page.locator(`${CARD} .ghpd-row:not(.ghpd-notchecked)`)).toHaveCount(1);
  await expect(page.locator(`${CARD} .ghpd-num`)).toHaveText("acme/billing#41");
  await expect(page.locator(`${CARD} a.ghpd-title`)).toHaveAttribute("href", "https://github.com/acme/billing/issues/41");
  await expect(page.locator(`${CARD} .ghpd-counts`)).toHaveText("1 open");
});

test("request budget: one reference and no closing issue, signed out, uses at most 4 requests", async ({ context, page }) => {
  const body = "Depends-On: #5";
  const log = await routeDeps(context, standard({ body, targets: { 5: pull(5) } }));
  await openPr(context, page, { body });
  await expect(page.locator(`${CARD} .ghpd-row`)).toHaveCount(1);
  expect(requests(log).length).toBeLessThanOrEqual(4);
  expect(requests(log).every((r) => r.auth === null)).toBe(true);
});
