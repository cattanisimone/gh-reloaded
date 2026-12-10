// E2E: the dependency graph's Graph | Gantt switch and the default-view
// setting — which view a graph opens in, what the switch changes (only the
// graph on screen, never storage), and that an explicit choice survives what
// GitHub does to the page. The Gantt's own layout is in
// dependency-graph-gantt-layout.spec.js, its data states in
// dependency-graph-gantt-states.spec.js.
import { test, expect, routeGithub, routeApi, seedStorage, backgroundWorker } from "./support/extension.js";
import { ganttApi, logged, MAIN, GANTT_URL } from "./support/gantt.js";

const switchBtn = (root, view) => root.locator(`.ghdg-view-btn[data-view="${view}"]`);
const pressed = async (root) => ({
  graph: await switchBtn(root, "graph").getAttribute("aria-pressed"),
  gantt: await switchBtn(root, "gantt").getAttribute("aria-pressed"),
});
const stored = (worker) => worker.evaluate(() => chrome.storage.local.get(null));

async function open(context, page, { storage = {}, handlers = ganttApi(MAIN), url = GANTT_URL, fixture = "issue.html", transform } = {}) {
  if (Object.keys(storage).length) await seedStorage(context, storage);
  await routeApi(context, handlers);
  await routeGithub(context, fixture, { transform });
  await page.goto(url);
  return page.locator("#ghdg-root");
}

test("opens on Graph with the setting untouched: the node view is unchanged and the node-only controls show", async ({ context, page }) => {
  const root = await open(context, page);
  await expect(root.locator(".ghdg-node")).toHaveCount(8);
  expect(await pressed(root)).toEqual({ graph: "true", gantt: "false" });
  await expect(root.locator(".ghdg-gantt")).toHaveCount(0);
  for (const sel of [".ghdg-align-select", ".ghdg-mode-select", ".ghdg-transitive-toggle", ".ghdg-refresh-btn", ".ghdg-fs-btn"]) {
    await expect(root.locator(sel)).toBeVisible();
  }
  // The node view's geometry for this fixture (the layout code is untouched by the Gantt change).
  const geom = await root.evaluate((r) => {
    const st = r.querySelector(".ghdg-graph-stage");
    return {
      width: st.style.width,
      height: parseFloat(st.style.height),
      nodes: Object.fromEntries([...r.querySelectorAll(".ghdg-node")].map((n) => [n.dataset.id, [n.style.left, n.style.top]])),
      header: r.querySelector(".ghdg-header").getBoundingClientRect().height,
    };
  });
  expect(geom.width).toBe("1054px");
  expect(geom.height).toBeCloseTo(258.4, 0);
  expect(geom.nodes).toEqual({
    130: ["24px", "150.4px"], 119: ["24px", "48px"], 120: ["238px", "48px"], 121: ["238px", "150px"],
    123: ["452px", "150px"], 122: ["452px", "48px"], 124: ["666px", "48px"], 126: ["880px", "48px"],
  });
  // The select's native height follows the platform's font: 62 on macOS, 61 on Linux.
  expect(Math.abs(geom.header - 62)).toBeLessThanOrEqual(1);
});

test("an unknown stored setting opens on Graph", async ({ context, page }) => {
  const root = await open(context, page, { storage: { ghdgDefaultView: "timeline" } });
  await expect(root.locator(".ghdg-node")).toHaveCount(8);
  expect(await pressed(root)).toEqual({ graph: "true", gantt: "false" });
});

test("setting Gantt opens Gantt; the switch is local: Graph, back, no storage write, no request, and a reload reopens on the setting", async ({ context, page }) => {
  const worker = await backgroundWorker(context);
  const requests = [];
  const root = await open(context, page, { storage: { ghdgDefaultView: "gantt" }, handlers: logged(ganttApi(MAIN, { statusErrors: {} }), requests) });
  await expect.poll(() => requests.length).toBeGreaterThan(20); // the load itself reached the mocked boundary
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  expect(await pressed(root)).toEqual({ graph: "false", gantt: "true" });
  // Node-only controls are hidden in Gantt; refresh and full screen stay.
  for (const sel of [".ghdg-align-select", ".ghdg-mode-select", ".ghdg-transitive-toggle"]) await expect(root.locator(sel)).toBeHidden();
  for (const sel of [".ghdg-refresh-btn", ".ghdg-fs-btn"]) await expect(root.locator(sel)).toBeVisible();
  const before = requests.length;

  await switchBtn(root, "graph").click();
  await expect(root.locator(".ghdg-node")).toHaveCount(8);
  await expect(root.locator(".ghdg-gantt")).toHaveCount(0);
  expect(await pressed(root)).toEqual({ graph: "true", gantt: "false" });
  for (const sel of [".ghdg-align-select", ".ghdg-mode-select", ".ghdg-transitive-toggle"]) await expect(root.locator(sel)).toBeVisible();
  await switchBtn(root, "gantt").click();
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);

  await page.waitForTimeout(500);
  expect(requests.length).toBe(before); // switching never asks GitHub for anything
  expect(await stored(worker)).toEqual({ ghdgDefaultView: "gantt" }); // and never writes the setting

  await switchBtn(root, "graph").click();
  await page.reload();
  const again = page.locator("#ghdg-root");
  await expect(again.locator(".ghdg-gantt-bar")).toHaveCount(7);
  expect(await pressed(again)).toEqual({ graph: "false", gantt: "true" });
});

test("the node-only controls keep their values across a visit to Gantt", async ({ context, page }) => {
  const root = await open(context, page);
  await expect(root.locator(".ghdg-node")).toHaveCount(8);
  await root.locator(".ghdg-align-select").selectOption("left");
  await root.locator(".ghdg-mode-select").selectOption("off");
  await root.locator(".ghdg-transitive-check").uncheck();
  await switchBtn(root, "gantt").click();
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  await switchBtn(root, "graph").click();
  await expect(root.locator(".ghdg-align-select")).toHaveValue("left");
  await expect(root.locator(".ghdg-mode-select")).toHaveValue("off");
  await expect(root.locator(".ghdg-transitive-check")).not.toBeChecked();
});

test("issue A on Gantt → issue B (the setting's view) → Back to A opens on the setting again", async ({ context, page }) => {
  const root = await open(context, page, { storage: { ghdgDefaultView: "gantt" } });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  await switchBtn(root, "graph").click(); // an explicit choice on A…
  await expect(root.locator(".ghdg-node")).toHaveCount(8);

  await page.evaluate(() => history.pushState({}, "", "/acme/web/issues/2")); // …is not carried to B
  const rootB = page.locator("#ghdg-root");
  await expect(rootB.locator(".ghdg-status")).toContainText("No sub-issues found.");
  expect(await pressed(rootB)).toEqual({ graph: "false", gantt: "true" });

  await page.goBack();
  const rootA = page.locator("#ghdg-root");
  await expect(rootA.locator(".ghdg-gantt-bar")).toHaveCount(7);
  expect(await pressed(rootA)).toEqual({ graph: "false", gantt: "true" });
  await page.goForward();
  await expect(page.locator("#ghdg-root .ghdg-status")).toContainText("No sub-issues found.");
});

test("an explicit choice survives GitHub re-rendering the same issue, and resets on another issue", async ({ context, page }) => {
  const worker = await backgroundWorker(context);
  const root = await open(context, page, { storage: { ghdgDefaultView: "gantt" } });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  await switchBtn(root, "graph").click();
  await expect(root.locator(".ghdg-node")).toHaveCount(8);

  // A Turbo re-render wipes the card without changing the URL.
  await page.evaluate(() => {
    document.getElementById("ghdg-root").remove();
    document.dispatchEvent(new Event("turbo:render"));
  });
  const rebuilt = page.locator("#ghdg-root");
  await expect(rebuilt.locator(".ghdg-node")).toHaveCount(8);
  expect(await pressed(rebuilt)).toEqual({ graph: "true", gantt: "false" });
  await expect(rebuilt.locator(".ghdg-gantt")).toHaveCount(0);

  await page.evaluate(() => history.pushState({}, "", "/acme/web/issues/2"));
  await expect(page.locator("#ghdg-root .ghdg-status")).toContainText("No sub-issues found.");
  expect(await pressed(page.locator("#ghdg-root"))).toEqual({ graph: "false", gantt: "true" }); // the setting again
  expect(await stored(worker)).toEqual({ ghdgDefaultView: "gantt" });
});

test("the mirror case: setting Graph, click Gantt, a re-render keeps Gantt", async ({ context, page }) => {
  const root = await open(context, page);
  await expect(root.locator(".ghdg-node")).toHaveCount(8);
  await switchBtn(root, "gantt").click();
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  await page.evaluate(() => {
    document.getElementById("ghdg-root").remove();
    document.dispatchEvent(new Event("turbo:render"));
  });
  const rebuilt = page.locator("#ghdg-root");
  await expect(rebuilt.locator(".ghdg-gantt-bar")).toHaveCount(7);
  expect(await pressed(rebuilt)).toEqual({ graph: "false", gantt: "true" });
});

test("Projects side panel: a Gantt choice is dropped when the panel is closed and reopened (a new graph, on the setting)", async ({ context, page }) => {
  const panel = "https://github.com/orgs/acme/projects/1/views/1?pane=issue&issue=acme%7Cweb%7C1";
  const addSection = (html) => html.replace("</body>", '<div role="dialog" aria-label="Side panel"><section><h3>Sub-issues</h3></section></div></body>');
  const root = await open(context, page, { url: panel, fixture: "project-issue-panel.html", transform: addSection });
  await expect(root.locator(".ghdg-node")).toHaveCount(8);
  await switchBtn(root, "gantt").click();
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);

  await page.evaluate(() => history.pushState({}, "", "/orgs/acme/projects/1/views/1")); // panel closed
  await expect(page.locator("#ghdg-root")).toHaveCount(0);
  await page.evaluate(() => history.pushState({}, "", "/orgs/acme/projects/1/views/1?pane=issue&issue=acme%7Cweb%7C1")); // reopened
  const reopened = page.locator("#ghdg-root");
  await expect(reopened.locator(".ghdg-node")).toHaveCount(8);
  expect(await pressed(reopened)).toEqual({ graph: "true", gantt: "false" });
});

test("full screen shares the view with the card: the choice made in either is the other's", async ({ context, page }) => {
  const root = await open(context, page, { storage: { ghdgDefaultView: "gantt" } });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  await root.locator(".ghdg-fs-btn").click();
  const fs = page.locator("#ghdg-fs");
  await expect(fs.locator(".ghdg-gantt-bar")).toHaveCount(7);
  expect(await pressed(fs)).toEqual({ graph: "false", gantt: "true" });
  await expect(fs.locator(".ghdg-header-controls > :first-child")).toHaveClass(/ghdg-view-switch/);

  await switchBtn(fs, "graph").click();
  await expect(fs.locator(".ghdg-node")).toHaveCount(8);
  await expect(root.locator(".ghdg-node")).toHaveCount(8); // the card behind it follows
  await switchBtn(fs, "gantt").click();
  await expect(fs.locator(".ghdg-gantt-bar")).toHaveCount(7);
  await fs.locator(".ghdg-close-btn").click();
  await expect(page.locator("#ghdg-fs")).toHaveCount(0);
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7); // closing keeps the chosen view on the card
});

test("full screen: Escape after a selection and a switch to Gantt closes the view at once; the full-screen Gantt reserves its scrollbar gutter", async ({ context, page }) => {
  const root = await open(context, page);
  await expect(root.locator(".ghdg-node")).toHaveCount(8);
  await root.locator(".ghdg-fs-btn").click();
  const fs = page.locator("#ghdg-fs");
  await fs.locator('.ghdg-node[data-id="119"]').click();
  await expect(fs.locator(".ghdg-node.is-dimmed").first()).toBeAttached();
  await switchBtn(fs, "gantt").click();
  await expect(fs.locator(".ghdg-gantt-bar")).toHaveCount(7);
  // Headless Chromium hides scrollbars, so the rule itself is asserted: the
  // vertical scrollbar of a tall chart must not narrow the measured width.
  expect(await fs.locator(".ghdg-gantt").evaluate((el) => getComputedStyle(el).scrollbarGutter)).toBe("stable");
  await page.keyboard.press("Escape");
  await expect(page.locator("#ghdg-fs")).toHaveCount(0);
});

test("renders nothing, in either view, when the feature is disabled", async ({ context, page }) => {
  await open(context, page, { storage: { ghdgEnabled: false, ghdgDefaultView: "gantt" } });
  await page.waitForTimeout(1500);
  await expect(page.locator("#ghdg-root")).toHaveCount(0);
});

const SUBS_PATH = "/repos/acme/web/issues/1/sub_issues";
const subsJson = (subs) => ganttApi(subs).find((h) => h.match(SUBS_PATH)).json;
const fieldsOf = (n, effort) => [
  { issue_field_name: "Effort", value: effort, single_select_option: null },
  { issue_field_name: "Team", value: null, single_select_option: { name: "Data", color: "BLUE" } },
];

test("a failed refresh keeps the Gantt: the retry notice appears above, the bars stay and the view stays Gantt", async ({ context, page }) => {
  let sub = 0;
  const handlers = ganttApi(MAIN, {
    handlers: [{ match: (p) => p === SUBS_PATH, status: () => (++sub === 1 ? 200 : 500), json: () => (sub === 1 ? subsJson(MAIN) : { message: "boom" }) }],
  });
  const root = await open(context, page, { storage: { ghdgDefaultView: "gantt" }, handlers });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  const boxes = () => root.locator(".ghdg-gantt-bar rect[data-box]").evaluateAll((els) => els.map((e) => [e.getAttribute("x"), e.getAttribute("width")]));
  const bars = await boxes();

  await root.locator(".ghdg-refresh-btn").click();
  const notice = root.locator(".ghdg-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("Couldn’t refresh the dependency graph");
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  expect(await boxes()).toEqual(bars);
  expect(await pressed(root)).toEqual({ graph: "false", gantt: "true" });
  // The notice sits above the Gantt body.
  const [n, b] = await Promise.all([notice.boundingBox(), root.locator(".ghdg-body").boundingBox()]);
  expect(n.y + n.height).toBeLessThanOrEqual(b.y + 1);
});

test("auto-refresh keeps the view and the scroll position, and redraws a changed bar", async ({ context, page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  let changed = false; // flipped by the test once the scroll is set: the next refresh brings a new Effort
  const handlers = ganttApi(MAIN, {
    handlers: [{ match: (p) => p === "/repos/acme/web/issues/119/issue-field-values", json: () => fieldsOf(119, changed ? 4 : 3) }],
  });
  const root = await open(context, page, { storage: { ghdgDefaultView: "gantt", ghdgAutoRefreshMs: 250 }, handlers });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  // The card is 464px wide at an 800px viewport on live github.com (the fixture page is wider).
  await page.addStyleTag({ content: "#ghdg-root { box-sizing: border-box; width: 464px; }" });
  const scroller = root.locator(".ghdg-gantt-scroll");
  await expect.poll(() => scroller.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(178);
  // Auto-refresh replaces the scroller every 250ms, so the scroll is set and watched inside the page
  // (a locator can resolve to the old node for one call and the new one for the next).
  // From the moment of the set, every scroller the page shows, old or new, must stay at 120.
  await page.evaluate(() => {
    const seen = new Set();
    const samples = [];
    const cur = document.querySelector(".ghdg-gantt-scroll");
    cur.scrollLeft = 120;
    window.__ghdgScroll = { seen, samples };
    window.__ghdgScrollTimer = setInterval(() => {
      const e = document.querySelector(".ghdg-gantt-scroll");
      if (!e) return;
      seen.add(e);
      samples.push(e.scrollLeft);
    }, 4);
    seen.add(cur);
  });
  const widthOf = () => root.locator('.ghdg-gantt-bar[data-id="119"] rect[data-box]').getAttribute("width");
  const w0 = Number(await widthOf());
  // A few refreshes with the same data: the scroll holds on the redrawn chart.
  await expect.poll(() => page.evaluate(() => window.__ghdgScroll.seen.size), { timeout: 15000 }).toBeGreaterThanOrEqual(3);
  changed = true;

  await expect.poll(async () => Number(await widthOf()), { timeout: 15000 }).not.toBe(w0); // Effort 3 → 4: redrawn
  expect(await pressed(root)).toEqual({ graph: "false", gantt: "true" });
  await expect.poll(() => page.evaluate(() => window.__ghdgScroll.seen.size), { timeout: 15000 }).toBeGreaterThanOrEqual(4);
  const { samples } = await page.evaluate(() => {
    clearInterval(window.__ghdgScrollTimer);
    return { samples: window.__ghdgScroll.samples };
  });
  expect(samples.length).toBeGreaterThan(10);
  expect(samples.filter((v) => Math.abs(v - 120) > 1)).toEqual([]);
});
