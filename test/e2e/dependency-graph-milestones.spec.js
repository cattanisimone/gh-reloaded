// E2E: the dependency graph's "Milestone boxes" checkbox — when it is offered,
// that it is remembered like Hide transitive dependencies, that off (and saved
// on with no milestone anywhere) is today's graph, and what the boxes, labels
// and arrows look like with it on (embedded, full screen, dark, 390 px).
// The bands and boxes themselves are covered by test/unit/dependency-graph-milestones.test.js.
import { test, expect, routeGithub, routeApi, seedStorage, backgroundWorker } from "./support/extension.js";
import { ganttApi, logged, MS, GANTT_URL } from "./support/gantt.js";

const LAUNCH = { id: 13, number: 3, title: "Launch", due_on: null };
const OTHER = "https://api.github.com/repos/acme/other";

// Three milestones with due dates (M0 earlier than M1 earlier than M2) plus Launch without one, a closed card in
// M0, a card without a milestone blocked by an external issue, an arrow that skips columns (#11 → #15)
// and a critical path #11 → #12 → #14 → #15 → #16 across M1, M2 and Launch.
const SUBS = [
  { n: 11, title: "Define export schema", ms: MS.M1, effort: 3 },
  { n: 12, title: "Set up export queue", ms: MS.M1, effort: 5, deps: [11] },
  { n: 13, title: "Archive the old exporter", state: "closed", ms: MS.M0, effort: 2 },
  { n: 14, title: "CSV writer", ms: MS.M2, effort: 5, deps: [12] },
  { n: 15, title: "Email delivery", ms: MS.M2, effort: 3, deps: [14, 11] },
  { n: 16, title: "Load test", ms: LAUNCH, effort: 2, deps: [15] },
  { n: 17, title: "Write the runbook", ms: null, effort: 1 },
  { n: 18, title: "Prepare test data", ms: MS.M1, effort: 1 },
];
const withoutMilestones = (subs) => subs.map((s) => ({ ...s, ms: null }));
const externalBlocker = {
  match: (p) => p === "/repos/acme/web/issues/17/dependencies/blocked_by",
  json: [{ number: 90, title: "External blocker", state: "open", html_url: "https://github.com/acme/other/issues/90", repository_url: OTHER }],
};
const api = (subs = SUBS) => ganttApi(subs, { handlers: [externalBlocker] });

// A catch-all that answers from whichever handler set `get()` returns, so a refresh can bring different data.
function switchable(get) {
  const pick = (url) => get().find((h) => (typeof h.match === "function" ? h.match(url.pathname, url) : h.match.test(url.pathname)));
  return [
    {
      match: () => true,
      status: (url) => pick(url)?.status || 200,
      json: (url, req) => {
        const h = pick(url);
        if (!h) return url.pathname === "/graphql" ? { data: { repository: { issue: { projectItems: { nodes: [] } } } } } : [];
        return typeof h.json === "function" ? h.json(url, req) : h.json;
      },
    },
  ];
}

async function open(context, page, { storage = { ghdgHideTransitive: false }, handlers = api(), theme = "light", width = 1280 } = {}) {
  if (Object.keys(storage).length) await seedStorage(context, storage);
  await routeApi(context, handlers);
  await routeGithub(context, "issue.html", { transform: (html) => html.replace('data-color-mode="light"', `data-color-mode="${theme}"`) });
  await page.setViewportSize({ width, height: 900 });
  await page.goto(GANTT_URL);
  return page.locator("#ghdg-root");
}

const check = (root) => root.locator(".ghdg-milestone-check");
const stored = (worker) => worker.evaluate(() => chrome.storage.local.get(null));

// The geometry of the node view as the page lays it out (embedded: card 150 × 84).
const geometry = (root) =>
  root.evaluate((r) => {
    const stage = r.querySelector(".ghdg-graph-stage");
    const rect = (el) => ({ x: parseFloat(el.style.left), y: parseFloat(el.style.top), w: parseFloat(el.style.width) || el.offsetWidth, h: parseFloat(el.style.height) || el.offsetHeight });
    return {
      width: stage.style.width,
      height: parseFloat(stage.style.height),
      nodes: Object.fromEntries([...r.querySelectorAll(".ghdg-node")].map((n) => [n.dataset.id, rect(n)])),
      edges: [...r.querySelectorAll("path.ghdg-edge")].map((p) => `${p.dataset.from}>${p.dataset.to}${p.classList.contains("is-critical") ? "*" : ""}:${p.getAttribute("d")}`),
      boxes: [...r.querySelectorAll(".ghdg-milestone-box")].map((b) => ({ key: b.dataset.milestone, ...rect(b) })),
      labels: [...r.querySelectorAll(".ghdg-milestone-label")].map((l) => l.textContent),
      layers: [...stage.children].map((c) => c.className.baseVal ?? c.className),
    };
  });

const colOf = (g, id) => g.nodes[id].x;

// ---- the control ------------------------------------------------------------------------------

test("Milestone boxes follows Hide transitive dependencies when a sub-issue has a milestone, unchecked on a first visit", async ({ context, page }) => {
  const root = await open(context, page);
  await expect(root.locator(".ghdg-node")).toHaveCount(9);
  const hide = root.locator(".ghdg-transitive-toggle");
  const boxes = root.locator(".ghdg-milestone-toggle");
  await expect(boxes).toBeVisible();
  await expect(boxes).toHaveText("Milestone boxes");
  await expect(check(root)).not.toBeChecked();
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(0);
  // the order of the controls: ... Hide transitive dependencies, Milestone boxes, refresh
  const order = await root.locator(".ghdg-header-controls > *").evaluateAll((els) => els.filter((e) => !e.hidden).map((e) => e.className.split(" ")[0]));
  expect(order.slice(-4)).toEqual(["ghdg-transitive-toggle", "ghdg-milestone-toggle", "ghdg-icon-btn", "ghdg-icon-btn"]);
  // as native-looking as its neighbour: same height and baseline, 6px apart, no margin
  const a = await hide.evaluate((e) => ({ r: e.getBoundingClientRect().toJSON(), t: e.querySelector("span").getBoundingClientRect().toJSON() }));
  const b = await boxes.evaluate((e) => ({ r: e.getBoundingClientRect().toJSON(), t: e.querySelector("span").getBoundingClientRect().toJSON(), m: getComputedStyle(e).margin }));
  expect(Math.abs(a.r.height - b.r.height)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(a.t.bottom - b.t.bottom)).toBeLessThanOrEqual(1);
  expect(Math.abs(b.r.left - a.r.right - 6)).toBeLessThanOrEqual(0.5);
  expect(b.m).toBe("0px");
});

test("no milestone anywhere: the control bar is unchanged and the checkbox is hidden", async ({ context, page }) => {
  const root = await open(context, page, { handlers: api(withoutMilestones(SUBS)) });
  await expect(root.locator(".ghdg-node")).toHaveCount(9);
  await expect(root.locator(".ghdg-milestone-toggle")).toBeHidden();
  const visible = await root.locator(".ghdg-header-controls > *").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.className.split(" ")[0]));
  expect(visible).toEqual(["ghdg-view-switch", "ghdg-align-select", "ghdg-mode-select", "ghdg-transitive-toggle", "ghdg-icon-btn", "ghdg-icon-btn"]);
});

test("a milestone only on an external card does not offer the checkbox", async ({ context, page }) => {
  const external = {
    match: (p) => p === "/repos/acme/web/issues/17/dependencies/blocked_by",
    json: [{ number: 90, title: "External blocker", state: "open", html_url: "https://github.com/acme/other/issues/90", repository_url: OTHER, milestone: MS.M1 }],
  };
  const root = await open(context, page, { handlers: ganttApi(withoutMilestones(SUBS), { handlers: [external] }) });
  await expect(root.locator(".ghdg-node")).toHaveCount(9);
  await expect(root.locator(".ghdg-milestone-toggle")).toBeHidden();
});

test("the checkbox is hidden in Gantt and comes back in Graph with its value", async ({ context, page }) => {
  const root = await open(context, page, { storage: { ghdgHideTransitive: false, ghdgMilestoneBoxes: true } });
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  await root.locator('.ghdg-view-btn[data-view="gantt"]').click();
  await expect(root.locator(".ghdg-gantt-bar").first()).toBeVisible();
  await expect(root.locator(".ghdg-milestone-toggle")).toBeHidden();
  await root.locator('.ghdg-view-btn[data-view="graph"]').click();
  await expect(root.locator(".ghdg-milestone-toggle")).toBeVisible();
  await expect(check(root)).toBeChecked();
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
});

// ---- off is today -----------------------------------------------------------------------------

test("toggle off: the same geometry as the graph without milestone data, no box element", async ({ context, page }) => {
  let data = api(withoutMilestones(SUBS));
  const root = await open(context, page, { handlers: switchable(() => data) });
  await expect(root.locator(".ghdg-node")).toHaveCount(9);
  const plain = await geometry(root);
  data = api(SUBS);
  await root.locator(".ghdg-refresh-btn").click();
  await expect(root.locator(".ghdg-milestone-toggle")).toBeVisible(); // the milestones arrived
  await expect(check(root)).not.toBeChecked();
  const off = await geometry(root);
  expect(off.nodes).toEqual(plain.nodes);
  expect(off.height).toBe(plain.height);
  expect(off.width).toBe(plain.width);
  // the order of the arrows is the order GitHub's answers came back in (it varies from load to load): compare the paths
  expect([...off.edges].sort()).toEqual([...plain.edges].sort());
  expect(off.boxes).toEqual([]);
  expect(off.layers).toEqual(plain.layers);
});

test("saved on with no milestone anywhere: checkbox hidden, today's geometry; the boxes come back with a milestone", async ({ context, page }) => {
  const worker = await backgroundWorker(context);
  let data = api(withoutMilestones(SUBS));
  const root = await open(context, page, { storage: { ghdgHideTransitive: false, ghdgMilestoneBoxes: true }, handlers: switchable(() => data) });
  await expect(root.locator(".ghdg-node")).toHaveCount(9);
  await expect(root.locator(".ghdg-milestone-toggle")).toBeHidden();
  const plain = await geometry(root);
  expect(plain.boxes).toEqual([]);
  expect(plain.layers).toEqual(["ghdg-edges", "ghdg-nodes"]);
  // the same graph with the saved value false: card rects, stage height and the paths are equal
  await seedStorage(context, { ghdgHideTransitive: false, ghdgMilestoneBoxes: false });
  await page.reload();
  const off = page.locator("#ghdg-root");
  await expect(off.locator(".ghdg-node")).toHaveCount(9);
  const asOff = await geometry(off);
  expect(plain.nodes).toEqual(asOff.nodes);
  expect(plain.height).toBe(asOff.height);
  expect([...plain.edges].sort()).toEqual([...asOff.edges].sort());
  // and with the saved value true again, a refresh that brings a milestone shows the checkbox checked and draws the boxes
  await seedStorage(context, { ghdgHideTransitive: false, ghdgMilestoneBoxes: true });
  await page.reload();
  const again = page.locator("#ghdg-root");
  await expect(again.locator(".ghdg-node")).toHaveCount(9);
  await expect(again.locator(".ghdg-milestone-box")).toHaveCount(0);
  data = api(SUBS);
  await again.locator(".ghdg-refresh-btn").click();
  await expect(again.locator(".ghdg-milestone-toggle")).toBeVisible();
  await expect(check(again)).toBeChecked();
  await expect(again.locator(".ghdg-milestone-box")).toHaveCount(4);
  expect((await stored(worker)).ghdgMilestoneBoxes).toBe(true); // the value was kept the whole time
});

test("toggling keeps the arrows' incoming order off, and moves only the critical ones last on", async ({ context, page }) => {
  const root = await open(context, page);
  await expect(root.locator(".ghdg-node")).toHaveCount(9);
  const order = () => root.locator("path.ghdg-edge").evaluateAll((ps) => ps.map((p) => `${p.dataset.from}>${p.dataset.to}${p.classList.contains("is-critical") ? "*" : ""}`));
  const off = await order();
  await check(root).check();
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  const on = await order();
  expect(on).toEqual([...off.filter((e) => !e.endsWith("*")), ...off.filter((e) => e.endsWith("*"))]);
  await check(root).uncheck();
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(0);
  expect(await order()).toEqual(off); // back to the incoming order, not the one with the critical arrows last
});

// ---- persistence ------------------------------------------------------------------------------

test("the checked state survives a reload exactly like Hide transitive dependencies", async ({ context, page }) => {
  const worker = await backgroundWorker(context);
  const root = await open(context, page, { storage: {} });
  await expect(root.locator(".ghdg-node")).toHaveCount(9);
  expect(await stored(worker)).toEqual({}); // nothing is written by looking
  await check(root).check();
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  await expect.poll(async () => (await stored(worker)).ghdgMilestoneBoxes).toBe(true);
  await root.locator(".ghdg-transitive-check").uncheck();
  await expect.poll(async () => (await stored(worker)).ghdgHideTransitive).toBe(false);
  await page.reload();
  const again = page.locator("#ghdg-root");
  await expect(again.locator(".ghdg-node")).toHaveCount(9);
  await expect(check(again)).toBeChecked();
  await expect(again.locator(".ghdg-transitive-check")).not.toBeChecked();
  await expect(again.locator(".ghdg-milestone-box")).toHaveCount(4);
  await check(again).uncheck();
  await expect(again.locator(".ghdg-milestone-box")).toHaveCount(0);
  await expect.poll(async () => (await stored(worker)).ghdgMilestoneBoxes).toBe(false);
});

test("embedded and full screen stay in sync", async ({ context, page }) => {
  const root = await open(context, page);
  await expect(root.locator(".ghdg-node")).toHaveCount(9);
  await root.locator(".ghdg-fs-btn").click();
  const fs = page.locator("#ghdg-fs");
  await expect(fs.locator(".ghdg-node")).toHaveCount(9);
  await expect(fs.locator(".ghdg-milestone-toggle")).toBeVisible();
  await expect(fs.locator(".ghdg-milestone-box")).toHaveCount(0);
  await check(fs).check();
  await expect(fs.locator(".ghdg-milestone-box")).toHaveCount(4);
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  await expect(check(root)).toBeChecked();
  // full-screen dims: 210 × 116 cards, a 28px header strip, 12px of padding around the cards
  const g = await geometry(fs);
  for (const b of g.boxes) {
    const inside = Object.values(g.nodes).filter((n) => n.x >= b.x && n.x + n.w <= b.x + b.w && n.y >= b.y && n.y + n.h <= b.y + b.h);
    expect(inside.length).toBeGreaterThan(0);
    expect(Math.min(...inside.map((n) => n.y)) - b.y).toBeCloseTo(28, 1);
    expect(Math.min(...inside.map((n) => n.x)) - b.x).toBeCloseTo(12, 1);
  }
  await fs.locator(".ghdg-close-btn").click();
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4); // closing keeps the state
});

// ---- the boxes --------------------------------------------------------------------------------

test("boxes on: every card keeps its column, one labelled dashed box per milestone, bands in due-date order", async ({ context, page }) => {
  const root = await open(context, page);
  await expect(root.locator(".ghdg-node")).toHaveCount(9);
  const before = await geometry(root);
  await check(root).check();
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  const on = await geometry(root);
  for (const id of Object.keys(before.nodes)) expect(colOf(on, id)).toBe(colOf(before, id)); // columns unchanged
  expect(on.height).toBeGreaterThan(before.height);
  expect(on.width).toBe(before.width);
  expect(on.labels).toEqual(["M0 Archive · due Dec 1, 2025", "M1 Foundations · due Mar 1, 2026", "M2 Integration · due Jun 1, 2026", "Launch"]);
  // the order of the boxes top to bottom is the Gantt's order
  expect(on.boxes.map((b) => b.y)).toEqual([...on.boxes.map((b) => b.y)].sort((x, y) => x - y));
  // each box encloses all and only its milestone's cards (closed card #13 included); #17 and the external card stay out of every box
  const cardsIn = (b) => Object.entries(on.nodes).filter(([, n]) => n.x < b.x + b.w && n.x + n.w > b.x && n.y < b.y + b.h && n.y + n.h > b.y).map(([id]) => id).sort();
  const byLabel = Object.fromEntries(on.boxes.map((b, i) => [on.labels[i], cardsIn(b)]));
  expect(byLabel).toEqual({
    "M0 Archive · due Dec 1, 2025": ["13"],
    "M1 Foundations · due Mar 1, 2026": ["11", "12", "18"],
    "M2 Integration · due Jun 1, 2026": ["14", "15"],
    Launch: ["16"],
  });
  const lastBoxBottom = Math.max(...on.boxes.map((b) => b.y + b.h));
  for (const id of Object.keys(on.nodes).filter((i) => !["11", "12", "13", "14", "15", "16", "18"].includes(i))) expect(on.nodes[id].y).toBeGreaterThanOrEqual(lastBoxBottom);
  // no two boxes overlap
  for (let i = 0; i < on.boxes.length; i++) {
    for (let j = i + 1; j < on.boxes.length; j++) {
      const a = on.boxes[i];
      const b = on.boxes[j];
      expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
  }
  // look: 1.5px dashed muted border, 10px radius, no fill; the label has a solid background
  const style = await root.locator(".ghdg-milestone-box").first().evaluate((e) => {
    const s = getComputedStyle(e);
    return { w: s.borderTopWidth, style: s.borderTopStyle, color: s.borderTopColor, radius: s.borderTopLeftRadius, bg: s.backgroundColor, events: s.pointerEvents };
  });
  // the border is 1.5px in the stylesheet; Chrome snaps it to a whole device pixel at 1x
  expect(["1px", "1.5px"]).toContain(style.w);
  expect({ ...style, w: undefined }).toEqual({ w: undefined, style: "dashed", color: "rgb(101, 109, 118)", radius: "10px", bg: "rgba(0, 0, 0, 0)", events: "none" });
  const label = await root.locator(".ghdg-milestone-label").first().evaluate((e) => ({ bg: getComputedStyle(e).backgroundColor, weight: getComputedStyle(e).fontWeight, size: getComputedStyle(e).fontSize }));
  expect(label).toEqual({ bg: "rgb(255, 255, 255)", weight: "600", size: "11px" });
});

test("a box clears the cards by the header strip and the padding, embedded", async ({ context, page }) => {
  const root = await open(context, page, { storage: { ghdgHideTransitive: false, ghdgMilestoneBoxes: true } });
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  const g = await geometry(root);
  for (const b of g.boxes) {
    const inside = Object.values(g.nodes).filter((n) => n.x >= b.x && n.x + n.w <= b.x + b.w && n.y >= b.y && n.y + n.h <= b.y + b.h);
    expect(Math.min(...inside.map((n) => n.y)) - b.y).toBeCloseTo(24, 1);
    expect(Math.min(...inside.map((n) => n.x)) - b.x).toBeCloseTo(10, 1);
    expect(b.x + b.w - Math.max(...inside.map((n) => n.x + n.w))).toBeCloseTo(10, 1);
    expect(b.y + b.h - Math.max(...inside.map((n) => n.y + n.h))).toBeCloseTo(10, 1);
  }
});

test("the label is the top element at its centre; the labels layer follows the arrows layer", async ({ context, page }) => {
  const root = await open(context, page, { storage: { ghdgHideTransitive: false, ghdgMilestoneBoxes: true } });
  await expect(root.locator(".ghdg-milestone-label")).toHaveCount(4);
  const g = await geometry(root);
  expect(g.layers).toEqual(["ghdg-milestone-boxes", "ghdg-edges", "ghdg-milestone-labels", "ghdg-nodes"]);
  const tops = [];
  for (const label of await root.locator(".ghdg-milestone-label").all()) {
    await label.scrollIntoViewIfNeeded();
    tops.push(
      await label.evaluate((l) => {
        const r = l.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return hit === l || l.contains(hit);
      })
    );
  }
  expect(tops).toEqual([true, true, true, true]);
});

test("no edge path enters a card with the boxes on", async ({ context, page }) => {
  const root = await open(context, page, { storage: { ghdgHideTransitive: false, ghdgMilestoneBoxes: true } });
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  const hits = await root.evaluate((r) => {
    const cards = [...r.querySelectorAll(".ghdg-node")].map((n) => ({ id: n.dataset.id, x: parseFloat(n.style.left), y: parseFloat(n.style.top), w: n.offsetWidth, h: n.offsetHeight }));
    const out = [];
    for (const p of r.querySelectorAll("path.ghdg-edge")) {
      const len = p.getTotalLength();
      for (let i = 0; i <= 80; i++) {
        const pt = p.getPointAtLength((len * i) / 80);
        for (const c of cards) if (pt.x > c.x + 0.75 && pt.x < c.x + c.w - 0.75 && pt.y > c.y + 0.75 && pt.y < c.y + c.h - 0.75) out.push(`${p.dataset.from}>${p.dataset.to} in ${c.id}`);
      }
    }
    return out;
  });
  expect(hits).toEqual([]);
});

// ---- the critical path and the selection ---------------------------------------------------

test("critical arrows are the last ones, keep is-critical and join the first card to the last across boxes", async ({ context, page }) => {
  const root = await open(context, page, { storage: { ghdgHideTransitive: false, ghdgMilestoneBoxes: true } });
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  const classes = await root.locator("path.ghdg-edge").evaluateAll((ps) => ps.map((p) => [p.dataset.from, p.dataset.to, p.classList.contains("is-critical")]));
  const firstCritical = classes.findIndex((c) => c[2]);
  expect(firstCritical).toBeGreaterThan(0);
  expect(classes.slice(firstCritical).every((c) => c[2])).toBe(true);
  expect(classes.slice(0, firstCritical).some((c) => c[2])).toBe(false);
  expect(classes.filter((c) => c[2]).map((c) => `${c[0]}>${c[1]}`).sort()).toEqual(["11>12", "12>14", "14>15", "15>16"]);
  // the path is connected end to end: each arrow ends on the card the next one leaves
  const g = await geometry(root);
  const crit = g.edges.filter((e) => e.includes("*:"));
  expect(crit).toHaveLength(4);
  // the critical cards are first in their band (the card at the top of its column within the box)
  for (const b of g.boxes) {
    const inBox = Object.entries(g.nodes).filter(([, n]) => n.x >= b.x && n.x + n.w <= b.x + b.w && n.y >= b.y && n.y + n.h <= b.y + b.h);
    for (const [id, n] of inBox) {
      if (!["11", "12", "14", "15", "16"].includes(id)) continue;
      const sameColumn = inBox.filter(([, m]) => m.x === n.x);
      expect(Math.min(...sameColumn.map(([, m]) => m.y))).toBe(n.y);
    }
  }
});

test("selecting a card dims cards and arrows as today, never boxes or labels", async ({ context, page }) => {
  const root = await open(context, page, { storage: { ghdgHideTransitive: false, ghdgMilestoneBoxes: true } });
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  await root.locator('.ghdg-node[data-id="18"]').click();
  await expect(root.locator(".ghdg-node.is-dimmed").first()).toBeVisible();
  expect(await root.locator("path.ghdg-edge.is-dimmed").count()).toBeGreaterThan(0);
  const opacity = await root.evaluate((r) => ({
    boxes: [...r.querySelectorAll(".ghdg-milestone-box")].map((e) => getComputedStyle(e).opacity),
    labels: [...r.querySelectorAll(".ghdg-milestone-label")].map((e) => getComputedStyle(e).opacity),
  }));
  expect(opacity.boxes).toEqual(["1", "1", "1", "1"]);
  expect(opacity.labels).toEqual(["1", "1", "1", "1"]);
});

// ---- no new access, themes, widths --------------------------------------------------------------

test("toggling makes no request", async ({ context, page }) => {
  const log = [];
  const root = await open(context, page, { handlers: logged(api(), log) });
  await expect(root.locator(".ghdg-node")).toHaveCount(9);
  await expect.poll(() => log.length).toBeGreaterThan(20);
  await page.waitForTimeout(400);
  const before = log.length;
  await check(root).check();
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  await check(root).uncheck();
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(0);
  await page.waitForTimeout(400);
  expect(log.length).toBe(before);
});

test("dark theme: the box border and the label use the dark variables", async ({ context, page }) => {
  const root = await open(context, page, { storage: { ghdgHideTransitive: false, ghdgMilestoneBoxes: true }, theme: "dark" });
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  const s = await root.evaluate((r) => ({
    border: getComputedStyle(r.querySelector(".ghdg-milestone-box")).borderTopColor,
    bg: getComputedStyle(r.querySelector(".ghdg-milestone-label")).backgroundColor,
    text: getComputedStyle(r.querySelector(".ghdg-milestone-label")).color,
  }));
  expect(s).toEqual({ border: "rgb(139, 148, 158)", bg: "rgb(13, 17, 23)", text: "rgb(230, 237, 243)" });
});

test("a long title is ellipsized and the due date is kept, the whole text is the tooltip", async ({ context, page }) => {
  const long = { id: 31, number: 4, title: "A very long milestone title that does not fit its box at all, even with two columns", due_on: "2027-01-20T00:00:00Z" };
  const subs = [
    { n: 41, title: "Only card", ms: long, effort: 1 },
    { n: 42, title: "Other card", ms: MS.M1, effort: 1 },
  ];
  const root = await open(context, page, { storage: { ghdgMilestoneBoxes: true }, handlers: ganttApi(subs) });
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(2);
  const l = root.locator(".ghdg-milestone-label", { hasText: "A very long" });
  await expect(l).toHaveAttribute("title", "A very long milestone title that does not fit its box at all, even with two columns · due Jan 20, 2027");
  const m = await l.evaluate((e) => ({ due: e.querySelector(".ghdg-milestone-due").getBoundingClientRect().right <= e.getBoundingClientRect().right + 0.5, clipped: e.querySelector(".ghdg-milestone-title").scrollWidth > e.querySelector(".ghdg-milestone-title").clientWidth, text: e.textContent.endsWith("· due Jan 20, 2027") }));
  expect(m).toEqual({ due: true, clipped: true, text: true });
});

test("390 px: the stage scrolls horizontally with the boxes inside it", async ({ context, page }) => {
  const root = await open(context, page, { storage: { ghdgHideTransitive: false, ghdgMilestoneBoxes: true }, width: 390 });
  await expect(root.locator(".ghdg-milestone-box")).toHaveCount(4);
  const m = await root.evaluate((r) => {
    const scroll = r.querySelector(".ghdg-graph-scroll");
    const stage = r.querySelector(".ghdg-graph-stage");
    const st = stage.getBoundingClientRect();
    return {
      scrolls: scroll.scrollWidth > scroll.clientWidth,
      inside: [...r.querySelectorAll(".ghdg-milestone-box, .ghdg-milestone-label")].every((b) => {
        const q = b.getBoundingClientRect();
        return q.left >= st.left - 0.5 && q.right <= st.right + 0.5 && q.top >= st.top - 0.5 && q.bottom <= st.bottom + 0.5;
      }),
      page: document.documentElement.scrollWidth <= window.innerWidth + 1,
    };
  });
  expect(m).toEqual({ scrolls: true, inside: true, page: true });
});
