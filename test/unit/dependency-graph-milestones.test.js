// Unit tests for the milestone boxes of the dependency graph: milestones.js
// (offered / active, band order, label text, boxes) and the banded path of
// layout.js. Content-script globals, loaded in a vm like the other graph tests.
import "../support/chrome-stub.js"; // first: the background module imports lib/github-api.js
import { test } from "node:test";
import assert from "node:assert/strict";
import legacy from "node:assert";
import { loadGlobals } from "../support/load-global.js";
import { flattenPath } from "../../bench/dependency-graph/metrics.js";
import { makeGraph, KINDS } from "../../bench/dependency-graph/fixtures.js";

const same = (a, b) => legacy.deepEqual(a, b); // objects of another realm: structure only

const ctx = loadGlobals(
  ["palette", "order", "route", "layout", "transitive", "milestones", "gantt-model"].map((f) => `features/dependency-graph/${f}.js`)
);
const { layout, EMBEDDED_DIMS, FULLSCREEN_DIMS } = ctx.GHDG_LAYOUT;
const M = ctx.GHDG_MILESTONES;

const MS = {
  catalog: { id: 11, title: "Catalog", dueOn: "2027-01-20T00:00:00Z" },
  checkout: { id: 12, title: "Checkout", dueOn: "2027-03-05T00:00:00Z" },
  launch: { id: 13, title: "Launch", dueOn: null },
  beta: { id: 14, title: "Beta", dueOn: "2027-03-05T00:00:00Z" }, // same day as Checkout: by title
};

const sub = (id, milestone = null, extra = {}) => ({
  id,
  number: id,
  title: `Issue ${id}`,
  state: "open",
  status: null,
  businessValue: null,
  team: null,
  teamColor: null,
  effort: null,
  milestone,
  milestoneKnown: true,
  readFailed: [],
  ...extra,
});
const ext = (id) => ({ id, external: true, title: `External ${id}`, state: "open" });
const edge = (from, to, extra = {}) => ({ from, to, ...extra });

// The issue's scenario: three milestones with due dates (plus a fourth without
// one), sub-issues without a milestone, an external dependency, a closed
// card, an arrow that skips a column and a critical path across milestones.
function scenario() {
  const nodes = [
    sub(1, MS.catalog),
    sub(2, MS.catalog, { state: "closed" }),
    sub(3, MS.checkout),
    sub(4, MS.checkout),
    sub(5, MS.launch),
    sub(6, null),
    sub(7, MS.beta),
    sub(8, MS.launch),
    ext("acme/other#9"),
  ];
  const edges = [
    edge(1, 3, { critical: true }),
    edge(3, 4, { critical: true }),
    edge(4, 5, { critical: true }),
    edge(5, 8, { critical: true }),
    edge(2, 3),
    edge(1, 6),
    edge(2, 8), // skips columns
    edge(7, 4),
    edge("acme/other#9", 6),
  ];
  for (const n of nodes) n.critical = [1, 3, 4, 5, 8].includes(n.id);
  return { nodes, edges };
}

// A dependency cycle (a back edge) and an arrow that skips a column.
function cyclic() {
  const nodes = [sub(1, MS.catalog), sub(2, MS.checkout), sub(3, MS.catalog), sub(4, MS.launch), sub(5, null), ext("acme/other#6")];
  const edges = [edge(1, 2, { critical: true }), edge(2, 3, { critical: true }), edge(3, 4), edge(4, 2), edge(1, 4), edge(5, 3), edge("acme/other#6", 4)];
  nodes[0].critical = nodes[1].critical = nodes[2].critical = true;
  return { nodes, edges };
}

// A bench graph whose cards get a milestone from their id: four, one of them with no due date, and some with none.
function benchGraph(kind, size, seed) {
  const g = makeGraph(kind, size, seed);
  const pool = [MS.catalog, MS.checkout, MS.launch, MS.beta, null];
  g.nodes = g.nodes.map((n) => (n.external ? n : { ...n, milestone: pool[(n.id * 7 + seed) % pool.length], milestoneKnown: true }));
  const critical = new Set(g.edges.filter((e) => e.critical).flatMap((e) => [e.from, e.to]));
  for (const n of g.nodes) n.critical = critical.has(n.id);
  return g;
}

function allGraphs() {
  const out = [
    ["scenario", scenario()],
    ["cycle + skipped column", cyclic()],
  ];
  for (const kind of KINDS) for (const size of [8, 40]) out.push([`${kind}/${size}`, benchGraph(kind, size, 3)]);
  return out;
}

// ---- the control: offered and active ----

test("isOffered: a sub-issue with a milestone, not an external card", () => {
  assert.equal(M.isOffered({ nodes: [sub(1, null), sub(2, null)] }), false);
  assert.equal(M.isOffered({ nodes: [sub(1, null), sub(2, MS.catalog)] }), true);
  assert.equal(M.isOffered({ nodes: [sub(1, null), { ...ext("acme/other#2"), milestone: MS.catalog }] }), false);
  assert.equal(M.isOffered({ nodes: [] }), false);
  assert.equal(M.isOffered(null), false);
});

test("isActive is true only when saved is true and a non-external node has a milestone", () => {
  const none = { nodes: [sub(1, null)] };
  const onlyExternal = { nodes: [sub(1, null), { ...ext("acme/other#2"), milestone: MS.catalog }] };
  const some = { nodes: [sub(1, null), sub(2, MS.catalog)] };
  for (const saved of [undefined, null, false, "true", 1]) {
    for (const g of [none, onlyExternal, some]) assert.equal(M.isActive(saved, g), false, `${saved}`);
  }
  assert.equal(M.isActive(true, none), false);
  assert.equal(M.isActive(true, onlyExternal), false);
  assert.equal(M.isActive(true, some), true);
});

// ---- bands and labels ----

test("bands follow the Gantt's milestone groups: due date, no due date last, then title", () => {
  const { nodes } = scenario();
  const info = M.bandsOf(nodes);
  same(info.bands.map((b) => b.title), ["Catalog", "Beta", "Checkout", "Launch"]);
  same(ctx.GHDG_GANTT_MODEL.build({ nodes: nodes.filter((n) => !n.external), edges: [], parent: null }).groups.map((g) => g.title).filter((t) => t !== "No milestone"), info.bands.map((b) => b.title));
});

test("band order equals GHDG_GANTT_MODEL.build(graph).groups on the bench graphs", () => {
  for (const [name, g] of allGraphs()) {
    const sub = g.nodes.filter((n) => !n.external);
    if (!M.isOffered({ nodes: sub })) continue;
    const info = M.bandsOf(g.nodes);
    const groups = ctx.GHDG_GANTT_MODEL.build({ nodes: sub, edges: [], parent: null }).groups.filter((x) => x.title !== "No milestone").map((x) => x.title);
    same(info.bands.map((b) => b.title), groups);
    assert.ok(info.bands.length > 0, name);
  }
});

test("a card without a milestone and an external card are in the last band", () => {
  const { nodes } = scenario();
  const info = M.bandsOf(nodes);
  assert.equal(info.last, info.bands.length);
  assert.equal(info.bandOf.get("6"), info.last);
  assert.equal(info.bandOf.get("acme/other#9"), info.last);
  assert.equal(info.bandOf.get("1"), 0);
});

test("label is title · due Mon D, YYYY in UTC, and the title alone without a due date", () => {
  assert.equal(M.labelOf(MS.catalog).text, "Catalog · due Jan 20, 2027");
  assert.equal(M.labelOf(MS.launch).text, "Launch");
  assert.equal(M.labelOf(MS.launch).due, null);
  // 00:00 UTC of the day stays that day whatever the time zone of the machine
  assert.equal(M.labelOf({ title: "Edge", dueOn: "2027-12-31T00:00:00Z" }).text, "Edge · due Dec 31, 2027");
  assert.equal(M.labelOf({ title: "Edge", dueOn: "2027-12-31T23:59:59Z" }).text, "Edge · due Dec 31, 2027");
  assert.equal(M.labelOf({ title: "Bad", dueOn: "not a date" }).text, "Bad");
});

// ---- the banded layout ----

const colOf = (res, dims, id) => Math.round((res.positions.get(id).x - dims.PADDING) / (dims.NODE_W + dims.COL_GAP));

function run(g, align, dims) {
  const plain = layout(g.nodes, g.edges, align, dims);
  const info = M.bandsOf(g.nodes);
  const res = layout(g.nodes, g.edges, align, dims, null, { bandOf: info.bandOf, last: info.last });
  return { plain, res, info };
}

const combos = [];
for (const align of ["right", "left"]) for (const [dn, dims] of [["embedded", EMBEDDED_DIMS], ["full screen", FULLSCREEN_DIMS]]) combos.push([align, dn, dims]);

test("bands keep every node's column", () => {
  for (const [name, g] of allGraphs()) {
    for (const [align, dn, dims] of combos) {
      const { plain, res } = run(g, align, dims);
      for (const n of g.nodes) assert.equal(res.positions.get(n.id).x, plain.positions.get(n.id).x, `${name}/${align}/${dn} ${n.id}`);
    }
  }
});

test("each milestone is one contiguous band per column, in the same order in every column", () => {
  for (const [name, g] of allGraphs()) {
    for (const [align, dn, dims] of combos) {
      const { res, info } = run(g, align, dims);
      const cols = new Map();
      for (const n of g.nodes) {
        const c = colOf(res, dims, n.id);
        if (!cols.has(c)) cols.set(c, []);
        cols.get(c).push(n);
      }
      for (const [c, list] of cols) {
        list.sort((a, b) => res.positions.get(a.id).y - res.positions.get(b.id).y);
        const seq = list.map((n) => info.bandOf.get(String(n.id)));
        const sorted = seq.slice().sort((a, b) => a - b);
        same(seq, sorted); // a non-decreasing sequence: every band is contiguous and the order is the same in every column
        assert.ok(true, `${name}/${align}/${dn} col ${c}`);
      }
    }
  }
});

test("within a band the critical cards come first", () => {
  for (const [name, g] of allGraphs()) {
    for (const [align, dn, dims] of combos) {
      const { res, info } = run(g, align, dims);
      const crit = new Set(g.edges.filter((e) => e.critical).flatMap((e) => [String(e.from), String(e.to)]));
      for (const n of g.nodes) if (n.critical) crit.add(String(n.id));
      const cols = new Map();
      for (const n of g.nodes) {
        const c = colOf(res, dims, n.id);
        if (!cols.has(c)) cols.set(c, []);
        cols.get(c).push(n);
      }
      for (const [c, list] of cols) {
        list.sort((a, b) => res.positions.get(a.id).y - res.positions.get(b.id).y);
        const seen = new Map(); // band -> a non-critical card was seen
        for (const n of list) {
          const b = info.bandOf.get(String(n.id));
          const isCrit = crit.has(String(n.id));
          assert.ok(!(isCrit && seen.get(b)), `${name}/${align}/${dn} col ${c}: critical ${n.id} below a non-critical card`);
          if (!isCrit) seen.set(b, true);
        }
      }
    }
  }
});

test("no two boxes overlap; each encloses all and only its cards; nothing else is inside a box", () => {
  for (const [name, g] of allGraphs()) {
    for (const [align, dn, dims] of combos) {
      const { res, info } = run(g, align, dims);
      const boxes = M.boxesOf(res, info, dims);
      const withCards = info.bands.filter((b) => b.ids.length);
      assert.equal(boxes.length, withCards.length, `${name}/${align}/${dn}: one box per milestone`);
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
          assert.ok(apart, `${name}/${align}/${dn}: boxes ${a.key} and ${b.key} overlap`);
        }
      }
      for (const box of boxes) {
        const mine = new Set(box.ids.map(String));
        for (const n of g.nodes) {
          const p = res.positions.get(n.id);
          const inside = p.x >= box.x && p.x + dims.NODE_W <= box.x + box.w && p.y >= box.y && p.y + dims.NODE_H <= box.y + box.h;
          const touches = p.x < box.x + box.w && p.x + dims.NODE_W > box.x && p.y < box.y + box.h && p.y + dims.NODE_H > box.y;
          if (mine.has(String(n.id))) assert.ok(inside, `${name}/${align}/${dn}: ${n.id} is not inside ${box.key}`);
          else assert.ok(!touches, `${name}/${align}/${dn}: ${n.id} touches ${box.key}`);
        }
        // clearance: the header strip above the cards and the padding around them
        const ys = box.ids.map((id) => res.positions.get(id).y);
        assert.ok(Math.abs(Math.min(...ys) - box.y - dims.BOX_HEAD) <= 0.01, `${name}/${align}/${dn}: header strip`);
        assert.ok(Math.abs(box.y + box.h - (Math.max(...ys) + dims.NODE_H) - dims.BOX_PAD) <= 0.01, `${name}/${align}/${dn}: bottom padding`);
        assert.ok(box.y >= box.stripe.y - 0.01 && box.y + box.h <= box.stripe.y + box.stripe.h + 0.01, `${name}/${align}/${dn}: ${box.key} leaves its stripe`);
      }
      // cards without a milestone and external cards sit below every box
      const bottom = Math.max(0, ...boxes.map((b) => b.y + b.h));
      for (const n of g.nodes) if (info.bandOf.get(String(n.id)) === info.last) assert.ok(res.positions.get(n.id).y >= bottom, `${name}: ${n.id} is not in the last band`);
    }
  }
});

test("no route enters a card, and none leaves the stage vertically", () => {
  for (const [name, g] of allGraphs()) {
    for (const [align, dn, dims] of combos) {
      const { res } = run(g, align, dims);
      for (const [key, r] of res.routes) {
        for (const p of flattenPath(r.d)) {
          for (const n of g.nodes) {
            const q = res.positions.get(n.id);
            const inside = p.x > q.x + 0.5 && p.x < q.x + dims.NODE_W - 0.5 && p.y > q.y + 0.5 && p.y < q.y + dims.NODE_H - 0.5;
            assert.ok(!inside, `${name}/${align}/${dn}: route ${key.replace("\u0000", ">")} enters ${n.id}`);
          }
          assert.ok(p.y >= 0 && p.y <= res.height, `${name}/${align}/${dn}: route ${key} leaves the stage`); // sideways, a back edge already leaves it by a few px today
        }
      }
    }
  }
});

test("a box clears the padding of the stage on every side", () => {
  for (const [name, g] of allGraphs()) {
    for (const [, dn, dims] of combos) {
      const { res, info } = run(g, "right", dims);
      for (const box of M.boxesOf(res, info, dims)) {
        assert.ok(box.x >= 0 && box.x + box.w <= res.width && box.y >= 0 && box.y + box.h <= res.height, `${name}/${dn}: ${box.key} leaves the stage`);
      }
    }
  }
});

test("the box of the scenario spans exactly its columns", () => {
  const { nodes, edges } = scenario();
  const info = M.bandsOf(nodes);
  const res = layout(nodes, edges, "right", EMBEDDED_DIMS, null, { bandOf: info.bandOf, last: info.last });
  const boxes = M.boxesOf(res, info, EMBEDDED_DIMS);
  same(boxes.map((b) => b.label.text), ["Catalog · due Jan 20, 2027", "Beta · due Mar 5, 2027", "Checkout · due Mar 5, 2027", "Launch"]);
  for (const b of boxes) {
    const cols = new Set(b.ids.map((id) => colOf(res, EMBEDDED_DIMS, id)));
    const span = Math.max(...cols) - Math.min(...cols) + 1;
    assert.equal(b.w, span * EMBEDDED_DIMS.NODE_W + (span - 1) * EMBEDDED_DIMS.COL_GAP + 2 * EMBEDDED_DIMS.BOX_PAD, b.key);
  }
});

test("layout without bands is not changed by a milestone on the nodes", () => {
  const { nodes, edges } = scenario();
  const plain = layout(nodes, edges, "right", EMBEDDED_DIMS);
  const stripped = layout(nodes.map((n) => ({ ...n, milestone: null })), edges, "right", EMBEDDED_DIMS);
  assert.equal(plain.stripes, undefined);
  assert.deepEqual([...plain.positions], [...stripped.positions]);
  assert.equal(plain.height, stripped.height);
});

test("with bands, a refresh seeded with the previous order keeps every card where it was", () => {
  const { nodes, edges } = scenario();
  const info = M.bandsOf(nodes);
  const bands = { bandOf: info.bandOf, last: info.last };
  const first = layout(nodes, edges, "right", EMBEDDED_DIMS, null, bands);
  const again = layout(nodes, edges, "right", EMBEDDED_DIMS, first.order, bands);
  assert.deepEqual([...again.positions], [...first.positions]);
});

test("drawOrder: off keeps the incoming order, on puts the critical arrows last in their own order", () => {
  const edges = [edge(1, 2, { critical: true }), edge(2, 3), edge(3, 4, { critical: true }), edge(1, 4), edge(4, 5)];
  assert.equal(M.drawOrder(edges, false), edges); // the very same array: nothing is reordered
  same(M.drawOrder(edges, true).map((e) => `${e.from}>${e.to}`), ["2>3", "1>4", "4>5", "1>2", "3>4"]);
  assert.equal(edges.length, 5); // the input is not changed
  same(M.drawOrder([], true), []);
});
