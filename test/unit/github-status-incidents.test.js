// Unit tests for the incidents feed of background/github-status.js (the "Last 30 days" row): parsing
// incidents.json, the 5-minute cache shared through storage, single flight, the timeout, failures that are
// never cached, and what is sent on the wire. summary.json is covered by github-status-background.test.js.
import "../support/chrome-stub.js"; // must come first: installs globalThis.chrome
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSummary, parseIncidents, createRecentService, recentIncidents, INCIDENTS_URL, RECENT_CACHE_KEY, TTL_MS } from "../../background/github-status.js";

const component = (name, status = "operational") => ({ id: name, name, status });
const summary = (components) => ({
  page: { updated_at: "2026-10-20T06:41:00Z" },
  status: { indicator: "none", description: "All Systems Operational" },
  components,
  incidents: [],
  scheduled_maintenances: [],
});

test("summary: the services are the page's top-level, showcased components, in its order", () => {
  const s = parseSummary(
    summary([
      component("Git Operations"),
      { ...component("Codespaces"), group_id: "g1" },
      { ...component("Copilot Group"), group: true },
      { ...component("Visit www.githubstatus.com for more information"), showcase: false },
      { ...component("Actions", "partial_outage"), showcase: true },
      component("Git Operations"),
    ]),
  );
  assert.deepEqual(s.services, ["Git Operations", "Actions"]);
});

const raw = (over = {}) => ({ id: "a1", name: "x", impact: "minor", created_at: "2026-12-01T10:00:00Z", components: [{ name: "Actions" }, { name: "Actions" }, { name: "Pull Requests" }], ...over });

test("incidents: id, creation time, impact and the distinct component names", () => {
  const p = parseIncidents({ incidents: [raw(), raw({ id: "a2", impact: "maintenance", components: [] }), raw({ id: "a3", impact: "weird", components: undefined })] });
  assert.equal(p.total, 3);
  assert.deepEqual(p.incidents[0], { id: "a1", createdAt: Date.parse("2026-12-01T10:00:00Z"), impact: "minor", open: false, components: ["Actions", "Pull Requests"] });
  assert.equal(p.incidents[1].impact, "maintenance");
  assert.deepEqual(p.incidents[2], { id: "a3", createdAt: Date.parse("2026-12-01T10:00:00Z"), impact: "none", open: false, components: [] });
});

test("incidents: open means a running status and no resolution time", () => {
  const open = (over) => parseIncidents({ incidents: [raw(over)] }).incidents[0].open;
  for (const status of ["investigating", "identified", "monitoring", "in_progress", "verifying"]) assert.equal(open({ status }), true, status);
  for (const status of ["resolved", "postmortem", "completed", "scheduled", undefined]) assert.equal(open({ status }), false, String(status));
  assert.equal(open({ status: "monitoring", resolved_at: "2026-12-02T10:00:00Z" }), false);
});

test("incidents: no title, link or body is kept", () => {
  const p = parseIncidents({ incidents: [raw({ name: "secret", shortlink: "https://stspg.io/x", incident_updates: [{ body: "text" }] })] });
  assert.deepEqual(Object.keys(p.incidents[0]).sort(), ["components", "createdAt", "id", "impact", "open"]);
});

test("incidents: at most 100 are kept, the feed's count is reported", () => {
  const p = parseIncidents({ incidents: Array.from({ length: 120 }, (_, n) => raw({ id: "i" + n })) });
  assert.equal(p.incidents.length, 100);
  assert.equal(p.total, 120);
});

test("incidents: a changed shape throws instead of reading as no incidents", () => {
  for (const bad of [null, "x", {}, { incidents: {} }, { incidents: [null] }, { incidents: [raw({ id: "" })] }, { incidents: [raw({ created_at: "yesterday" })] }, { incidents: [raw({ created_at: undefined })] }]) {
    assert.throws(() => parseIncidents(bad), /Unexpected githubstatus\.com response/);
  }
});

function memoryArea() {
  const store = {};
  return {
    store,
    get: async (k) => (k in store ? { [k]: structuredClone(store[k]) } : {}),
    set: async (o) => Object.assign(store, structuredClone(o)),
  };
}
const ok = (body) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body });
function setup(responses) {
  const clock = { t: 5_000_000 };
  const calls = [];
  const area = memoryArea();
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return r;
  };
  const make = () => createRecentService({ fetchImpl, area, now: () => clock.t });
  return { clock, calls, area, make, service: make() };
}
const body = (n = 2) => ({ incidents: Array.from({ length: n }, (_, i) => raw({ id: "i" + i })) });

test("incidents: what is sent is the official URL, no query, no credentials, no referrer, no headers", async () => {
  const { service, calls } = setup([ok(body())]);
  const r = await service.get();
  assert.equal(calls[0].url, INCIDENTS_URL);
  assert.equal(INCIDENTS_URL, "https://www.githubstatus.com/api/v2/incidents.json");
  assert.equal(new URL(calls[0].url).search, "");
  assert.equal(calls[0].init.credentials, "omit");
  assert.equal(calls[0].init.referrerPolicy, "no-referrer");
  assert.equal(calls[0].init.headers, undefined);
  assert.equal(r.error, false);
  assert.equal(r.incidents.length, 2);
  assert.equal(r.total, 2);
});

test("incidents: cached 5 minutes in storage, shared after a restart, then refetched; force skips the cache", async () => {
  const { service, make, calls, clock, area } = setup([ok(body()), ok(body()), ok(body())]);
  await service.get();
  clock.t += TTL_MS - 1;
  await service.get();
  await make().get();
  assert.equal(calls.length, 1);
  assert.ok(area.store[RECENT_CACHE_KEY]);
  clock.t += 2;
  await service.get();
  assert.equal(calls.length, 2);
  await service.get({ force: true });
  assert.equal(calls.length, 3);
});

test("incidents: ten concurrent questions make one fetch", async () => {
  const { service, calls } = setup([ok(body())]);
  const results = await Promise.all(Array.from({ length: 10 }, () => service.get()));
  assert.equal(calls.length, 1);
  assert.ok(results.every((r) => !r.error));
});

for (const [name, response] of [
  ["a network error", new Error("offline")],
  ["a 503", { ok: false, status: 503, headers: new Headers() }],
  ["invalid JSON", { ok: true, status: 200, headers: new Headers(), json: async () => { throw new SyntaxError("bad"); } }],
  ["the wrong shape", ok({ incidents: "none" })],
]) {
  test(`incidents: ${name} is an error, is not cached, and the next question asks again`, async () => {
    const { service, calls, area } = setup([response, ok(body())]);
    const failed = await service.get();
    assert.equal(failed.error, true);
    assert.equal(failed.incidents, null);
    assert.equal(area.store[RECENT_CACHE_KEY], undefined);
    const again = await service.get();
    assert.equal(calls.length, 2);
    assert.equal(again.error, false);
    assert.equal(again.incidents.length, 2);
  });
}

test("incidents: a failure after a good answer does not show the old answer as current", async () => {
  const { service, clock } = setup([ok(body()), new Error("offline")]);
  await service.get();
  clock.t += TTL_MS + 1;
  const r = await service.get();
  assert.equal(r.error, true);
  assert.equal(r.incidents, null);
});

test("incidents: a hanging request is aborted after 10 s", async () => {
  const service = createRecentService({
    area: memoryArea(),
    fetchImpl: (_u, { signal }) => new Promise((_res, rej) => signal.addEventListener("abort", () => rej(new Error("aborted")))),
  });
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, ms >= 10_000 ? 5 : ms, ...a);
  try {
    assert.equal((await service.get()).error, true);
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});

test("incidents: the message type is its own", () => {
  assert.equal(recentIncidents.MESSAGE_TYPE, "GITHUB_STATUS_RECENT_GET");
  assert.equal(typeof recentIncidents.handleMessage, "function");
});
