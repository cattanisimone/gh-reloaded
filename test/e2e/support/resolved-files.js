// Shared helpers for the Resolved conversations specs of the Files changed tab: serve
// pr-files-resolved.html as the page, log every request that is not the document (the
// extension must send none), and name the controls the extension adds.
import fs from "node:fs";
import path from "node:path";
import { FIXTURES_DIR, seedStorage } from "./extension.js";
import { isolatedWorld } from "./isolated-world.js";

export const FILES = "https://github.com/acme/web/pull/7/files";
export const ctl = (page) => page.locator('button[data-ghrcf="btn"]');
export const region = (page) => page.locator('[data-ghrcf="status"]');
export const thread = (page, id) => page.locator(`[data-marker-id="${id}"]`);
export const body = (page, id) => thread(page, id).locator(".thread-body");
export const gear = (page) => page.locator("button[data-gear]");
export const toolbar = (page) => page.locator("section[class*='stickyHeader']").first();

export async function setup(context, opts = {}) {
  const { storage } = opts;
  if (storage) await seedStorage(context, storage);
  const html = fs.readFileSync(path.join(FIXTURES_DIR, "pr-files-resolved.html"), "utf8");
  const requests = [];
  await context.route("https://github.com/**", (route) => {
    const req = route.request();
    if (req.resourceType() === "document") return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
    requests.push(new URL(req.url()).pathname);
    return route.abort();
  });
  const apiCalls = [];
  await context.route("https://api.github.com/**", (route) => {
    apiCalls.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  return { requests, apiCalls };
}

// Border box of an element, for the layout checks.
export const box = (locator) =>
  locator.evaluate((e) => {
    const b = e.getBoundingClientRect();
    return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
  });

// ---- Resolve all (N) ----

export const rall = (page) => page.locator('button[data-ghrra="btn"]');
export const rstatus = (page) => page.locator('[data-ghrra="status"]');
export const rpanel = (page) => page.locator('[data-ghrra="panel"]');
export const rwrap = (page) => page.locator('[data-ghrra="wrap"]');
export const pbtn = (page, role) => rpanel(page).locator(`button[data-role="${role}"]`);
export const resolveClicks = (page) => page.evaluate(() => window.__resolveClicks);

// Sets constants of GHRRA_MODEL in the content-script world (the same object the content script reads at
// every scan) and rescans, so no test-only file ships in the extension:
// setModel(context, page, { NOT_LOADED_VARIANT: "count", TIMEOUT_MS: 1500 }).
export async function setModel(context, page, values) {
  const iso = await isolatedWorld(context, page);
  await iso.evaluate(`(() => { Object.assign(GHRRA_MODEL, ${JSON.stringify(values)}); document.dispatchEvent(new Event("turbo:load")); return true; })()`);
}
