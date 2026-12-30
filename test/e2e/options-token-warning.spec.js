// E2E: the missing-permission warning above the token list, driven by the
// stored outcome of the last Test and the features that are on.
import { test, expect, seedStorage } from "./support/extension.js";
import { openOptions, openTokens } from "./support/options.js";
import { mockApi, allGood, CLASSIC } from "./support/tokens.js";

const OFF = { ghdgEnabled: false, ghsmEnabled: false, ghmiEnabled: false, ghhpEnabled: false, ghigEnabled: false, ghprtEnabled: false, ghlpsEnabled: false, ghqjEnabled: false, ghntModules: { reasonTags: false } };
const base = { githubTokens: [{ id: "d", name: "Work – acme-demo", owner: "", token: CLASSIC }], defaultTokenId: "d" };
const codes = (over) => ({ at: Date.now(), codes: { identity: "available", contents: "available", pulls: "available", issues: "available", projects: "available", actions: "unchecked", ...over } });
const warning = (page) => page.locator("#token-warning");

async function start(context, page, { features = OFF, session = {} } = {}) {
  await seedStorage(context, { ...base, ...features });
  const worker = await openTokens(context, page);
  await worker.evaluate((s) => chrome.storage.session.set({ ghrTokenTests: s }), session);
  await page.reload();
  await page.locator("#tokens[data-loaded]").waitFor({ state: "attached" });
  return worker;
}

test("appears from stored codes: names the feature and the token, details with the installed version, three buttons", async ({ context, page }) => {
  await start(context, page, { features: { ...OFF, ghlpsEnabled: true }, session: { d: codes({ pulls: "denied" }) } });
  await expect(warning(page)).toBeVisible();
  await expect(page.locator("#warning-title")).toHaveText("Linked PR status needs Pull requests: Read-only");
  await expect(page.locator("#warning-body")).toHaveText("Your token “Work – acme-demo” doesn't have it, so it can't read Pull requests. Everything else keeps working.");
  await page.locator(".warning-details summary").click();
  const row = page.locator("#warning-details .warning-perm");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Pull requests");
  await expect(row.locator(".wp-tag")).toHaveText("Read-only");
  const [rb, tb, nb] = await Promise.all([row.boundingBox(), row.locator(".wp-tag").boundingBox(), row.locator("strong").boundingBox()]);
  expect(rb.x + rb.width - (tb.x + tb.width), `tag at the row's right edge: ${JSON.stringify({ rb, tb })}`).toBeLessThan(16);
  expect(tb.x, `tag right of the name: ${JSON.stringify({ tb, nb })}`).toBeGreaterThan(nb.x + nb.width);
  expect(await row.evaluate((e) => getComputedStyle(e).borderTopWidth)).toBe("1px");
  await expect(row).toContainText("Linked PR status: to show the status of linked pull requests.");
  await expect(page.locator("#warning-details")).toContainText("GH Reloaded never writes to GitHub.");
  await expect(warning(page).getByRole("button", { name: "Fix it in step 1" })).toBeVisible();
  await expect(warning(page).getByRole("button", { name: "Test again" })).toBeVisible();
  await expect(warning(page).getByRole("button", { name: "Later" })).toBeVisible();
  await expect(page.locator(".token-item").first().locator(".state-pill")).toHaveText("Missing permissions");
});

test("turning a feature on shows it without a reload; turning it off removes it", async ({ context, page }) => {
  await start(context, page, { session: { d: codes({ pulls: "denied" }) } });
  await expect(warning(page)).toBeHidden();
  await page.evaluate(() => chrome.storage.local.set({ ghprtEnabled: true }));
  await expect(warning(page)).toBeVisible();
  await expect(page.locator("#warning-title")).toContainText("PR triage needs Pull requests: Read-only");
  await page.evaluate(() => chrome.storage.local.set({ ghprtEnabled: false }));
  await expect(warning(page)).toBeHidden();
});

test("a type nobody tested yet reads 'may need', and disappears once it is proven available", async ({ context, page }) => {
  // Pull requests is proven available and Issues was never tested: the row is Works, and the banner may need Issues.
  const worker = await start(context, page, { features: { ...OFF, ghlpsEnabled: true }, session: { d: { at: Date.now(), codes: { identity: "available", contents: "available", pulls: "available" } } } });
  // "May need": nothing is proven missing, so no Fix it in step 1, no Missing line, no verified summary.
  await expect(page.locator("#warning-title")).toHaveText("Linked PR status may need Issues: Read-only");
  await expect(page.locator("#warning-body")).toHaveText("Your token “Work – acme-demo” was last tested before this was checked, so we can't tell yet. Press Test again to find out.");
  await expect(warning(page).getByRole("button", { name: "Fix it in step 1" })).toBeHidden();
  await expect(warning(page).getByRole("button", { name: "Test again" })).toBeVisible();
  await expect(page.locator('.perm-line[data-status="missing"]')).toHaveCount(0);
  await expect(page.locator("#token-guide-host")).not.toContainText("Your token works");
  await expect(page.locator("#token-guide-host")).not.toContainText("of 5 OK");
  await expect(page.locator("#step-3-title")).toHaveText("Check again");
  await expect(page.locator('.perm-line[data-type="pulls"] .perm-status')).toHaveText("Available");
  await expect(page.locator('.perm-line[data-type="issues"] .perm-status')).toHaveText("Not checked");
  await worker.evaluate((c) => chrome.storage.session.set({ ghrTokenTests: { d: c } }), codes({}));
  await page.reload();
  await page.locator("#tokens[data-loaded]").waitFor({ state: "attached" });
  await expect(warning(page)).toBeHidden();
});

test("Fix it in step 1 brings step 1 into view; Later hides the banner for this page; Test again re-tests and clears it", async ({ context, page }) => {
  let broken = true;
  await mockApi(context, (c) => (broken && c.url.includes("/pulls?") ? { status: 403, body: { message: "Resource not accessible by personal access token" } } : allGood(c)));
  await start(context, page, { features: { ...OFF, ghlpsEnabled: true }, session: { d: codes({ pulls: "denied" }) } });
  // The steps are open and step 1 marks Pull requests Missing; the button moves focus there.
  await expect(page.locator("#token-guide-host .steps")).toHaveAttribute("data-state", "missing");
  await expect(page.locator('.perm-line[data-type="pulls"] .perm-status')).toHaveText("Missing");
  await warning(page).getByRole("button", { name: "Fix it in step 1" }).click();
  await expect(page.locator("#step-1-title")).toBeFocused();
  await expect(page.locator("#step-3-title")).toHaveText("Check again");
  broken = false;
  await warning(page).getByRole("button", { name: "Test again" }).click();
  await expect(warning(page)).toBeHidden();
  await expect(page.locator(".token-item").first().locator(".state-pill")).toHaveText("Works");
  broken = true;
  await page.locator('.token-item [data-act="test"]').first().click();
  await expect(warning(page)).toBeVisible();
  await warning(page).getByRole("button", { name: "Later" }).click();
  await expect(warning(page)).toBeHidden();
});

test("an untested token raises no warning", async ({ context, page }) => {
  await start(context, page, { features: { ...OFF, ghlpsEnabled: true }, session: {} });
  await expect(warning(page)).toBeHidden();
});

test("quick jump: the warning names it when Issues or Pull requests are denied; nothing changes while it is off", async ({ context, page }) => {
  await start(context, page, { features: { ...OFF, ghqjEnabled: true }, session: { d: codes({ issues: "denied" }) } });
  await expect(warning(page)).toBeVisible();
  await expect(page.locator("#warning-title")).toHaveText("Quick jump needs Issues: Read-only");
  await page.locator(".warning-details summary").click();
  const row = page.locator("#warning-details .warning-perm");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Issues");
  await expect(row).toContainText("Quick jump: to list your assigned issues and review requests.");
  await expect(page.locator(".token-item").first().locator(".state-pill")).toHaveText("Missing permissions");
  await page.evaluate(() => chrome.storage.local.set({ ghqjEnabled: false }));
  await expect(warning(page)).toBeHidden();
  await expect(page.locator(".token-item").first().locator(".state-pill")).not.toHaveText("Missing permissions");
  await page.evaluate(() => chrome.storage.local.set({ ghqjEnabled: true }));
  await expect(warning(page)).toBeVisible();
});
