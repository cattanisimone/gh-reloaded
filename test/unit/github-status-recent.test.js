// Unit tests for features/github-status/recent.js: the 30-day window, partial
// coverage, per-service counts, ordering, the services without incidents and
// the exact strings of the "Last 30 days" row. A content-script global (no ES
// module), so it is evaluated in a fresh context. Times are built from a local
// noon so the calendar-day rules do not depend on the machine's time zone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const context = { Intl, Date };
context.globalThis = context;
vm.runInNewContext(readFileSync("features/github-status/recent.js", "utf8"), context);
const { summarize, WINDOW_MS } = context.GHGS_RECENT;

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 4, 12, 0, 0).getTime();
const fmt = (ms) => {
  const d = new Date(ms);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const inc = (n, daysAgo, components = ["Actions"], impact = "minor") => ({ id: `i${n}`, createdAt: NOW - daysAgo * DAY, impact, components });
const feed = (incidents, total = incidents.length) => ({ incidents, total });
const run = (incidents, services = [], total) => JSON.parse(JSON.stringify(summarize(feed(incidents, total), services, NOW, fmt)));

test("the window is 30 days of 24 hours", () => {
  assert.equal(WINDOW_MS, 30 * DAY);
});

test("counts, plural, latest date and level per service, in order of count then latest", () => {
  const m = run(
    [inc(1, 2, ["Actions"], "major"), inc(2, 5, ["Actions"], "minor"), inc(3, 3, ["Pull Requests"]), inc(4, 9, ["Pull Requests"]), inc(5, 0.05, ["Git Operations"], "critical"), inc(6, 20, ["Codespaces"], "maintenance")],
    ["Git Operations", "Actions", "Pull Requests", "Codespaces", "Pages"],
  );
  assert.equal(m.state, "full");
  assert.equal(m.summary, "6 incidents · 4 services");
  assert.deepEqual(m.lines.map((l) => [l.name, l.text]), [
    ["Actions", "2 incidents · latest 02/12 · Major"],
    ["Pull Requests", "2 incidents · latest 01/12 · Minor"],
    ["Git Operations", "1 incident · latest today · Critical"],
    ["Codespaces", "1 incident · latest 14/11 · Maintenance"],
  ]);
  assert.equal(m.quiet, "No incidents: Pages.");
  assert.equal(m.source, "Incidents published by GitHub from 04/11 to 04/12.");
});

test("the level is the impact of the service's latest incident, not the worst", () => {
  const m = run([inc(1, 10, ["Actions"], "critical"), inc(2, 1, ["Actions"], "minor")]);
  assert.equal(m.lines[0].text, "2 incidents · latest 03/12 · Minor");
});

test("an incident with several components counts once for each; the headline counts it once", () => {
  const m = run([inc(1, 2, ["Actions", "Pull Requests", "Actions"]), inc(2, 3, ["Actions"])]);
  assert.equal(m.count, 2);
  assert.equal(m.summary, "2 incidents · 2 services");
  assert.deepEqual(m.lines.map((l) => [l.name, l.count]), [["Actions", 2], ["Pull Requests", 1]]);
  assert.ok(m.lines.reduce((n, l) => n + l.count, 0) >= m.count);
});

test("an incident with no component counts once under Other", () => {
  const m = run([inc(1, 2, []), inc(2, 3, [])]);
  assert.deepEqual(m.lines.map((l) => [l.name, l.count]), [["Other", 2]]);
  assert.equal(m.summary, "2 incidents · 1 service");
});

test("ties on the count go to the latest incident, then to the name", () => {
  const m = run([inc(1, 5, ["B"]), inc(2, 2, ["A"]), inc(3, 2, ["C"]), inc(4, 2, ["A2"])]);
  assert.deepEqual(m.lines.map((l) => l.name), ["A", "A2", "C", "B"]);
});

test("an incident created exactly at the window's start is inside, one second earlier is not", () => {
  const edge = { ...inc(1, 30), createdAt: NOW - WINDOW_MS };
  assert.equal(run([edge]).count, 1);
  assert.equal(run([{ ...edge, createdAt: NOW - WINDOW_MS - 1000 }]).state, "none");
});

test("an open incident counts and is dated today", () => {
  const m = run([{ id: "open", createdAt: NOW - 3_600_000, impact: "minor", components: ["Git Operations"] }]);
  assert.equal(m.lines[0].text, "1 incident · latest today · Minor");
});

test("an incident still open is dated today, even when it started on an earlier day", () => {
  const m = run([{ ...inc(1, 3, ["Git Operations"]), open: true }, inc(2, 1, ["Git Operations"], "major")]);
  assert.equal(m.lines[0].text, "2 incidents · latest today · Minor");
  // The open one is the latest of its service, so its impact is the one shown; a resolved one is dated by its start.
  assert.equal(run([{ ...inc(1, 3), open: false }]).lines[0].text, "1 incident · latest 01/12 · Minor");
});

test("duplicate ids count once", () => {
  assert.equal(run([inc(1, 2), inc(1, 2)]).count, 1);
});

test("no incident in 30 days: the none state", () => {
  const m = run([inc(1, 31), inc(2, 40)], ["Actions"], 2);
  assert.equal(m.state, "none");
  assert.equal(m.summary, "no incidents");
  assert.equal(m.source, "No incidents published by GitHub in the last 30 days.");
  assert.deepEqual(m.lines, []);
  assert.equal(run([]).state, "none");
});

test("50 incidents whose oldest is 22 days old: the window is partial and starts at that incident", () => {
  const list = Array.from({ length: 50 }, (_, n) => inc(n, 22 - n * 0.4, [n % 2 ? "Actions" : "Issues"]));
  const m = run(list, ["Actions", "Issues", "Pages"]);
  assert.equal(m.state, "partial");
  assert.equal(m.summary, "since 12/11 · 50 incidents");
  assert.equal(m.source, "Data since 12/11: GitHub publishes only its last 50 incidents, so the 30 days are not fully covered.");
  assert.equal(m.count, 50);
  assert.ok(m.lines.reduce((n, l) => n + l.count, 0) >= 50);
  assert.equal(m.quiet, "No incidents: Pages.");
});

test("fewer than 50 incidents never shows the partial state, whatever the oldest", () => {
  const list = Array.from({ length: 49 }, (_, n) => inc(n, 22 - n * 0.4));
  assert.equal(run(list).state, "full");
});

test("50 incidents whose oldest is older than the window: full coverage, only the window counts", () => {
  const list = [...Array.from({ length: 49 }, (_, n) => inc(n, 1 + n * 0.4)), inc(99, 31)];
  const m = run(list);
  assert.equal(m.state, "full");
  assert.equal(m.count, 49);
});

test("the services without incidents keep the status page's order and drop the ones with a line", () => {
  const m = run([inc(1, 2, ["Issues"])], ["Webhooks", "Issues", "Actions", "Pages"]);
  assert.equal(m.quiet, "No incidents: Webhooks, Actions, Pages.");
  assert.equal(run([inc(1, 2, ["Issues"])], ["Issues"]).quiet, "");
  assert.equal(run([inc(1, 2, ["Issues"])]).quiet, "");
  assert.equal(run([inc(1, 2, ["Issues"])], undefined).quiet, "");
});

test("the strings carry no percentage", () => {
  const m = run([inc(1, 2), inc(2, 3)], ["Pages"]);
  assert.doesNotMatch(JSON.stringify(m), /%/);
});

test("the default date format is day and month in the browser's locale", () => {
  const m = summarize(feed([inc(1, 2)]), [], NOW);
  assert.match(m.lines[0].text, /latest \d{2}[/.-]\d{2}/);
});
