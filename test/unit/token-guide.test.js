import { test } from "node:test";
import assert from "node:assert/strict";
import { guideView, bannerView, guideHtml, listNames, GUIDE_ORDER, STATUS_WORD, WITHOUT_TOKEN } from "../../options/token-guide.js";
import { FEATURES, OPTIONAL_FEATURES, permissionMap, requiredTypes, enabledFeatures, warningFor } from "../../options/token-requirements.js";

const at = new Date(2026, 0, 5, 9, 12).getTime();
const now = new Date(2026, 0, 5, 14, 32);
const codes = (over) => ({ identity: "available", contents: "available", pulls: "available", issues: "available", projects: "available", actions: "unchecked", ...over });
const def = { id: "d", isDefault: true, name: "Default token", owner: "", token: "github_pat_AAAA" };
const owner = { id: "w", isDefault: false, name: "Work", owner: "acme-demo", token: "ghp_BBBB" };
const noDefault = { id: "d", isDefault: true, name: "", owner: "", token: "" };
const view = (entries, tests = {}, switches = {}) => guideView({ entries, tests, switches, version: "9.9.9", now });

test("listNames: one, two, three and more than three", () => {
  assert.equal(listNames([]), "");
  assert.equal(listNames(["A"]), "A");
  assert.equal(listNames(["A", "B"]), "A and B");
  assert.equal(listNames(["A", "B", "C"]), "A, B and C");
  assert.equal(listNames(["A", "B", "C", "D", "E"]), "A, B, C and 2 more");
});

test("not set: three steps, nothing marked, no banner, step 3 idle", () => {
  const v = view([noDefault]);
  assert.equal(v.state, "not-set");
  assert.equal(v.hasDefault, false);
  assert.equal(v.stepsOpen, true);
  assert.deepEqual(v.done, { 1: false, 2: false, 3: false });
  assert.equal(v.step3, "idle");
  assert.equal(v.banner, null);
  assert.equal(v.summary, null);
  assert.equal(v.showStatuses, false);
  assert.ok(v.lines.every((l) => l.status === ""));
  assert.equal(v.ownerLine, "");
  assert.equal(v.withoutTitle, "What works without a token");
});

test("not set with owner tokens: the line names them, the block is for other owners, More is open", () => {
  const v = view([noDefault, owner, { ...owner, id: "x", owner: "rossi-lab" }]);
  assert.equal(v.state, "not-set");
  assert.match(v.ownerLine, /^You have tokens for acme-demo and rossi-lab under More\./);
  assert.equal(v.withoutTitle, "What works without a token (repositories of other owners)");
  assert.equal(v.moreOpen, true);
});

test("saved, not tested: 1 and 2 done, 3 active as Test, no claim that it works", () => {
  const v = view([def]);
  assert.equal(v.state, "saved");
  assert.deepEqual(v.done, { 1: true, 2: true, 3: false });
  assert.equal(v.step3, "active");
  assert.equal(v.step3Button, "Test");
  assert.equal(v.summary, null);
  assert.equal(v.stepsOpen, true);
  assert.ok(!guideHtml(v).includes("Your token works"));
});

test("works: the verified summary replaces the steps and carries n of n", () => {
  const v = view([def], { d: { at, codes: codes({ actions: "available" }) } });
  assert.equal(v.state, "works");
  assert.equal(v.stepsOpen, false);
  assert.equal(v.summary.title, "Your token works");
  assert.match(v.summary.text, /^Every feature that is on can read what it needs\. Last test: /);
  assert.deepEqual(v.okCount, { ok: 5, total: 5 });
  assert.equal(v.banner, null);
  assert.equal(v.step3, "done");
  const html = guideHtml(v);
  assert.ok(html.includes("Your token works") && html.includes("✓ Created") && html.includes("What each permission is for"));
  assert.ok(!html.includes('class="steps"'));
  assert.deepEqual(v.lines.map((l) => l.status), ["available", "available", "available", "available", "available"]);
});

test("may need: tested before an enabled feature read that permission - no summary, no Missing, step 3 Check again", () => {
  const rec = { at, codes: { identity: "available", contents: "available", pulls: "available", issues: "available" } }; // no projects code
  const v = view([def], { d: rec });
  assert.equal(v.state, "may-need");
  assert.equal(v.summary, null);
  assert.equal(v.stepsOpen, true);
  assert.equal(v.step3, "active");
  assert.equal(v.step3Title, "Check again");
  assert.equal(v.step3Button, "Test again");
  assert.equal(v.banner.kind, "may-need");
  assert.equal(v.banner.fix, false);
  assert.match(v.banner.title, /may need Projects: Read-only$/);
  assert.match(v.banner.body, /last tested before this was checked, so we can't tell yet\. Press Test again to find out\.$/);
  const projects = v.lines.find((l) => l.id === "projects");
  assert.equal(projects.status, "not-checked");
  assert.ok(!v.lines.some((l) => l.status === "missing"));
  assert.equal(v.lines.find((l) => l.id === "issues").status, "available");
  const html = guideHtml(v);
  assert.ok(!html.includes("Your token works"));
  assert.ok(!/\d of \d OK/.test(html));
  assert.ok(html.includes("Not checked") && html.includes("Check again") && html.includes("Test again"));
});

test("missing permissions: the line is Missing, step 3 Check again, the banner offers Fix it in step 1", () => {
  const v = view([def], { d: { at, codes: codes({ projects: "denied" }) } });
  assert.equal(v.state, "missing");
  assert.equal(v.lines.find((l) => l.id === "projects").status, "missing");
  assert.equal(v.step3Title, "Check again");
  assert.equal(v.banner.kind, "missing");
  assert.equal(v.banner.fix, true);
  assert.match(v.banner.title, /^Dependency graph, Standup mode and My Issues by project need Projects: Read-only$/);
  assert.match(v.banner.body, /Your token “Default token” doesn't have it, so these 3 can't read Projects\. Everything else keeps working\.$/);
  assert.equal(v.summary, null);
});

test("a denied notifications scope next to a denied Projects: the banner names only what step 1 can fix and says where notifications go", () => {
  const v = view([def], { d: { at, codes: codes({ projects: "denied", notifications: "denied" }) } });
  assert.equal(v.banner.kind, "missing");
  assert.doesNotMatch(v.banner.title, /Beyond this page|Notif/);
  assert.match(v.banner.title, /need Projects: Read-only$/);
  assert.match(v.banner.body, /these 3 can't read Projects\./);
  assert.match(v.banner.body, /notifications permission; it is added under More\.$/);
  // Only the notifications scope denied: no banner for step 1 at all.
  const n = view([def], { d: { at, codes: codes({ notifications: "denied" }) } });
  assert.equal(n.banner, null);
});

test("a feature that is off no longer counts: the banner names only features that are on, at most three and N more", () => {
  const off = { ghdgEnabled: false, ghsmEnabled: false };
  const v = view([def], { d: { at, codes: codes({ projects: "denied" }) } }, off);
  assert.match(v.banner.title, /^My Issues by project needs Projects: Read-only$/);
  const all = { ghdgEnabled: true, ghsmEnabled: true, ghmiEnabled: true, ghbdEnabled: true };
  const w = view([def], { d: { at, codes: codes({ issues: "denied", projects: "denied" }) } }, all);
  assert.match(w.banner.title, /^.+, .+ and \d+ more need Issues: Read-only and Projects: Read-only$/);
});

test("a proven denial of a type nothing that is on needs stays Works (no banner)", () => {
  const off = { ghdgEnabled: false, ghsmEnabled: false, ghmiEnabled: false };
  const v = view([def], { d: { at, codes: codes({ projects: "denied", actions: "available" }) } }, off);
  assert.equal(v.state, "works");
  assert.equal(v.banner, null);
  assert.equal(v.lines.find((l) => l.id === "projects").status, "unavailable");
});

test("cannot verify: nothing is marked Missing and nothing says it works", () => {
  const v = view([def], { d: { at, codes: codes({ issues: "unverified", pulls: "unverified", contents: "unverified", projects: "unverified" }) } });
  assert.equal(v.state, "cant-verify");
  assert.equal(v.summary, null);
  assert.ok(!v.lines.some((l) => l.status === "missing"));
  assert.equal(v.banner, null);
});

test("not working: step 2 is the one to redo", () => {
  const v = view([def], { d: { at, codes: codes({ identity: "denied" }) } });
  assert.equal(v.state, "not-working");
  assert.equal(v.redoStep2, true);
  assert.ok(guideHtml(v).includes("GitHub rejected this token"));
  assert.deepEqual(v.done, { 1: true, 2: false, 3: false });
});

test("owner tokens never change the guide: only the More title counts the ones that need attention", () => {
  const withOwner = view([def, owner], { d: { at, codes: codes() }, w: { at, codes: codes({ pulls: "denied" }) } });
  const alone = view([def], { d: { at, codes: codes() } });
  assert.equal(withOwner.state, alone.state);
  assert.equal(withOwner.banner, null);
  assert.equal(withOwner.attention, 1);
  assert.match(withOwner.moreTitle, /· 1 token needs attention$/);
  assert.equal(alone.moreTitle, "More: other owners, notifications, classic tokens, SSO");
});

test("bannerView: the default token's banner first; an owner token's banner names the token and offers Edit token; Later hides it", () => {
  const features = enabledFeatures({});
  const entries = [def, owner];
  const tests = { d: { at, codes: codes() }, w: { at, codes: codes({ projects: "denied" }) } };
  const g = guideView({ entries, tests, switches: {}, version: "9.9.9", now });
  const ui = { laterHidden: false, stepsKey: null };
  const b = bannerView({ entries, tests, features, version: "9.9.9", ui, guide: g });
  assert.equal(b.kind, "owner");
  assert.equal(b.edit, "w");
  assert.equal(b.fix, false);
  assert.match(b.body, /Work/);
  assert.equal(bannerView({ entries, tests, features, version: "9.9.9", ui: { ...ui, laterHidden: true }, guide: g }), null);
  const bad = { d: { at, codes: codes({ projects: "denied" }) }, w: tests.w };
  const g2 = guideView({ entries, tests: bad, switches: {}, version: "9.9.9", now });
  assert.equal(bannerView({ entries, tests: bad, features, version: "9.9.9", ui, guide: g2 }).kind, "missing");
});

test("step 1 is generated from token-requirements.js: a fixture feature appears on its line and nowhere else", () => {
  const fixtureFeatures = [...FEATURES, { id: "zz", name: "Fixture feature", switch: { key: "zzEnabled" }, defaultOn: true, types: ["contents"], reason: "x" }];
  const withFixture = permissionMap("contents", {}, { features: fixtureFeatures });
  assert.ok(withFixture.some((f) => f.name === "Fixture feature"));
  for (const id of GUIDE_ORDER.filter((t) => t !== "contents")) assert.ok(!permissionMap(id, {}, { features: fixtureFeatures }).some((f) => f.name === "Fixture feature"));
  assert.ok(!permissionMap("contents", {}).some((f) => f.name === "Fixture feature"));
});

test("permissionMap: every required feature appears once under each of its types; optional ones are flagged and never required", () => {
  for (const f of FEATURES.filter((x) => x.id !== "ghnt-beyond")) {
    for (const t of f.types) assert.equal(permissionMap(t).filter((r) => r.id === f.id).length, 1, `${f.id} under ${t}`);
  }
  const actions = permissionMap("actions");
  assert.deepEqual(actions.map((r) => [r.id, r.optional]), [["ghals", true]]);
  assert.ok(permissionMap("pulls").some((r) => r.id === "ghvf" && r.optional && r.note));
  assert.equal(permissionMap("projects").some((r) => r.optional), false);
  assert.equal(permissionMap("notifications").length, 0);
  assert.equal(permissionMap("issues", { ghbdEnabled: false }).find((r) => r.id === "ghbd").offByDefault, true);
});

test("optionalTypes are display-only: required types and the warning ignore them", () => {
  const on = enabledFeatures({});
  assert.ok(on.every((f) => !OPTIONAL_FEATURES.includes(f)));
  assert.deepEqual([...requiredTypes(on)].sort(), ["contents", "issues", "notifications", "projects", "pulls"]);
  const allOff = { ghdgEnabled: false, ghsmEnabled: false, ghmiEnabled: false, ghhpEnabled: false, ghigEnabled: false, ghprtEnabled: false, ghqjEnabled: false, ghlpsEnabled: false, ghbdEnabled: false, ghqaEnabled: false, ghntModules: { reasonTags: false, triage: false } };
  // Actions log shortcuts, Viewed per folder and PR dependencies are still on, and need nothing.
  const none = enabledFeatures(allOff);
  assert.equal(requiredTypes(none).size, 0);
  assert.equal(warningFor({ features: none, tokens: [{ id: "d", name: "T", codes: codes({ pulls: "denied", issues: "denied", projects: "denied", contents: "denied" }), isDefault: true }], version: "9.9.9" }), null);
});

test("status words and the without-token table cover every case the page can show", () => {
  assert.deepEqual(Object.keys(STATUS_WORD).sort(), ["available", "missing", "not-checked", "unavailable", "unverified"]);
  assert.ok(WITHOUT_TOKEN.length >= 8);
  assert.ok(WITHOUT_TOKEN.every((w) => w.names && w.text));
});
