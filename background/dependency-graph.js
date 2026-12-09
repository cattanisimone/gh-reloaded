// background/dependency-graph.js — background half of the "Dependency
// graph" feature (see features/dependency-graph/). Talks to GitHub
// through lib/github-api.js and exports a handler that background.js's
// generic message router dispatches to.

import { ghFetch, safeDeps, safeStatus, safeFields, readStatus, readFields, repoFromUrl } from "../lib/github-api.js";

export const MESSAGE_TYPE = "GHDG_FETCH_GRAPH";

function externalKey(owner, repo, num) {
  return `${owner}/${repo}#${num}`;
}

export function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Longest path by total "Effort", restricted to internal nodes/edges only
 * (external dependencies aren't part of this feature's own estimate).
 *
 * "Done" sub-issues (GitHub's own issue `state`, not a Status option name
 * — every board can call its terminal column whatever it wants) are
 * ignored entirely: completed work shouldn't show up in a path meant to
 * highlight what's left. Rather than just zeroing their effort, they're
 * removed from the graph and their predecessors are bridged directly to
 * their successors, so the path skips transparently over finished work
 * instead of stopping there or routing through it.
 *
 * An unestimated sub-issue doesn't count as 0 effort — that would
 * artificially shrink the critical path just because someone hasn't sized
 * a story yet. It's assumed to cost the median of whatever IS estimated
 * elsewhere in this same feature instead. With nothing estimated anywhere,
 * that median is 0 and the path degrades to "most hops", as before.
 */
export function computeCriticalPath(internalNodes, edges) {
  const nodeById = new Map(internalNodes.map((n) => [n.id, n]));
  const ids = new Set(internalNodes.map((n) => n.id));
  const isDone = (id) => nodeById.get(id)?.state === "closed";
  const assumedEffort = median(
    internalNodes.filter((n) => n.effort != null).map((n) => Number(n.effort))
  );

  const rawIncoming = new Map(internalNodes.map((n) => [n.id, []]));
  for (const e of edges) {
    if (ids.has(e.from) && ids.has(e.to)) rawIncoming.get(e.to).push(e.from);
  }

  const ancestorMemo = new Map();
  function activeAncestorsOf(id) {
    if (ancestorMemo.has(id)) return ancestorMemo.get(id);
    const result = new Set();
    ancestorMemo.set(id, result); // set early — cycle guard
    for (const p of rawIncoming.get(id) || []) {
      if (isDone(p)) {
        for (const pp of activeAncestorsOf(p)) result.add(pp);
      } else {
        result.add(p);
      }
    }
    return result;
  }

  const activeNodes = internalNodes.filter((n) => !isDone(n.id));
  const incoming = new Map(activeNodes.map((n) => [n.id, Array.from(activeAncestorsOf(n.id))]));
  const effortOf = new Map(
    activeNodes.map((n) => [n.id, n.effort != null ? Number(n.effort) : assumedEffort])
  );

  const best = new Map(); // id -> { total, hops, prev }
  const visiting = new Set();
  function bestOf(id) {
    if (best.has(id)) return best.get(id);
    if (visiting.has(id)) return { total: effortOf.get(id) || 0, hops: 1, prev: null }; // cycle guard
    visiting.add(id);
    const own = effortOf.get(id) || 0;
    let result = { total: own, hops: 1, prev: null };
    for (const p of incoming.get(id) || []) {
      const pBest = bestOf(p);
      const candTotal = pBest.total + own;
      const candHops = pBest.hops + 1;
      if (candTotal > result.total || (candTotal === result.total && candHops > result.hops)) {
        result = { total: candTotal, hops: candHops, prev: p };
      }
    }
    visiting.delete(id);
    best.set(id, result);
    return result;
  }
  for (const n of activeNodes) bestOf(n.id);

  let endId = null;
  let endBest = { total: -Infinity, hops: 0 };
  for (const n of activeNodes) {
    const b = best.get(n.id);
    if (b.total > endBest.total || (b.total === endBest.total && b.hops > endBest.hops)) {
      endBest = b;
      endId = n.id;
    }
  }

  // A single, edge-less node "winning" by default isn't a real critical
  // path — don't highlight anything in that case.
  if (!activeNodes.length || endBest.hops <= 1) {
    return { pathIds: new Set(), pathEdges: new Set(), totalEffort: 0, length: 0 };
  }

  const pathIds = new Set();
  const pathEdges = new Set();
  for (let cur = endId; cur != null; ) {
    pathIds.add(cur);
    const prev = best.get(cur).prev;
    if (prev == null || pathIds.has(prev)) break; // a dependency cycle makes prev pointers loop
    pathEdges.add(`${prev}->${cur}`); // may be a bridged (non-literal) edge when it skips a Done node
    cur = prev;
  }

  return { pathIds, pathEdges, totalEffort: Math.max(0, endBest.total), length: endBest.hops };
}

// The issue being graphed, with the same metadata as a card.
async function fetchParent(owner, repo, issueNumber, { fresh } = {}) {
  try {
    const [issue, status, fields] = await Promise.all([
      ghFetch(`/repos/${owner}/${repo}/issues/${issueNumber}`, { owner, fresh }),
      safeStatus(owner, repo, issueNumber, { fresh }),
      safeFields(owner, repo, issueNumber, { fresh }),
    ]);
    if (!issue || typeof issue.title !== "string") return null;
    const total = issue.sub_issues_summary?.total;
    return {
      subIssuesTotal: Number.isFinite(total) ? total : null, // for the Gantt's incomplete-list notice

      number: issue.number ?? issueNumber,
      title: issue.title,
      state: issue.state,
      url: issue.html_url,
      status, // { name, color } | null
      businessValue: fields["Business Value"] || null, // { value, color } | null
      team: fields["Team"]?.value || null,
      effort: fields["Effort"]?.value ?? null,
    };
  } catch {
    return null; // the header falls back to a generic title; never fail the graph over it
  }
}

/**
 * Builds the dependency graph for the direct sub-issues of one issue.
 *
 * Nodes:
 *  - one per direct sub-issue ("internal"), enriched with Projects v2
 *    Status, and the org-level "Team" / "Business Value" / "Effort"
 *    custom fields.
 *  - one per issue that blocks (or is blocked by) a sub-issue but isn't
 *    itself one of them ("external"), enriched with Status and "Team".
 *
 * Edges: A -> B means "A blocks B". Both directions of the Dependencies
 * API are read (blocked_by and blocking) so external dependencies show up
 * on whichever side they're on, without double-counting edges between two
 * internal sub-issues (those are only added once, from the blocked_by side).
 */
async function fetchDependencyGraph({ owner, repo, issueNumber, fresh }) {
  const [subIssues, parentRead] = await Promise.all([
    ghFetch(`/repos/${owner}/${repo}/issues/${issueNumber}/sub_issues?per_page=100`, {
      owner,
      fresh,
    }),
    fetchParent(owner, repo, issueNumber, { fresh }),
  ]);
  const { subIssuesTotal = null, ...parentFields } = parentRead || {};
  const parent = parentRead ? parentFields : null;
  const numbers = new Set(subIssues.map((i) => i.number));

  const edges = [];
  const externalByKey = new Map();

  function upsertExternal(issue) {
    const r = repoFromUrl(issue.repository_url, owner, repo);
    const key = externalKey(r.owner, r.repo, issue.number);
    if (!externalByKey.has(key)) {
      externalByKey.set(key, {
        id: key,
        number: issue.number,
        title: issue.title,
        state: issue.state,
        url: issue.html_url,
        external: true,
        owner: r.owner,
        repo: r.repo,
      });
    }
    return key;
  }

  await Promise.all(
    subIssues.map(async (issue) => {
      const [blockers, blocking] = await Promise.all([
        safeDeps(owner, repo, issue.number, "blocked_by", { fresh }),
        safeDeps(owner, repo, issue.number, "blocking", { fresh }),
      ]);

      for (const blocker of blockers) {
        if (numbers.has(blocker.number)) {
          edges.push({ from: blocker.number, to: issue.number });
        } else {
          edges.push({ from: upsertExternal(blocker), to: issue.number });
        }
      }

      for (const blocked of blocking) {
        if (numbers.has(blocked.number)) continue; // already captured from the other side above
        edges.push({ from: issue.number, to: upsertExternal(blocked) });
      }
    })
  );

  const [internalNodes, externalNodes] = await Promise.all([
    Promise.all(
      subIssues.map(async (issue) => {
        // These reads tell "could not be read" from "no value": the Gantt
        // refuses to draw a schedule from data it could not read.
        const [statusRead, fieldsRead] = await Promise.all([
          readStatus(owner, repo, issue.number, { fresh }),
          readFields(owner, repo, issue.number, { fresh }),
        ]);
        const status = statusRead.value;
        const fields = fieldsRead.value;
        const readFailed = [];
        if (fieldsRead.failed) readFailed.push("Effort", "Team");
        if (statusRead.failed) readFailed.push("Status");
        const ms = issue.milestone;
        return {
          id: issue.number,
          number: issue.number,
          title: issue.title,
          state: issue.state,
          url: issue.html_url,
          status, // { name, color } | null
          businessValue: fields["Business Value"] || null, // { value, color } | null
          team: fields["Team"]?.value || null,
          effort: fields["Effort"]?.value ?? null,
          teamColor: fields["Team"]?.color ?? null, // the Team option's own colour, for the Gantt
          milestone:
            ms && typeof ms === "object"
              ? { id: ms.id ?? ms.number ?? ms.title, title: ms.title ?? "", dueOn: ms.due_on ?? null }
              : null,
          milestoneKnown: "milestone" in issue, // false: the response carried no milestone key at all
          readFailed, // subset of Effort, Team, Status: the reads that failed
        };
      })
    ),
    Promise.all(
      Array.from(externalByKey.values()).map(async (n) => {
        const [fields, status] = await Promise.all([
          safeFields(n.owner, n.repo, n.number, { fresh }),
          safeStatus(n.owner, n.repo, n.number, { fresh }),
        ]);
        return { ...n, team: fields["Team"]?.value || null, status };
      })
    ),
  ]);

  const critical = computeCriticalPath(internalNodes, edges);
  const nodes = [
    ...internalNodes.map((n) => ({ ...n, critical: critical.pathIds.has(n.id) })),
    ...externalNodes.map((n) => ({ ...n, critical: false })),
  ];
  const markedEdges = edges.map((e) => ({
    ...e,
    critical: critical.pathEdges.has(`${e.from}->${e.to}`),
  }));

  return {
    parent, // the issue whose sub-issues are graphed, for the full-screen header
    subIssuesTotal, // null when the parent read failed (or carried no summary)
    nodes,
    edges: markedEdges,
    criticalPathEffort: critical.totalEffort,
    criticalPathLength: critical.length,
  };
}

export async function handleMessage(payload) {
  return { graph: await fetchDependencyGraph(payload) };
}
