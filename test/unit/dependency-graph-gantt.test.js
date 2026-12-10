// Unit tests for the pure half of the Gantt view (gantt-model.js) and the
// shared palette (palette.js): schedule, sums, groups, histogram, legend, Team
// colours, arrows, axis and the Effort input rules. Content-script globals,
// loaded in a vm like the layout tests; the critical path comes from the real
// background computation, so the model is tested on what the card receives.
import "../support/chrome-stub.js"; // first: the background module imports lib/github-api.js
import { test } from "node:test";
import assert from "node:assert/strict";
import legacy from "node:assert";
import { loadGlobals } from "../support/load-global.js";
import { computeCriticalPath } from "../../background/dependency-graph.js";

// The model runs in a vm, so its arrays and objects have another realm's prototypes: compare structure only.
const same = (a, b) => legacy.deepEqual(a, b);

const ctx = loadGlobals(
  ["palette", "order", "transitive", "gantt-model"].map((f) => `features/dependency-graph/${f}.js`)
);
const { build, usableEffort, tickStep, ticks, arrowPath } = ctx.GHDG_GANTT_MODEL;
const PALETTE = ctx.GHDG_PALETTE;

let nextUrl = 0;
const node = (number, over = {}) => ({
  id: number,
  number,
  title: `Issue ${number}`,
  state: "open",
  url: `https://github.com/acme/web/issues/${number}`,
  status: null,
  businessValue: null,
  team: null,
  teamColor: null,
  effort: null,
  milestone: null,
  milestoneKnown: true,
  readFailed: [],
  ...over,
});
const edge = (from, to) => ({ from, to });

// What the background hands to the card: nodes marked critical, edges marked
// when literal on the path, the header numbers, the sub-issue total.
function graphOf(nodes, edges, extra = {}) {
  const c = computeCriticalPath(nodes, edges);
  return {
    parent: { number: 1, title: "Parent epic" },
    nodes: nodes.map((n) => ({ ...n, critical: c.pathIds.has(n.id) })),
    edges: edges.map((e) => ({ ...e, critical: c.pathEdges.has(`${e.from}->${e.to}`) })),
    criticalPathEffort: c.totalEffort,
    criticalPathLength: c.length,
    subIssuesTotal: nodes.length,
    ...extra,
  };
}

const M1 = { id: 11, title: "M1 Foundations", dueOn: "2026-03-01T00:00:00Z" };
const M2 = { id: 12, title: "M2 Integration", dueOn: "2026-06-01T00:00:00Z" };

// The plan's main mockup: #119 0–3, #120 3–8, #121 3–5, #123 5–8, #122 8–13,
// #124 13–16 (estimated, median 3), #126 16–18, closed #130.
function mainGraph() {
  const nodes = [
    node(130, { state: "closed", effort: 8, milestone: M1, team: "Data", teamColor: "BLUE" }),
    node(119, { effort: 3, milestone: M1, team: "Data", teamColor: "BLUE" }),
    node(120, { effort: 5, milestone: M1, team: "Data", teamColor: "BLUE" }),
    node(121, { effort: 2, milestone: M1, team: "Web", teamColor: "GREEN" }),
    node(123, { effort: 3, milestone: M2, team: "Web", teamColor: "GREEN" }),
    node(122, { effort: 5, milestone: M2, team: "Data", teamColor: "BLUE" }),
    node(124, { effort: null, milestone: M2, team: "Web", teamColor: "GREEN" }),
    node(126, { effort: 2, milestone: null, team: null }),
  ];
  const edges = [edge(119, 120), edge(119, 121), edge(121, 123), edge(120, 122), edge(122, 124), edge(123, 124), edge(124, 126)];
  return graphOf(nodes, edges);
}
const rowOf = (m, number) => m.rows.find((r) => r.number === number);

test("schedule: a bar starts at the latest end of its blockers and is as long as its Effort", () => {
  const m = build(mainGraph());
  assert.equal(m.state, "ok");
  const span = (n) => [rowOf(m, n).start, rowOf(m, n).end];
  same(span(119), [0, 3]);
  same(span(120), [3, 8]);
  same(span(121), [3, 5]);
  same(span(123), [5, 8]);
  same(span(122), [8, 13]);
  same(span(124), [13, 16]);
  same(span(126), [16, 18]);
  assert.equal(m.length, 18);
  assert.equal(m.endLabel, "18 pts");
  assert.ok(!m.endLabel.includes("~"));
});

test("the critical path is the node view's own: the model reads node.critical, no second computation", () => {
  const g = mainGraph();
  const m = build(g);
  same(m.rows.filter((r) => r.critical).map((r) => r.number).sort(), [119, 120, 122, 124, 126]);
  assert.equal(g.criticalPathEffort, 18);
  assert.equal(g.criticalPathLength, 5);
  const crit = m.arrows.filter((a) => a.critical).map((a) => `${a.from}>${a.to}`).sort();
  same(crit, ["119>120", "120>122", "122>124", "124>126"]);
});

test("an estimated bar takes the median Effort of the usable values, closed ones included", () => {
  const m = build(mainGraph());
  const r = rowOf(m, 124);
  assert.equal(r.estimated, true);
  assert.equal(r.value, 3); // median of 8, 3, 5, 2, 3, 5, 2 = 3
  assert.match(r.barTitle, /estimated: median Effort 3 pts/);
  assert.match(r.barTitle, /Web$/);
});

test("sums: Effort column, group sums with ~ only when an estimated value is inside, Total larger than the length", () => {
  const m = build(mainGraph());
  assert.equal(m.columnTitle, "Effort (pts)");
  same(
    [130, 119, 120, 121, 123, 122, 124, 126].map((n) => rowOf(m, n).effortText),
    ["—", "3", "5", "2", "3", "5", "~3", "2"]
  );
  same(m.groups.map((g) => [g.title, g.sumText]), [
    ["M1 Foundations", "10"],
    ["M2 Integration", "~11"],
    ["No milestone", "2"],
  ]);
  same(m.total, { label: "Total effort", text: "~23" });
  assert.ok(23 > m.length);
});

test("a closed row adds nothing to its group or the Total, shows —, and its Effort still feeds the median", () => {
  const nodes = [
    node(1, { state: "closed", effort: 8, milestone: M1 }),
    node(2, { effort: 2, milestone: M1 }),
    node(3, { effort: null, milestone: M1 }),
  ];
  const m = build(graphOf(nodes, []));
  assert.equal(rowOf(m, 1).effortText, "—");
  assert.equal(rowOf(m, 3).value, 5); // median of 8 and 2
  assert.equal(m.groups[0].sumText, "~7"); // 2 + ~5, the 8 is outside
  assert.equal(m.total.text, "~7");
});

test("a group with only closed rows shows —; no open row gives Total 0 and a 0 pts axis", () => {
  const nodes = [node(1, { state: "closed", effort: 4, milestone: M1 }), node(2, { state: "closed", milestone: M2 })];
  const m = build(graphOf(nodes, []));
  same(m.groups.map((g) => g.sumText), ["—", "—"]);
  same(m.total, { label: "Total effort", text: "0" });
  assert.equal(m.endLabel, "0 pts");
  assert.equal(m.length, 0);
  same(m.histogram.series, []);
});

test("Total equals the sum of the group sums and has ~ only when an open value is estimated", () => {
  const nodes = [node(1, { effort: 2, milestone: M1 }), node(2, { effort: 4, milestone: M2 })];
  const m = build(graphOf(nodes, []));
  same(m.groups.map((g) => g.sumText), ["2", "4"]);
  assert.equal(m.total.text, "6");
});

test("steps mode: no usable Effort anywhere gives Steps, Total steps, ~1 per open row and the notice", () => {
  const nodes = [
    node(216, { state: "closed", milestone: { id: 10, title: "M0 Archive", dueOn: "2025-01-01T00:00:00Z" } }),
    ...[211, 212, 213, 214, 215].map((n) => node(n, { milestone: M1 })),
  ];
  const edges = [edge(211, 212), edge(212, 213), edge(212, 214), edge(213, 215), edge(214, 215)];
  const m = build(graphOf(nodes, edges));
  assert.equal(m.stepsMode, true);
  assert.equal(m.columnTitle, "Steps");
  same(m.total, { label: "Total steps", text: "~5" });
  same([216, 211, 212, 213, 214, 215].map((n) => rowOf(m, n).effortText), ["—", "~1", "~1", "~1", "~1", "~1"]);
  same(m.groups.map((g) => [g.title, g.sumText]), [["M0 Archive", "—"], ["M1 Foundations", "~5"]]);
  assert.equal(m.endLabel, "4 steps");
  same([211, 212, 213, 214, 215].map((n) => [rowOf(m, n).start, rowOf(m, n).end]), [[0, 1], [1, 2], [2, 3], [2, 3], [3, 4]]);
  assert.ok(m.notices.some((n) => n.kind === "steps" && /No Effort values/.test(n.text)));
  assert.equal(m.legend.find((l) => l.kind === "estimated").label, "Estimated (1 step each)");
  assert.equal(build(graphOf([node(1)], [])).endLabel, "1 step");
});

test("points mode titles; no milestones means no group headers or sums, the Total stays", () => {
  const m = build(graphOf([node(1, { effort: 2 }), node(2, { effort: 3 })], [edge(1, 2)]));
  assert.equal(m.columnTitle, "Effort (pts)");
  assert.equal(m.total.label, "Total effort");
  assert.equal(m.items.filter((i) => i.kind === "group").length, 0);
  assert.equal(m.groups[0].sumText, null);
  assert.equal(m.total.text, "5");
});

test("number format: at most two decimals, trailing zeros dropped, on the text only", () => {
  const m = build(graphOf([node(1, { effort: 0.1 }), node(2, { effort: 0.2 }), node(3, { effort: 2.5 })], []));
  assert.equal(m.total.text, "2.8");
  assert.equal(rowOf(m, 3).effortText, "2.5");
  const m2 = build(graphOf([node(1, { effort: 2 }), node(2, { effort: 3 }), node(3, {})], []));
  assert.equal(rowOf(m2, 3).effortText, "~2.5");
  const m3 = build(graphOf([node(1, { effort: 0.1 }), node(2, { effort: 0.2 })], []));
  assert.equal(m3.total.text, "0.3");
});

test("closed issues pass their blockers on: A open → B closed → C open starts C at the end of A, no arrow, a note", () => {
  const nodes = [node(1, { effort: 3 }), node(2, { state: "closed", effort: 9 }), node(3, { effort: 2 })];
  const g = graphOf(nodes, [edge(1, 2), edge(2, 3)]);
  const m = build(g);
  same([rowOf(m, 3).start, rowOf(m, 3).end], [3, 5]);
  assert.equal(rowOf(m, 1).critical && rowOf(m, 3).critical, true);
  same(m.arrows, []);
  assert.equal(rowOf(m, 2).note, "closed: not scheduled; still waiting on #1");
  // computeCriticalPath bridges the closed issue: the background marks only literal edges.
  assert.ok(g.edges.every((e) => !e.critical));
});

test("a bridged critical edge draws no arrow, but a literal A → C beside it draws exactly one, critical", () => {
  const nodes = [node(1, { effort: 3 }), node(2, { state: "closed" }), node(3, { effort: 2 })];
  const g = graphOf(nodes, [edge(1, 2), edge(2, 3), edge(1, 3)]);
  const m = build(g);
  same(m.arrows.map((a) => [a.from, a.to, a.critical]), [[1, 3, true]]);
});

test("a closed row with no open blocker says its dependency is satisfied; a long wait names three then 'and N more'", () => {
  const blockers = [11, 12, 13, 14, 15];
  const nodes = [node(9, { state: "closed" }), node(8, { state: "closed" }), ...blockers.map((n) => node(n, { effort: 1 }))];
  const m = build(graphOf(nodes, [...blockers.map((b) => edge(b, 9))]));
  assert.equal(rowOf(m, 8).note, "closed: not scheduled, dependency satisfied");
  assert.equal(rowOf(m, 9).note, "closed: not scheduled; still waiting on #11, #12, #13 and 2 more");
  assert.equal(rowOf(m, 9).noteTitle, "closed: not scheduled; still waiting on #11, #12, #13, #14, #15");
});

test("groups: due date order, undated after dated, 'No milestone' last, closed rows first inside a group", () => {
  const A = { id: 1, title: "Zeta", dueOn: "2026-01-01T00:00:00Z" };
  const B = { id: 2, title: "Alpha", dueOn: null };
  const C = { id: 3, title: "Beta", dueOn: null };
  const nodes = [
    node(1, { effort: 1, milestone: B }),
    node(2, { effort: 1, milestone: C }),
    node(3, { effort: 1, milestone: A }),
    node(4, { effort: 1, milestone: null }),
    node(5, { state: "closed", milestone: A }),
    node(6, { effort: 1, milestone: A }),
  ];
  const m = build(graphOf(nodes, [edge(3, 6)]));
  same(m.groups.map((g) => g.title), ["Zeta", "Alpha", "Beta", "No milestone"]);
  same(m.groups[0].rows.map((r) => r.number), [5, 3, 6]);
});

test("groups: no milestone on any row has no headers; responses without a milestone key use the parent issue", () => {
  const none = build(graphOf([node(1, { effort: 1 })], []));
  assert.equal(none.items.filter((i) => i.kind === "group").length, 0);
  const noKey = build(graphOf([node(1, { effort: 1, milestoneKnown: false }), node(2, { effort: 2, milestoneKnown: false })], []));
  same(noKey.groups.map((g) => [g.title, g.sumText]), [["#1 Parent epic", "3"]]);
});

test("a dependency cycle: the back edge is ignored in the schedule, drawn dotted, with a notice and a legend entry", () => {
  // #221 → #222 → #223 → #224 → #225, plus #224 blocks #222 (efforts 2, 3, 2, 1, 1).
  const nodes = [221, 222, 223, 224, 225].map((n, i) => node(n, { effort: [2, 3, 2, 1, 1][i] }));
  const g = graphOf(nodes, [edge(221, 222), edge(222, 223), edge(223, 224), edge(224, 225), edge(224, 222)]);
  const m = build(g);
  same([rowOf(m, 222).start, rowOf(m, 222).end], [2, 5]);
  same([rowOf(m, 224).start, rowOf(m, 224).end], [7, 8]);
  assert.equal(m.hasCycle, true);
  const dotted = m.arrows.filter((a) => a.cycle);
  same(dotted.map((a) => [a.from, a.to]), [[224, 222]]);
  assert.equal(m.notices.find((n) => n.kind === "cycle").text, "Dependency cycle between #222, #223 and #224: the dotted dependency (#224 blocks #222) is ignored in this schedule.");
  assert.equal(m.legend.at(-1).kind, "cycle");
  assert.equal(m.legend.at(-1).label, "Cycle, ignored");
});

test("legend: Teams (histogram order), Critical path, Estimated, Dependency; Cycle only with a back edge", () => {
  const m = build(mainGraph());
  same(m.legend.map((l) => l.kind), ["team", "team", "team", "critical", "estimated", "dependency"]);
  same(m.legend.filter((l) => l.kind === "team").map((l) => l.label), ["Data", "Web", "No team"]);
  same(
    m.legend.filter((l) => l.kind === "team").map((l) => [l.key, l.colorName]),
    m.histogram.series.map((s) => [s.key, s.colorName])
  );
  assert.equal(m.legend.find((l) => l.kind === "estimated").label, "Estimated (median Effort)");
});

test("legend: no Team anywhere gives one neutral 'Open issues' entry and a note; a Team on closed rows only adds none", () => {
  const m = build(graphOf([node(1, { effort: 1 }), node(2, { effort: 2, state: "closed", team: "Ghost", teamColor: "RED" })], []));
  same(m.histogram.series.map((s) => [s.label, s.colorName]), [["Open issues", "GRAY"]]);
  assert.ok(m.notices.some((n) => n.kind === "team"));
  assert.ok(!m.legend.some((l) => l.label === "Ghost"));
  // "No team" only when some open issue has a Team and another has none.
  const all = build(graphOf([node(1, { effort: 1, team: "A" }), node(2, { effort: 1, team: "B" })], []));
  assert.ok(!all.histogram.series.some((s) => s.key === "none"));
});

test("histogram: count = open bars covering the stretch, stacked by Team, equal neighbours merged", () => {
  const m = build(mainGraph());
  const at = (x) => m.histogram.intervals.find((iv) => iv.from <= x && x < iv.to);
  same(at(1).counts, { "team:Data": 1 }); // #119
  same(at(4).counts, { "team:Data": 1, "team:Web": 1 }); // #120 and #121
  same(at(6).counts, { "team:Data": 1, "team:Web": 1 }); // #120 and #123
  assert.deepEqual([at(4).from, at(4).to], [3, 8]); // 3–5 and 5–8 both count one Data and one Web: merged
  assert.equal(at(14).counts["team:Web"], 1);
  assert.equal(at(17).counts.none, 1); // #126 has no Team
  assert.equal(m.histogram.maxCount, 2);
});

test("histogram: equal counts across touching stretches merge into one interval", () => {
  const m = build(graphOf([node(1, { effort: 2, team: "A" }), node(2, { effort: 3, team: "A" }), node(3, { effort: 1 })], [edge(1, 3)]));
  // #1 0–2 then #3 2–3 on the neutral series differ in Team, so they stay apart; #2 0–3 alone is one stretch.
  const solo = build(graphOf([node(1, { effort: 2, team: "A" }), node(2, { effort: 2, team: "A" })], [edge(1, 2)]));
  assert.equal(solo.histogram.intervals.length, 1);
  same([solo.histogram.intervals[0].from, solo.histogram.intervals[0].to], [0, 4]);
  assert.ok(m.histogram.intervals.length >= 2);
});

test("histogram segment titles name the Team, the count and the stretch", () => {
  const m = build(mainGraph());
  const iv = m.histogram.intervals.find((x) => x.counts["team:Data"] === 1 && x.from === 0);
  assert.equal(iv.titles["team:Data"], "Data: 1 open issue, 0–3 pts");
});

test("Team colours: option colour, shared colour → fallback for the later Team, none → fallback, No team GRAY", () => {
  const nodes = [
    node(1, { effort: 1, team: "Data", teamColor: "BLUE" }),
    node(2, { effort: 1, team: "Web", teamColor: "BLUE" }),
    node(3, { effort: 1, team: "Ops", teamColor: null }),
    node(4, { effort: 1 }), // no Team → "No team"
  ];
  const m = build(graphOf(nodes, []));
  const color = (label) => m.histogram.series.find((s) => s.label === label);
  assert.equal(color("No team").colorName, "GRAY");
  assert.equal(color("Data").colorName, "BLUE");
  assert.equal(color("Data").colorSource, "option");
  assert.equal(color("Ops").colorName, "PURPLE");
  assert.equal(color("Web").colorName, "GREEN");
  assert.equal(color("Web").colorSource, "fallback");
  assert.equal(new Set(m.histogram.series.map((s) => s.colorName)).size, 4);
});

test("Team colours: an unknown name falls back, a lower-case one is its colour, GRAY depends on 'No team'", () => {
  const m = build(graphOf([node(1, { effort: 1, team: "A", teamColor: "teal" }), node(2, { effort: 1, team: "B", teamColor: "blue" })], []));
  assert.equal(m.histogram.series.find((s) => s.label === "A").colorName, "PURPLE");
  assert.equal(m.histogram.series.find((s) => s.label === "B").colorName, "BLUE");
  const withNone = build(graphOf([node(1, { effort: 1, team: "G", teamColor: "GRAY" }), node(2, { effort: 1 })], []));
  assert.equal(withNone.histogram.series.find((s) => s.label === "G").colorSource, "fallback");
  assert.equal(withNone.histogram.series.find((s) => s.label === "G").colorName, "BLUE");
  const noNone = build(graphOf([node(1, { effort: 1, team: "G", teamColor: "GRAY" })], []));
  assert.equal(noNone.histogram.series[0].colorName, "GRAY");
  assert.equal(noNone.histogram.series[0].colorSource, "option");
});

test("Team colours: nine Teams without a colour take the eight fallback names, then repeat marked 'reused'", () => {
  const names = "ABCDEFGHI".split("");
  const m = build(graphOf(names.map((t, i) => node(i + 1, { effort: 1, team: `T-${t}` })), []));
  const s = m.histogram.series;
  same(s.slice(0, 8).map((x) => x.colorName), PALETTE.FALLBACK_ORDER);
  assert.equal(s[8].colorName, "BLUE");
  assert.equal(s[8].colorSource, "reused");
});

test("the model returns colour names only: no # value, and it takes no theme", () => {
  const m = build(mainGraph());
  assert.ok(!JSON.stringify(m).includes("#1f6feb"));
  assert.ok(!/"#[0-9a-fA-F]{3,8}"/.test(JSON.stringify(m.histogram)));
  assert.ok(!/"#[0-9a-fA-F]{3,8}"/.test(JSON.stringify(m.legend)));
  assert.equal(build.length, 1);
});

test("palette.js: paletteFor gives the former values in both themes and GRAY for a missing or unknown name", () => {
  assert.equal(PALETTE.paletteFor("BLUE", "light").fg, "#1f6feb");
  assert.equal(PALETTE.paletteFor("blue", "dark").fg, "#4493f8");
  assert.equal(PALETTE.paletteFor(null, "light").fg, "#6e7781");
  assert.equal(PALETTE.paletteFor("teal", "dark").fg, "#9198a1");
  assert.equal(PALETTE.paletteFor("RED", "unknown-theme").fg, "#d1242f");
  same([...PALETTE.COLOR_NAMES].sort(), ["BLUE", "GRAY", "GREEN", "ORANGE", "PINK", "PURPLE", "RED", "YELLOW"]);
  same(PALETTE.FALLBACK_ORDER, ["BLUE", "PURPLE", "GREEN", "PINK", "YELLOW", "RED", "ORANGE", "GRAY"]);
});

test("unreadable data: no chart, the first five numbers then 'and N more', closed issues included", () => {
  const nodes = [1, 2, 3, 4, 5, 6, 7].map((n) => node(n, { effort: 1, readFailed: ["Effort", "Team"] }));
  nodes.push(node(8, { state: "closed", readFailed: ["Status"] }), node(9, { effort: 1 }));
  const m = build(graphOf(nodes, []));
  assert.equal(m.state, "unreadable");
  assert.match(m.text, /could not be read for #1, #2, #3, #4, #5 and 3 more: the Gantt is not drawn\. Refresh to try again\.$/);
  assert.equal(m.rows, undefined);
  assert.equal(build(graphOf([node(1, { state: "closed", readFailed: ["Effort", "Team"] }), node(2, { effort: 1 })], [])).state, "unreadable");
});

test("empty graph, and external nodes are not rows", () => {
  assert.equal(build({ nodes: [], edges: [] }).state, "empty");
  const g = graphOf([node(1, { effort: 1 })], []);
  g.nodes.push({ id: "o/r#9", number: 9, external: true, state: "open", title: "Ext" });
  g.edges.push({ from: "o/r#9", to: 1, critical: false });
  const m = build(g);
  same(m.rows.map((r) => r.number), [1]);
  same(m.arrows, []);
});

test("incomplete list: the parent's total beyond the rows, or exactly 100 rows when the parent read failed", () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => node(i + 1, { effort: 1 }));
  const cut = build(graphOf(rows(3), [], { subIssuesTotal: 130 }));
  assert.equal(cut.notices.find((n) => n.kind === "truncated").text, "Only the first 3 sub-issues are shown: the schedule, sums and histogram cover only these.");
  assert.ok(!build(graphOf(rows(3), [], { subIssuesTotal: 3 })).notices.some((n) => n.kind === "truncated"));
  const may = build(graphOf(rows(100), [], { subIssuesTotal: null, parent: null }));
  assert.match(may.notices.find((n) => n.kind === "truncated").text, /^There may be more than 100 sub-issues/);
  assert.ok(!build(graphOf(rows(3), [], { subIssuesTotal: null, parent: null })).notices.some((n) => n.kind === "truncated"));
});

test("arrows: transitive reduction keeps the implied edge off, never to or from a closed row", () => {
  const nodes = [node(1, { effort: 1 }), node(2, { effort: 1 }), node(3, { effort: 1 }), node(4, { state: "closed" })];
  const m = build(graphOf(nodes, [edge(1, 2), edge(2, 3), edge(1, 3), edge(3, 4), edge(4, 3)]));
  same(m.arrows.map((a) => `${a.from}>${a.to}`).sort(), ["1>2", "2>3"]);
});

// ---- Effort input ----------------------------------------------------------

test("usableEffort: finite numbers 0..1e6 and numeric strings; everything else is missing", () => {
  for (const [v, want] of [[3, 3], [2.5, 2.5], [0, 0], ["4", 4], [1e6, 1e6]]) assert.equal(usableEffort(v), want);
  for (const v of [null, undefined, NaN, Infinity, -Infinity, -2, "large", "", " ", true, false, {}, [], 1e6 + 1]) {
    assert.equal(usableEffort(v), null, String(v));
  }
});

test("build() on mixed unusable Efforts terminates, estimates them and keeps every number finite and every bar inside the axis", () => {
  const raws = [3, "large", -2, NaN, Infinity, 1e9, "", true, {}, "4", null];
  const nodes = raws.map((e, i) => node(i + 1, { effort: e }));
  const edges = raws.slice(1).map((_, i) => edge(i + 1, i + 2));
  const m = build(graphOf(nodes, edges));
  assert.equal(m.state, "ok");
  assert.ok(Number.isFinite(m.length) && Number.isFinite(Number(m.total.text.replace("~", ""))));
  for (const r of m.rows) {
    assert.ok(Number.isFinite(r.start) && Number.isFinite(r.end), `row ${r.number}`);
    assert.ok(r.start >= 0 && r.start <= r.end && r.end <= m.length);
  }
  for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 11]) assert.equal(rowOf(m, n).estimated, true, `#${n}`);
  assert.equal(rowOf(m, 1).estimated, false);
  assert.equal(rowOf(m, 10).estimated, false); // "4"
  assert.match(rowOf(m, 2).barTitle, /Effort "large" is not a number from 0 to 1000000; median/);
  for (const a of m.arrows) assert.ok(!/NaN|Infinity/.test(arrowPath(0, 0, 100, 26, 20, 40)));
  const walk = (v) => (typeof v === "number" ? assert.ok(Number.isFinite(v)) : v && typeof v === "object" && Object.values(v).forEach(walk));
  walk(m); // no NaN or Infinity in any number of the model (the tooltip texts may quote the raw value)
});

test("build(): every Effort unusable is steps mode", () => {
  const m = build(graphOf([node(1, { effort: "large" }), node(2, { effort: -1 })], []));
  assert.equal(m.stepsMode, true);
  assert.equal(m.columnTitle, "Steps");
});

test("tickStep: closed form, 1/2/5 × 10^k with ticks at least 40px apart, 1 for any invalid input", () => {
  assert.equal(tickStep(6, 320), 1);
  assert.equal(tickStep(18, 320), 5);
  assert.equal(tickStep(18, 566), 2);
  assert.equal(tickStep(200, 320), 50);
  assert.equal(tickStep(1000, 320), 200);
  assert.equal(tickStep(1e8, 816), 5e6);
  for (const [l, p] of [[0, 320], [NaN, 320], [Infinity, 320], [-5, 320], [6, 0], [6, NaN], [6, -1], [6, Infinity]]) {
    assert.equal(tickStep(l, p), 1, `${l},${p}`);
  }
});

test("ticks: by index, capped at 50, [0] for length 0, always finite", () => {
  same(ticks(18, 5), [0, 5, 10, 15]);
  same(ticks(10, 5), [0, 5]);
  same(ticks(0, 1), [0]);
  same(ticks(NaN, 1), [0]);
  assert.equal(ticks(1e6, 1).length, 50);
  same(ticks(3, NaN), [0, 1, 2]);
  for (const [l, p] of [[6, 320], [200, 320], [1e6, 320], [1e8, 816], [0.3, 320]]) {
    const t = ticks(l, tickStep(l, p));
    assert.ok(t.length >= 1 && t.length <= 50 && t.every(Number.isFinite));
  }
});

// ---- Arrow routes ----------------------------------------------------------

const segs = (d) => d.match(/[MHV][-\d.,]+/g);
const lastH = (d) => {
  const hs = d.match(/H[-\d.]+/g);
  return Number(hs[hs.length - 1].slice(1));
};

test("arrowPath: room (xs − xe ≥ 16) takes the elbow and ends on the left edge at the blocked bar's middle", () => {
  const d = arrowPath(100, 13, 140, 39, 26, 52);
  same(segs(d), ["M100,13", "H108", "V39", "H140"]);
});

test("arrowPath: a bar starting where its blocker ends takes the S route on the blocked row's facing edge", () => {
  const below = arrowPath(100, 13, 100, 39, 26, 52); // blocker row above: the blocked row's top edge
  same(segs(below), ["M100,13", "H108", "V26", "H92", "V39", "H100"]);
  const above = arrowPath(100, 65, 100, 39, 26, 52); // blocker row below: the blocked row's bottom edge
  same(segs(above), ["M100,65", "H108", "V52", "H92", "V39", "H100"]);
});

test("arrowPath: 0 < xs − xe < 16 takes the S route as well", () => {
  same(segs(arrowPath(100, 13, 110, 39, 26, 52)), ["M100,13", "H108", "V26", "H102", "V39", "H110"]);
});

test("arrowPath: a cycle arrow with xs < xe takes the S route, the run goes left, and ends on the left edge", () => {
  const up = arrowPath(300, 13, 100, 39, 26, 52); // blocker above
  same(segs(up), ["M300,13", "H308", "V26", "H92", "V39", "H100"]);
  const down = arrowPath(300, 65, 100, 39, 26, 52); // blocker below
  same(segs(down), ["M300,65", "H308", "V52", "H92", "V39", "H100"]);
  for (const d of [up, down]) assert.equal(lastH(d), 100);
});

test("arrowPath: every route ends with a horizontal run of at least 8px pointing right, finite numbers only", () => {
  for (const xs of [90, 100, 108, 115, 116, 140, 500]) {
    const d = arrowPath(100, 13, xs, 39, 26, 52);
    const pts = d.match(/-?\d+(\.\d+)?/g).map(Number);
    assert.ok(pts.every(Number.isFinite));
    const hs = d.match(/H[-\d.]+/g).map((h) => Number(h.slice(1)));
    assert.equal(hs[hs.length - 1], xs);
    assert.ok(xs - (hs.length > 1 ? hs[hs.length - 2] : 100) >= 8, `xs=${xs}`);
  }
  assert.equal(arrowPath(NaN, 1, 2, 3, 4, 5), "");
});
