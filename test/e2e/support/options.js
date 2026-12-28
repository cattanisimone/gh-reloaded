// Helpers for the Settings page specs.
import { backgroundWorker, expect } from "./extension.js";

export async function openOptions(context, page, hash = "") {
  const worker = await backgroundWorker(context);
  const id = new URL(worker.url()).host;
  await page.goto(`chrome-extension://${id}/options/options.html${hash}`);
  // The token cards are rendered once storage has been read; wait for it so a
  // click never lands on a card that is about to be replaced.
  await page.locator("#tokens[data-loaded]").waitFor({ state: "attached" });
  return worker;
}

// The two menu items. Panels are not menu items: they never enter the address.
export const MENU = ["features", "tokens-section"];

// The features that have an Options panel, with the title the panel shows.
export const PANEL_FEATURES = {
  ghdg: "Dependency graph",
  ghsm: "Standup mode",
  ghgs: "GitHub Status",
  "quick-create": "Quick-create button",
  ghqj: "Quick jump",
  ghmi: "My Issues by project",
  ghig: "Image gallery",
};

export const optionsButton = (page, feature) => page.locator(`.row[data-feature="${feature}"] .opt-btn`);

// Opens a feature's panel with a real click and waits for it.
export async function openFeaturePanel(page, feature) {
  await optionsButton(page, feature).click();
  await expect(page.locator("#feature-panel")).toBeVisible();
  await expect(page.locator("#fp-title")).toHaveText(PANEL_FEATURES[feature]);
}

// The owner-token button lives under More: open it, then press + Add token for another owner.
export async function addOwnerToken(page) {
  const more = page.locator("#tokens-more-all");
  if (!(await more.evaluate((d) => d.open))) await more.locator("> summary").click();
  await page.locator("#add-token").click();
}

// The tokens page with More open (owner tokens, Notifications and the full guide live there).
export async function openTokens(context, page, { more = true, hash = "#tokens-section" } = {}) {
  const worker = await openOptions(context, page, hash);
  if (more) await page.evaluate(() => { document.getElementById("tokens-more-all").open = true; });
  return worker;
}
