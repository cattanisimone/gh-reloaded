// E2E: Quick jump's "Your issues" group: the local assigned matches at once, the own-issues search on GitHub
// about 400 ms after typing stops (api.github.com mocked at the extension's boundary), the markers, the order,
// and every state of the group. The layout numbers are in quick-jump-own-layout.spec.js.
import { test, expect } from "./support/extension.js";
import { backgroundWorker } from "./support/extension.js";
import { setup, openPanel, toggle, panel, input, rows, selected, group, found, issue, TOKENS, ME } from "./support/quick-jump.js";

const EVERY = { "*": { title: "Notifications", nwo: "" } };
const REPO = { "*": { title: "Retry · Issue #9 · acme/web", repoHeader: true } };
const mine = (extra = {}) => ({ user: { login: ME }, assignees: [], ...extra });
const ownRows = (page) => group(page, "own").locator(".ghqj-row");
const ownTitles = (page) => ownRows(page).locator(".ghqj-title").allTextContents();
const marksOf = (row) => row.locator(".ghqj-label").allTextContents();
const searches = (log) => log.filter((l) => l.startsWith("own:"));
const live = (page) => page.locator('.ghqj-sr[aria-live="polite"]');
const gate = () => {
  let release;
  const wait = new Promise((r) => (release = r));
  return { wait, release };
};

async function openEverywhere(context, page, opts = {}) {
  const log = opts.log || [];
  await setup(context, { pages: EVERY, log, ...opts, data: opts.data });
  await openPanel(context, page, "https://github.com/notifications");
  await expect(rows(page).first()).toBeVisible();
  return log;
}

test("a local assigned match shows first and at once; remote rows are appended and the selection stays", async ({ context, page }) => {
  const g = gate();
  const items = [found(412, "acme/billing-api", "Fix rounding in invoice totals", mine()), found(90, "northwind/reports", "Invoice export fails over 10 000 rows", mine()), found(91, "acme/api", "Invoice archive is slow", mine({ state: "closed" }))];
  const log = await openEverywhere(context, page, { data: { own: () => ({ wait: () => g.wait, items }) } });
  await input(page).fill("invoice");
  const own = group(page, "own");
  await expect(ownRows(page)).toHaveCount(1);
  expect(await ownTitles(page)).toEqual(["Fix rounding in invoice totals"]);
  // the first group of the typing view, before the delivered one and the Search GitHub row
  await expect(page.locator(".ghqj-group").first()).toHaveAttribute("aria-labelledby", "ghqj-g-own");
  await expect(page.locator("#ghqj-g-own")).toHaveText("Your issues");
  expect(await marksOf(ownRows(page).first())).toEqual(["assigned"]);
  // searching: a quiet line and a busy group, the local row never delayed
  await expect(own.locator('[data-line="own-loading"]')).toHaveText("Searching your issues on GitHub…");
  await expect(own).toHaveAttribute("aria-busy", "true");
  await expect(selected(page)).toHaveAttribute("data-row", "o:acme/billing-api#412");
  g.release();
  await expect(ownRows(page)).toHaveCount(3);
  await expect(own).not.toHaveAttribute("aria-busy", "true");
  await expect(own.locator('[data-line="own-loading"]')).toHaveCount(0);
  expect(await ownTitles(page)).toEqual(["Fix rounding in invoice totals", "Invoice export fails over 10 000 rows", "Invoice archive is slow"]);
  // created is added in place on the local row, which keeps its place and the selection
  expect(await marksOf(ownRows(page).nth(0))).toEqual(["assigned", "created"]);
  expect(await marksOf(ownRows(page).nth(1))).toEqual(["created"]);
  expect(await marksOf(ownRows(page).nth(2))).toEqual(["created", "closed"]);
  await expect(selected(page)).toHaveAttribute("data-row", "o:acme/billing-api#412");
  await expect(live(page)).toHaveText("2 more results in Your issues");
  expect(searches(log)).toEqual(['own:is:issue (assignee:@me OR author:@me) "invoice"']);
  // appended rows are reached with the arrow key; the closed one has the closed icon and a muted title
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(selected(page)).toHaveAttribute("data-row", "o:acme/api#91");
  const closed = ownRows(page).nth(2);
  await expect(closed).toHaveClass(/ghqj-closed/);
  await expect(closed.locator(".ghqj-svg-issue-closed")).toHaveCount(1);
  const color = (row) => row.locator(".ghqj-title").evaluate((n) => getComputedStyle(n).color);
  expect(await color(closed)).not.toBe(await color(ownRows(page).nth(1)));
});

test("a moved selection stays on its row when the remote rows arrive, also on the last local row", async ({ context, page }) => {
  const g = gate();
  const items = [found(90, "northwind/reports", "Invoice export fails", mine())];
  await openEverywhere(context, page, { data: { own: () => ({ wait: () => g.wait, items }) } });
  await input(page).fill("invoice");
  await expect(ownRows(page)).toHaveCount(1);
  await expect(group(page, "own").locator('[data-line="own-loading"]')).toBeVisible();
  await page.keyboard.press("ArrowDown"); // the Search GitHub row, last
  await expect(selected(page)).toContainText("Search GitHub for");
  g.release();
  await expect(ownRows(page)).toHaveCount(2);
  await expect(selected(page)).toContainText("Search GitHub for");
});

test("no local match: the remote rows replace the empty state and the first one is selected", async ({ context, page }) => {
  const g = gate();
  const items = [found(121, "northwind-labs/reports", "Export fails over 10 000 rows", mine()), found(289, "acme-store/api", "Add export to CSV", { state: "closed" })];
  await openEverywhere(context, page, { data: { own: () => ({ wait: () => g.wait, items }) } });
  await input(page).fill("export");
  await expect(group(page, "own").locator('[data-line="own-loading"]')).toBeVisible();
  await expect(page.locator(".ghqj-none")).toHaveCount(0);
  g.release();
  await expect(ownRows(page)).toHaveCount(2);
  await expect(page.locator(".ghqj-none")).toHaveCount(0);
  expect(await marksOf(ownRows(page).nth(0))).toEqual(["created"]);
  expect(await marksOf(ownRows(page).nth(1))).toEqual(["assigned", "closed"]);
  await expect(selected(page)).toHaveAttribute("data-row", "o:northwind-labs/reports#121");
  await expect(rows(page).last()).toContainText("Search GitHub for “export”");
  await expect(ownRows(page).nth(0).locator("mark")).toHaveText("export", { ignoreCase: true });
});

test("nothing anywhere: today's empty state and the last row, no empty group", async ({ context, page }) => {
  const log = await openEverywhere(context, page, { data: { own: () => ({ items: [] }) } });
  await input(page).fill("zzzz");
  await expect.poll(() => searches(log).length).toBe(1);
  await expect(page.locator(".ghqj-none")).toContainText("No matches in your work or recent items.");
  await expect(page.locator(".ghqj-none")).toContainText("Search GitHub to look beyond them.");
  await expect(page.locator("#ghqj-g-own")).toHaveCount(0);
  await expect(rows(page)).toHaveCount(1);
  await expect(selected(page)).toContainText("Search GitHub for “zzzz”");
});

test("the remote rows are open before closed, at most 10, and only the user's own issues", async ({ context, page }) => {
  const open = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => found(100 + n, "acme/api", `Checkout open ${n}`, mine()));
  const closed = [1, 2, 3, 4].map((n) => found(200 + n, "acme/api", `Checkout closed ${n}`, mine({ state: "closed" })));
  const items = [closed[0], closed[1], ...open, closed[2], closed[3], found(300, "acme/api", "Checkout a pull request", { ...mine(), pull_request: {} }), found(301, "acme/api", "Checkout someone else", { user: { login: "dev-two" }, assignees: [{ login: "dev-three" }] })];
  await openEverywhere(context, page, { data: { own: () => ({ items }) } });
  await input(page).fill("checkout");
  await expect(ownRows(page)).toHaveCount(10);
  expect(await ownTitles(page)).toEqual([...open.map((i) => i.title), closed[0].title, closed[1].title]);
});

test("an issue shows once across groups: a recent or a local one is not added again", async ({ context, page }) => {
  const recentItem = { key: "acme/web#360", url: "https://github.com/acme/web/issues/360", kind: "issue", repo: "acme/web", number: 360, title: "Checkout rollout plan", at: Date.now() - 60_000 };
  const items = [found(360, "acme/web", "Checkout rollout plan", mine()), found(361, "acme/web", "Checkout email copy", mine())];
  await openEverywhere(context, page, { storage: { ...TOKENS, ghqjRecent: [recentItem] }, data: { own: () => ({ items }) } });
  await input(page).fill("checkout");
  await expect(ownRows(page)).toHaveCount(1);
  expect(await ownTitles(page)).toEqual(["Checkout email copy"]);
  await expect(group(page, "matches").locator(".ghqj-row")).toHaveCount(1);
  await expect(group(page, "matches").locator(".ghqj-row")).toContainText("Checkout rollout plan");
});

test("a local assigned issue is in Your issues and not also in Matches", async ({ context, page }) => {
  await openEverywhere(context, page, { data: { own: () => ({ items: [] }) } });
  await input(page).fill("rounding");
  await expect(ownRows(page)).toHaveCount(1);
  await expect(page.locator("#ghqj-g-matches")).toHaveCount(0);
});

test("a fast word sends one search after the pause; under 2 characters and a stale text send nothing", async ({ context, page }) => {
  const item = found(11, "acme/api", "Checkout webhook retries", mine());
  const log = await openEverywhere(context, page, { data: { own: () => ({ items: (url) => (url.searchParams.get("q").includes('"checkoutx"') ? [] : [item]) }) } });
  await input(page).fill("c");
  await page.waitForTimeout(900);
  expect(searches(log)).toEqual([]);
  await input(page).fill("");
  await input(page).pressSequentially("checkout", { delay: 30 });
  await expect(ownRows(page)).toHaveCount(1);
  expect(searches(log)).toEqual(['own:is:issue (assignee:@me OR author:@me) "checkout"']);
  // a new text removes the remote rows of the previous one at once
  await input(page).pressSequentially("x");
  await expect(ownRows(page)).toHaveCount(0);
  await expect(page.locator("#ghqj-g-own")).toHaveCount(0);
  // the same text again in the same window is answered from memory: no second request
  await input(page).fill("checkout");
  await expect(ownRows(page)).toHaveCount(1);
  await page.waitForTimeout(700);
  expect(searches(log).filter((l) => l.endsWith('"checkout"')).length).toBe(1);
});

test("the typed text is searched as plain words and only the user's own issues show; nothing leaves api.github.com or is stored", async ({ context, page }) => {
  const carrying = new Set(); // the hosts of every request that carries the typed text
  context.on("request", (r) => {
    if (/^https?:/.test(r.url()) && /deploy/i.test(decodeURIComponent(r.url()) + (r.postData() || ""))) carrying.add(new URL(r.url()).host);
  });
  const items = [found(5, "acme/api", "Deploy pipeline stalls", mine()), found(6, "acme/api", "Deploy a pull request", { ...mine(), pull_request: {} }), found(7, "other/repo", "Deploy somebody else's", { user: { login: "dev-two" }, assignees: [] })];
  const log = await openEverywhere(context, page, { data: { own: () => ({ items }) } });
  await input(page).fill('fix: is:pr OR deploy (x) "y"');
  await expect(ownRows(page)).toHaveCount(1);
  expect(searches(log)).toEqual(['own:is:issue (assignee:@me OR author:@me) "fix:" "is:pr" "OR" "deploy" "x" "y"']);
  expect(await ownTitles(page)).toEqual(["Deploy pipeline stalls"]);
  expect([...carrying]).toEqual(["api.github.com"]);
  const worker = await backgroundWorker(context);
  const stored = await worker.evaluate(async () => JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null)]));
  expect(stored).not.toContain("Deploy pipeline stalls");
  expect(stored).not.toContain("deploy");
});

test("This repository searches only that repository; This owner adds the owner; Everywhere nothing", async ({ context, page }) => {
  const items = [found(1, "acme/web", "Retry upload one", mine()), found(2, "other/web", "Retry upload two", mine())];
  const log = [];
  await setup(context, { pages: REPO, log, data: { own: () => ({ items }) } });
  await openPanel(context, page, "https://github.com/acme/web/issues/9");
  await expect(rows(page).first()).toBeVisible();
  await input(page).fill("retry upload");
  await expect(ownRows(page)).toHaveCount(1);
  expect(await ownTitles(page)).toEqual(["Retry upload one"]);
  expect(searches(log)).toEqual(['own:is:issue (assignee:@me OR author:@me) repo:acme/web "retry" "upload"']);
  await page.keyboard.press("Tab"); // Everywhere
  await expect(page.locator(".ghqj-seg-btn.ghqj-on")).toHaveText("Everywhere", { useInnerText: true });
  await expect(ownRows(page)).toHaveCount(2);
  expect(searches(log).at(-1)).toBe('own:is:issue (assignee:@me OR author:@me) "retry" "upload"');
  await page.keyboard.press("Tab"); // back to This repository: answered from memory, no request
  await expect(ownRows(page)).toHaveCount(1);
  expect(searches(log).length).toBe(2);
});

test("This owner adds user:<owner> to the query", async ({ context, page }) => {
  const items = [found(1, "acme/web", "Retry upload one", mine()), found(2, "other/web", "Retry upload two", mine())];
  const log = [];
  await setup(context, { pages: { "*": { title: "acme", nwo: "" } }, log, data: { own: () => ({ items }) } });
  await openPanel(context, page, "https://github.com/acme");
  await expect(rows(page).first()).toBeVisible();
  await input(page).fill("retry");
  await expect(ownRows(page)).toHaveCount(1);
  expect(searches(log)).toEqual(['own:is:issue (assignee:@me OR author:@me) user:acme "retry"']);
});

test("a fine-grained token limited to one owner: its issues show and there is no error line", async ({ context, page }) => {
  const items = [found(1, "acme/web", "Checkout one", mine()), found(2, "acme/api", "Checkout two", mine())];
  await openEverywhere(context, page, { data: { own: () => ({ items }) } });
  await input(page).fill("checkout");
  await expect(ownRows(page)).toHaveCount(2);
  await expect(page.locator(".ghqj-ownline")).toHaveCount(0);
});

test.describe("states", () => {
  test("GitHub's search limit: the local rows stay, the line counts down and the next search runs after it", async ({ context, page }) => {
    const limited = { status: 403, message: "API rate limit exceeded", headers: { "retry-after": "3" } };
    const log = await openEverywhere(context, page, { data: { own: (n) => (n === 0 ? limited : { items: [found(9, "acme/api", "Invoice later", mine())] }) } });
    await input(page).fill("invoice");
    const line = page.locator('[data-line="own-limited"]');
    await expect(line).toContainText("Search on GitHub is paused. It resumes in");
    await expect(line).toContainText(/resumes in [123] s\./);
    await expect(line).toHaveAttribute("role", "status");
    await expect(ownRows(page)).toHaveCount(1); // the local row stays
    await expect(line).toHaveCount(0, { timeout: 8000 }); // at zero the line goes
    expect(searches(log).length).toBe(1);
    await input(page).fill("invoice t");
    await expect.poll(() => searches(log).length).toBe(2);
  });

  test("a network or server error: the error line with a short back-off, and no new search while it lasts", async ({ context, page }) => {
    const log = await openEverywhere(context, page, { data: { own: () => ({ status: 500 }) } });
    await input(page).fill("invoice");
    const line = page.locator('[data-line="own-error"]');
    await expect(line).toContainText("Search on GitHub is paused after an error. It resumes in");
    const secs = Number((await line.locator(".ghqj-count").textContent()) || 0);
    expect(secs).toBeGreaterThan(0);
    expect(secs).toBeLessThanOrEqual(10);
    await input(page).fill("invoice t");
    await page.waitForTimeout(700);
    expect(searches(log).length).toBe(1);
    await expect(page.locator('[data-line="own-error"]')).toBeVisible();
  });

  test("a refused query (422): no row, no line, the same text is not sent again, a different text searches", async ({ context, page }) => {
    const log = await openEverywhere(context, page, { data: { own: (n) => (n === 0 ? { status: 422, message: "Validation Failed" } : { items: [found(9, "acme/api", "Invoice later", mine())] }) } });
    await input(page).fill("invoice");
    await expect.poll(() => searches(log).length).toBe(1);
    await expect(page.locator('[data-line="own-loading"]')).toHaveCount(0);
    await expect(page.locator(".ghqj-ownline")).toHaveCount(0);
    await expect(ownRows(page)).toHaveCount(1); // the local row
    await input(page).fill("invoice ");
    await input(page).fill("invoice");
    await page.waitForTimeout(800);
    expect(searches(log).length).toBe(1);
    await input(page).fill("invoice t");
    await expect.poll(() => searches(log).length).toBe(2);
  });

  test("a refused token (401): the unavailable line with a Settings link and no further search in the window", async ({ context, page }) => {
    const log = await openEverywhere(context, page, { data: { own: () => ({ status: 401, message: "Bad credentials" }) } });
    await input(page).fill("invoice");
    const line = page.locator('[data-line="own-denied"]');
    await expect(line).toContainText("Search on GitHub is unavailable. Check your token in Settings.");
    await expect(line.getByRole("button", { name: "Settings" })).toBeVisible();
    await input(page).fill("checkout");
    await page.waitForTimeout(800);
    expect(searches(log).length).toBe(1);
    await expect(page.locator('[data-line="own-denied"]')).toBeVisible();
    await expect(rows(page).last()).toContainText("Search GitHub for “checkout”");
  });

  test("a 403 without a rate-limit signal is a refused token too", async ({ context, page }) => {
    await openEverywhere(context, page, { data: { own: () => ({ status: 403, message: "Resource not accessible by personal access token" }) } });
    await input(page).fill("invoice");
    await expect(page.locator('[data-line="own-denied"]')).toBeVisible();
    await expect(page.locator('[data-line="own-limited"]')).toHaveCount(0);
  });

  test("when Quick jump already reports the same token as unable to read, no second line is added", async ({ context, page }) => {
    const log = await openEverywhere(context, page, { data: { assigned: { status: 403, message: "Resource not accessible" }, own: () => ({ status: 403, message: "Resource not accessible" }) } });
    await input(page).fill("invoice");
    await expect.poll(() => searches(log).length).toBe(1);
    await expect(page.locator(".ghqj-ownline")).toHaveCount(0);
  });

  test("no token serves the scope: nothing is sent and nothing new shows", async ({ context, page }) => {
    const storage = { githubTokens: [{ id: "o", name: "Other org", token: "ghp_other", owner: "zzz" }], ghqjEnabled: true };
    const log = await openEverywhere(context, page, { storage });
    await input(page).fill("checkout");
    await page.waitForTimeout(900);
    expect(searches(log)).toEqual([]);
    expect(log).not.toContain("user");
    await expect(page.locator("#ghqj-g-own")).toHaveCount(0);
    await expect(page.locator(".ghqj-ownline")).toHaveCount(0);
  });

  test("partial results: the SSO line shows when GitHub signals it and never otherwise", async ({ context, page }) => {
    const items = [found(9, "acme/api", "Invoice partial", mine())];
    await openEverywhere(context, page, { data: { own: (n) => ({ items, headers: n === 0 ? { "x-github-sso": "partial-results; organizations=1234" } : {} }) } });
    await input(page).fill("invoice");
    const line = page.locator('[data-line="own-partial"]');
    await expect(line).toHaveText("Some organizations are not included. Authorize your token for them to include their issues.");
    await expect(ownRows(page)).toHaveCount(2);
    await input(page).fill("invoice t");
    await expect(ownRows(page).first()).toBeVisible();
    await expect.poll(async () => (await page.locator('[data-line="own-partial"]').count())).toBe(0);
  });

  test("a created marker learned in the window stays during a paused search and is forgotten after a reopen", async ({ context, page }) => {
    const items = [found(412, "acme/billing-api", "Fix rounding in invoice totals", mine())];
    const limited = { status: 429, message: "rate limit", headers: { "retry-after": "30" } };
    const log = await openEverywhere(context, page, { data: { own: (n) => (n === 0 ? { items } : limited) } });
    await input(page).fill("invoice");
    expect(await marksOf(ownRows(page).first())).toEqual(["assigned"]);
    await expect.poll(async () => (await marksOf(ownRows(page).first())).join(" ")).toBe("assigned created");
    await input(page).fill("invoice t");
    await expect(page.locator('[data-line="own-limited"]')).toBeVisible();
    expect(await marksOf(ownRows(page).first())).toEqual(["assigned", "created"]);
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);
    await toggle(context, page);
    await expect(panel(page)).toBeVisible();
    // a new window knows nothing of the old one: assigned only, until a new remote answer (the worker's pause
    // of the other window still holds, so this search is answered "paused" without a request)
    await input(page).fill("invoice");
    await expect(page.locator('[data-line="own-limited"]')).toBeVisible();
    expect(await marksOf(ownRows(page).first())).toEqual(["assigned"]);
    expect(searches(log).length).toBe(2);
  });
});

test("rows added above a selection the user moved keep that selection in view and where it was on screen", async ({ context, page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const g = gate();
  const items = Array.from({ length: 10 }, (_, i) => found(500 + i, "acme/api", `Web remote ${i}`, mine()));
  const review = { total_count: 6, items: Array.from({ length: 6 }, (_, i) => issue(70 + i, "acme/web", 100 + i, `Web review ${i}`)) };
  await openEverywhere(context, page, { data: { review, own: () => ({ wait: () => g.wait, items }) } });
  await input(page).fill("web");
  await expect(group(page, "own").locator('[data-line="own-loading"]')).toBeVisible();
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowDown");
  const before = await selected(page).getAttribute("data-row");
  const inView = () => page.evaluate(() => {
    const l = document.querySelector(".ghqj-list").getBoundingClientRect();
    const r = document.querySelector(".ghqj-row.ghqj-sel").getBoundingClientRect();
    return r.top >= l.top - 1 && r.bottom <= l.bottom + 1;
  });
  expect(await inView()).toBe(true);
  const topOf = () => page.evaluate(() => document.querySelector(".ghqj-row.ghqj-sel").getBoundingClientRect().top);
  const topBefore = await topOf();
  g.release();
  await expect(ownRows(page)).toHaveCount(11);
  await expect(selected(page)).toHaveAttribute("data-row", before);
  await expect.poll(inView).toBe(true);
  // a click aimed at the row the user moved to still lands on it
  expect(Math.abs((await topOf()) - topBefore)).toBeLessThanOrEqual(2);
});

test("a refused token learned from an older text shows its line for the text on screen", async ({ context, page }) => {
  const g = gate();
  const log = await openEverywhere(context, page, { data: { own: (n) => (n === 0 ? { wait: () => g.wait, status: 401, message: "Bad credentials" } : { items: [] }) } });
  await input(page).fill("invoice");
  await expect(group(page, "own").locator('[data-line="own-loading"]')).toBeVisible();
  await input(page).fill("invoice t");
  g.release();
  await expect(page.locator('[data-line="own-denied"]')).toBeVisible();
  await page.waitForTimeout(700);
  expect(searches(log).length).toBe(1);
});

test("accessibility: rows are named with their markers, lines are not options, one count is announced", async ({ context, page }) => {
  const g = gate();
  const items = [found(90, "northwind/reports", "Invoice export fails", mine({ state: "closed", assignees: [{ login: ME }] }))];
  await openEverywhere(context, page, { data: { own: () => ({ wait: () => g.wait, items }) } });
  await input(page).fill("invoice");
  await expect(group(page, "own").locator(".ghqj-ownline")).toHaveAttribute("role", "status");
  await expect(group(page, "own").locator(".ghqj-ownline")).not.toHaveAttribute("role", "option");
  g.release();
  await expect(ownRows(page)).toHaveCount(2);
  await expect(ownRows(page).nth(1)).toHaveAccessibleName(/Invoice export fails.*northwind\/reports #90.*assigned created closed/);
  await expect(page.locator('[role="option"]')).toHaveCount(await rows(page).count());
  await expect(live(page)).toHaveText("1 more result in Your issues");
  await expect(group(page, "own")).toHaveAttribute("role", "group");
  await expect(group(page, "own")).toHaveAttribute("aria-labelledby", "ghqj-g-own");
});

test("the feature off or no token: Quick jump does not open and no search is sent", async ({ context, page }) => {
  const log = [];
  await setup(context, { pages: EVERY, log, storage: { ...TOKENS, ghqjEnabled: false } });
  await page.goto("https://github.com/notifications");
  await page.locator("#main").waitFor();
  await page.waitForTimeout(500);
  await toggle(context, page);
  await page.waitForTimeout(500);
  await expect(panel(page)).toHaveCount(0);
  expect(searches(log)).toEqual([]);
  expect(log).not.toContain("user");
});
