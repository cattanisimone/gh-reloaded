// E2E: what the Gantt shows for the data states of the issue — sums and steps
// mode, closed issues, cycles, groups, the histogram, unreadable versus "no
// value" reads, an incomplete sub-issue list, an unusable Effort — and that it
// asks GitHub for exactly what the node view asks for.
import { test, expect, routeGithub, routeApi, seedStorage } from "./support/extension.js";
import { ganttApi, logged, MAIN, CYCLE, STEPS, CLOSED_CHAIN, GANTT_URL } from "./support/gantt.js";

async function open(context, page, { subs = MAIN, theme = "light", storage = { ghdgDefaultView: "gantt" }, opts, width = 1280, handlers } = {}) {
  await seedStorage(context, storage);
  await routeApi(context, handlers || ganttApi(subs, opts));
  await routeGithub(context, "issue.html", { transform: (html) => html.replace('data-color-mode="light"', `data-color-mode="${theme}"`) });
  await page.setViewportSize({ width, height: 900 });
  await page.goto(GANTT_URL);
  return page.locator("#ghdg-root");
}
const gantt = (root, bars) => expect(root.locator(".ghdg-gantt-bar")).toHaveCount(bars);
const text = (loc) => loc.allTextContents().then((a) => a.map((t) => t.trim()));
const switchTo = (root, view) => root.locator(`.ghdg-view-btn[data-view="${view}"]`).click();

// ---- sums, steps, header -------------------------------------------------------

test("Effort column, group sums and Total row read as the issue defines them; ~ only where an estimate is inside", async ({ context, page }) => {
  const root = await open(context, page);
  await gantt(root, 7);
  await expect(root.locator(".ghdg-gantt-col-effort")).toHaveText("Effort (pts)");
  const eff = await root.locator(".ghdg-gantt-effort").evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.id, e.textContent.trim()])));
  expect(eff).toEqual({ 130: "—", 119: "3", 120: "5", 121: "2", 123: "3", 122: "5", 124: "~3", 126: "2" });
  expect(await text(root.locator(".ghdg-gantt-group"))).toEqual(["M1 Foundations", "M2 Integration", "No milestone"]);
  expect(await text(root.locator(".ghdg-gantt-group-sum"))).toEqual(["10", "~11", "2"]);
  await expect(root.locator(".ghdg-gantt-total-label")).toHaveText("Total effort");
  await expect(root.locator(".ghdg-gantt-total-value")).toHaveText("~23");
  await expect(root.locator(".ghdg-gantt-end-label")).toHaveText("18 pts");

  // The header is the node view's own and never carries ~, in either view.
  const header = root.locator(".ghdg-header-title");
  await expect(header).toHaveText("Dependency graph · Critical path effort: 18 (5 steps)");
  await switchTo(root, "graph");
  await expect(root.locator(".ghdg-node")).toHaveCount(8);
  await expect(header).toHaveText("Dependency graph · Critical path effort: 18 (5 steps)");
  // The critical path (rings) is the node view's: the same five issues.
  await switchTo(root, "gantt");
  await gantt(root, 7);
  const ringed = await root.locator(".ghdg-gantt-bar.is-critical").evaluateAll((els) => els.map((e) => e.dataset.id).sort());
  expect(ringed).toEqual(["119", "120", "122", "124", "126"]);
  await switchTo(root, "graph");
  const critCards = await root.locator(".ghdg-node.is-critical").evaluateAll((els) => els.map((e) => e.dataset.id).sort());
  expect(critCards).toEqual(ringed);
});

test("steps mode: Steps, ~1 per open row, ~5 for the group, Total steps, and the axis in steps", async ({ context, page }) => {
  const root = await open(context, page, { subs: STEPS });
  await gantt(root, 5);
  await expect(root.locator(".ghdg-gantt-col-effort")).toHaveText("Steps");
  const eff = await root.locator(".ghdg-gantt-effort").evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.id, e.textContent.trim()])));
  expect(eff).toEqual({ 216: "—", 211: "~1", 212: "~1", 213: "~1", 214: "~1", 215: "~1" });
  expect(await text(root.locator(".ghdg-gantt-group"))).toEqual(["M0 Archive", "M1 Foundations"]);
  expect(await text(root.locator(".ghdg-gantt-group-sum"))).toEqual(["—", "~5"]);
  await expect(root.locator(".ghdg-gantt-total-label")).toHaveText("Total steps");
  await expect(root.locator(".ghdg-gantt-total-value")).toHaveText("~5");
  await expect(root.locator(".ghdg-gantt-end-label")).toHaveText("4 steps");
  await expect(root.locator(".ghdg-header-title")).toHaveText("Dependency graph · Critical path: 4 steps");
  await expect(root.locator(".ghdg-gantt-notice", { hasText: "No Effort values on these issues: every issue counts as one step." })).toHaveCount(1);
  await expect(root.locator('[data-legend="estimated"]')).toContainText("Estimated (1 step each)");
});

test("groups: the oldest due date first and closed rows first inside a group", async ({ context, page }) => {
  const root = await open(context, page, { subs: STEPS });
  await gantt(root, 5);
  const closedFirst = await root.locator(".ghdg-gantt-label, .ghdg-gantt-group").evaluateAll((els) => els.map((e) => (e.dataset.id ? "#" + e.dataset.id : e.textContent.trim())));
  expect(closedFirst).toEqual(["M0 Archive", "#216", "M1 Foundations", "#211", "#212", "#213", "#214", "#215"]);
});

test("no milestone on any issue draws no group headers; the Total row stays", async ({ context, page }) => {
  const root = await open(context, page, { subs: [{ n: 1, effort: 2 }, { n: 2, effort: 3, deps: [1] }] });
  await gantt(root, 2);
  await expect(root.locator(".ghdg-gantt-group")).toHaveCount(0);
  await expect(root.locator(".ghdg-gantt-total-value")).toHaveText("5");
});

test("a response without a milestone key groups every issue under the parent issue", async ({ context, page }) => {
  const root = await open(context, page, { subs: [{ n: 1, effort: 2 }, { n: 2, effort: 3 }], opts: { noMilestoneKey: true } });
  await gantt(root, 2);
  expect(await text(root.locator(".ghdg-gantt-group"))).toEqual(["#1 Parent epic"]);
  expect(await text(root.locator(".ghdg-gantt-group-sum"))).toEqual(["5"]);
});

// ---- closed issues ---------------------------------------------------------------

test("A open → B closed → C open: two rings, C starts where A ends, no arrow at all, and B says what it waits on", async ({ context, page }) => {
  const root = await open(context, page, { subs: CLOSED_CHAIN });
  await gantt(root, 2);
  await expect(root.locator(".ghdg-gantt-bar.is-critical")).toHaveCount(2);
  await expect(root.locator(".ghdg-gantt-chart path.ghdg-gantt-arrow")).toHaveCount(0);
  await expect(root.locator('.ghdg-gantt-note[data-id="302"]')).toHaveText("closed: not scheduled; still waiting on #301");
  const [a, c] = await Promise.all(["301", "303"].map((id) => root.locator(`.ghdg-gantt-bar[data-id="${id}"] rect[data-box]`).evaluate((e) => [Number(e.getAttribute("x")), Number(e.getAttribute("width"))])));
  expect(Math.abs(c[0] - (a[0] + a[1]))).toBeLessThanOrEqual(1); // C starts at the end of A
  // The node view draws A → B and B → C grey with A and C ringed, as before.
  await switchTo(root, "graph");
  await expect(root.locator(".ghdg-node.is-critical")).toHaveCount(2);
});

test("a closed row has no bar, no arrow and a dash in the Effort column even with an Effort", async ({ context, page }) => {
  const root = await open(context, page);
  await gantt(root, 7);
  await expect(root.locator('.ghdg-gantt-bar[data-id="130"]')).toHaveCount(0);
  await expect(root.locator('.ghdg-gantt-chart path[data-from="130"], .ghdg-gantt-chart path[data-to="130"]')).toHaveCount(0);
  await expect(root.locator('.ghdg-gantt-note[data-id="130"]')).toHaveText("closed: not scheduled, dependency satisfied");
  await expect(root.locator('.ghdg-gantt-effort[data-id="130"]')).toHaveText("—");
});

// ---- cycle, histogram, no Team ------------------------------------------------------

test("a dependency cycle is ignored in the schedule, noted in one line, and drawn dotted", async ({ context, page }) => {
  const root = await open(context, page, { subs: CYCLE });
  await gantt(root, 5);
  await expect(root.locator(".ghdg-gantt-notice")).toHaveText("Dependency cycle between #222, #223 and #224: the dotted dependency (#224 blocks #222) is ignored in this schedule.");
  const span = (id) => root.locator(`.ghdg-gantt-bar[data-id="${id}"]`).locator("title").textContent();
  expect(await span(222)).toContain("— 2–5 pts");
  expect(await span(224)).toContain("— 7–8 pts");
  await expect(root.locator(".ghdg-gantt-chart path.is-cycle")).toHaveCount(1);
});

test("histogram: every segment sits under the bars it counts (x and width ±1px, the 1px separator included)", async ({ context, page }) => {
  const root = await open(context, page);
  await gantt(root, 7);
  const m = await root.evaluate((r) => {
    const bar = (id) => { const b = r.querySelector(`.ghdg-gantt-bar[data-id="${id}"] rect[data-box]`); return [Number(b.getAttribute("x")), Number(b.getAttribute("width"))]; };
    const segs = [...r.querySelectorAll(".ghdg-gantt-seg")].map((g) => { const f = g.querySelector(".ghdg-gantt-fill"); return { series: g.dataset.series, x: Number(f.getAttribute("x")), w: Number(f.getAttribute("width")), title: g.querySelector("title").textContent }; });
    return { b119: bar(119), b126: bar(126), b122: bar(122), segs };
  });
  const near = (a, b) => Math.abs(a - b) <= 1.01;
  const at = (x) => m.segs.find((s) => near(s.x, x));
  const s119 = at(m.b119[0]);
  expect(s119.series).toBe("team:Data");
  expect(near(s119.x + s119.w, m.b119[0] + m.b119[1] - 1) || near(s119.w, m.b119[1] - 1)).toBe(true);
  const s126 = at(m.b126[0]);
  expect(s126.series).toBe("none");
  expect(s126.title).toBe("No team: 1 open issue, 16–18 pts");
  const s122 = at(m.b122[0]);
  expect(s122.title).toBe("Data: 1 open issue, 8–13 pts");
  // 3–8 counts one Data (#120) and one Web issue (#121, then #123), merged into one stretch.
  expect(m.segs.map((s) => s.title)).toEqual(expect.arrayContaining(["Data: 1 open issue, 3–8 pts", "Web: 1 open issue, 3–8 pts"]));
});

test("no Team on any issue: one neutral 'Open issues' series and a note", async ({ context, page }) => {
  const root = await open(context, page, { subs: [{ n: 1, effort: 2 }, { n: 2, effort: 3, deps: [1] }] });
  await gantt(root, 2);
  expect(await text(root.locator('[data-legend="team"]'))).toEqual(["Open issues"]);
  await expect(root.locator(".ghdg-gantt-notice")).toContainText("No Team field found on these issues: all open issues are shown as one series.");
  await expect(root.locator(".ghdg-gantt-hist-title")).toHaveText("Issues at once");
});

// ---- empty, error -----------------------------------------------------------------

test("an empty graph shows 'No sub-issues found.', keeps the switch and disables full screen", async ({ context, page }) => {
  const root = await open(context, page, { subs: [] });
  await expect(root.locator(".ghdg-status")).toHaveText("No sub-issues found.");
  await expect(root.locator(".ghdg-gantt-chart")).toHaveCount(0);
  await expect(root.locator(".ghdg-view-switch")).toBeVisible();
  await expect(root.locator('.ghdg-view-btn[data-view="gantt"]')).toHaveAttribute("aria-pressed", "true");
  await expect(root.locator(".ghdg-fs-btn")).toBeDisabled();
});

for (const [label, status, body] of [["an error", 500, { message: "boom" }], ["a rate limit", 403, { message: "API rate limit exceeded" }]]) {
  test(`${label} on the sub-issues read shows the node view's own message, no Gantt, and the switch stays`, async ({ context, page }) => {
    const handlers = ganttApi(MAIN, { handlers: [{ match: (p) => p === "/repos/acme/web/issues/1/sub_issues", status, json: body }] });
    const root = await open(context, page, { handlers });
    await expect(root.locator(".ghdg-status")).toBeVisible();
    await expect(root.locator(".ghdg-gantt")).toHaveCount(0);
    await expect(root.locator(".ghdg-view-switch")).toBeVisible();
  });
}

// ---- unreadable versus "no value" ------------------------------------------------------

async function expectUnreadable(root, numbers) {
  const line = root.locator(".ghdg-gantt-notice");
  await expect(line).toHaveCount(1);
  await expect(line).toHaveText(`Effort, Team or Status could not be read for ${numbers}: the Gantt is not drawn. Refresh to try again.`);
  await expect(root.locator(".ghdg-gantt-chart, .ghdg-gantt-legend, .ghdg-gantt-bar")).toHaveCount(0);
  await expect(root.locator(".ghdg-view-switch")).toBeVisible();
  await expect(root.locator(".ghdg-refresh-btn")).toBeVisible();
  // The switch still works: the node view draws, with no "estimated" / "No team" invented for the unreadable issue.
  await switchTo(root, "graph");
  await expect(root.locator(".ghdg-node")).not.toHaveCount(0);
}

test("unreadable: issue field values answer 500 for one sub-issue", async ({ context, page }) => {
  const root = await open(context, page, { opts: { fieldsStatus: { 121: 500 } } });
  await expectUnreadable(root, "#121");
});

test("unreadable: issue field values answer 403 with an SSO message", async ({ context, page }) => {
  const root = await open(context, page, { opts: { fieldsStatus: { 120: 403, 124: 403 }, fieldsMessage: "Resource protected by organization SAML enforcement" } });
  await expectUnreadable(root, "#120, #124");
});

test("unreadable: the Status query answers a GraphQL error of type INTERNAL", async ({ context, page }) => {
  const root = await open(context, page, { opts: { statusErrors: { 122: [{ type: "INTERNAL", message: "Something went wrong" }] } } });
  await expectUnreadable(root, "#122");
});

test("unreadable: a closed sub-issue's field values fail (it feeds the median), so no chart and no estimates are invented", async ({ context, page }) => {
  const root = await open(context, page, { opts: { fieldsStatus: { 130: 500 } } });
  await expectUnreadable(root, "#130");
});

test("unreadable lists five issues, then 'and N more'", async ({ context, page }) => {
  const root = await open(context, page, { opts: { fieldsStatus: { 119: 500, 120: 500, 121: 500, 122: 500, 123: 500, 124: 500, 126: 500 } } });
  await expectUnreadable(root, "#119, #120, #121, #122, #123 and 2 more");
});

test("no value stays drawable: field values 200 [] on every issue gives steps mode, the Team note and a Gantt", async ({ context, page }) => {
  const bare = MAIN.map(({ n, title, state, ms, deps }) => ({ n, title, state, ms, deps }));
  const root = await open(context, page, { subs: bare });
  await gantt(root, 7);
  const notices = await text(root.locator(".ghdg-gantt-notice"));
  expect(notices.some((n) => n.startsWith("No Effort values on these issues"))).toBe(true);
  expect(notices.some((n) => n.startsWith("No Team field found on these issues"))).toBe(true);
  await expect(root.locator(".ghdg-gantt-notice", { hasText: "could not be read" })).toHaveCount(0);
});

test("no value stays drawable: a 404 for one issue's field values is estimated, not unreadable", async ({ context, page }) => {
  const root = await open(context, page, { opts: { fieldsStatus: { 121: 404 } } });
  await gantt(root, 7);
  await expect(root.locator(".ghdg-gantt-notice", { hasText: "could not be read" })).toHaveCount(0);
  await expect(root.locator('.ghdg-gantt-effort[data-id="121"]')).toHaveText("~4"); // the median of the other usable values: 2, 3, 3, 5, 5, 8
  await expect(root.locator('.ghdg-gantt-bar[data-id="121"]')).toHaveClass(/is-estimated/);
});

for (const [label, errors] of [
  ["INSUFFICIENT_SCOPES without a path (a classic token without read:project)", [{ type: "INSUFFICIENT_SCOPES", message: "Your token has not been granted the required scopes" }]],
  ["INSUFFICIENT_SCOPES on projectItems", [{ type: "INSUFFICIENT_SCOPES", path: ["repository", "issue", "projectItems"], message: "needs read:project" }]],
  ["FORBIDDEN on projectItems", [{ type: "FORBIDDEN", path: ["repository", "issue", "projectItems"], message: "denied" }]],
]) {
  test(`a token without Projects scope still gets the Gantt: Status answers ${label}`, async ({ context, page }) => {
    const root = await open(context, page, { opts: { statusErrors: { "*": errors } } });
    await gantt(root, 7);
    await expect(root.locator(".ghdg-gantt-notice", { hasText: "could not be read" })).toHaveCount(0);
    await switchTo(root, "graph");
    await expect(root.locator(".ghdg-node")).toHaveCount(8);
    // The node view's plain open/closed dots (no Status colour).
    expect(await root.locator(".ghdg-node-dot").first().evaluate((e) => e.getAttribute("style"))).toMatch(/--ghdg-(open|closed)/);
  });
}

test("an external issue whose field read fails does not block the Gantt", async ({ context, page }) => {
  const external = { number: 900, title: "Elsewhere", state: "open", html_url: "https://github.com/other/repo/issues/900", repository_url: "https://api.github.com/repos/other/repo" };
  const handlers = ganttApi(MAIN, {
    handlers: [
      { match: (p) => p === "/repos/acme/web/issues/120/dependencies/blocked_by", json: [{ number: 119, title: "Define export schema", state: "open", html_url: "https://github.com/acme/web/issues/119", repository_url: "https://api.github.com/repos/acme/web" }, external] },
      { match: (p) => p === "/repos/other/repo/issues/900/issue-field-values", status: 500, json: { message: "boom" } },
    ],
  });
  const root = await open(context, page, { handlers });
  await gantt(root, 7);
  await expect(root.locator(".ghdg-gantt-notice", { hasText: "could not be read" })).toHaveCount(0);
});

// ---- incomplete list --------------------------------------------------------------------

test("the parent's sub-issue total beyond the rows adds a notice and no extra request", async ({ context, page }) => {
  const subRequests = [];
  page.context().on("request", (r) => /\/sub_issues/.test(r.url()) && subRequests.push(r.url()));
  const subs = [{ n: 1, effort: 2 }, { n: 2, effort: 3 }, { n: 3, effort: 1 }];
  const root = await open(context, page, { subs, opts: { total: 130 } });
  await gantt(root, 3);
  await expect(root.locator(".ghdg-gantt-notice", { hasText: "Only the first 3 sub-issues are shown: the schedule, sums and histogram cover only these." })).toHaveCount(1);
  expect(subRequests).toHaveLength(1);
});

test("parent issue unreadable: exactly 100 rows say there may be more, three rows say nothing", async ({ context, page }) => {
  const many = Array.from({ length: 100 }, (_, i) => ({ n: 1000 + i, effort: 1 }));
  const root = await open(context, page, { subs: many, opts: { parentStatus: 500 } });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(100, { timeout: 30000 });
  await expect(root.locator(".ghdg-gantt-notice", { hasText: "There may be more than 100 sub-issues: the schedule, sums and histogram cover only the first 100." })).toHaveCount(1);
});

test("parent issue unreadable with three rows: no notice", async ({ context, page }) => {
  const root = await open(context, page, { subs: [{ n: 1, effort: 2 }, { n: 2, effort: 3 }, { n: 3, effort: 1 }], opts: { parentStatus: 500 } });
  await gantt(root, 3);
  await expect(root.locator(".ghdg-gantt-notice", { hasText: "sub-issues" })).toHaveCount(0);
});

// ---- Effort input ---------------------------------------------------------------------------

test("an unusable Effort (a word, a negative, a huge number) is estimated, draws no NaN or Infinity and stays inside the axis", async ({ context, page }) => {
  const subs = [
    { n: 1, title: "Good", effort: 3 },
    { n: 2, title: "Word", effort: "large", deps: [1] },
    { n: 3, title: "Negative", effort: -2, deps: [2] },
    { n: 4, title: "Huge", effort: 1e9, deps: [3] },
    { n: 5, title: "Text number", effort: "4" },
  ];
  const root = await open(context, page, { subs });
  await gantt(root, 5);
  const eff = await root.locator(".ghdg-gantt-effort").evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.id, e.textContent.trim()])));
  expect(eff).toEqual({ 1: "3", 2: "~3.5", 3: "~3.5", 4: "~3.5", 5: "4" }); // the median of the usable 3 and 4
  for (const id of ["2", "3", "4"]) await expect(root.locator(`.ghdg-gantt-bar[data-id="${id}"]`)).toHaveClass(/is-estimated/);
  await expect(root.locator('.ghdg-gantt-bar[data-id="2"] title')).toContainText('Effort "large" is not a number from 0 to 1000000; median 3.5 pts');

  const bad = await root.locator(".ghdg-gantt-chart, .ghdg-gantt-chart *").evaluateAll((els) => els.flatMap((e) => [...e.attributes].filter((a) => /NaN|Infinity/.test(a.value)).map((a) => `${e.tagName}.${a.name}=${a.value}`)));
  expect(bad).toEqual([]);
  const geometry = await root.evaluate((r) => {
    const x0 = Number([...r.querySelectorAll(".ghdg-gantt-tick")].find((t) => t.dataset.tick === "0").getAttribute("x"));
    const end = Number(r.querySelector(".ghdg-gantt-end-marker").getAttribute("x1"));
    return { x0, end, bars: [...r.querySelectorAll(".ghdg-gantt-bar rect[data-box]")].map((b) => [Number(b.getAttribute("x")), Number(b.getAttribute("width"))]) };
  });
  for (const [x, w] of geometry.bars) {
    expect(x).toBeGreaterThanOrEqual(geometry.x0 - 1);
    expect(x + w).toBeLessThanOrEqual(geometry.end + 1);
  }
  // Switching to Graph and back still works.
  await switchTo(root, "graph");
  await expect(root.locator(".ghdg-node")).toHaveCount(5);
  await switchTo(root, "gantt");
  await gantt(root, 5);
});

// ---- same requests as the node view --------------------------------------------------------------

test("the Gantt asks GitHub for exactly what the node view asks for: a refresh sends the same requests in either view", async ({ context, page }) => {
  // The extension caches a load, so compare the two fresh refreshes (Refresh bypasses the cache).
  const log = [];
  const root = await open(context, page, { storage: {}, handlers: logged(ganttApi(MAIN, { statusErrors: {} }), log) });
  await expect(root.locator(".ghdg-node")).toHaveCount(8);
  await expect.poll(() => log.length).toBeGreaterThan(20); // parent, sub-issues, both dependency directions, fields and Status of every sub-issue
  const refresh = async () => {
    log.length = 0;
    await root.locator(".ghdg-refresh-btn").click();
    await expect.poll(() => log.length).toBeGreaterThan(20);
    await expect(root.locator(".ghdg-refresh-btn")).toBeEnabled();
    await page.waitForTimeout(300);
    return log.splice(0).sort();
  };
  const graphRun = await refresh();
  await switchTo(root, "gantt");
  await gantt(root, 7);
  const switched = log.length; // switching itself sent nothing
  expect(switched).toBe(0);
  const ganttRun = await refresh();
  await gantt(root, 7);
  expect(ganttRun).toEqual(graphRun);
});

// ---- themes ------------------------------------------------------------------------------------

test("dark theme: the Gantt takes its colours from the dark tokens", async ({ context, page }) => {
  const root = await open(context, page, { theme: "dark" });
  await gantt(root, 7);
  const c = await root.evaluate((r) => {
    const cs = (sel, p) => getComputedStyle(r.querySelector(sel))[p];
    return {
      band: cs(".ghdg-gantt-band", "fill"),
      grid: cs(".ghdg-gantt-grid", "stroke"),
      end: cs(".ghdg-gantt-end-marker", "stroke"),
      closed: cs(".ghdg-gantt-label.is-closed", "color"),
      notice: getComputedStyle(r).getPropertyValue("--ghdg-notice-bg").trim(),
      hatch: cs(".ghdg-gantt-hatch-line", "stroke"),
      text: cs(".ghdg-gantt-label:not(.is-closed):not(.is-critical)", "color"),
    };
  });
  expect(c.band).toBe("rgb(22, 27, 34)");
  expect(c.grid).toBe("rgb(48, 54, 61)");
  expect(c.end).toBe("rgb(219, 109, 40)");
  expect(c.closed).toBe("rgb(110, 118, 129)");
  expect(c.hatch).toBe("rgb(56, 139, 253)");
  expect(c.text).toBe("rgb(230, 237, 243)");
});
