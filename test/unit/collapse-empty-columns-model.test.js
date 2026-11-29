// Unit tests for features/collapse-empty-columns/model.js: the count reader,
// the grouping of frames into columns (plain and grouped boards), the rules
// that decide which columns are strips (all-empty, unreadable, user-opened,
// drag-opened, deferred re-collapse) and the button name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGlobals } from "../support/load-global.js";

const { GHCE_MODEL: M } = loadGlobals(["features/collapse-empty-columns/model.js"]);

const frame = (key, countText, cards = 0, heading = true) => ({ key, heading, countText, cards });
const board = (...frames) => M.columnsFromFrames(frames);
const strips = (b, o = {}) => [...M.decide({ board: b, userOpened: new Set(), dragOpened: new Set(), dragging: false, pending: new Map(), now: 0, ...o })].sort();

test("parseCount reads a plain count, a thousands separator and a column limit", () => {
  assert.equal(M.parseCount("0"), 0);
  assert.equal(M.parseCount(" 12 "), 12);
  assert.equal(M.parseCount("1,204"), 1204);
  assert.equal(M.parseCount("0 / 5"), 0);
  assert.equal(M.parseCount("3/5"), 3);
});

test("parseCount returns null for anything that is not a count", () => {
  for (const t of ["", "  ", "Effort: 3", "1k", "0 items", "-1", "·", null, undefined]) assert.equal(M.parseCount(t), null, String(t));
});

test("columnsFromFrames: one column per key, first-seen order, count from the header", () => {
  const { columns, readable } = board(frame("Todo", "3", 3), frame("Doing", "0", 0), frame("Done", "x", 0));
  assert.equal(readable, true);
  assert.deepEqual(JSON.parse(JSON.stringify(columns.map((c) => [c.key, c.count, c.cards]))), [["Todo", 3, 3], ["Doing", 0, 0], ["Done", null, 0]]);
});

test("columnsFromFrames: a grouped board adds the lanes' cards to the header's column", () => {
  const { columns, readable } = board(frame("Todo", "0"), frame("Done", "1"), frame("Todo", null, 0, false), frame("Done", null, 1, false), frame("Todo", null, 0, false));
  assert.equal(readable, true);
  const todo = columns.find((c) => c.key === "Todo");
  assert.deepEqual([todo.count, todo.cards, todo.lanes], [0, 0, 2]);
  assert.equal(columns.find((c) => c.key === "Done").cards, 1);
});

test("columnsFromFrames: lanes but no readable header count make the board unreadable", () => {
  assert.equal(board(frame("Todo", "Effort: 3"), frame("Todo", null, 0, false)).readable, false);
  assert.equal(board(frame("Todo", null, 0, false)).readable, false);
  assert.equal(board(frame("Todo", "3", 3), frame("Todo", null, 3, false)).readable, true);
  assert.equal(board().readable, true);
});

test("decide: 5 empty and 5 non-empty columns give 5 strips", () => {
  const b = board(...["a", "b", "c", "d", "e"].map((k) => frame(k, "0")), ...["f", "g", "h", "i", "j"].map((k) => frame(k, "2", 2)));
  assert.deepEqual(strips(b), ["a", "b", "c", "d", "e"]);
});

test("decide: every column empty collapses nothing", () => {
  assert.deepEqual(strips(board(frame("a", "0"), frame("b", "0"))), []);
  assert.deepEqual(strips(board(frame("a", "0"))), []);
  assert.deepEqual(strips(board()), []);
});

test("decide: an unreadable count counts as not empty (and so keeps the others collapsible)", () => {
  const b = board(frame("a", "0"), frame("b", ""), frame("c", "Effort: 3"));
  assert.deepEqual(strips(b), ["a"]);
  // Only unreadable ones next to an empty one: the empty one still collapses.
  assert.deepEqual(strips(board(frame("a", "0"), frame("b", "1k"))), ["a"]);
});

test("decide: a rendered card keeps a column with count 0 open", () => {
  assert.deepEqual(strips(board(frame("a", "0", 1), frame("b", "0"), frame("c", "4", 4))), ["b"]);
});

test("decide: grouped, empty in every lane collapses, empty in one lane only does not", () => {
  const b = board(frame("Todo", "0"), frame("Done", "1"), frame("QA", "0"), frame("Todo", null, 0, false), frame("Done", null, 0, false), frame("QA", null, 0, false), frame("Todo", null, 0, false), frame("Done", null, 1, false), frame("QA", null, 0, false));
  assert.deepEqual(strips(b), ["QA", "Todo"]);
  const b2 = board(frame("Todo", "0"), frame("Done", "1", 1), frame("Todo", null, 1, false), frame("Done", null, 1, false));
  assert.deepEqual(strips(b2), []);
});

test("decide: an unreadable grouped board collapses nothing", () => {
  assert.deepEqual(strips(board(frame("a", ""), frame("b", "Effort: 1"), frame("a", null, 0, false), frame("b", null, 0, false))), []);
});

test("decide: a user-opened or drag-opened column stays open", () => {
  const b = board(frame("a", "0"), frame("b", "0"), frame("c", "0"), frame("d", "3", 3));
  assert.deepEqual(strips(b, { userOpened: new Set(["a"]) }), ["b", "c"]);
  assert.deepEqual(strips(b, { dragOpened: new Set(["b"]), userOpened: new Set(["a"]) }), ["c"]);
});

test("decide: a column that has just been emptied stays open during a drag, until its due time, and while the pointer is inside", () => {
  const b = board(frame("a", "0"), frame("b", "2", 2));
  const pending = (due) => new Map([["a", due]]);
  assert.deepEqual(strips(b, { pending: pending(null), dragging: false }), [], "pointer inside or timer not armed: open");
  assert.deepEqual(strips(b, { pending: pending(1000), now: 999 }), [], "before due: open");
  assert.deepEqual(strips(b, { pending: pending(1000), now: 1000 }), ["a"], "at due: strip");
  assert.deepEqual(strips(b, { pending: pending(0), now: 5000, dragging: true }), [], "never during a drag");
  assert.deepEqual(strips(b, { pending: pending(0), now: 5000, dragging: false }), ["a"], "drag ended: strip at once");
});

test("decide: a strip whose count becomes 1 opens, and so does one that gets a card", () => {
  assert.deepEqual(strips(board(frame("a", "1", 1), frame("b", "2", 2))), []);
  assert.deepEqual(strips(board(frame("a", "0", 1), frame("b", "2", 2))), []);
});

test("buttonLabel is '<title>, 0 items. Expand column'", () => {
  assert.equal(M.buttonLabel("QA"), "QA, 0 items. Expand column");
  assert.equal(M.buttonLabel("  In Progress "), "In Progress, 0 items. Expand column");
});
