// E2E: PR dependencies — geometry against the merge box. The fixture mirrors the live merge-box widths (816 / 636 /
// 416 / 358 px at 1500 / 1100 / 800 / 390; viewport - 32 at 545 and 543). Asserts the rules of the plan's behaviour
// table and its robust cases, not every line count: font metrics differ between machines.
import { test, expect, routeGithub, seedStorage } from "./support/extension.js";
import { CARD, openPr, prHtml, routeDeps, table, pr, pull, issue } from "./support/pr-deps.js";

const REPO = "/repos/acme/web";
const FOUR = "Depends-On: #1\nDepends-On: #2\nDepends-On: #3\nDepends-On: #4";
const fourAnswers = () => table([
  [`${REPO}/pulls/7`, { json: pr({ body: FOUR }) }],
  [`${REPO}/issues/1`, { json: pull(1, { title: "Payments: add the refund endpoint" }) }],
  [`${REPO}/issues/2`, { json: pull(2, { title: "Payments: refund audit log", draft: true }) }],
  [`${REPO}/issues/3`, { json: pull(3, { title: "Payments: refund spike with an unusually long title that has to wrap between words on a narrow card", state: "closed" }) }],
  [`${REPO}/issues/4`, { json: pull(4, { title: "Payments: currency rounding helper", state: "closed", pull_request: { merged_at: "2026-12-01T00:00:00Z" } }) }],
]);

const VIEWPORTS = [[1500, 816], [1100, 636], [800, 416], [545, 513], [543, 511], [390, 358]];

// Everything the contract measures, in one evaluate.
const measure = (page) => page.evaluate(({ CARD }) => {
  const r = (el) => el.getBoundingClientRect();
  const card = document.querySelector(CARD);
  const box = document.querySelector(".branch-action");
  const head = card.querySelector(".ghpd-head");
  const toggle = card.querySelector(".ghpd-toggle");
  const title = card.querySelector(".ghpd-title-text");
  const counts = card.querySelector(".ghpd-counts");
  const note = card.querySelector(".ghpd-note");
  const cs = getComputedStyle(card);
  const noteVisible = getComputedStyle(note).display !== "none";
  return {
    boxW: r(box).width, cardL: r(card).left, cardR: r(card).right, boxL: r(box).left, boxR: r(box).right,
    gap: r(box).top - r(card).bottom, radius: cs.borderTopLeftRadius, border: cs.borderTopWidth,
    cardOverflow: card.scrollWidth - card.clientWidth, docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    rowOverflow: Math.max(0, ...[...card.querySelectorAll(".ghpd-row")].map((x) => x.scrollWidth - x.clientWidth)),
    toggle: { w: r(toggle).width, h: r(toggle).height, right: r(card).right - 1 - r(toggle).right, cy: r(toggle).top + r(toggle).height / 2 },
    titleCy: r(title).top + r(title).height / 2, titleBottom: r(title).bottom, countsTop: r(counts).top, countsBottom: r(counts).bottom, noteTop: noteVisible ? r(note).top : null, noteVisible,
    headH: r(head).height, headTop: r(head).top,
    multiRect: [...card.querySelectorAll(".ghpd-pill")].filter((p) => p.getClientRects().length !== 1).length,
    pillsInside: [...card.querySelectorAll(".ghpd-row")].every((row) => [...row.querySelectorAll(".ghpd-pill, .ghpd-num")].every((p) => r(p).right <= r(row).right + 0.5 && r(p).left >= r(row).left - 0.5)),
    // header items never overlap the button
    overlap: [title, counts, note].filter((x) => x && getComputedStyle(x).display !== "none").some((x) => r(x).right > r(toggle).left + 0.5 && r(x).bottom > r(toggle).top && r(x).top < r(toggle).bottom),
    noteRight: noteVisible ? r(note).right : null,
  };
}, { CARD });

for (const [width, boxW] of VIEWPORTS) {
  test(`${width}px: the card sits on the merge box's edges, 16px above it, nothing overflows, the controls keep their size`, async ({ context, page }) => {
    await page.setViewportSize({ width, height: 900 });
    await routeDeps(context, fourAnswers());
    // before: the same page with the feature switched off
    await openPr(context, page, { body: "", storage: { ghpdEnabled: false } });
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => ({ top: document.querySelector(".branch-action").getBoundingClientRect().top, w: document.querySelector(".branch-action").getBoundingClientRect().width, doc: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    await openPr(context, page, { body: FOUR, storage: { ghpdEnabled: true } });
    await expect(page.locator(CARD)).toHaveCount(1);
    await expect(page.locator(`${CARD} .ghpd-row`)).toHaveCount(4);
    const m = await measure(page);
    // the fixture mirrors the live width; below 700px the column is the viewport minus the page padding, and the
    // test browser's classic scrollbar takes 15px of the viewport, so measure that width instead of assuming it
    const expectedW = width < 700 ? (await page.evaluate(() => document.documentElement.clientWidth)) - 32 : boxW;
    expect(Math.abs(m.boxW - expectedW)).toBeLessThanOrEqual(1);
    // the merge box did not change width; the card makes the page taller, which can add the classic scrollbar and
    // narrow the column below 700px, so allow exactly the change of the viewport's client width and nothing more
    const afterClient = await page.evaluate(() => document.documentElement.clientWidth);
    const scrollbarDelta = width < 700 ? afterClient - before.client : 0;
    expect(Math.abs(m.boxW - (before.w + scrollbarDelta)), `box width ${m.boxW} after, ${before.w} before, client width ${afterClient} after, ${before.client} before`).toBeLessThanOrEqual(1);
    expect(Math.abs(m.cardL - m.boxL)).toBeLessThanOrEqual(1);
    expect(Math.abs(m.cardR - m.boxR)).toBeLessThanOrEqual(1);
    expect(Math.abs(m.gap - 16)).toBeLessThanOrEqual(1);
    expect(m.radius).toBe("6px");
    expect(m.border).toBe("1px");
    expect(m.cardOverflow).toBe(0);
    expect(m.rowOverflow).toBe(0);
    expect(m.docOverflow).toBeLessThanOrEqual(Math.max(0, before.doc - width));
    expect(m.multiRect).toBe(0); // no pill is split
    expect(m.pillsInside).toBe(true);
    expect(m.overlap).toBe(false);
    // the collapse button: 28 x 28, 8px from the card's inner right edge, on the title's line
    expect(Math.round(m.toggle.w)).toBe(28);
    expect(Math.round(m.toggle.h)).toBe(28);
    expect(Math.abs(m.toggle.right - 8)).toBeLessThanOrEqual(1);
    expect(Math.abs(m.toggle.cy - m.titleCy)).toBeLessThanOrEqual(2);
    // the note: shown from 544px of viewport width, hidden below
    expect(m.noteVisible).toBe(width >= 544);
    if (m.noteVisible) expect(m.noteRight).toBeLessThanOrEqual(m.cardR);
    // the merge box moved down by the card and its gap, nothing else
    const after = await page.evaluate(() => document.querySelector(".branch-action").getBoundingClientRect().top);
    expect(after).toBeGreaterThan(before.top);
  });
}

test("the robust wrap cases: 1500 puts a short header on one line; 800 and 390 drop the counts below the title; the note drops below the counts at 800", async ({ context, page }) => {
  const one = table([[`${REPO}/pulls/7`, { json: pr({ body: "Depends-On: #1" }) }], [`${REPO}/issues/1`, { json: pull(1) }]]);
  await page.setViewportSize({ width: 1500, height: 900 });
  await routeDeps(context, one);
  await openPr(context, page, { body: "Depends-On: #1" });
  await expect(page.locator(CARD)).toHaveCount(1);
  let m = await measure(page);
  expect(m.countsTop).toBeLessThan(m.titleBottom + 1); // counts on the title's line
  expect(m.headH).toBeLessThan(60);
  await context.unroute("https://api.github.com/**");
  await routeDeps(context, fourAnswers());
  await page.setViewportSize({ width: 800, height: 900 });
  await openPr(context, page, { body: FOUR });
  await expect(page.locator(`${CARD} .ghpd-row`)).toHaveCount(4);
  m = await measure(page);
  expect(m.countsTop).toBeGreaterThanOrEqual(m.titleBottom - 1); // counts below the title
  expect(m.noteTop).toBeGreaterThanOrEqual(m.countsBottom - 1); // the note below the counts
  await page.setViewportSize({ width: 390, height: 900 });
  await page.waitForTimeout(200);
  m = await measure(page);
  expect(m.countsTop).toBeGreaterThanOrEqual(m.titleBottom - 1);
  expect(m.noteVisible).toBe(false);
});

test("a long unbroken cross-repository reference stays whole after its slash and never overflows at 390px", async ({ context, page }) => {
  const body = "blocked by acme-ledger-platform/payments-core#12345";
  await page.setViewportSize({ width: 390, height: 900 });
  await routeDeps(context, table([
    [`${REPO}/pulls/7`, { json: pr({ body }) }],
    ["/repos/acme-ledger-platform/payments-core/issues/12345", { json: issue(12345, { title: "Ledger: rounding", repository_url: "https://api.github.com/repos/acme-ledger-platform/payments-core", html_url: "https://github.com/acme-ledger-platform/payments-core/issues/12345" }) }],
  ]));
  await openPr(context, page, { body });
  await expect(page.locator(`${CARD} .ghpd-row`)).toHaveCount(1);
  const m = await measure(page);
  expect(m.cardOverflow).toBe(0);
  expect(m.rowOverflow).toBe(0);
  const parts = await page.locator(`${CARD} .ghpd-num .ghpd-nb`).evaluateAll((els) => els.map((e) => e.getClientRects().length));
  expect(parts).toEqual([1, 1]);
});

test("nothing found: no card and the merge box top is the same before and after", async ({ context, page }) => {
  await routeDeps(context, table([[`${REPO}/pulls/7`, { json: pr() }]]));
  await openPr(context, page, {});
  await page.waitForTimeout(600);
  await expect(page.locator(CARD)).toHaveCount(0);
  const top = await page.locator(".branch-action").evaluate((e) => e.getBoundingClientRect().top);
  const reference = await page.evaluate(() => document.querySelector(".deployments-box").getBoundingClientRect().bottom + 16); // its 16px margin
  expect(Math.abs(top - reference)).toBeLessThan(2);
});

test("signed in: the card follows the merge box's edges, not the wrapper that is 16px wider with the icon beside it", async ({ context, page }) => {
  await routeDeps(context, fourAnswers());
  await openPr(context, page, { body: FOUR, signedIn: true });
  await expect(page.locator(CARD)).toHaveCount(1);
  const m = await measure(page);
  expect(Math.abs(m.cardL - m.boxL)).toBeLessThanOrEqual(1);
  expect(Math.abs(m.cardR - m.boxR)).toBeLessThanOrEqual(1);
  const wrapper = await page.evaluate(() => document.querySelector(".merge-pr").getBoundingClientRect().left);
  expect(Math.abs(m.boxL - wrapper - 16)).toBeLessThanOrEqual(1); // live: the wrapper is 16px wider than the box on the left
  expect(await page.locator(".gutter").evaluate((e) => e.getBoundingClientRect().right)).toBeLessThanOrEqual(wrapper + 1); // and the icon sits left of it
  // the icon gutter stays next to the merge box, not next to the card: the card goes before the wrapper that holds both
  const tops = await page.evaluate(() => ({ gutter: document.querySelector(".gutter").getBoundingClientRect().top, box: document.querySelector(".branch-action").getBoundingClientRect().top, cardBottom: document.querySelector("[data-ghr-pr-dependencies]").getBoundingClientRect().bottom }));
  expect(Math.abs(tops.gutter - tops.box)).toBeLessThanOrEqual(1);
  expect(tops.gutter).toBeGreaterThan(tops.cardBottom);
});

test("the card stays aligned when the window is resized", async ({ context, page }) => {
  await routeDeps(context, fourAnswers());
  await page.setViewportSize({ width: 1500, height: 900 });
  await openPr(context, page, { body: FOUR });
  await expect(page.locator(CARD)).toHaveCount(1);
  await page.setViewportSize({ width: 800, height: 900 });
  await expect.poll(async () => {
    const m = await measure(page);
    return Math.abs(m.cardL - m.boxL) <= 1 && Math.abs(m.cardR - m.boxR) <= 1 && Math.abs(m.gap - 16) <= 1;
  }).toBe(true);
});

test("light and dark follow GitHub's Primer variables; the amber header is not the only signal", async ({ context, page }) => {
  await routeDeps(context, fourAnswers());
  await openPr(context, page, { body: FOUR });
  await expect(page.locator(CARD)).toHaveCount(1);
  expect(await page.locator(`${CARD} .ghpd-head`).evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(255, 248, 197)");
  await openPr(context, page, { body: FOUR, dark: true });
  await expect(page.locator(CARD)).toHaveCount(1);
  expect(await page.locator(`${CARD} .ghpd-head`).evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgba(187, 128, 9, 0.15)");
  // the header names what needs attention in words, and every pill carries an icon and a word
  await expect(page.locator(`${CARD} .ghpd-counts`)).toContainText("open");
  for (const pill of await page.locator(`${CARD} .ghpd-pill`).all()) {
    await expect(pill.locator("svg")).toHaveCount(1);
    expect((await pill.textContent()).trim().length).toBeGreaterThan(2);
  }
});

// The merge-blockers panel does not exist yet: this stub is the contract written in features/pr-dependencies/README.md.
const PANEL = `<section data-ghr-merge-blockers class="stub-panel" style="border:1px solid #d1d9e0;padding:8px;margin-bottom:16px">merge blockers</section>`;

// The kinds of the merge box's wrapper's siblings, in order: card, panel, box (the wrapper) or other.
// The merge area (icon + wrapper in a flex row, in a plain block after the discussion container) is the "box" here.
const siblingsOf = (page) => page.evaluate((sel) => [...document.querySelector(".merge-area").parentElement.children].map((c) => (c.matches(sel) ? "card" : c.matches("[data-ghr-merge-blockers]") ? "panel" : c.matches(".merge-area") ? "box" : "other")), CARD);

test("the stub is the contract of features/pr-dependencies/README.md: a panel marked data-ghr-merge-blockers present first gives card, panel, merge box", async ({ context, page }) => {
  await routeDeps(context, fourAnswers());
  await routeDepsPanelFirst(context, page);
  expect((await siblingsOf(page)).slice(-3)).toEqual(["card", "panel", "box"]);
});

async function routeDepsPanelFirst(context, page) {
  // the panel is in the page before the first scan
  await seedStorage(context, {});
  await routeGithub(context, "pr-conversation-open.html", { transform: () => prHtml({ body: FOUR }).replace('<div class="merge-area">', PANEL + '<div class="merge-area">') });
  await page.goto("https://github.com/acme/web/pull/7");
  await expect(page.locator(CARD)).toHaveCount(1);
}

test("the stub is the contract of features/pr-dependencies/README.md: a panel that took the top after the card rendered is moved below it on the next scan", async ({ context, page }) => {
  await routeDeps(context, fourAnswers());
  await openPr(context, page, { body: FOUR });
  await expect(page.locator(CARD)).toHaveCount(1);
  await page.evaluate(({ html, sel }) => document.querySelector(sel).insertAdjacentHTML("beforebegin", html), { html: PANEL, sel: CARD });
  await expect.poll(async () => (await siblingsOf(page)).slice(-3)).toEqual(["card", "panel", "box"]);
  // nothing moves once the order is right
  const handle = await page.locator(CARD).elementHandle();
  await page.waitForTimeout(400);
  expect(await handle.evaluate((e) => e.isConnected && e.nextElementSibling.hasAttribute("data-ghr-merge-blockers"))).toBe(true);
});

test("the primary anchor is used on current markup: the card sits right before the wrapper of the Merge info section, which is not inside .discussion-timeline-actions", async ({ context, page }) => {
  await routeDeps(context, fourAnswers());
  await openPr(context, page, { body: FOUR });
  await expect(page.locator(CARD)).toHaveCount(1);
  // the fixture mirrors the live structure: the merge box is a later sibling of the deployments container, outside it
  expect(await page.locator(".discussion-timeline-actions .branch-action").count()).toBe(0);
  expect(await page.locator(".discussion-timeline-actions [data-ghr-pr-dependencies]").count()).toBe(0);
  // live: the visually hidden "Merge info" heading is a sibling of the bordered box, not inside it, and nothing carries an aria-label of that name
  expect(await page.locator(".branch-action .sr-only").count()).toBe(0);
  expect(await page.locator('[aria-label="Merge info"]').count()).toBe(0);
  expect(await page.locator(".merge-pr > .sr-only").count()).toBe(1);
  // live: the merge area is not inside the discussion container, and the card is not inside the flex row of icon and wrapper
  expect(await page.locator("#discussion_bucket .merge-area, #discussion_bucket [data-ghr-pr-dependencies]").count()).toBe(0);
  expect(await page.locator(`.merge-row ${CARD}`).count()).toBe(0);
  expect((await siblingsOf(page)).slice(-2)).toEqual(["card", "box"]);
  // below the deployments box, above the merge box
  const deployments = await page.locator(".deployments-box").evaluate((e) => e.getBoundingClientRect().bottom);
  expect(await page.locator(CARD).evaluate((e) => e.getBoundingClientRect().top)).toBeGreaterThan(deployments);
});

test("a merge box that carries the Merge info aria-label itself gets the card too", async ({ context, page }) => {
  await routeDeps(context, fourAnswers());
  await openPr(context, page, { body: FOUR, mergeName: "label" });
  await expect(page.locator(CARD)).toHaveCount(1);
  const m = await measure(page);
  expect(Math.abs(m.cardL - m.boxL)).toBeLessThanOrEqual(1);
  expect(Math.abs(m.cardR - m.boxR)).toBeLessThanOrEqual(1);
  expect(Math.abs(m.gap - 16)).toBeLessThanOrEqual(1);
});

test("a merge section that is not named Merge info gets no card: the deployments box next to it is not a substitute", async ({ context, page }) => {
  await routeDeps(context, fourAnswers());
  await openPr(context, page, { body: FOUR, mergeName: "none" });
  await page.waitForTimeout(700);
  await expect(page.locator(CARD)).toHaveCount(0);
});

test("an anchor that is gone is not replaced by another container: no card anywhere", async ({ context, page }) => {
  await routeDeps(context, fourAnswers());
  await openPr(context, page, { body: FOUR, overview: true });
  await page.waitForTimeout(700);
  await expect(page.locator(CARD)).toHaveCount(0);
});
