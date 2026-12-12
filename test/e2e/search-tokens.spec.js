// E2E: Issue search tokens, the main path on repo-issues-search.html: read (1), default view (2), edit (3), add (4),
// remove (5), reset (6), plain text (7), text wins (8), values (9), native controls (10).
import { test, expect } from "./support/extension.js";
import { open, q, ISSUES, COMPOSED, FULL, layer, tokens, tok, input, editor, choose, pressed, qOf, historyLength, fieldText, names } from "./support/search-tokens.js";

const SAVE = { saveview: true };

test("1: tokens in text order, the group outlined, plain text in place, no row under the field, query unchanged", async ({ context, page }) => {
  await open(context, page, q(FULL));
  await expect(layer(page)).toBeVisible();
  expect(await names(page)).toEqual(["Type is issue", "State is open", "Label is bug", "Label is enhancement", "Label is not stale", "Assignee is none", "Sort updated-desc"]);
  // the OR group is one outlined group with its parentheses and OR
  const group = layer(page).locator(".ghst-group");
  await expect(group).toHaveCount(1);
  await expect(group).toHaveAttribute("aria-label", "Any of");
  await expect(group).toContainText("(");
  await expect(group.locator(".ghst-or")).toHaveText("OR");
  await expect(group.locator(".ghst-token")).toHaveCount(2);
  // plain text in its place, after the sort token
  await expect(layer(page).locator(".ghst-text")).toHaveText("reactions:>5 flaky");
  // each token reads "Field Operator Value"
  await expect(tokens(page).nth(4)).toContainText("Labelis notstale");
  // no row or block appears under the field but the Reset row (the address carries a query): nothing else follows the search row
  const after = await page.evaluate(() => { const r = document.querySelector('[role="search"]').parentElement.nextElementSibling; return [r.className, r.nextElementSibling]; });
  expect(after).toEqual(["ghst-reset-row", null]);
  // the query text is unchanged
  expect((await fieldText(page)).trim()).toBe(FULL);
  expect(qOf(page)).toBe(FULL);
});

test("2: /issues shows Type is issue, State is open and + Add condition; Reset only for a non-empty q", async ({ context, page }) => {
  await open(context, page, ISSUES);
  await expect(layer(page)).toBeVisible();
  expect(await names(page)).toEqual(["Type is issue", "State is open"]);
  await expect(layer(page).getByRole("button", { name: "+ Add condition" })).toBeVisible();
  await expect(page.locator(".ghst-reset")).toHaveCount(0);
  // an empty q= lands on the same default
  await page.evaluate(() => window.__go("/acme/web/issues?q="));
  await expect.poll(() => page.evaluate(() => location.search)).toBe("?q=");
  await expect.poll(() => names(page)).toEqual(["Type is issue", "State is open"]);
  await expect(page.locator(".ghst-reset")).toHaveCount(0);
  await page.evaluate(() => window.__go("/acme/web/issues?q=is%3Aissue"));
  await expect(page.locator(".ghst-reset")).toHaveCount(1);
  await expect.poll(() => names(page)).toEqual(["Type is issue"]);
});

test("5: × removes only its fragment, one navigation, announced; a group of one loses its parentheses", async ({ context, page }) => {
  await open(context, page, q(FULL));
  await expect(layer(page)).toBeVisible();
  const before = await historyLength(page);
  await page.getByRole("button", { name: "Remove Label is not stale" }).click();
  await expect.poll(() => qOf(page)).toBe(FULL.replace(" -label:stale", ""));
  expect(await historyLength(page)).toBe(before + 1);
  await expect(page.locator(".ghst-live")).toHaveText("Removed Label is not stale");
  await expect(tokens(page).filter({ hasText: "not" })).toHaveCount(0);
  // removing a member of the group keeps the other member and drops the parentheses
  await page.getByRole("button", { name: "Remove Label is bug" }).click();
  await expect.poll(() => qOf(page)).toBe("is:issue state:open label:enhancement no:assignee sort:updated-desc reactions:>5 flaky");
  await expect(layer(page).locator(".ghst-group")).toHaveCount(0);
  // the plain text stayed byte for byte
  expect((await fieldText(page)).trim().endsWith("reactions:>5 flaky")).toBe(true);
});

test("3: the editor opens on click and Enter, nothing changes until complete, then only that fragment is replaced", async ({ context, page }) => {
  await open(context, page, q(FULL), { variant: SAVE });
  const token = tok(page, "Label is not stale");
  await token.click();
  await expect(editor(page)).toBeVisible();
  await expect(pressed(page, "Field")).toHaveText("Label");
  await expect(pressed(page, "Operator")).toHaveText("is not");
  // typing a value applies nothing per keystroke, nor on a press outside
  const before = await historyLength(page);
  await editor(page).getByRole("combobox", { name: "Value" }).fill("needs-triage");
  expect(qOf(page)).toBe(FULL);
  await page.locator("h1").click();
  await expect(editor(page)).toHaveCount(0);
  expect(qOf(page)).toBe(FULL);
  expect(await historyLength(page)).toBe(before);
  // Enter on a focused token opens it again; Enter on a typed value applies it
  await token.focus();
  await page.keyboard.press("Enter");
  await expect(editor(page)).toBeVisible();
  await editor(page).getByRole("combobox", { name: "Value" }).fill("needs-triage");
  await page.keyboard.press("Enter");
  await expect.poll(() => qOf(page)).toBe(FULL.replace("-label:stale", "-label:needs-triage"));
  await expect(page.locator(".ghst-live")).toHaveText("Applied Label is not needs-triage");
  expect(await historyLength(page)).toBe(before + 1);
});

test("3: a lone operator change applies at once (is → is not, any → none); a Field change clears and applies nothing", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug author:mira"));
  await tok(page, "Label is bug").click();
  await choose(page, "Operator", "is not");
  await expect.poll(() => qOf(page)).toBe("is:issue -label:bug author:mira");
  await tok(page, "Label is not bug").click();
  await choose(page, "Operator", "none");
  await expect.poll(() => qOf(page)).toBe("is:issue no:label author:mira");
  // none → is waits for a value
  await tok(page, "Label is none").click();
  await choose(page, "Operator", "is");
  await page.waitForTimeout(300);
  expect(qOf(page)).toBe("is:issue no:label author:mira");
  await expect(editor(page)).toBeVisible();
  // a Field change clears operator and value and applies nothing
  await choose(page, "Field", "Assignee");
  await expect(pressed(page, "Operator")).toHaveCount(0);
  expect(qOf(page)).toBe("is:issue no:label author:mira");
});

test("4: + Add condition offers exactly the seven fields, appends with one space, and cancel leaves q", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug "));
  await layer(page).getByRole("button", { name: "+ Add condition" }).click();
  await expect(editor(page)).toBeVisible();
  const opts = await editor(page).getByRole("group", { name: "Field" }).getByRole("button").allInnerTexts();
  expect(opts).toEqual(["Type", "State", "Label", "Author", "Assignee", "Milestone", "Sort"]);
  await page.keyboard.press("Escape");
  await expect(editor(page)).toHaveCount(0);
  expect(qOf(page)).toBe("is:issue label:bug ");
  await layer(page).getByRole("button", { name: "+ Add condition" }).click();
  await choose(page, "Field", "Author");
  await choose(page, "Operator", "is not");
  await editor(page).getByRole("combobox", { name: "Value" }).fill("mira");
  await page.keyboard.press("Enter");
  await expect.poll(() => qOf(page)).toBe("is:issue label:bug -author:mira");
  await expect(page.locator(".ghst-live")).toHaveText("Added Author is not mira");
});

test("6: Reset opens the list with no q, right-aligned under the field", async ({ context, page }) => {
  await open(context, page, q(COMPOSED));
  const reset = page.getByRole("link", { name: "Reset to default view" });
  await expect(reset).toBeVisible();
  await reset.click();
  await expect.poll(() => page.evaluate(() => location.search)).toBe("");
  await expect(page.locator(".ghst-reset")).toHaveCount(0);
  await expect.poll(() => names(page)).toEqual(["Type is issue", "State is open"]);
});

test("7: plain parts are dotted text with no editor or ×, unchanged by edits, and a click puts the caret there", async ({ context, page }) => {
  await open(context, page, q("is:issue reactions:>5 flaky label:bug"));
  const text = layer(page).locator(".ghst-text");
  await expect(text).toHaveText("reactions:>5 flaky");
  await expect(text.locator("button")).toHaveCount(0);
  expect(await text.evaluate((e) => getComputedStyle(e).textDecorationStyle)).toBe("dotted");
  // an edit keeps the plain text byte for byte
  await page.getByRole("button", { name: "Remove Label is bug" }).click();
  await expect.poll(() => qOf(page)).toBe("is:issue reactions:>5 flaky");
  // the last token was removed: focus went to the text (typing mode); leave it, then click the plain text
  await expect(input(page)).toBeFocused();
  await page.locator("h1").click();
  // a click on the plain text puts the caret in the native field, in typing mode
  await expect(text).toBeVisible();
  const box = await text.boundingBox();
  await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
  await expect(input(page)).toBeFocused();
  await expect(layer(page)).toBeHidden();
  const caret = await input(page).evaluate((i) => i.selectionStart);
  expect(caret).toBeGreaterThan("is:issue ".length + 10);
});

test("8: a change made by GitHub, Back and Forward re-derive the tokens; typing that was not submitted is kept", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug"));
  expect(await names(page)).toEqual(["Type is issue", "Label is bug"]);
  await page.evaluate(() => window.__setField("is:issue state:closed "));
  await expect.poll(() => names(page)).toEqual(["Type is issue", "State is closed"]);
  // a real navigation and Back / Forward
  await page.getByRole("button", { name: "Remove Type is issue" }).click();
  // an edit starts from the field's current text (here changed by GitHub), not from the address
  await expect.poll(() => qOf(page)).toBe("state:closed");
  await expect.poll(() => names(page)).toEqual(["State is closed"]);
  await page.goBack();
  await expect.poll(() => names(page)).toEqual(["Type is issue", "Label is bug"]);
  await page.goForward();
  await expect.poll(() => names(page)).toEqual(["State is closed"]);
  // typed and not submitted: kept; the tokens follow it on blur, the list does not change; an edit starts from it
  await input(page).focus();
  await expect(layer(page)).toBeHidden();
  await page.keyboard.press("End");
  await page.keyboard.type("label:bug ");
  await page.locator("h1").click();
  await expect.poll(() => names(page)).toEqual(["State is closed", "Label is bug"]);
  expect(qOf(page)).toBe("state:closed");
  await page.getByRole("button", { name: "Remove State is closed" }).click();
  await expect.poll(() => qOf(page)).toBe("label:bug");
});

test("9: suggestions come from the labels and logins on the page and the query; any typed value is accepted, a value with spaces is quoted", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug"));
  await layer(page).getByRole("button", { name: "+ Add condition" }).click();
  await choose(page, "Field", "Label");
  await choose(page, "Operator", "is");
  const opts = await editor(page).getByRole("option").allInnerTexts();
  expect(opts).toEqual(expect.arrayContaining(["bug", "docs", "good first issue", "enhancement", "stale"]));
  expect(opts).not.toContain("mira");
  await editor(page).getByRole("combobox", { name: "Value" }).fill("needs triage");
  await page.keyboard.press("Enter");
  await expect.poll(() => qOf(page)).toBe('is:issue label:bug label:"needs triage"');
  await expect(tok(page, "Label is needs triage")).toBeVisible();
});

test("9b: the Label list holds only the label pills of the rows, with and without a label in the query, never tabs, pagination or New issue", async ({ context, page }) => {
  const PILLS = ["bug", "docs", "enhancement", "good first issue", "stale", "ui"];
  for (const query of ["is:issue state:open", "is:issue state:open label:bug", "is:issue state:open label:wontfix"]) {
    await open(context, page, q(query));
    // the state tabs, pagination and New issue links carry the current q= in their href, label: included
    if (query.includes("label:")) expect(await page.locator('a[href*="label%3A"]').count()).toBeGreaterThan(0);
    await layer(page).getByRole("button", { name: "+ Add condition" }).click();
    await choose(page, "Field", "Label");
    await choose(page, "Operator", "is");
    const opts = await editor(page).getByRole("option").allInnerTexts();
    expect([...opts].sort()).toEqual([...new Set([...PILLS, ...(query.includes("wontfix") ? ["wontfix"] : [])])].sort());
    for (const junk of ["Open", "Closed", "Previous", "2", "New issue"]) expect(opts.some((o) => o.startsWith(junk))).toBe(false);
  }
});

test("9c: Milestone has no source on the page, so it suggests only the values already in the query", async ({ context, page }) => {
  await open(context, page, q("is:issue milestone:v2"));
  await layer(page).getByRole("button", { name: "+ Add condition" }).click();
  await choose(page, "Field", "Milestone");
  await choose(page, "Operator", "is");
  expect(await editor(page).getByRole("option").allInnerTexts()).toEqual(["v2"]);
});

test("10: the native input stays in place with its role and name; ⊗, search and the suggestions keep working", async ({ context, page }) => {
  await open(context, page, q("is:issue label:bug"));
  await expect(layer(page)).toBeVisible();
  const same = await page.evaluate(() => { const i = document.querySelector("#issues-index-filter-input"); window.__input = i; return !!i; });
  expect(same).toBe(true);
  await expect(input(page)).toHaveCount(1);
  // typing mode: the native field as today, suggestions open
  await layer(page).locator(".ghst-text, .ghst-add").first().click({ trial: true }).catch(() => {});
  await input(page).focus();
  await expect(layer(page)).toBeHidden();
  await page.keyboard.type("author:");
  await expect(input(page)).toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => document.querySelector("#issues-index-filter-input") === window.__input)).toBe(true);
  // the native clear button empties the field, the search button submits it
  await page.locator(".clearButton__zWB3bC").click();
  await expect(input(page)).toHaveValue("");
  await input(page).fill("is:issue state:closed ");
  await page.locator(".searchbtn").click();
  await expect.poll(() => qOf(page)).toBe("is:issue state:closed");
});

test("15: no request to api.github.com while on, and only ghstEnabled in storage", async ({ context, page }) => {
  const { apiCalls } = await open(context, page, q(COMPOSED));
  await expect(layer(page)).toBeVisible();
  await page.getByRole("button", { name: "Remove Sort updated-desc" }).click();
  await expect.poll(() => qOf(page)).not.toContain("sort:");
  expect(apiCalls).toEqual([]);
  const worker = context.serviceWorkers()[0];
  const all = await worker.evaluate(() => chrome.storage.local.get(null));
  expect(Object.keys(all).filter((k) => k.startsWith("ghst"))).toEqual(["ghstEnabled"]);
  expect(JSON.stringify(all)).not.toContain("label:");
});
