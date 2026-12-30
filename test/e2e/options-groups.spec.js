// E2E: the Features page: two menu items, three groups, one row per feature,
// every switch with its On/Off text, and an Options button only where a
// feature has settings.
import { test, expect } from "./support/extension.js";
import { openOptions, PANEL_FEATURES, optionsButton } from "./support/options.js";

const GROUPS = [
  { id: "spot", name: "Spot what needs attention", desc: "Show you what is blocked, stale, waiting or broken without you having to look.", features: ["ghdg", "ghsm", "ghprt", "ghlps", "ghnt-reason-tags", "ghgs", "ghpd", "ghbd", "ghvf"] },
  { id: "act", name: "Act in fewer steps", desc: "Add a button or shortcut that does in one click what takes several.", features: ["quick-create", "ghals", "ghrc", "ghqa", "ghqj"] },
  { id: "see", name: "See content better", desc: "Change how a page, a file or a board is laid out or shown.", features: ["ghfw", "ghmi", "ghig", "ghhp", "ghce", "ghsoc", "ghso", "ghst"] },
];
const EXPERIMENTAL = ["ghbd", "ghvf", "ghqa", "ghqj", "ghst"];

test("the menu has exactly Features and GitHub tokens; the page has the new frame", async ({ context, page }) => {
  await openOptions(context, page);
  await expect(page.locator(".nav a")).toHaveText(["Features", "GitHub tokens"]);
  await expect(page.locator(".nav a[aria-current=page]")).toHaveText("Features");
  await expect(page.locator("#shortcuts-section, #advanced-section")).toHaveCount(0);
  await expect(page.locator(".topbar")).toHaveText(/GH Reloaded\s*\/\s*Settings/);
  await expect(page.locator("#features .lead")).toHaveText("Features are grouped by what they do for you. Switch one off and it stops running on github.com right away. Changes are saved automatically.");
});

test("three groups in order, with their descriptions; every feature appears once, in its group", async ({ context, page }) => {
  await openOptions(context, page);
  await expect(page.locator("#features .group-title")).toHaveText(GROUPS.map((g) => g.name));
  for (const g of GROUPS) {
    const group = page.locator(`#group-${g.id}`);
    await expect(group.locator(".group-desc")).toHaveText(g.desc);
    const rows = await group.locator(".row[data-feature]").evaluateAll((els) => els.map((e) => e.dataset.feature));
    expect(rows).toEqual(g.features);
  }
  // 22 features, 22 main switches, none twice.
  await expect(page.locator("#features .row[data-feature]")).toHaveCount(22);
  const ids = await page.locator("#features .row[data-feature] [role=switch]").evaluateAll((els) => els.map((e) => e.id));
  expect(new Set(ids).size).toBe(22);
});

test("experimental features are last in their group and keep the label; HTML preview has none", async ({ context, page }) => {
  await openOptions(context, page);
  const labelled = await page.locator("#features .row[data-feature]:has(.badge)").evaluateAll((els) => els.map((e) => e.dataset.feature));
  expect([...labelled].sort()).toEqual([...EXPERIMENTAL].sort());
  for (const f of EXPERIMENTAL) await expect(page.locator(`.row[data-feature="${f}"] .badge`)).toHaveText("Experimental");
  await expect(page.locator('.row[data-feature="ghhp"] .badge')).toHaveCount(0);
  // Within a group an experimental row never precedes a stable one.
  for (const g of GROUPS) {
    const flags = await page.locator(`#group-${g.id} .row[data-feature]`).evaluateAll((els) => els.map((e) => !!e.querySelector(".badge")));
    expect(flags.join(","), g.id).toBe([...flags].sort((a, b) => Number(a) - Number(b)).join(","));
  }
});

test("only the seven features with settings have an Options button, before the switch; the Quick-create row has its new description", async ({ context, page }) => {
  await openOptions(context, page, "");
  await page.locator("#feature-ghqj").waitFor();
  await page.evaluate(() => chrome.storage.local.set({ githubTokens: [{ id: "d", name: "T", owner: "", token: "ghp_x" }], defaultTokenId: "d" }));
  await page.reload();
  const withButton = await page.locator("#features .row[data-feature]:has(.opt-btn:not([hidden]))").evaluateAll((els) => els.map((e) => e.dataset.feature));
  expect(withButton.sort()).toEqual(Object.keys(PANEL_FEATURES).sort());
  // Within a row: the Options button comes before the switch.
  const order = await page.locator('.row[data-feature="ghsm"]').evaluate((row) => [...row.querySelectorAll("button")].map((b) => b.getAttribute("role") === "switch" ? "switch" : "options"));
  expect(order).toEqual(["options", "switch"]);
  await expect(page.locator('.row[data-feature="quick-create"] .row-desc')).toHaveText('Adds your own "New issue" buttons to Projects boards: one click opens the form in the repository you choose.');
  await expect(optionsButton(page, "ghfw")).toHaveCount(0);
});

test("every switch shows On or Off as text and follows aria-checked", async ({ context, page }) => {
  const worker = await openOptions(context, page);
  await worker.evaluate(() => chrome.storage.local.set({ ghfwEnabled: false, ghstEnabled: true }));
  await page.reload();
  await expect(page.locator("#feature-ghfw")).toHaveText("Off");
  await expect(page.locator("#feature-ghst")).toHaveText("On");
  await page.locator("#feature-ghfw").click();
  await expect(page.locator("#feature-ghfw")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#feature-ghfw")).toHaveText("On");
  // Changed from elsewhere (the in-page switch of a feature): the text follows.
  await worker.evaluate(() => chrome.storage.local.set({ ghfwEnabled: false }));
  await expect(page.locator("#feature-ghfw")).toHaveText("Off");
});
