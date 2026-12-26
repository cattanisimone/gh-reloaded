// E2E: the "Last 30 days" row of the GitHub Status panel. One collapsible row after the existing sections and
// before the footer, collapsed, filled from GitHub's incidents.json only when the panel opens: the states of the
// row (full, open incident, partial window, none, unavailable, loading), the two links, the keyboard, the alignment
// with the panel's own edges (the visual contract), and that nothing else moves. All names and dates are invented.
import { test, expect, routeGithub, routeStatus, statusFeed, statusIncident, recentFeed, backgroundWorker } from "./support/extension.js";

const URL_ACTIONS = "https://github.com/acme/web/actions";
const dot = (page) => page.locator("#ghgs-dot");
const panel = (page) => page.locator("#ghgs-panel");
const row = (page) => page.locator("#ghgs-recent");
const summary = (page) => page.locator("#ghgs-recent > summary");

// Services of the default statusFeed(): Git Operations, API Requests, Issues, Pull Requests, Actions, Webhooks, Pages, Copilot.
const FULL = () =>
  recentFeed([
    { ago: 3, components: ["Actions"], impact: "major", id: "a1" },
    { ago: 6, components: ["Actions"], id: "a2" },
    { ago: 9, components: ["Actions"], id: "a3" },
    { ago: 12, components: ["Actions"], id: "a4" },
    { ago: 5, components: ["Pull Requests"], id: "p1" },
    { ago: 8, components: ["Pull Requests"], id: "p2" },
    // "Today" means the same calendar day: an offset such as 1h ago falls on yesterday in the first hour after midnight, so use "now".
    { ago: 0, components: ["Git Operations"], id: "g1" },
    { ago: 20, components: ["Copilot"], impact: "maintenance", id: "c1" },
  ]);

async function setup(context, page, { feed = statusFeed(), recent = FULL(), fixture = "header-signed-in.html", storage, extra = {}, go = true } = {}) {
  const logs = { log: [], incidentsLog: [], otherLog: [] };
  if (storage) await backgroundWorker(context).then((w) => w.evaluate((d) => chrome.storage.local.set(d), storage));
  await routeStatus(context, { json: feed, incidents: recent, ...logs, ...extra });
  await routeGithub(context, fixture);
  if (go) await page.goto(URL_ACTIONS);
  return logs;
}

// Opens the panel once the dot has its state (a click before the first answer shows "Checking").
async function openPanel(page, state = "ok") {
  await expect(dot(page)).toHaveAttribute("data-state", state);
  await dot(page).click();
  await expect(panel(page)).toBeVisible();
}

// Day and month as the extension prints them (the browser's own locale).
const dayMonth = (page, daysAgo) => page.evaluate((d) => new Intl.DateTimeFormat(undefined, { day: "2-digit", month: "2-digit" }).format(new Date(Date.now() - d * 86_400_000)), daysAgo);

test("nothing is requested or added until the panel opens", async ({ page, context }) => {
  const { incidentsLog } = await setup(context, page);
  await expect(dot(page)).toHaveAttribute("data-state", "ok");
  await page.waitForTimeout(1000);
  expect(incidentsLog).toHaveLength(0);
  await expect(row(page)).toHaveCount(0);
  await dot(page).click();
  await expect(row(page)).toBeAttached();
  await expect.poll(() => incidentsLog.length).toBe(1);
});

test("the row sits after the sections and before the footer, collapsed, with the summary of its state", async ({ page, context }) => {
  await setup(context, page);
  await openPanel(page);
  await expect(summary(page)).toContainText("Last 30 days");
  await expect(summary(page)).toContainText("8 incidents · 4 services");
  expect(await row(page).evaluate((r) => r.open)).toBe(false);
  const order = await panel(page).evaluate((p) => [...p.children].map((c) => c.id || c.className.split(" ")[0]));
  expect(order.slice(-2)).toEqual(["ghgs-recent", "ghgs-foot"]);
  // Collapsed: no line of the body is visible.
  await expect(panel(page).getByText("Incidents published by GitHub")).toBeHidden();
});

test("the same order with an incident in progress: the sections above, then the row, then the footer", async ({ page, context }) => {
  const feed = statusFeed({
    status: { indicator: "minor", description: "Minor" },
    components: statusFeed().components.map((c) => (c.name === "Git Operations" ? { ...c, status: "degraded_performance" } : c)),
    incidents: [statusIncident({ id: "open1", name: "Slower git operations", components: [{ name: "Git Operations" }] })],
  });
  await setup(context, page, { feed });
  await openPanel(page, "minor");
  const order = await panel(page).evaluate((p) => [...p.children].map((c) => c.id || c.className.split(" ")[0]));
  expect(order).toEqual(["ghgs-head", "ghgs-meta", "ghgs-h", "ghgs-list", "ghgs-h", "ghgs-incident", "ghgs-recent", "ghgs-foot"]);
});

test("the opened row lists services by count then latest, the quiet services and the two links", async ({ page, context }) => {
  await setup(context, page);
  await openPanel(page);
  await summary(page).click();
  const body = row(page).locator(".ghgs-recent-body");
  const start = await dayMonth(page, 30);
  const today = await dayMonth(page, 0);
  await expect(body).toContainText(`Incidents published by GitHub from ${start} to ${today}.`);
  const lines = await row(page).locator(".ghgs-list li").allInnerTexts();
  expect(lines.map((l) => l.replace(/\s+/g, " "))).toEqual([
    `Actions 4 incidents · latest ${await dayMonth(page, 3)} · Major`,
    `Pull Requests 2 incidents · latest ${await dayMonth(page, 5)} · Minor`,
    "Git Operations 1 incident · latest today · Minor",
    `Copilot 1 incident · latest ${await dayMonth(page, 20)} · Maintenance`,
  ]);
  await expect(body).toContainText("No incidents: API Requests, Issues, Webhooks, Pages.");
  const uptime = body.getByRole("link", { name: "Official 90-day uptime ↗" });
  const history = body.getByRole("link", { name: "Full history on mrshu ↗" });
  await expect(uptime).toHaveAttribute("href", "https://www.githubstatus.com/uptime");
  await expect(history).toHaveAttribute("href", "https://mrshu.github.io/github-statuses/");
  for (const l of [uptime, history]) {
    await expect(l).toHaveAttribute("target", "_blank");
    expect(await l.getAttribute("rel")).toContain("noopener");
  }
  await expect(body).toContainText("unofficial: figures may differ from GitHub's");
  expect(await body.innerText()).not.toContain("%");
});

test("an open incident is counted and dated today; the sections above are unchanged", async ({ page, context }) => {
  const feed = statusFeed({
    status: { indicator: "minor", description: "Minor" },
    components: statusFeed().components.map((c) => (c.name === "Git Operations" ? { ...c, status: "degraded_performance" } : c)),
    incidents: [statusIncident({ id: "open1", name: "Slower git operations", components: [{ name: "Git Operations" }] })],
  });
  await setup(context, page, { feed, recent: recentFeed([{ ago: 2, components: ["Git Operations"], open: true, id: "open1" }, { ago: 7, components: ["Actions"], id: "x" }]) });
  await openPanel(page, "minor");
  await expect(summary(page)).toContainText("2 incidents · 2 services");
  await summary(page).click();
  await expect(row(page).locator(".ghgs-list li").first()).toContainText("1 incident · latest today · Minor");
  // The parts above the row: same text and same box with the row there and with it removed.
  const parts = () => panel(page).evaluate((p) => [...p.children].filter((c) => c.id !== "ghgs-recent" && !c.classList.contains("ghgs-foot")).map((c) => { const r = c.getBoundingClientRect(); return { t: c.textContent, x: r.x, y: r.y, w: r.width, h: r.height }; }));
  const withRow = await parts();
  await row(page).evaluate((r) => r.remove());
  expect(await parts()).toEqual(withRow);
  expect(withRow.map((p) => p.t).join("|")).toContain("Slower git operations");
});

test("the footer moves down by exactly the row's height", async ({ page, context }) => {
  await setup(context, page);
  await openPanel(page);
  const foot = () => page.locator("#ghgs-panel .ghgs-foot").evaluate((f) => f.getBoundingClientRect().y);
  const before = await foot();
  const outer = await row(page).evaluate((r) => r.getBoundingClientRect().height + parseFloat(getComputedStyle(r).marginTop));
  await row(page).evaluate((r) => r.remove());
  const without = await foot();
  expect(Math.abs(before - without - outer)).toBeLessThanOrEqual(1);
});

for (const [name, extra] of [
  ["a network error", { incidentsFail: true }],
  ["a 503", { incidentsStatus: 503 }],
  ["invalid JSON", { incidentsBody: "not json" }],
  ["the wrong shape", { incidentsBody: '{"incidents":"none"}' }],
]) {
  test(`${name}: "unavailable", the sentence and the links; the dot and the sections are unchanged`, async ({ page, context }) => {
    const { incidentsLog } = await setup(context, page, { extra });
    await openPanel(page);
    await expect(summary(page)).toContainText("unavailable");
    await summary(page).click();
    await expect(row(page)).toContainText("Could not load GitHub's recent incidents. This does not mean there were none.");
    await expect(row(page).getByRole("link", { name: "Official 90-day uptime ↗" })).toBeVisible();
    await expect(row(page).getByRole("link", { name: "Full history on mrshu ↗" })).toBeVisible();
    await expect(dot(page)).toHaveAttribute("data-state", "ok");
    await expect(panel(page)).toContainText("No incident reported");
    await expect(panel(page).locator(".ghgs-foot")).toBeVisible();
    expect(incidentsLog).toHaveLength(1);
  });
}

test("closing and reopening the panel retries a failed feed and recovers", async ({ page, context }) => {
  const { incidentsLog } = await setup(context, page, { extra: { incidentsFail: (n) => n === 1 } });
  await openPanel(page);
  await expect(summary(page)).toContainText("unavailable");
  await dot(page).click(); // closes
  await expect(panel(page)).toBeHidden();
  await dot(page).click();
  await expect(summary(page)).toContainText("8 incidents · 4 services");
  expect(incidentsLog).toHaveLength(2);
});

test("a good answer is reused for five minutes: reopening does not ask again", async ({ page, context }) => {
  const { incidentsLog } = await setup(context, page);
  await openPanel(page);
  await expect(summary(page)).toContainText("8 incidents");
  await dot(page).click();
  await expect(panel(page)).toBeHidden();
  await dot(page).click();
  await expect(summary(page)).toContainText("8 incidents");
  expect(incidentsLog).toHaveLength(1);
});

test("the Unverified state shows no row; its Retry asks summary.json and incidents.json again and the row appears", async ({ page, context }) => {
  const stat = { log: [], incidentsLog: [] };
  // Make the first summary request fail with a status the extension reads as an error, then recover.
  let n = 0;
  await context.route("https://www.githubstatus.com/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const cors = { "access-control-allow-origin": "*" };
    if (path === "/api/v2/incidents.json") {
      stat.incidentsLog.push(path);
      return route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(FULL()) });
    }
    n += 1;
    stat.log.push(path);
    if (n === 1) return route.abort();
    return route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(statusFeed()) });
  });
  await routeGithub(context, "header-signed-in.html");
  await page.goto(URL_ACTIONS);
  await expect(dot(page)).toHaveAttribute("data-state", "unknown");
  await dot(page).click();
  await expect(panel(page)).toContainText("Unverified");
  await expect(row(page)).toHaveCount(0);
  // summary.json refuses a forced retry within 5 s of the last attempt: backdate it instead of waiting.
  const worker = await backgroundWorker(context);
  await worker.evaluate(async () => {
    const { ghgsCache } = await chrome.storage.session.get("ghgsCache");
    await chrome.storage.session.set({ ghgsCache: { ...ghgsCache, attemptedAt: 0, retryAt: 0 } });
  });
  await panel(page).getByRole("button", { name: "Retry" }).click();
  await expect(panel(page)).toContainText("No incident reported");
  await expect(summary(page)).toContainText("8 incidents · 4 services");
  expect(stat.log.length).toBeGreaterThanOrEqual(2);
  expect(stat.incidentsLog.length).toBeGreaterThanOrEqual(2);
});

test("50 incidents whose oldest is 22 days old: the window is partial, with that date and the count", async ({ page, context }) => {
  const items = Array.from({ length: 50 }, (_, n) => ({ ago: 22 - n * 0.4, components: [n % 2 ? "Actions" : "Issues"], id: `q${n}` }));
  await setup(context, page, { recent: recentFeed(items) });
  await openPanel(page);
  const since = await dayMonth(page, 22);
  await expect(summary(page)).toContainText(`since ${since} · 50 incidents`);
  await summary(page).click();
  await expect(row(page)).toContainText(`Data since ${since}: GitHub publishes only its last 50 incidents, so the 30 days are not fully covered.`);
  const counts = (await row(page).locator(".ghgs-list li .ghgs-comp-state").allInnerTexts()).map((t) => Number(t.match(/^(\d+)/)[1]));
  expect(counts.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(50);
  await expect(row(page).getByRole("link", { name: "Official 90-day uptime ↗" })).toBeVisible();
});

test("49 incidents never show the partial state", async ({ page, context }) => {
  const items = Array.from({ length: 49 }, (_, n) => ({ ago: 22 - n * 0.4, components: ["Actions"], id: `q${n}` }));
  await setup(context, page, { recent: recentFeed(items) });
  await openPanel(page);
  await expect(summary(page)).toContainText("49 incidents · 1 service");
  await expect(summary(page)).not.toContainText("since");
});

test("no incident in 30 days: no incidents, the sentence and the links", async ({ page, context }) => {
  await setup(context, page, { recent: recentFeed([{ ago: 40, components: ["Actions"] }]) });
  await openPanel(page);
  await expect(summary(page)).toContainText("no incidents");
  await summary(page).click();
  await expect(row(page)).toContainText("No incidents published by GitHub in the last 30 days.");
  await expect(row(page).getByRole("link", { name: "Official 90-day uptime ↗" })).toBeVisible();
  await expect(row(page).getByRole("link", { name: "Full history on mrshu ↗" })).toBeVisible();
  await expect(row(page).locator(".ghgs-list")).toHaveCount(0);
});

test("loading: the row can be opened and says so until the answer arrives", async ({ page, context }) => {
  await setup(context, page, { extra: { incidentsDelay: 1500 } });
  await openPanel(page);
  await expect(summary(page)).toContainText("…");
  await summary(page).click();
  await expect(row(page)).toContainText("Loading…");
  await expect(summary(page)).toContainText("8 incidents · 4 services", { timeout: 8000 });
  await expect(row(page)).not.toContainText("Loading…");
  expect(await row(page).evaluate((r) => r.open)).toBe(true);
});

test("the answer repaints the row in place: focus elsewhere in the panel stays, and so does the opened row", async ({ page, context }) => {
  await setup(context, page, { extra: { incidentsDelay: 1500 } });
  await openPanel(page);
  await summary(page).click();
  const link = panel(page).locator(".ghgs-foot a");
  await link.focus();
  await page.evaluate(() => { document.querySelector("#ghgs-panel .ghgs-foot a").dataset.same = "1"; });
  await expect(summary(page)).toContainText("8 incidents", { timeout: 8000 });
  await expect(link).toBeFocused();
  await expect(link).toHaveAttribute("data-same", "1");
});

test("the focus on the summary survives the answer", async ({ page, context }) => {
  await setup(context, page, { extra: { incidentsDelay: 1500 } });
  await openPanel(page);
  await summary(page).focus();
  await expect(summary(page)).toContainText("8 incidents", { timeout: 8000 });
  await expect(summary(page)).toBeFocused();
});

test("an opened row stays open when a refresh of the summary redraws the panel", async ({ page, context }) => {
  const worker = await backgroundWorker(context);
  const worse = statusFeed({
    status: { indicator: "minor", description: "Minor" },
    components: statusFeed().components.map((c) => (c.name === "Actions" ? { ...c, status: "degraded_performance" } : c)),
    incidents: [statusIncident({ id: "late", name: "Incident with Actions" })],
  });
  await setup(context, page, { feed: (n) => (n >= 2 ? worse : statusFeed()) });
  await openPanel(page);
  await summary(page).click();
  await expect(row(page).locator(".ghgs-list")).toBeVisible();
  // Age the shared cache and the tab's clock so that the next visibility change asks again.
  await worker.evaluate(async () => {
    const { ghgsCache } = await chrome.storage.session.get("ghgsCache");
    await chrome.storage.session.set({ ghgsCache: { ...ghgsCache, fetchedAt: Date.now() - 6 * 60_000 } });
  });
  const cdp = await context.newCDPSession(page);
  const contexts = [];
  cdp.on("Runtime.executionContextCreated", (e) => contexts.push(e.context));
  await cdp.send("Runtime.enable");
  const ctx = contexts.find((c) => c.origin.startsWith("chrome-extension://") && c.auxData?.type === "isolated");
  await cdp.send("Runtime.evaluate", { expression: "const real = Date.now.bind(Date); Date.now = () => real() + 6 * 60000; document.dispatchEvent(new Event('visibilitychange'))", contextId: ctx.id });
  await expect(panel(page)).toContainText("Open incidents");
  expect(await row(page).evaluate((r) => r.open)).toBe(true);
  await expect(row(page).locator(".ghgs-list")).toBeVisible();
});

test("keyboard: Tab reaches the summary, Enter and Space toggle it, and the focus ring shows", async ({ page, context }) => {
  await setup(context, page);
  await expect(dot(page)).toHaveAttribute("data-state", "ok");
  await dot(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  let reached = false;
  for (let i = 0; i < 6 && !reached; i += 1) {
    await page.keyboard.press("Tab");
    reached = await page.evaluate(() => document.activeElement === document.querySelector("#ghgs-recent > summary"));
  }
  expect(reached).toBe(true);
  const open = () => row(page).evaluate((r) => r.open);
  expect(await open()).toBe(false);
  await page.keyboard.press("Enter");
  expect(await open()).toBe(true);
  await page.keyboard.press("Space");
  expect(await open()).toBe(false);
  await page.keyboard.press("Space");
  expect(await open()).toBe(true);
  const ring = await summary(page).evaluate((s) => { const c = getComputedStyle(s); return { style: c.outlineStyle, width: c.outlineWidth, color: c.outlineColor }; });
  expect(ring).toEqual({ style: "solid", width: "2px", color: "rgb(9, 105, 218)" });
});

test("at 390px the opened row is readable by scrolling the panel, with no horizontal scroll", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await setup(context, page);
  await openPanel(page);
  await summary(page).click();
  const m = await panel(page).evaluate((p) => ({ sw: p.scrollWidth, cw: p.clientWidth }));
  expect(m.sw).toBe(m.cw);
  const last = row(page).getByRole("link", { name: "Full history on mrshu ↗" });
  await last.scrollIntoViewIfNeeded();
  const inside = await page.evaluate(() => {
    const p = document.getElementById("ghgs-panel").getBoundingClientRect();
    const l = [...document.querySelectorAll("#ghgs-recent a")].pop().getBoundingClientRect();
    return l.top >= p.top && l.bottom <= p.bottom && l.left >= p.left && l.right <= p.right;
  });
  expect(inside).toBe(true);
});

test("a long service name wraps and the panel never scrolls sideways, at every width", async ({ page, context }) => {
  const long = "Copilot AI Model Providers and Other Long Named Things";
  await setup(context, page, { recent: recentFeed([{ ago: 2, components: [long], id: "l1" }, { ago: 1, components: [], id: "l2" }]) });
  for (const width of [1500, 1100, 800, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    if (!(await panel(page).isVisible())) await openPanel(page);
    if (!(await row(page).evaluate((r) => r.open))) await summary(page).click();
    await expect(row(page)).toContainText(long);
    const m = await panel(page).evaluate((p) => ({ sw: p.scrollWidth, cw: p.clientWidth }));
    expect(m, `width ${width}`).toEqual({ sw: m.cw, cw: m.cw });
    const noOverlap = await row(page).locator(".ghgs-list li").evaluateAll((lis) =>
      lis.every((li) => {
        const [a, b] = li.children;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return ra.right <= rb.left + 1 || ra.bottom <= rb.top + 1 || rb.bottom <= ra.top + 1;
      }),
    );
    expect(noOverlap, `width ${width}`).toBe(true);
  }
});

// --- the visual contract: the row follows the panel's own edges --------------------------------

// Left and right of the first line of the text inside a node, as painted.
const glyphs = (sel) =>
  `(() => { const n = document.querySelector(${JSON.stringify(sel)}); const r = document.createRange(); r.selectNodeContents(n); const b = r.getClientRects()[0]; return { left: b.left, right: [...r.getClientRects()].reduce((m, x) => Math.max(m, x.right), 0) }; })()`;

for (const [width, mode] of [[1280, "light"], [1280, "dark"], [390, "light"], [390, "dark"]]) {
  test(`the row aligns with the head, the footer and the column at ${width}px, ${mode}`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" }); // the chevron's turn would be measured half way
    await setup(context, page);
    await page.evaluate((m) => document.documentElement.setAttribute("data-color-mode", m), mode);
    await openPanel(page);
    await summary(page).click();
    const g = (sel) => page.evaluate(glyphs(sel));
    const rect = (sel) => page.locator(sel).evaluate((n) => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; });
    const headTitle = await g("#ghgs-panel .ghgs-head strong");
    const title = await g("#ghgs-recent .ghgs-recent-title");
    const footText = await g("#ghgs-panel .ghgs-foot span");
    const footLink = await g("#ghgs-panel .ghgs-foot a");
    const chev = await rect("#ghgs-recent .ghgs-recent-chev");
    expect(Math.abs(title.left - headTitle.left), "title vs head").toBeLessThanOrEqual(1);
    expect(Math.abs(chev.x - footText.left), "chevron vs footer text").toBeLessThanOrEqual(1);
    const state = await g("#ghgs-recent .ghgs-recent-state");
    expect(Math.abs(state.right - footLink.right), "summary text right edge").toBeLessThanOrEqual(1);
    for (const name of await page.locator("#ghgs-recent .ghgs-list li > span:first-child").all()) {
      const l = await name.evaluate((n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getClientRects()[0].left; });
      expect(Math.abs(l - footText.left), "service name").toBeLessThanOrEqual(1);
    }
    for (const t of await page.locator("#ghgs-recent .ghgs-list .ghgs-comp-state").all()) {
      const r = await t.evaluate((n) => { const rg = document.createRange(); rg.selectNodeContents(n); return Math.max(...[...rg.getClientRects()].map((x) => x.right)); });
      expect(Math.abs(r - footLink.right), "line right edge").toBeLessThanOrEqual(1);
    }
    const foot = await rect("#ghgs-panel .ghgs-foot");
    const r = await rect("#ghgs-recent");
    expect(r.w / foot.w).toBeGreaterThanOrEqual(0.99);
    const prev = await page.locator("#ghgs-recent").evaluate((n) => n.previousElementSibling.getBoundingClientRect().bottom);
    expect(Math.abs(r.y - prev - 12), "gap above the row").toBeLessThanOrEqual(1);
    const rule = await page.locator("#ghgs-recent").evaluate((n) => { const c = getComputedStyle(n); return { w: c.borderTopWidth, pad: c.paddingTop }; });
    expect(rule).toEqual({ w: "1px", pad: "8px" });
    const m = await panel(page).evaluate((p) => ({ sw: p.scrollWidth, cw: p.clientWidth }));
    expect(m.sw).toBe(m.cw);
    expect(await panel(page).evaluate((p) => p.getBoundingClientRect().width)).toBe(360);
  });
}

test("the title is 14px / 600 like the panel head's, and the summary text the panel's 12px muted", async ({ page, context }) => {
  await setup(context, page);
  await openPanel(page);
  const css = (sel) => page.locator(sel).evaluate((n) => { const c = getComputedStyle(n); return { size: c.fontSize, weight: c.fontWeight }; });
  expect(await css("#ghgs-recent .ghgs-recent-title")).toEqual({ size: "14px", weight: "600" });
  expect((await css("#ghgs-panel .ghgs-head strong")).size).toBe("14px");
  expect((await css("#ghgs-recent .ghgs-recent-state")).size).toBe("12px");
  await summary(page).click();
  for (const l of await row(page).locator(".ghgs-recent-link").all()) expect((await l.evaluate((n) => getComputedStyle(n).fontSize)), "link size").toBe("12px");
});

test("only summary.json and incidents.json reach githubstatus.com; nothing reaches mrshu or the uptime page", async ({ page, context }) => {
  const { log, incidentsLog, otherLog } = await setup(context, page);
  const mrshu = [];
  await context.route("https://mrshu.github.io/**", (route) => { mrshu.push(route.request().url()); return route.abort(); });
  await openPanel(page);
  await summary(page).click();
  await expect(row(page)).toContainText("Incidents published by GitHub");
  await page.waitForTimeout(500);
  expect(otherLog).toEqual([]);
  expect(mrshu).toEqual([]);
  expect(log.length).toBeGreaterThanOrEqual(1);
  expect(incidentsLog).toHaveLength(1);
  expect(incidentsLog[0].url).toBe("https://www.githubstatus.com/api/v2/incidents.json");
  for (const h of ["cookie", "authorization", "referer"]) expect(incidentsLog[0].headers[h], h).toBeUndefined();
});

test("feature off: no row, no panel, no incidents request", async ({ page, context }) => {
  const { incidentsLog, log } = await setup(context, page, { storage: { ghgsEnabled: false } });
  await page.waitForTimeout(800);
  await expect(dot(page)).toHaveCount(0);
  await expect(row(page)).toHaveCount(0);
  expect(incidentsLog).toHaveLength(0);
  expect(log).toHaveLength(0);
});
