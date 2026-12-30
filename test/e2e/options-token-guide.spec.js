// E2E: the GitHub tokens page as a guide. Each state is seeded from a stored
// test outcome (chrome.storage.session) and rendered by the page; the default
// token drives the guide, an owner token never changes it.
import { test, expect, seedStorage } from "./support/extension.js";
import { openTokens } from "./support/options.js";
import { CLASSIC, FINE } from "./support/tokens.js";

const DEFAULT = { id: "d", name: "Default token", owner: "", token: FINE };
const OWNER = { id: "w", name: "Work", owner: "acme-demo", token: CLASSIC };
const rec = (over, at = Date.now()) => ({ at, codes: { identity: "available", contents: "available", pulls: "available", issues: "available", projects: "available", actions: "unchecked", ...over } });
const host = (page) => page.locator("#token-guide-host");

async function start(context, page, { tokens = [DEFAULT], session = {}, features = {}, scheme = "light", size = { width: 1280, height: 900 } } = {}) {
  await seedStorage(context, { githubTokens: tokens, defaultTokenId: tokens.some((t) => t.id === "d") ? "d" : null, ...features });
  await page.emulateMedia({ colorScheme: scheme });
  await page.setViewportSize(size);
  const worker = await openTokens(context, page, { more: false });
  await worker.evaluate((s) => chrome.storage.session.set({ ghrTokenTests: s }), session);
  await page.reload();
  await page.locator("#tokens[data-loaded]").waitFor({ state: "attached" });
  return worker;
}

test("works: the steps fold into Your token works with the last test and n of n OK; What each permission is for lists every permission", async ({ context, page }) => {
  await start(context, page, { session: { d: rec({ actions: "available" }) } });
  await expect(host(page).locator(".verified")).toHaveAttribute("data-state", "works");
  await expect(host(page).locator(".verified-steps")).toHaveText("✓ Created ✓ Pasted ✓ Checked");
  await expect(page.locator("#verified-title")).toHaveText("Your token works");
  await expect(host(page).locator(".verified-text")).toContainText("Every feature that is on can read what it needs. Last test:");
  await expect(host(page).locator(".verified-text")).toContainText("5 of 5 OK");
  await expect(host(page).locator(".steps")).toHaveCount(0);
  await expect(page.locator("#token-warning")).toBeHidden();
  const what = page.locator("#what-for");
  await expect(what).not.toHaveJSProperty("open", true);
  await what.locator("summary").click();
  await expect(what.locator(".perm-line")).toHaveCount(5);
  await expect(what.locator(".perm-status")).toHaveText(["Available", "Available", "Available", "Available", "Available"]);
  await expect(what.locator(".perm-ro")).toHaveText(Array(5).fill("Read-only"));
});

test("step 1 names, for every permission, the features that use it; an off feature stays listed, a default-off one says so", async ({ context, page }) => {
  await start(context, page, { features: { ghdgEnabled: false } });
  const projects = page.locator('.perm-line[data-type="projects"] .perm-uses');
  await expect(projects).toContainText("Dependency graph");
  await expect(projects).toContainText("Standup mode");
  await expect(projects).toContainText("My Issues by project");
  await expect(page.locator('.perm-line[data-type="issues"] .perm-uses')).toContainText("Board dependency arrows off by default");
  await expect(page.locator('.perm-line[data-type="actions"] .perm-uses')).toContainText("Actions log shortcuts: Open raw log");
  await expect(page.locator('.perm-line[data-type="actions"]')).toContainText("optional");
});

test("can't verify: nothing is marked Missing and nothing says the token works", async ({ context, page }) => {
  await start(context, page, { session: { d: rec({ contents: "unverified", pulls: "unverified", issues: "unverified", projects: "unverified" }) } });
  await expect(host(page).locator(".steps")).toHaveAttribute("data-state", "cant-verify");
  await expect(page.locator('.perm-line[data-status="missing"]')).toHaveCount(0);
  await expect(host(page)).not.toContainText("Your token works");
  await expect(page.locator("#token-warning")).toBeHidden();
  await expect(host(page).locator("#guide-test")).toHaveText("Test again");
});

test("not working: step 2 is the one to redo, with GitHub's refusal in its words", async ({ context, page }) => {
  await start(context, page, { session: { d: rec({ identity: "denied" }) } });
  await expect(host(page).locator(".steps")).toHaveAttribute("data-state", "not-working");
  await expect(host(page).locator('.step[data-step="2"]')).toHaveAttribute("data-state", "active");
  await expect(host(page).locator('.step[data-step="2"]')).toContainText("GitHub rejected this token: it is invalid, expired or revoked.");
  await expect(host(page)).not.toContainText("Your token works");
});

test("owner tokens never change the guide: it stays on the default token; More says how many tokens need attention", async ({ context, page }) => {
  await start(context, page, { tokens: [DEFAULT, OWNER], session: { d: rec(), w: rec({ pulls: "denied" }) } });
  await expect(host(page).locator(".verified")).toHaveAttribute("data-state", "works");
  await expect(page.locator("#more-title")).toHaveText("More: other owners, notifications, classic tokens, SSO · 1 token needs attention");
  // The owner token's own banner names the token and sends to its edit panel.
  await expect(page.locator("#token-warning")).toBeVisible();
  await expect(page.locator("#warning-how")).toHaveText("Edit token");
});

test("no default token but an owner token: the guide says so, the block is for other owners and More opens by itself", async ({ context, page }) => {
  await start(context, page, { tokens: [{ ...DEFAULT, token: "" }, OWNER] });
  await expect(host(page).locator(".steps")).toHaveAttribute("data-state", "not-set");
  await expect(page.locator("#owners-line")).toContainText("You have tokens for acme-demo under More.");
  await expect(host(page).locator("#without-token summary")).toHaveText("What works without a token (repositories of other owners)");
  await expect(page.locator("#tokens-more-all")).toHaveJSProperty("open", true);
});

for (const scheme of ["light", "dark"]) {
  for (const width of [1280, 390, 320]) {
    test(`${scheme} ${width}: every state of the guide fits, with no horizontal scroll`, async ({ context, page }) => {
      const states = [
        { tokens: [{ ...DEFAULT, token: "" }], session: {} },
        { tokens: [DEFAULT], session: {} },
        { tokens: [DEFAULT], session: { d: rec({ actions: "available" }) } },
        { tokens: [DEFAULT], session: { d: rec({ projects: "denied" }) } },
        { tokens: [DEFAULT], session: { d: { at: Date.now(), codes: { identity: "available", contents: "available", pulls: "available", issues: "available" } } } },
        { tokens: [DEFAULT], session: { d: rec({ identity: "denied" }) } },
      ];
      for (const s of states) {
        const worker = await start(context, page, { ...s, scheme, size: { width, height: 900 } });
        await worker.evaluate((x) => chrome.storage.session.set({ ghrTokenTests: x }), s.session);
        const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth - document.documentElement.clientWidth, host: (() => { const h = document.getElementById("token-guide-host"); return h.scrollWidth - h.clientWidth; })() }));
        expect(m, `${scheme} ${width}`).toEqual({ doc: 0, host: 0 });
      }
    });
  }
}
