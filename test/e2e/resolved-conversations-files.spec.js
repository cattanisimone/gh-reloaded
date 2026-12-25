// E2E: Resolved conversations on Files changed, behaviour. The fixture is the new Files
// changed page of a fictional pull request: the toolbar fragment captured signed in on
// 2026-11-24 plus review threads built from the issue's recorded observation (see the
// header of fixtures/pr-files-resolved.html).
import { test, expect } from "./support/extension.js";
import { FILES, ctl, region, thread, body, setup } from "./support/resolved-files.js";

test.setTimeout(60_000);

test("two open resolved + one open unresolved: Collapse all resolved before the counter", async ({ context, page }) => {
  await setup(context);
  await page.goto(FILES);
  await expect(ctl(page)).toHaveCount(1);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  await expect(ctl(page)).toHaveAttribute("type", "button");
  await expect(ctl(page)).not.toHaveAttribute("aria-pressed", /.*/);
  // Immediately before the counter box (the next element is the file-controls div), with Resolve all (N) (#190)
  // between them: its wrapper is the next sibling and the counter box comes right after it.
  const next = await ctl(page).evaluate((b) => ({ wrap: b.nextElementSibling.getAttribute("data-ghrra"), box: b.nextElementSibling.nextElementSibling.className }));
  expect(next.wrap).toBe("wrap");
  expect(next.box).toContain("file-controls");
});

test("Collapse closes the resolved threads only; the label flips, focus stays, the count is announced", async ({ context, page }) => {
  await setup(context);
  await page.goto(FILES);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  await ctl(page).focus();
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  for (const id of ["t1", "t2", "t4"]) await expect(body(page, id)).toBeHidden();
  await expect(body(page, "t3")).toBeVisible();
  // The status is the control's previous sibling, not inside it, and says what the action changed.
  const st = await ctl(page).evaluate((b) => ({ prevIsStatus: b.previousElementSibling.getAttribute("data-ghrcf"), inside: !!b.querySelector("[role=status]") }));
  expect(st).toEqual({ prevIsStatus: "status", inside: false });
  await expect(region(page)).toHaveText("3 resolved conversations collapsed");
  await expect(ctl(page)).toBeFocused();
  // Each press went to a resolved thread's own toggle, never to the unresolved one.
  const clicks = await page.evaluate(() => window.__clicks);
  expect(clicks).toEqual({ t1: 1, t2: 1, t4: 1 });
});

test("Expand opens the resolved threads only; unresolved keep their state; the label returns", async ({ context, page }) => {
  await setup(context);
  await page.goto(FILES);
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  for (const id of ["t1", "t2", "t3", "t4"]) await expect(body(page, id)).toBeVisible();
  await expect(region(page)).toHaveText("3 resolved conversations expanded");
  expect(await page.evaluate(() => window.__clicks)).toEqual({ t1: 2, t2: 2, t4: 2 });
});

for (const variant of ["none", "unresolved"]) {
  test(`?${variant}: no control and the toolbar is pixel-identical to the page without the extension`, async ({ context, page }) => {
    await setup(context);
    await page.goto(`${FILES}?${variant}`);
    await page.waitForTimeout(600);
    await expect(ctl(page)).toHaveCount(0);
    await expect(region(page)).toHaveCount(0);
    // Resolve all (N) (#190) is shown, disabled, on every Files changed page: take it out of the picture, the point of
    // this test is that Collapse all resolved leaves the toolbar as it found it.
    await page.addStyleTag({ content: '[data-ghrra="wrap"] { display: none !important; }' });
    await page.waitForTimeout(200);
    const withExt = await page.locator("section[class*='stickyHeader']").first().screenshot();
    // The same page served with the extension switched off.
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
    await worker.evaluate(() => chrome.storage.local.set({ ghrcEnabled: false }));
    await page.reload();
    await page.waitForTimeout(300);
    const off = await page.locator("section[class*='stickyHeader']").first().screenshot();
    expect(withExt.equals(off)).toBe(true);
  });
}

test("the default fixture toggle is the live one: named only through aria-labelledby, no aria-expanded, no aria-label", async ({ context, page }) => {
  await setup(context);
  await page.goto(FILES);
  await expect(ctl(page)).toHaveCount(1);
  const toggle = thread(page, "t1").locator("button[data-is-first-collapse-button]");
  await expect(toggle).not.toHaveAttribute("aria-expanded", /.*/);
  await expect(toggle).not.toHaveAttribute("aria-label", /.*/);
  const name = await toggle.evaluate((b) => document.getElementById(b.getAttribute("aria-labelledby")).textContent);
  expect(name).toBe("Collapse comment");
});

const VARIANTS = [
  ["", "state only in aria-labelledby, as on the live page"],
  ["&noaria", "state only in aria-label"],
  ["&aria", "aria-expanded and aria-label"],
];
for (const [variant, what] of VARIANTS) {
  test(`collapse then expand works on a toggle with ${what}`, async ({ context, page }) => {
    await setup(context);
    await page.goto(`${FILES}?x${variant}`);
    await expect(ctl(page)).toHaveText("Collapse all resolved");
    await ctl(page).click();
    await expect(ctl(page)).toHaveText("Expand all resolved");
    for (const id of ["t1", "t2", "t4"]) await expect(body(page, id)).toBeHidden();
    await expect(body(page, "t3")).toBeVisible();
    await ctl(page).click();
    await expect(ctl(page)).toHaveText("Collapse all resolved");
    for (const id of ["t1", "t2", "t3", "t4"]) await expect(body(page, id)).toBeVisible();
  });

  test(`opening or closing one resolved thread by hand flips the label without a reload (${what})`, async ({ context, page }) => {
    await setup(context);
    await page.goto(`${FILES}?x${variant}`);
    await ctl(page).click();
    await expect(ctl(page)).toHaveText("Expand all resolved");
    await thread(page, "t2").locator("button[data-is-first-collapse-button]").click();
    await expect(ctl(page)).toHaveText("Collapse all resolved");
    await thread(page, "t2").locator("button[data-is-first-collapse-button]").click();
    await expect(ctl(page)).toHaveText("Expand all resolved");
    // Opening an unresolved thread's toggle changes nothing about the label.
    await thread(page, "t3").locator("button[data-is-first-collapse-button]").click();
    await expect(ctl(page)).toHaveText("Expand all resolved");
  });
}

test("after Collapse and a reload the threads stay closed; the extension stored nothing of its own", async ({ context, page }) => {
  await setup(context);
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
  const extBefore = await worker.evaluate(() => chrome.storage.local.get(null));
  await page.goto(FILES);
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  await page.reload();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  for (const id of ["t1", "t2", "t4"]) await expect(body(page, id)).toBeHidden();
  await expect(body(page, "t3")).toBeVisible();
  const stored = await page.evaluate(() => ({ local: Object.keys(localStorage).sort(), session: Object.keys(sessionStorage), cookie: document.cookie }));
  expect(stored.local).toEqual(["ghr-thread:t1", "ghr-thread:t2", "ghr-thread:t4"]); // GitHub's own memory (the stub's), only for pressed threads
  expect(stored.session).toEqual([]);
  expect(stored.cookie).toBe("");
  expect(await worker.evaluate(() => chrome.storage.local.get(null))).toEqual(extBefore);
});

test("no side effects: no request besides the document, no API call, resolved labels unchanged", async ({ context, page }) => {
  const { requests, apiCalls } = await setup(context);
  await page.goto(FILES);
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  expect(requests).toEqual([]);
  expect(apiCalls).toEqual([]);
  await expect(page.locator(".Label", { hasText: "Resolved" })).toHaveCount(3);
});

test("a file behind Load diff: no control before, the right label after Load diff", async ({ context, page }) => {
  await setup(context);
  await page.goto(`${FILES}?lazy`);
  await expect(page.getByRole("button", { name: "Load diff" })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(ctl(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Load diff" }).click();
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  await expect(body(page, "t3")).toBeVisible();
});

test("arriving from a link to a resolved comment: that thread is open, so Collapse all resolved, which closes it", async ({ context, page }) => {
  await setup(context);
  await page.goto(`${FILES}?permalink`);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  await expect(body(page, "t1")).toBeVisible();
  await ctl(page).click();
  await expect(body(page, "t1")).toBeHidden();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  await expect(region(page)).toHaveText("1 resolved conversation collapsed");
  expect(await page.evaluate(() => window.__clicks)).toEqual({ t1: 1 });
});

test("the first press after load is ignored by GitHub: one retry closes it and the label is the real final state", async ({ context, page }) => {
  await setup(context);
  await page.goto(`${FILES}?sticky1`);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  for (const id of ["t1", "t2", "t4"]) await expect(body(page, id)).toBeHidden();
  await expect(region(page)).toHaveText("3 resolved conversations collapsed");
  const clicks = await page.evaluate(() => window.__clicks);
  expect(Object.values(clicks).reduce((a, b) => a + b, 0)).toBe(4); // three presses and one retry
  expect(clicks.t3).toBeUndefined();
});

test("outdated threads: the resolved one is acted on, the unresolved one never pressed", async ({ context, page }) => {
  await setup(context);
  await page.goto(`${FILES}?outdated`);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  await ctl(page).click();
  await expect(body(page, "t5")).toBeHidden();
  await expect(body(page, "t6")).toBeVisible();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  await ctl(page).click();
  await expect(body(page, "t5")).toBeVisible();
  expect(await page.evaluate(() => window.__clicks)).toEqual({ t5: 2 });
});

test("a comment that only says Resolved is not a resolved thread", async ({ context, page }) => {
  await setup(context);
  await page.goto(`${FILES}?bodyresolved`);
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  await expect(body(page, "t7")).toBeVisible();
  expect(await page.evaluate(() => window.__clicks)).toEqual({ t1: 1, t2: 1, t4: 1 });
});

test("a 2,500-line diff: one control, both far-apart resolved threads closed, the unresolved one open", async ({ context, page }) => {
  await setup(context);
  const t0 = Date.now();
  await page.goto(`${FILES}?big`);
  await expect(ctl(page)).toHaveCount(1);
  expect(Date.now() - t0).toBeLessThan(2000 + 3000); // appears within 2 s of load (plus the navigation itself)
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  const t1 = Date.now();
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Expand all resolved", { timeout: 1500 });
  expect(Date.now() - t1).toBeLessThan(1500 + 500);
  await expect(body(page, "t1")).toBeHidden();
  await expect(body(page, "t2")).toBeHidden();
  await expect(body(page, "t3")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await expect(ctl(page)).toHaveCount(1);
  await expect(ctl(page)).toHaveText("Expand all resolved");
});

test("a non-English interface: no control and no error", async ({ context, page }) => {
  await setup(context);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${FILES}?lang=fr`);
  await page.waitForTimeout(600);
  await expect(ctl(page)).toHaveCount(0);
  await expect(region(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the switch of the feature: off shows no control, on at runtime adds it", async ({ context, page }) => {
  await setup(context, { storage: { ghrcEnabled: false } });
  await page.goto(FILES);
  await page.waitForTimeout(600);
  await expect(ctl(page)).toHaveCount(0);
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() => chrome.storage.local.set({ ghrcEnabled: true }));
  await expect(ctl(page)).toHaveCount(1);
  await worker.evaluate(() => chrome.storage.local.set({ ghrcEnabled: false }));
  await expect(ctl(page)).toHaveCount(0);
});

test("after Collapse the first visible diff line has not moved", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.goto(`${FILES}?lines=120`);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  // Scroll so that the thread rows above the viewport top are the ones that shrink.
  await page.evaluate(() => {
    const row = document.querySelector('[data-marker-id="t3"]').closest("tr");
    window.scrollTo(0, row.getBoundingClientRect().top + window.scrollY + 40);
  });
  const probe = () =>
    page.evaluate(() => {
      const bar = document.querySelector("section[class*='stickyHeader']").getBoundingClientRect().bottom;
      for (const td of document.querySelectorAll("td.num[data-line-number]")) {
        const r = td.getBoundingClientRect();
        if (r.top >= bar - 0.5) return { line: td.dataset.lineNumber, top: r.top };
      }
      return null;
    });
  const before = await probe();
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  const after = await probe();
  expect(after.line).toBe(before.line);
  expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(2);
});

test("after Collapse with the top of the page inside an open resolved thread, the first visible diff line has not moved", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.goto(`${FILES}?lines=120`);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  // A tall resolved thread t2: the toolbar ends up over the middle of its comments.
  await page.addStyleTag({ content: '[data-marker-id="t2"] .thread-body { min-height: 500px; }' });
  await page.evaluate(() => {
    const row = document.querySelector('[data-marker-id="t2"]').closest("tr");
    window.scrollTo(0, row.getBoundingClientRect().top + window.scrollY + 250);
  });
  const firstVisible = () =>
    page.evaluate(() => {
      const bar = document.querySelector("section[class*='stickyHeader']").getBoundingClientRect().bottom;
      for (const td of document.querySelectorAll("td.num[data-line-number]")) {
        const r = td.getBoundingClientRect();
        if (r.top >= bar - 0.5) return { line: td.dataset.lineNumber, top: r.top };
      }
      return null;
    });
  const topOf = (line) => page.evaluate((n) => document.querySelector(`td.num[data-line-number="${n}"]`).getBoundingClientRect().top, line);
  const before = await firstVisible();
  expect(before.line).toBe("7"); // the line after t2: the top of the page is inside the thread
  await ctl(page).click();
  await expect(ctl(page)).toHaveText("Expand all resolved");
  await expect(body(page, "t2")).toBeHidden();
  // That line is where it was (the lines above it, scrolled out before, may now be visible).
  expect(Math.abs((await topOf(before.line)) - before.top)).toBeLessThanOrEqual(2);
});

test("a thread the reader reopens by hand while the press of another is retried is not closed again", async ({ context, page }) => {
  await setup(context);
  await page.goto(`${FILES}?sticky1`);
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  await ctl(page).click();
  // t2 and t4 closed at once; t1's press was ignored by GitHub and waits for its retry. The reader reopens t2.
  await expect(body(page, "t2")).toBeHidden();
  await thread(page, "t2").locator("button[data-is-first-collapse-button]").click();
  await expect(body(page, "t2")).toBeVisible();
  await expect(body(page, "t1")).toBeHidden(); // the retry
  await expect(region(page)).toHaveText("2 of 3 resolved conversations collapsed");
  await expect(body(page, "t2")).toBeVisible(); // still the reader's choice
  expect(await page.evaluate(() => window.__clicks)).toEqual({ t1: 2, t2: 2, t4: 1 });
});
