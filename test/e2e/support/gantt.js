// Fixtures for the dependency-graph Gantt specs: sub-issue graphs built from a
// short description, turned into the mocked REST/GraphQL answers the extension
// reads (sub-issues, parent issue, dependencies, issue field values).
export const MS = {
  M1: { id: 11, number: 1, title: "M1 Foundations", due_on: "2026-03-01T00:00:00Z" },
  M2: { id: 12, number: 2, title: "M2 Integration", due_on: "2026-06-01T00:00:00Z" },
  M0: { id: 10, number: 0, title: "M0 Archive", due_on: "2025-12-01T00:00:00Z" },
};

const repoUrl = "https://api.github.com/repos/acme/web";
const issueJson = (s, extra = {}) => ({
  number: s.n,
  title: s.title || `Issue ${s.n}`,
  state: s.state || "open",
  html_url: `https://github.com/acme/web/issues/${s.n}`,
  repository_url: repoUrl,
  ...extra,
});

// subs: [{ n, title?, state?, ms?: milestone | null, effort?: raw value, team?, color?, deps?: [blocker numbers] }]
// opts: { noMilestoneKey, total (sub_issues_summary.total), parentStatus (status of the parent read),
//         fieldsStatus: { [n]: status }, statusErrors: { [n]: GraphQL errors }, handlers: extra first handlers }
export function ganttApi(subs, opts = {}) {
  const byN = new Map(subs.map((s) => [s.n, s]));
  const handlers = [...(opts.handlers || [])];
  handlers.push({
    match: (p) => p === "/repos/acme/web/issues/1",
    status: opts.parentStatus || 200,
    json: { number: 1, title: "Parent epic", state: "open", html_url: "https://github.com/acme/web/issues/1", sub_issues_summary: { total: opts.total ?? subs.length, completed: 0, percent_completed: 0 } },
  });
  handlers.push({
    match: (p) => p === "/repos/acme/web/issues/1/sub_issues",
    json: subs.map((s) => issueJson(s, opts.noMilestoneKey ? {} : { milestone: s.ms || null })),
  });
  for (const s of subs) {
    handlers.push({
      match: (p) => p === `/repos/acme/web/issues/${s.n}/dependencies/blocked_by`,
      json: (s.deps || []).map((d) => issueJson(byN.get(d))),
    });
    handlers.push({ match: (p) => p === `/repos/acme/web/issues/${s.n}/dependencies/blocking`, json: [] });
    const fields = [];
    if (s.effort !== undefined) fields.push({ issue_field_name: "Effort", value: s.effort, single_select_option: null });
    if (s.team) fields.push({ issue_field_name: "Team", value: null, single_select_option: { name: s.team, color: s.color ?? null } });
    const status = opts.fieldsStatus?.[s.n];
    handlers.push({
      match: (p) => p === `/repos/acme/web/issues/${s.n}/issue-field-values`,
      status: status || 200,
      json: status ? { message: opts.fieldsMessage || "failed" } : fields,
    });
  }
  if (opts.statusErrors) {
    handlers.push({
      match: (p) => p === "/graphql",
      json: (_url, req) => {
        const n = JSON.parse(req.postData() || "{}").variables?.number;
        const errors = opts.statusErrors[n] || opts.statusErrors["*"];
        return errors ? { errors } : { data: { repository: { issue: { projectItems: { nodes: [] } } } } };
      },
    });
  }
  return handlers;
}

// The plan's main mockup: #119 0–3, #120 3–8, #121 3–5, #123 5–8, #122 8–13,
// #124 13–16 (estimated, median 3), #126 16–18, closed #130.
export const MAIN = [
  { n: 130, title: "Remove legacy exporter", state: "closed", ms: MS.M1, effort: 8, team: "Data", color: "BLUE" },
  { n: 119, title: "Define export schema", ms: MS.M1, effort: 3, team: "Data", color: "BLUE" },
  { n: 120, title: "Set up export queue", ms: MS.M1, effort: 5, team: "Data", color: "BLUE", deps: [119] },
  { n: 121, title: "Audit log hooks", ms: MS.M1, effort: 2, team: "Web", color: "GREEN", deps: [119] },
  { n: 123, title: "Retry policy", ms: MS.M2, effort: 3, team: "Web", color: "GREEN", deps: [121] },
  { n: 122, title: "CSV writer", ms: MS.M2, effort: 5, team: "Data", color: "BLUE", deps: [120] },
  { n: 124, title: "Email delivery", ms: MS.M2, team: "Web", color: "GREEN", deps: [122, 123] },
  { n: 126, title: "Load test", ms: null, effort: 2, deps: [124] },
];

// The issue's limitation example: #221 → #222 → #223 → #224 → #225 plus #224 blocks #222.
export const CYCLE = [221, 222, 223, 224, 225].map((n, i) => ({
  n,
  title: `Cycle step ${n}`,
  effort: [2, 3, 2, 1, 1][i],
  team: "Data",
  color: "BLUE",
  deps: n === 221 ? [] : n === 222 ? [221, 224] : [n - 1],
}));

// No Effort on any issue: #216 closed alone in an earlier milestone, #211–#215 open.
export const STEPS = [
  { n: 216, title: "Archived step", state: "closed", ms: MS.M0 },
  { n: 211, title: "Step one", ms: MS.M1 },
  { n: 212, title: "Step two", ms: MS.M1, deps: [211] },
  { n: 213, title: "Step three", ms: MS.M1, deps: [212] },
  { n: 214, title: "Step four", ms: MS.M1, deps: [212] },
  { n: 215, title: "Step five", ms: MS.M1, deps: [213, 214] },
];

// A open → B closed → C open (the critical path bridges B).
export const CLOSED_CHAIN = [
  { n: 301, title: "Open blocker", effort: 3, team: "Data", color: "BLUE" },
  { n: 302, title: "Closed middle", state: "closed", effort: 9, deps: [301] },
  { n: 303, title: "Open blocked", effort: 2, team: "Data", color: "BLUE", deps: [302] },
];

export const GANTT_URL = "https://github.com/acme/web/issues/1";

// Wraps handlers so every API request the extension makes is recorded in `log`
// ("METHOD /path"). The extension's fetches come from its service worker, which
// Playwright's page events do not see; the mocked boundary does.
export function logged(handlers, log) {
  return handlers.map((h) => ({
    ...h,
    json: (url, req) => {
      log.push(`${req.method()} ${url.pathname}`);
      return typeof h.json === "function" ? h.json(url, req) : h.json;
    },
  }));
}
