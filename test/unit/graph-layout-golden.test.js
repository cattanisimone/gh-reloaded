// Pins the layout with the toggle off: `layout()` called without the banded
// option must give, byte for byte, what release 1.13.0 gave. The digests in
// fixtures/graph-layout-golden.json were recorded from that code before the
// milestone bands were added (delete the file and run this test to record them again).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { makeGraph, KINDS } from "../../bench/dependency-graph/fixtures.js";

const context = {};
context.globalThis = context;
for (const f of ["order", "route", "layout"]) {
  vm.runInNewContext(readFileSync(new URL(`../../features/dependency-graph/${f}.js`, import.meta.url), "utf8"), context);
}
const { layout, EMBEDDED_DIMS, FULLSCREEN_DIMS } = context.GHDG_LAYOUT;
const GOLDEN = new URL("./fixtures/graph-layout-golden.json", import.meta.url);

function digest(res) {
  const shape = {
    positions: [...res.positions].map(([id, p]) => [id, p.x, p.y]),
    width: res.width,
    height: res.height,
    routes: [...res.routes].map(([k, r]) => [k, r.d, r.back]),
    order: res.order,
    back: [...res.backEdges],
  };
  return createHash("sha256").update(JSON.stringify(shape)).digest("hex").slice(0, 16);
}

function cases() {
  const out = {};
  for (const [dimsName, dims] of [
    ["embedded", EMBEDDED_DIMS],
    ["fullscreen", FULLSCREEN_DIMS],
  ]) {
    for (const kind of KINDS) {
      for (const size of [8, 40]) {
        for (const align of ["left", "right"]) {
          const g = makeGraph(kind, size, 2);
          out[`${kind}/${size}/${align}/${dimsName}`] = digest(layout(g.nodes, g.edges, align, dims));
        }
      }
    }
  }
  return out;
}

test("layout without bands matches the 1.13.0 golden digest", () => {
  const now = cases();
  if (!existsSync(GOLDEN)) {
    writeFileSync(GOLDEN, JSON.stringify(now, null, 1) + "\n");
    return;
  }
  const golden = JSON.parse(readFileSync(GOLDEN, "utf8"));
  assert.deepEqual(Object.keys(now), Object.keys(golden));
  for (const k of Object.keys(golden)) assert.equal(now[k], golden[k], k);
});
