// E2E: the Options panel of the seven features that have settings. Real key
// presses and clicks: it opens with focus on its title, the list behind it is
// inert, and Esc / a click outside / × each close it and give focus back to the
// Options button that opened it.
import { test, expect } from "./support/extension.js";
import { openOptions, openFeaturePanel, optionsButton, PANEL_FEATURES } from "./support/options.js";
import { CLASSIC } from "./support/tokens.js";

const TOKENS = { githubTokens: [{ id: "d", name: "Work", owner: "", token: CLASSIC }], defaultTokenId: "d" };

// feature -> {group, sentence, controls (ids in the panel), switch (the list switch)}
const PANELS = {
  ghdg: { group: "Spot what needs attention", sentence: "Choose the view a dependency graph opens in.", controls: ["ghdg-default-view"], sw: "feature-ghdg" },
  ghsm: { group: "Spot what needs attention", sentence: "Tune what counts as stale and which board columns count as review.", controls: ["ghsm-stale-days", "ghsm-review-keywords"], sw: "feature-ghsm" },
  ghgs: { group: "Spot what needs attention", sentence: "The status dot and its panel always show. This only controls the notice in the header.", controls: ["feature-ghgs-notice"], sw: "feature-ghgs" },
  "quick-create": { group: "Act in fewer steps", sentence: "Each shortcut is a button on your Projects boards that opens a new-issue form in the repository you choose. Show it on one board, or on all of them.", controls: ["add-shortcut", "save-shortcuts"], sw: "feature-quick-create" },
  ghqj: { group: "Act in fewer steps", sentence: "Choose the shortcut that opens Quick jump, and clear what it remembers.", controls: ["qj-shortcut", "qj-change", "qj-clear"], sw: "feature-ghqj" },
  ghmi: { group: "See content better", sentence: "Set how wide each project tile can be on your My Issues dashboard.", controls: ["ghmi-tile-min", "ghmi-tile-max", "ghmi-tile-reset"], sw: "feature-ghmi" },
  ghig: { group: "See content better", sentence: "The Gallery button is always there. This only controls whether the gallery opens by itself.", controls: ["feature-ghig-auto"], sw: "feature-ghig" },
};
const GENERIC_FOOT = "Changes apply straight away. Values stay saved when the feature is off. Esc closes this panel.";
const QC_FOOT = "Shortcuts are saved when you press Save shortcuts. Esc closes this panel; it asks first if you have unsaved changes.";

async function start(context, page, stored = {}) {
  const worker = await openOptions(context, page);
  await worker.evaluate((s) => chrome.storage.local.set(s), { ...TOKENS, ...stored });
  await page.reload();
  await page.locator("#tokens[data-loaded]").waitFor({ state: "attached" });
  return worker;
}

for (const [feature, spec] of Object.entries(PANELS)) {
  test(`${feature}: the panel opens on the right with its title focused, its controls, and the list inert behind it`, async ({ context, page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await start(context, page);
    await expect(optionsButton(page, feature)).toBeVisible();
    await expect(optionsButton(page, feature)).toHaveText("Options");
    await optionsButton(page, feature).click();
    const panel = page.locator("#feature-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute("role", "dialog");
    await expect(panel).toHaveAttribute("aria-modal", "true");
    await expect(page.locator("#fp-title")).toHaveText(PANEL_FEATURES[feature]);
    await expect(page.locator("#fp-title")).toBeFocused();
    const on = (await page.locator(`#${spec.sw}`).getAttribute("aria-checked")) === "true";
    await expect(page.locator("#fp-sub")).toHaveText(`${spec.group} · currently ${on ? "On" : "Off"}`);
    await expect(page.locator("#fp-sentence")).toHaveText(spec.sentence);
    for (const id of spec.controls) await expect(page.locator(`#feature-panel #${id}`)).toBeVisible();
    await expect(page.locator("#fp-foot")).toContainText(feature === "quick-create" ? QC_FOOT : GENERIC_FOOT);
    // Geometry: 520px wide, right edge on the viewport, top edge on the bottom of the header.
    const g = await page.evaluate(() => {
      const p = document.getElementById("feature-panel").getBoundingClientRect();
      const h = document.querySelector(".topbar").getBoundingClientRect();
      return { width: p.width, right: p.right, vw: document.documentElement.clientWidth, top: p.top, headerBottom: h.bottom, scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth, panelScroll: document.getElementById("feature-panel").scrollWidth - document.getElementById("feature-panel").clientWidth };
    });
    expect(Math.abs(g.width - 520)).toBeLessThanOrEqual(1);
    expect(Math.abs(g.right - g.vw)).toBeLessThanOrEqual(1);
    expect(Math.abs(g.top - g.headerBottom)).toBeLessThanOrEqual(1);
    expect(g.scroll).toBe(0);
    expect(g.panelScroll).toBe(0);
    // The list stays visible and is inert; its row is highlighted.
    await expect(page.locator(".shell")).toHaveAttribute("inert", "");
    await expect(page.locator(`.row[data-feature="${feature}"]`)).toHaveClass(/is-active/);
    await expect(page.locator(`.row[data-feature="${feature}"]`)).toBeVisible();
    // The panel never holds the switch of the feature's own key.
    await expect(page.locator(`#feature-panel #${spec.sw}`)).toHaveCount(0);
    await expect(page.locator("#feature-panel .fp-section:not([hidden]) .switch-track")).toHaveCount(feature === "ghgs" || feature === "ghig" ? 1 : 0);
  });
}

for (const [feature] of Object.entries(PANELS)) {
  for (const way of ["Escape", "outside", "close button"]) {
    test(`${feature}: ${way} closes the panel and returns focus to the Options button`, async ({ context, page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await start(context, page);
      await openFeaturePanel(page, feature);
      if (way === "Escape") await page.keyboard.press("Escape");
      else if (way === "outside") await page.mouse.click(120, 500);
      else await page.locator("#fp-close").click();
      await expect(page.locator("#feature-panel")).toBeHidden();
      await expect(optionsButton(page, feature)).toBeFocused();
      await expect(page.locator(".shell")).not.toHaveAttribute("inert", "");
      await expect(page.locator(`.row[data-feature="${feature}"]`)).not.toHaveClass(/is-active/);
    });
  }
}

test("Tab inside the panel goes to the close button first, then the controls from top to bottom", async ({ context, page }) => {
  await start(context, page);
  await openFeaturePanel(page, "ghsm");
  await page.keyboard.press("Tab");
  await expect(page.locator("#fp-close")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#ghsm-stale-days")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#ghsm-review-keywords")).toBeFocused();
});

test("the panel header says currently On or Off as the row's switch does", async ({ context, page }) => {
  await start(context, page, { ghsmEnabled: false });
  await openFeaturePanel(page, "ghsm");
  await expect(page.locator("#fp-sub")).toHaveText("Spot what needs attention · currently Off");
  await expect(page.locator("#feature-ghsm")).toHaveText("Off");
});

test("with no token the Quick jump row has no Options button and keeps its Needs a GitHub token text", async ({ context, page }) => {
  await openOptions(context, page);
  await expect(page.locator("#qj-options")).toBeHidden();
  await expect(page.locator("#qj-desc")).toHaveText("Needs a GitHub token. Add one in GitHub tokens.");
});

test("a profile saved by the base branch (non-default values on every key) shows the same values in every switch and panel control", async ({ context, page }) => {
  const stored = {
    ghdgEnabled: false, quickCreateEnabled: false, ghbdEnabled: true, ghfwEnabled: false, ghceEnabled: true, ghsmEnabled: false, ghhpEnabled: false,
    ghmiEnabled: false, ghprtEnabled: false, ghqaEnabled: true, ghlpsEnabled: false, ghgsEnabled: false, ghgsNotice: false, ghigEnabled: false,
    ghigAutoOpen: false, ghalsEnabled: false, ghrcEnabled: false, ghsocEnabled: false, ghvfEnabled: false, ghpdEnabled: false, ghsoEnabled: false, ghstEnabled: true,
    ghqjEnabled: true, ghqjShortcut: "cmdk", ghntModules: { reasonTags: false },
    ghdgDefaultView: "gantt", ghsmStaleDays: 5, ghsmReviewKeywords: "qa, uat", ghmiTileMin: 700, ghmiTileMax: 900,
    quickCreateShortcuts: [{ label: "New bug", url: "https://github.com/acme/app/issues/new/choose", project: "acme/3", color: "#0969da", icon: "issue" }],
  };
  await start(context, page, stored);
  const switches = { "feature-ghdg": false, "feature-quick-create": false, "feature-ghbd": true, "feature-ghfw": false, "feature-ghce": true, "feature-ghsm": false, "feature-ghhp": false, "feature-ghmi": false, "feature-ghprt": false, "feature-ghqa": true, "feature-ghlps": false, "feature-ghnt-reason-tags": false, "feature-ghgs": false, "feature-ghig": false, "feature-ghals": false, "feature-ghrc": false, "feature-ghsoc": false, "feature-ghvf": false, "feature-ghpd": false, "feature-ghso": false, "feature-ghst": true, "feature-ghqj": true };
  for (const [id, on] of Object.entries(switches)) {
    await expect(page.locator(`#${id}`), id).toHaveAttribute("aria-checked", String(on));
    await expect(page.locator(`#${id}`), id).toHaveText(on ? "On" : "Off");
  }
  await openFeaturePanel(page, "ghdg");
  await expect(page.locator("#ghdg-default-view")).toHaveValue("gantt"); // AC23: the saved Gantt default shows here only
  await page.locator("#fp-close").click();
  await openFeaturePanel(page, "ghsm");
  await expect(page.locator("#ghsm-stale-days")).toHaveValue("5");
  await expect(page.locator("#ghsm-review-keywords")).toHaveValue("qa, uat");
  await page.locator("#fp-close").click();
  await openFeaturePanel(page, "ghmi");
  await expect(page.locator("#ghmi-tile-min")).toHaveValue("700");
  await expect(page.locator("#ghmi-tile-max")).toHaveValue("900");
  await page.locator("#fp-close").click();
  await openFeaturePanel(page, "ghgs");
  await expect(page.locator("#feature-ghgs-notice")).toHaveAttribute("aria-checked", "false");
  await page.locator("#fp-close").click();
  await openFeaturePanel(page, "ghig");
  await expect(page.locator("#feature-ghig-auto")).toHaveAttribute("aria-checked", "false");
  await page.locator("#fp-close").click();
  await openFeaturePanel(page, "ghqj");
  await expect(page.locator("#qj-shortcut")).toHaveValue("cmdk");
  await page.locator("#fp-close").click();
  await openFeaturePanel(page, "quick-create");
  await expect(page.locator(".sc-label")).toHaveValue("New bug");
  await expect(page.locator(".sc-project")).toHaveValue("acme/3");
  await expect(page.locator(".sc-icons .is-selected")).toHaveAttribute("data-icon", "issue");
});

test("no setting is added or removed: the panels hold exactly the controls the Advanced and Quick-create pages held", async ({ context, page }) => {
  await start(context, page);
  const ids = await page.locator("#feature-panel [id]").evaluateAll((els) => els.filter((e) => /^(INPUT|SELECT|BUTTON)$/.test(e.tagName) && !/^fp-|^qc-/.test(e.id)).map((e) => e.id).sort());
  expect(ids).toEqual(["add-shortcut", "feature-ghgs-notice", "feature-ghig-auto", "ghdg-default-view", "ghmi-tile-max", "ghmi-tile-min", "ghmi-tile-reset", "ghsm-review-keywords", "ghsm-stale-days", "qj-clear", "qj-shortcut", "save-shortcuts"]);
  // One switch per storage key on the whole page.
  const switches = await page.locator('[role="switch"]').evaluateAll((els) => els.map((e) => e.id));
  expect(new Set(switches).size).toBe(switches.length);
  expect(switches.length).toBe(24);
});

test("a change in a panel is saved straight away and survives a reload, also with the feature off", async ({ context, page }) => {
  const worker = await start(context, page, { ghsmEnabled: false });
  await openFeaturePanel(page, "ghsm");
  const days = page.locator("#ghsm-stale-days");
  await days.fill("9");
  await days.dispatchEvent("change");
  await expect.poll(() => worker.evaluate(() => chrome.storage.local.get(["ghsmStaleDays", "ghsmEnabled"]))).toEqual({ ghsmStaleDays: 9, ghsmEnabled: false });
  await page.reload();
  await openFeaturePanel(page, "ghsm");
  await expect(days).toHaveValue("9");
  await expect(days).toBeEnabled();
});

test("the Quick jump panel holds the shortcut, Change shortcut and Clear recent items, also while the feature is off", async ({ context, page }) => {
  const worker = await start(context, page, { ghqjEnabled: false, ghqjRecent: [{ id: 1 }] });
  await openFeaturePanel(page, "ghqj");
  await expect(page.locator("#qj-shortcut")).toBeEnabled();
  await expect(page.getByRole("link", { name: "Change shortcut" })).toBeVisible();
  await page.locator("#qj-shortcut").selectOption("cmdk");
  await expect.poll(() => worker.evaluate(() => chrome.storage.local.get(["ghqjShortcut", "ghqjEnabled"]))).toEqual({ ghqjShortcut: "cmdk", ghqjEnabled: false });
  await page.locator("#qj-clear").click();
  await expect(page.locator("#qj-cleared")).toHaveText("Recent items cleared.");
  expect(await worker.evaluate(() => chrome.storage.local.get("ghqjRecent"))).toEqual({});
});
