// E2E: labels, switch semantics, focus order and focus rings.
import { test, expect } from "./support/extension.js";
import { openOptions, openFeaturePanel } from "./support/options.js";
import { CLASSIC } from "./support/tokens.js";

const TOKENS = { githubTokens: [{ id: "d", name: "Work", owner: "", token: CLASSIC }], defaultTokenId: "d" };

const unnamed = (page, scope) => page.locator(`${scope} :is(input, button, select)`).evaluateAll((els) =>
  els.map((e) => ({ id: e.id || e.className, name: (e.labels && e.labels.length ? e.labels[0].textContent : "") || e.getAttribute("aria-label") || e.textContent.trim() || e.getAttribute("title") })).filter((n) => !n.name));

test("every input and button has an accessible name, on both items and in every panel", async ({ context, page }) => {
  const worker = await openOptions(context, page, "#tokens-section");
  await worker.evaluate((t) => chrome.storage.local.set(t), TOKENS);
  await page.reload();
  await page.locator("#tokens[data-loaded]").waitFor({ state: "attached" });
  await page.locator("#tokens-more-all > summary").click();
  await page.locator("#add-token").click();
  expect(await unnamed(page, "#tokens-section")).toEqual([]);
  await page.locator('.nav a[href="#features"]').click();
  expect(await unnamed(page, "#features")).toEqual([]);
  for (const f of ["ghdg", "ghsm", "ghgs", "quick-create", "ghqj", "ghmi", "ghig"]) {
    await openFeaturePanel(page, f);
    expect(await unnamed(page, "#feature-panel"), f).toEqual([]);
    await page.keyboard.press("Escape");
  }
});

test("Space toggles a switch and updates aria-checked and its text", async ({ context, page }) => {
  const worker = await openOptions(context, page);
  const sw = page.locator("#feature-ghfw");
  await expect(sw).toHaveAttribute("aria-checked", "true");
  await expect(sw).toHaveText("On");
  await sw.focus();
  await page.keyboard.press("Space");
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await expect(sw).toHaveText("Off");
  await expect.poll(() => worker.evaluate(() => chrome.storage.local.get("ghfwEnabled"))).toEqual({ ghfwEnabled: false });
});

test("Tab order follows the visual order: menu, then the content; within a row Options comes before the switch", async ({ context, page }) => {
  const worker = await openOptions(context, page);
  await worker.evaluate((t) => chrome.storage.local.set(t), TOKENS);
  await page.reload();
  await page.locator("#tokens[data-loaded]").waitFor({ state: "attached" });
  await page.locator("body").click({ position: { x: 1, y: 1 } });
  const seen = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    seen.push(await page.evaluate(() => {
      const a = document.activeElement;
      return a.closest(".sidebar") ? "side" : a.closest(".content") ? (a.classList.contains("opt-btn") ? "options" : a.getAttribute("role") === "switch" ? "switch" : "content") : "other";
    }));
  }
  const firstContent = seen.findIndex((s) => s !== "side");
  expect(firstContent).toBeGreaterThan(0);
  expect(seen.slice(0, firstContent).every((s) => s === "side")).toBe(true);
  // Dependency graph: Options, switch; Standup mode: Options, switch.
  expect(seen.slice(firstContent, firstContent + 4)).toEqual(["options", "switch", "options", "switch"]);
});

test("keyboard focus shows an orange ring on links, buttons, switches and inputs", async ({ context, page }) => {
  await openOptions(context, page);
  const ring = (sel) => page.locator(sel).first().evaluate((e) => { e.focus({ focusVisible: true }); const c = getComputedStyle(e); return [c.outlineStyle, c.outlineWidth, c.outlineColor]; });
  for (const sel of [".nav a", ".opt-btn", "#feature-ghdg"]) {
    const [style, width, color] = await ring(sel);
    expect(style, sel).not.toBe("none");
    expect(parseFloat(width), sel).toBeGreaterThan(0);
    expect(color, sel).toBe("rgb(194, 65, 12)");
  }
  await openFeaturePanel(page, "ghsm");
  for (const sel of ["#ghsm-stale-days", "#fp-close"]) {
    const [style, width] = await ring(sel);
    expect(style, sel).not.toBe("none");
    expect(parseFloat(width), sel).toBeGreaterThan(0);
  }
});

test("status lines keep role=status", async ({ context, page }) => {
  await openOptions(context, page);
  await expect(page.locator("#tokens-status")).toHaveAttribute("role", "status");
  await expect(page.locator("#shortcuts-status")).toHaveAttribute("role", "status");
});
