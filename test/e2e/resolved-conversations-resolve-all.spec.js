// E2E: Resolve all (N) on Files changed, behaviour. The fixture is the new Files changed page of a
// fictional pull request (fixtures/pr-files-resolved.html): its "Resolve comment" buttons carry the real
// markup observed signed in (visible text "Resolve comment", a per-comment aria-label); the Unresolve
// state and the Comments panel are drawn from the issue's description, not captured, and the stub resolves a
// thread after ?rdelay= ms. Both variants of "files that are not loaded" run whatever value ships:
// the content script reads GHRRA_MODEL.NOT_LOADED_VARIANT at every scan, and the tests set it in the
// content-script world (support/resolved-files.js setModel), so no test-only file ships.
import { test, expect } from "./support/extension.js";
import { FILES, ctl, setup, rall, rpanel, rstatus, rwrap, pbtn, resolveClicks, setModel } from "./support/resolved-files.js";

test.setTimeout(180_000);

const summary = (page) => rpanel(page).locator('[data-part="summary"]');
const items = (page) => rpanel(page).locator("li");
const FIXED = "Conversations in files that are not loaded are not included and will stay open.";
const wide = (page) => page.setViewportSize({ width: 1500, height: 900 });

// Records every text the button's label and the live region take, in order.
const record = (page) =>
  page.evaluate(() => {
    window.__labels = [];
    window.__said = [];
    const push = (list, t) => t && list[list.length - 1] !== t && list.push(t);
    const read = () => {
      const b = document.querySelector('[data-ghrra="btn"]');
      const s = document.querySelector('[data-ghrra="status"]');
      if (b) push(window.__labels, b.textContent.trim());
      if (s) push(window.__said, s.textContent.trim());
    };
    new MutationObserver(read).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    read();
  });

test("fixed variant: placement, confirmation, three ways to cancel, a run with progress, a result that stays, no request", async ({ context, page }) => {
  const net = await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=7&lazyopen&panelall&rdelay=120`);
  await expect(rall(page)).toHaveText("Resolve all (7)");
  await expect(rwrap(page)).toHaveCount(1);
  // [Collapse][Resolve all][counter]: the wrapper is Collapse's next sibling and is followed by the counter box.
  const order = await page.evaluate(() => {
    const w = document.querySelector('[data-ghrra="wrap"]');
    return { prev: w.previousElementSibling.getAttribute("data-ghrcf"), next: w.nextElementSibling.className };
  });
  expect(order.prev).toBe("btn");
  expect(order.next).toContain("file-controls");
  await expect(ctl(page)).toHaveText("Collapse all resolved");
  // The check icon is visible next to the label at this width.
  expect(await rall(page).evaluate((b) => ({ icon: getComputedStyle(b.querySelector(".ghrra-icon")).display, label: b.querySelector(".ghrra-label").getBoundingClientRect().width > 0, type: b.type }))).toEqual({ icon: "block", label: true, type: "button" });

  // Confirmation: anchored under the button, not modal, focus inside; the fixed line, no count line.
  await rall(page).click();
  await expect(rpanel(page)).toBeVisible();
  await expect(rpanel(page)).toHaveAttribute("role", "dialog");
  await expect(rpanel(page).locator(".ghrra-title")).toHaveText("Resolve 7 conversations?");
  await expect(rpanel(page)).toContainText("7 loaded threads will be marked resolved for everyone on this pull request. Each one can be reopened.");
  await expect(rpanel(page).locator('[data-part="fixed"]')).toHaveText(FIXED);
  await expect(items(page)).toHaveCount(0);
  await expect(rpanel(page).locator('[data-part="header"]')).toBeHidden();
  await expect(pbtn(page, "confirm")).toHaveText("Resolve 7 conversations");
  await expect(pbtn(page, "cancel")).toBeFocused();

  // Escape, Cancel and a click outside resolve nothing and close it; Escape and Cancel return the focus.
  await page.keyboard.press("Escape");
  await expect(rpanel(page)).toHaveCount(0);
  await expect(rall(page)).toBeFocused();
  await rall(page).click();
  await pbtn(page, "cancel").click();
  await expect(rpanel(page)).toHaveCount(0);
  await expect(rall(page)).toBeFocused();
  await rall(page).click();
  await expect(rpanel(page)).toBeVisible();
  await page.mouse.click(700, 600);
  await expect(rpanel(page)).toHaveCount(0);
  expect(await resolveClicks(page)).toEqual({});

  // The run: progress on the button and in the live region, one thread at a time, in page order.
  await record(page);
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await expect(rpanel(page)).toBeVisible({ timeout: 15_000 });
  await expect(summary(page)).toHaveText("7 resolved, 0 failed, 0 excluded");
  await expect(rpanel(page).locator('[data-part="fixed"]')).toHaveText(FIXED);
  await expect(items(page)).toHaveCount(0);
  const labels = await page.evaluate(() => window.__labels);
  for (let k = 1; k <= 7; k++) expect(labels).toContain(`Resolving ${k} of 7…`);
  const progress = labels.filter((l) => l.startsWith("Resolving"));
  expect(progress).toEqual([1, 2, 3, 4, 5, 6, 7].map((k) => `Resolving ${k} of 7…`));
  const said = await page.evaluate(() => window.__said);
  expect(said).toContain("Resolving 3 of 7 conversations…");
  expect(said[said.length - 1]).toBe("7 resolved, 0 failed, 0 excluded");
  // Every thread got exactly one press; the thread of the file that is not loaded none.
  expect(await resolveClicks(page)).toEqual({ t1: 1, t2: 1, t3: 1, t4: 1, t5: 1, t6: 1, t7: 1 });
  // Recounted: nothing left, disabled with its reason. The result stays until Close.
  await expect(rall(page)).toHaveText("Resolve all (0)");
  await expect(rall(page)).toHaveAttribute("aria-disabled", "true");
  await page.waitForTimeout(700);
  await expect(rpanel(page)).toBeVisible();
  await expect(rall(page)).toBeFocused();
  await pbtn(page, "close").click();
  await expect(rpanel(page)).toHaveCount(0);
  await expect(rall(page)).toBeFocused();
  // R12: the extension itself sent nothing, anywhere.
  expect(net.requests).toEqual([]);
  expect(net.apiCalls).toEqual([]);
});

test("count variant: not-loaded threads read from the Comments panel, in E and listed; a closed panel or an unmatched card gives the fixed line", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=7&lazyopen&panelall&rdelay=40`);
  await expect(rall(page)).toHaveText("Resolve all (7)");
  await setModel(context, page, { NOT_LOADED_VARIANT: "count" });
  await rall(page).click();
  await expect(rpanel(page).locator('[data-part="header"]')).toHaveText("1 thread is excluded and will stay open:");
  await expect(items(page)).toHaveText(["1 because its file is not loaded"]);
  await expect(rpanel(page).locator('[data-part="fixed"]')).toBeHidden();
  await pbtn(page, "confirm").click();
  await expect(summary(page)).toHaveText("7 resolved, 0 failed, 1 excluded", { timeout: 15_000 });
  await expect(items(page)).toHaveText(["README.md:5 — excluded, file not loaded"]);
  await expect(rpanel(page).locator('[data-part="fixed"]')).toBeHidden();
  expect(await resolveClicks(page)).toEqual({ t1: 1, t2: 1, t3: 1, t4: 1, t5: 1, t6: 1, t7: 1 });

  // The panel closed: the page cannot tell, so the fixed line (a count is never guessed).
  await page.goto(`${FILES}?open=3&lazyopen&rdelay=40`);
  await setModel(context, page, { NOT_LOADED_VARIANT: "count" });
  await expect(rall(page)).toHaveText("Resolve all (3)");
  await rall(page).click();
  await expect(rpanel(page).locator('[data-part="fixed"]')).toHaveText(FIXED);
  await expect(items(page)).toHaveCount(0);

  // An open card that matches no file of the page: the same, never a partial count.
  await page.goto(`${FILES}?open=3&lazyopen&panelall&panelorphan&rdelay=40`);
  await setModel(context, page, { NOT_LOADED_VARIANT: "count" });
  await expect(rall(page)).toHaveText("Resolve all (3)");
  await rall(page).click();
  await expect(rpanel(page).locator('[data-part="fixed"]')).toHaveText(FIXED);
  await expect(items(page)).toHaveCount(0);
});

test("Load diff adds the thread of that file to N and takes it off the not-loaded count; a resolved thread reopened counts again", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=2&lazyopen&panelall&rdelay=40`);
  await setModel(context, page, { NOT_LOADED_VARIANT: "count" });
  await expect(rall(page)).toHaveText("Resolve all (2)");
  await rall(page).click();
  await expect(items(page)).toHaveText(["1 because its file is not loaded"]);
  await pbtn(page, "cancel").click();
  await page.locator("[data-load]").click();
  await expect(rall(page)).toHaveText("Resolve all (3)");
  await rall(page).click();
  await expect(rpanel(page).locator(".ghrra-title")).toHaveText("Resolve 3 conversations?");
  await expect(rpanel(page).locator('[data-part="header"]')).toBeHidden();
  await expect(items(page)).toHaveCount(0);
  await pbtn(page, "confirm").click();
  await expect(summary(page)).toHaveText("3 resolved, 0 failed, 0 excluded", { timeout: 15_000 });
  expect(await resolveClicks(page)).toEqual({ t1: 1, t2: 1, tL: 1 });
  // GitHub's own Unresolve reopens one: it counts again.
  await pbtn(page, "close").click();
  await page.locator('[data-marker-id="t1"] button[data-native]').click();
  await expect(rall(page)).toHaveText("Resolve all (1)");
  await expect(rall(page)).not.toHaveAttribute("aria-disabled", "true");
});

test("disabled, never hidden: no open thread, the reader cannot resolve, a merged pull request; N = 0 on open opens nothing", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  const NONE = "No open conversations are loaded.";
  const CANNOT = "You can't resolve conversations on this pull request.";
  await page.goto(`${FILES}?none`);
  await expect(rall(page)).toHaveText("Resolve all (0)");
  await expect(rall(page)).toHaveAttribute("aria-disabled", "true");
  await expect(rall(page)).toHaveAttribute("aria-describedby", "ghrra-desc");
  await expect(page.locator("#ghrra-desc")).toHaveText(NONE);
  await rall(page).focus();
  await expect(rall(page)).toBeFocused(); // still focusable
  await rall(page).click({ force: true });
  await page.waitForTimeout(300);
  await expect(rpanel(page)).toHaveCount(0);
  expect(await resolveClicks(page)).toEqual({});
  // The tooltip shows the reason on focus (the same dark tooltip as the sibling's).
  await expect(page.locator('[data-ghrra="tip"]')).toBeVisible();
  await expect(page.locator('[data-ghrra="tip"]')).toHaveText(NONE);

  await page.goto(`${FILES}?cantresolve`);
  await expect(rall(page)).toHaveText("Resolve all (0)");
  await expect(page.locator("#ghrra-desc")).toHaveText(CANNOT);
  await rall(page).click({ force: true });
  await expect(rpanel(page)).toHaveCount(0);

  // A merged pull request whose native buttons are absent: the second reason, nothing attempted.
  await page.goto(`${FILES}?prstate=merged&cantresolve&open=2`);
  await expect(page.locator("#ghrra-desc")).toHaveText(CANNOT);
  expect(await resolveClicks(page)).toEqual({});

  // A merged or closed pull request whose native buttons are present: a run works.
  await page.goto(`${FILES}?prstate=closed&open=2&rdelay=40`);
  await expect(rall(page)).toHaveText("Resolve all (2)");
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await expect(summary(page)).toHaveText("2 resolved, 0 failed, 0 excluded", { timeout: 15_000 });

});

// The first click is never lost: threads that arrive a moment before the click leave the button marked disabled
// ("Resolve all (0)") until the next scan; the click recounts instead of trusting that last rendering.
test("a click right after the threads arrive, before the next scan, opens the confirmation", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?none`);
  await expect(rall(page)).toHaveText("Resolve all (0)");
  await expect(rall(page)).toHaveAttribute("aria-disabled", "true");
  // One task: the page gets two open threads and the button is clicked before the observer's rescan can run.
  await page.evaluate(() => {
    const tmp = document.createElement("div");
    tmp.innerHTML = window.__buildMain({ open: 2 });
    document.querySelector(".diffs").innerHTML = tmp.querySelector(".diffs").innerHTML;
    document.querySelector('[data-ghrra="btn"]').click();
  });
  await expect(rpanel(page)).toBeVisible();
  await expect(rpanel(page).locator(".ghrra-title")).toHaveText("Resolve 2 conversations?");
  await expect(rall(page)).toHaveText("Resolve all (2)");
  await expect(rall(page)).not.toHaveAttribute("aria-disabled", "true");
  await pbtn(page, "confirm").click();
  await expect(summary(page)).toHaveText("2 resolved, 0 failed, 0 excluded", { timeout: 15_000 });
});

// The tooltip never sits under or beside a panel: it follows the panel's state at every open and close.
test("the tooltip is hidden while a panel is open, with the keyboard or the pointer, and back when it closes on a still-hovered button", async ({ context, page }) => {
  await setup(context);
  await page.setViewportSize({ width: 800, height: 900 }); // icon-only: the tooltip carries the label
  const tip = page.locator('[data-ghrra="tip"]');
  await page.goto(`${FILES}?open=2&rdelay=40`);
  await expect(rall(page)).toHaveAttribute("data-compact", "true");
  for (let i = 0; i < 20 && !(await rall(page).evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(rall(page)).toBeFocused();
  await expect(tip).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(rpanel(page)).toBeVisible();
  await expect(tip).toBeHidden();
  await pbtn(page, "confirm").focus();
  await page.keyboard.press("Enter");
  await expect(summary(page)).toHaveText("2 resolved, 0 failed, 0 excluded", { timeout: 15_000 });
  await expect(rpanel(page)).toBeVisible();
  await expect(tip).toBeHidden();
  // Pointer: closing the panel with the pointer still over the button shows the tooltip again.
  await page.goto(`${FILES}?open=2&rdelay=40`);
  await rall(page).hover();
  await expect(tip).toBeVisible();
  await rall(page).click();
  await expect(rpanel(page)).toBeVisible();
  await expect(tip).toBeHidden();
  await pbtn(page, "cancel").click();
  await rall(page).hover();
  await expect(rpanel(page)).toHaveCount(0);
  await expect(tip).toBeVisible();
});

test("N = 0 when the confirmation would open: no panel, the button is disabled with its reason, announced, focus stays", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  const NONE = "No open conversations are loaded.";
  const CANNOT = "You can't resolve conversations on this pull request.";
  // Everything was resolved elsewhere between the last scan and the click: no "Resolve 0 conversations?".
  await page.goto(`${FILES}?open=2`);
  await expect(rall(page)).toHaveText("Resolve all (2)");
  await page.evaluate(() => {
    window.__resolveElsewhere("all");
    document.querySelector('[data-ghrra="btn"]').click(); // before the observer rescans
  });
  await expect(rpanel(page)).toHaveCount(0);
  await expect(rall(page)).toHaveText("Resolve all (0)");
  await expect(rall(page)).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("#ghrra-desc")).toHaveText(NONE);
  await expect(rstatus(page)).toHaveText(NONE);
  await expect(rall(page)).toBeFocused();
  expect(await resolveClicks(page)).toEqual({});

  // The confirmation is open, with the focus in it, when the last thread is resolved elsewhere: it closes and the focus goes to the button.
  await page.goto(`${FILES}?open=2`);
  await expect(rall(page)).toHaveText("Resolve all (2)");
  await rall(page).click();
  await expect(pbtn(page, "cancel")).toBeFocused();
  await page.evaluate(() => window.__resolveElsewhere("all"));
  await expect(rpanel(page)).toHaveCount(0);
  await expect(rall(page)).toBeFocused();
  await expect(rstatus(page)).toHaveText(NONE);

  // The same with threads left that the reader cannot resolve: the second reason.
  await page.goto(`${FILES}?open=3&cantresolve=t1,t2`);
  await expect(rall(page)).toHaveText("Resolve all (1)");
  await page.evaluate(() => {
    window.__resolveElsewhere(["t3"]);
    document.querySelector('[data-ghrra="btn"]').click();
  });
  await expect(rpanel(page)).toHaveCount(0);
  await expect(rstatus(page)).toHaveText(CANNOT);
  await expect(page.locator("#ghrra-desc")).toHaveText(CANNOT);
  expect(await resolveClicks(page)).toEqual({});
});

test("threads the reader cannot resolve are excluded and listed; a thread with no collapse toggle is classified by its native button", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  // t2 has no collapse toggle (still resolvable); t3 has no native button.
  await page.goto(`${FILES}?open=3&notoggle=t2&cantresolve=t3&rdelay=40`);
  await expect(rall(page)).toHaveText("Resolve all (2)");
  await rall(page).click();
  await expect(rpanel(page).locator('[data-part="header"]')).toHaveText("1 thread is excluded and will stay open:");
  await expect(items(page)).toHaveText(["1 because you can't resolve it"]);
  await pbtn(page, "confirm").click();
  await expect(summary(page)).toHaveText("2 resolved, 0 failed, 1 excluded", { timeout: 15_000 });
  await expect(items(page)).toHaveText(["src/app.js:10 — excluded, you can't resolve it"]);
  expect(await resolveClicks(page)).toEqual({ t1: 1, t2: 1 });
  // Collapse all resolved keeps its own behaviour: it presses toggles only, so the toggle-less thread is never touched.
  expect(await page.evaluate(() => window.__clicks)).toEqual({});

  // A toggle-less thread without the native button is excluded, never silently ignored.
  await page.goto(`${FILES}?open=3&notoggle=t2&cantresolve=t2`);
  await expect(rall(page)).toHaveText("Resolve all (2)");
  await rall(page).click();
  await expect(items(page)).toHaveText(["1 because you can't resolve it"]);
  await expect(rpanel(page).locator(".ghrra-title")).toHaveText("Resolve 2 conversations?");
});

test("the native button is GitHub's real one: visible text \"Resolve comment\" with a per-comment aria-label; a button named only by an aria-label is not one", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=2&rdelay=40`);
  await expect(rall(page)).toHaveText("Resolve all (2)");
  const real = page.locator('[data-marker-id="t1"] button[data-native]');
  await expect(real).toHaveText("Resolve comment");
  await expect(real).toHaveAttribute("aria-label", /^Resolve .+'s comment, .+/);
  // The aria-label names the comment, so it must not decide: a button whose visible text is something else is no resolve button.
  await page.evaluate(() => {
    const b = document.querySelector('[data-marker-id="t2"] button[data-native]');
    b.textContent = "Reply";
    b.setAttribute("aria-label", "Resolve conversation");
  });
  await expect(rall(page)).toHaveText("Resolve all (1)");
  // Back to the real text: counted again.
  await page.evaluate(() => {
    document.querySelector('[data-marker-id="t2"] button[data-native]').textContent = "Resolve comment";
  });
  await expect(rall(page)).toHaveText("Resolve all (2)");
});

test("failures are listed with their reason, three in a row stop the run, a success resets the streak, a thread resolved meanwhile is skipped", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=3&rfail=t1&rerror=t2&rgone=t3`);
  await setModel(context, page, { TIMEOUT_MS: 2500 });
  await expect(rall(page)).toHaveText("Resolve all (3)");
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await expect(summary(page)).toHaveText("0 resolved, 3 failed, 0 excluded", { timeout: 20_000 });
  await expect(items(page)).toHaveText([
    "src/app.js:4 — failed: still open after the click",
    "src/app.js:7 — failed: Something went wrong. Could not resolve the conversation.",
    "src/app.js:10 — failed: native button not found",
  ]);
  // The counts never claim more than the page shows: nothing resolved, N still 3.
  await expect(rall(page)).toHaveText("Resolve all (2)"); // t3's button is gone: no native button, no longer counted

  // Three failures in a row: the rest is not attempted and never pressed.
  await page.goto(`${FILES}?open=5&rfail=t1,t2,t3&rdelay=40`);
  await setModel(context, page, { TIMEOUT_MS: 600 });
  await expect(rall(page)).toHaveText("Resolve all (5)");
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await expect(summary(page)).toHaveText("0 resolved, 3 failed, 0 excluded, 2 not attempted", { timeout: 20_000 });
  await expect(items(page)).toHaveText([
    "src/app.js:4 — failed: still open after the click",
    "src/app.js:7 — failed: still open after the click",
    "src/app.js:10 — failed: still open after the click",
    "src/app.js:13 — not attempted, stopped after repeated failures",
    "src/app.js:16 — not attempted, stopped after repeated failures",
  ]);
  expect(await resolveClicks(page)).toEqual({ t1: 1, t2: 1, t3: 1 });

  // A success in between resets the streak: two failures that are not consecutive never stop the run.
  await page.goto(`${FILES}?open=4&rfail=t1,t3&rdelay=40`);
  await setModel(context, page, { TIMEOUT_MS: 600 });
  await expect(rall(page)).toHaveText("Resolve all (4)");
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await expect(summary(page)).toHaveText("2 resolved, 2 failed, 0 excluded", { timeout: 20_000 });
  expect(await resolveClicks(page)).toEqual({ t1: 1, t2: 1, t3: 1, t4: 1 });

  // A slow answer is not a failure: GitHub relabels the button while the request is in flight, for longer than a second.
  await page.goto(`${FILES}?open=2&rdelay=1600&rpending`);
  await setModel(context, page, { TIMEOUT_MS: 5000 });
  await expect(rall(page)).toHaveText("Resolve all (2)");
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await expect(summary(page)).toHaveText("2 resolved, 0 failed, 0 excluded", { timeout: 20_000 });
  expect(await resolveClicks(page)).toEqual({ t1: 1, t2: 1 });

  // Resolved by someone else before its turn: skipped, counted nowhere, listed nowhere, never pressed.
  await page.goto(`${FILES}?open=3&rdelay=400`);
  await expect(rall(page)).toHaveText("Resolve all (3)");
  await rall(page).click();
  await pbtn(page, "confirm").click();
  await page.evaluate(() => window.__resolveElsewhere(["t3"]));
  await expect(summary(page)).toHaveText("2 resolved, 0 failed, 0 excluded", { timeout: 20_000 });
  await expect(items(page)).toHaveCount(0);
  expect(await resolveClicks(page)).toEqual({ t1: 1, t2: 1 });
});

test("the default wait is 10 seconds per thread: a thread still open after that is failed", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=1&rfail`);
  await expect(rall(page)).toHaveText("Resolve all (1)");
  await rall(page).click();
  await expect(rpanel(page).locator(".ghrra-title")).toHaveText("Resolve 1 conversation?");
  await expect(rpanel(page)).toContainText("1 loaded thread will be marked resolved");
  await pbtn(page, "confirm").click();
  const t0 = Date.now();
  await expect(summary(page)).toHaveText("0 resolved, 1 failed, 0 excluded", { timeout: 20_000 });
  const waited = Date.now() - t0;
  expect(waited).toBeGreaterThanOrEqual(9_500);
  expect(waited).toBeLessThan(15_000);
  await expect(items(page)).toHaveText(["src/app.js:4 — failed: still open after the click"]);
});

test("keyboard: Enter or Space opens the confirmation with the focus inside, Escape returns it, Close is next in Tab order", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=3&rdelay=40`);
  await expect(rall(page)).toHaveText("Resolve all (3)");
  await rall(page).focus();
  await page.keyboard.press("Enter");
  await expect(rpanel(page)).toBeVisible();
  await expect(pbtn(page, "cancel")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(rpanel(page)).toHaveCount(0);
  await expect(rall(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(pbtn(page, "cancel")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(pbtn(page, "confirm")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(summary(page)).toHaveText("3 resolved, 0 failed, 0 excluded", { timeout: 15_000 });
  // The focus stayed on the button, the summary was announced, and the result is next in Tab order.
  await expect(rall(page)).toBeFocused();
  await expect(rstatus(page)).toHaveText("3 resolved, 0 failed, 0 excluded");
  await page.keyboard.press("Tab");
  await expect(pbtn(page, "close")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rpanel(page)).toHaveCount(0);
  await expect(rall(page)).toBeFocused();
});

test("where it goes: current and legacy naming, without a counter, without Collapse, no anchor, French UI, switch off", async ({ context, page }) => {
  await setup(context);
  await wide(page);
  await page.goto(`${FILES}?open=2&naming=legacy`);
  await expect(rall(page)).toHaveText("Resolve all (2)");
  expect(await page.evaluate(() => document.querySelector('[data-ghrra="wrap"]').nextElementSibling.className)).toContain("FileControls-module__fileControls");

  // No counter: the designed fallback, right before "Submit review".
  await page.goto(`${FILES}?open=2&nocounter`);
  await expect(rall(page)).toHaveText("Resolve all (2)");
  expect(await page.evaluate(() => document.querySelector('[data-ghrra="wrap"]').nextElementSibling.textContent.trim())).toBe("Submit review");

  // No resolved thread loaded: no Collapse, Resolve all is still there (the main case: every thread open).
  await page.goto(`${FILES}?open=2&noresolved`);
  await expect(rall(page)).toHaveText("Resolve all (2)");
  await expect(ctl(page)).toHaveCount(0);

  // No anchor, or an interface in another language: no control and no error.
  for (const q of ["open=2&noanchor", "open=2&lang=fr"]) {
    await page.goto(`${FILES}?${q}`);
    await page.waitForTimeout(700);
    await expect(rwrap(page)).toHaveCount(0);
  }

  // The primary anchor is used on current markup: the control sits next to the counter box, never elsewhere.
  await page.goto(`${FILES}?open=2`);
  await expect(rall(page)).toHaveText("Resolve all (2)");
  expect(await page.evaluate(() => document.querySelector('[data-ghrra="wrap"]').parentElement.className)).toContain("stickyHeader");

  // The Resolved conversations switch removes it with Collapse, and brings both back.
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() => chrome.storage.local.set({ ghrcEnabled: false }));
  await expect(rwrap(page)).toHaveCount(0);
  await expect(ctl(page)).toHaveCount(0);
  await worker.evaluate(() => chrome.storage.local.set({ ghrcEnabled: true }));
  await expect(rwrap(page)).toHaveCount(1);
  await expect(ctl(page)).toHaveCount(1);
});
