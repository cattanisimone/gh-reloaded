// Shared helpers for the "Remembered list order" specs. github.com is served from repo-pulls-sort.html or
// repo-issues-sort.html (one document for every URL), nothing leaves the machine. `variant` flags go through the
// fixture's __VARIANT__ placeholder: signed (user-login + left sidebar on /pulls), saveview (the Save view button on
// /issues), dark, legacy (the previous prefixed class naming instead of Name__hash).
import fs from "node:fs";
import path from "node:path";
import { routeGithub, routeApi, seedStorage, FIXTURES_DIR } from "./extension.js";

export const BASE = "https://github.com/acme/web";
export const PULLS = `${BASE}/pulls`;
export const ISSUES = `${BASE}/issues`;
export const FIXTURE = { pulls: "repo-pulls-sort.html", issues: "repo-issues-sort.html" };

// A stored ghsoOrders value from a short description: { pulls: { global, repos } }.
export const orders = (o = {}) => ({
  ghsoOrders: {
    pulls: { global: null, repos: {}, ...(o.pulls || {}) },
    issues: { global: null, repos: {}, ...(o.issues || {}) },
  },
});

// Previous naming of the same elements (prefixed CSS modules): every feature anchor is a role or an ARIA label, so
// the result must not change.
const LEGACY = {
  HeaderInner__vi8Fya: "index-module__headerInner--Zk3qa",
  Header__JkmET9: "Header-module__header--Qp81x",
  FilterRow__n0f_hW: "Filter-module__filterRow--a1B2c",
  FilterField__Nx5IKu: "Filter-module__filterField--d3E4f",
  FilterContainer__efqRO4: "Filter-module__filterContainer--g5H6i",
  listContainer__NnQKCt: "List-module__listContainer--j7K8l",
};

export function transformFor({ signed = false, saveview = false, dark = false, legacy = false, tweak } = {}) {
  return (html) => {
    let out = html.split("__VARIANT__").join([signed && "data-signed", saveview && "data-saveview"].filter(Boolean).join(" "));
    if (dark) out = out.replace('data-color-mode="light"', 'data-color-mode="dark"');
    if (legacy) for (const [a, b] of Object.entries(LEGACY)) out = out.split(a).join(b);
    return tweak ? tweak(out) : out;
  };
}

// Opens `url` (a full URL) with the stored orders. Returns the list of document requests to github.com.
export async function open(context, page, url, { stored = {}, storage = {}, variant = {}, list, fixture } = {}) {
  const which = fixture || FIXTURE[list || (new URL(url).pathname.includes("/issues") ? "issues" : "pulls")];
  const requests = [];
  page.on("request", (r) => {
    if (r.isNavigationRequest() && r.resourceType() === "document") requests.push(r.url());
  });
  const apiCalls = [];
  context.on("request", (r) => {
    if (r.url().startsWith("https://api.github.com/")) apiCalls.push(r.url());
  });
  await seedStorage(context, { ...orders(stored).ghsoOrders && Object.keys(stored).length ? orders(stored) : {}, ...storage });
  await routeApi(context, []);
  await routeGithub(context, which, { transform: transformFor(variant) });
  await page.goto(url);
  return { requests, apiCalls };
}

export const strip = (page) => page.locator("#ghso-strip");
export const stripText = async (page) => (await strip(page).locator(".ghso-text").innerText()).replace(/\s+/g, " ").trim();
export const buttons = async (page) => (await strip(page).locator(".ghso-actions button").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
export const qOf = (page) => new URL(page.url()).searchParams.get("q");
export const read = (context, key = "ghsoOrders") => {
  const worker = context.serviceWorkers()[0];
  return worker.evaluate((k) => chrome.storage.local.get(k), key).then((v) => v[key]);
};
export const historyLength = (page) => page.evaluate(() => history.length);

// Reads fonts the same on every machine: DejaVu Sans as the page's face, so the wrapping of the long copy is the
// one measured in the plan.
export async function useTestFont(page) {
  const b64 = (f) => fs.readFileSync(path.join(FIXTURES_DIR, "fonts", f)).toString("base64");
  await page.addStyleTag({
    content: `@font-face{font-family:"GHR Test";font-weight:400;src:url(data:font/ttf;base64,${b64("DejaVuSans.ttf")})}@font-face{font-family:"GHR Test";font-weight:600;src:url(data:font/ttf;base64,${b64("DejaVuSans-Bold.ttf")})}body,body *{font-family:"GHR Test" !important}`,
  });
  await page.evaluate(async () => { await document.fonts.load('12px "GHR Test"'); await document.fonts.load('600 12px "GHR Test"'); await document.fonts.load('500 12px "GHR Test"'); });
}
