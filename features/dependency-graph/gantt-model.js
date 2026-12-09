// content/gantt-model.js — the pure half of the Gantt view: from the graph the
// background already built (nodes, edges, the node view's own critical path) it
// computes the schedule, the rows by milestone, the Effort column and sums, the
// "issues at once" histogram, the legend and the dependency arrows.
//
// No DOM, no theme, no colour values (only colour *names*, resolved by gantt.js
// from palette.js), no network: kept out of gantt.js so the unit tests can load
// it on its own (it reads window.GHDG_ORDER, GHDG_TRANSITIVE and GHDG_PALETTE
// when build() runs).

(function (global) {
  const MAX_EFFORT = 1000000; // keeps every sum and pixel coordinate finite and exact
  const MAX_TICKS = 50;
  const EN = "en";
  const MAX_LISTED = 5; // issue numbers named by a notice before "and N more"
  const MAX_NOTE_BLOCKERS = 3; // blockers named in a closed row's note

  const byNumber = (a, b) => a - b;
  const cmpText = (a, b) => String(a).localeCompare(String(b), EN);

  // An Effort the Gantt can draw: a finite number from 0 to 1,000,000. Anything
  // else (null, NaN, Infinity, negative, a non-numeric or blank string, a
  // boolean, an object, a huge number) is "missing" for the Gantt only: the node
  // view and the header keep their own Number() reading.
  function usableEffort(value) {
    let n;
    if (typeof value === "number") n = value;
    else if (typeof value === "string") n = value.trim() === "" ? NaN : Number(value);
    else return null;
    return Number.isFinite(n) && n >= 0 && n <= MAX_EFFORT ? n : null;
  }

  function median(values) {
    if (!values.length) return 0;
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  }

  // Display rounding only: at most two decimals, trailing zeros dropped.
  function fmt(n) {
    const r = Math.round(n * 100) / 100;
    return String(Object.is(r, -0) ? 0 : r);
  }

  const issueList = (numbers) => numbers.map((n) => `#${n}`);

  // "#1, #2, #3, #4, #5 and 2 more"
  function listWithMore(numbers, max) {
    const shown = issueList(numbers.slice(0, max)).join(", ");
    return numbers.length > max ? `${shown} and ${numbers.length - max} more` : shown;
  }

  // "#127, #128 and #129"
  function listWithAnd(numbers, max) {
    const shown = issueList(numbers.slice(0, max));
    if (numbers.length > max) return `${shown.join(", ")} and ${numbers.length - max} more`;
    if (shown.length < 2) return shown.join("");
    return `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  }

  // The step between two axis ticks: the smallest of 1, 2, 5 × 10^k (k >= 0)
  // that keeps the ticks at least 40px apart. Closed form, so no input can make
  // it loop; 1 for any length or width that is not a finite number > 0.
  function tickStep(length, plotPx) {
    if (!(Number.isFinite(length) && length > 0 && Number.isFinite(plotPx) && plotPx > 0)) return 1;
    const raw = (40 * length) / plotPx;
    if (!Number.isFinite(raw) || raw <= 1) return 1;
    const k = Math.max(0, Math.floor(Math.log10(raw)));
    const base = Math.pow(10, k);
    for (const m of [1, 2, 5, 10]) if (m * base >= raw) return m * base;
    return 10 * base;
  }

  // Tick positions 0, step, 2·step … while < length, by index and capped, so the
  // list is short whatever the inputs. Length 0 has the one tick at 0.
  function ticks(length, step) {
    const s = Number.isFinite(step) && step > 0 ? step : 1;
    if (!(Number.isFinite(length) && length > 0)) return [0];
    const count = Math.min(Math.ceil(length / s), MAX_TICKS);
    const out = [];
    for (let i = 0; i < count; i++) out.push(i * s);
    return out.length ? out : [0];
  }

  const px = (n) => String(Math.round(n * 10) / 10);

  // The path of one dependency arrow, from the blocker bar's right edge
  // (xe, yb: its middle) to the blocked bar's left edge (xs, yt: its middle).
  // A blocked bar that starts 16px or more after the blocker ends takes the
  // elbow, whose last segment runs through the empty part of the blocked row;
  // every other case (a bar starting where its blocker ends, and a dotted cycle
  // arrow whose blocked bar starts before its blocker ends, xs - xe negative)
  // takes the S route along the blocked row's boundary facing the blocker
  // (rowTop when the blocker row is above, rowBottom when below). Either way the
  // last segment is a horizontal run of at least 8px pointing right that ends
  // exactly on the blocked bar's left edge.
  function arrowPath(xe, yb, xs, yt, rowTop, rowBottom) {
    if (![xe, yb, xs, yt, rowTop, rowBottom].every(Number.isFinite)) return "";
    if (xs - xe >= 16) return `M${px(xe)},${px(yb)} H${px(xe + 8)} V${px(yt)} H${px(xs)}`;
    const yr = yb < yt ? rowTop : rowBottom;
    return `M${px(xe)},${px(yb)} H${px(xe + 8)} V${px(yr)} H${px(xs - 8)} V${px(yt)} H${px(xs)}`;
  }

  // One colour name per series, theme-free (gantt.js resolves the names).
  // "No team" / "Open issues" take GRAY; each Team then takes its option's
  // colour unless an earlier Team has it, and the others the first unused name
  // of the fallback order; with more than eight series the names repeat.
  function assignColors(series, teamColors, palette) {
    const taken = new Set();
    const neutral = series.find((s) => s.neutral);
    if (neutral) {
      neutral.colorName = "GRAY";
      neutral.colorSource = "option";
      taken.add("GRAY");
    }
    const teams = series.filter((s) => !s.neutral);
    const pending = [];
    for (const s of teams) {
      const opt = String(teamColors.get(s.key) || "").toUpperCase();
      if (palette.COLOR_NAMES.includes(opt) && !taken.has(opt)) {
        s.colorName = opt;
        s.colorSource = "option";
        taken.add(opt);
      } else pending.push(s);
    }
    pending.forEach((s, i) => {
      const free = palette.FALLBACK_ORDER.find((c) => !taken.has(c));
      if (free) {
        s.colorName = free;
        s.colorSource = "fallback";
        taken.add(free);
      } else {
        s.colorName = palette.FALLBACK_ORDER[i % palette.FALLBACK_ORDER.length];
        s.colorSource = "reused";
      }
    });
  }

  function build(graph) {
    const ORDER = global.GHDG_ORDER;
    const TRANSITIVE = global.GHDG_TRANSITIVE;
    const PALETTE = global.GHDG_PALETTE;
    const nodes = ((graph && graph.nodes) || []).filter((n) => !n.external);
    if (!nodes.length) return { state: "empty" };

    const byId = new Map(nodes.map((n) => [n.id, n]));

    // A read that failed (Effort, Team or Status of any sub-issue, closed ones
    // included: they feed the median) is not "no value": no chart is drawn from
    // data that could not be read.
    const failed = nodes.filter((n) => Array.isArray(n.readFailed) && n.readFailed.length);
    if (failed.length) {
      const numbers = failed.map((n) => n.number).sort(byNumber);
      return {
        state: "unreadable",
        numbers,
        text: `Effort, Team or Status could not be read for ${listWithMore(numbers, MAX_LISTED)}: the Gantt is not drawn. Refresh to try again.`,
      };
    }

    const isClosed = (n) => n.state === "closed";

    // --- Effort: usable values, the median for the rest, one step otherwise ---
    const usable = new Map(nodes.map((n) => [n.id, usableEffort(n.effort)]));
    const usableValues = [...usable.values()].filter((v) => v != null);
    const stepsMode = usableValues.length === 0;
    const assumed = stepsMode ? 1 : median(usableValues);
    const unit = stepsMode ? "steps" : "pts";

    // --- Relations among the sub-issues, and the back edges of cycles ---
    const seenEdge = new Set();
    const internalEdges = [];
    for (const e of graph.edges || []) {
      if (!byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue;
      const k = `${e.from}>${e.to}`;
      if (seenEdge.has(k)) continue;
      seenEdge.add(k);
      internalEdges.push({ from: e.from, to: e.to, critical: !!e.critical });
    }
    const analysis = ORDER.analyze(nodes, internalEdges);
    const isBack = (e) => analysis.backEdges.has(ORDER.edgeKey(String(e.from), String(e.to)));
    const backEdges = internalEdges.filter(isBack);
    const forward = internalEdges.filter((e) => !isBack(e));

    const blockersOf = new Map(nodes.map((n) => [n.id, []]));
    const blockedBy = new Map(nodes.map((n) => [n.id, []]));
    for (const e of forward) {
      blockersOf.get(e.to).push(e.from);
      blockedBy.get(e.from).push(e.to);
    }

    // --- Schedule: topological order of the acyclic relations ---
    const start = new Map();
    const end = new Map();
    const value = new Map(); // open issues: their length in the axis unit
    const estimatedSet = new Set();
    for (const n of nodes) {
      if (isClosed(n)) continue;
      const u = stepsMode ? null : usable.get(n.id);
      value.set(n.id, u != null ? u : assumed);
      if (u == null) estimatedSet.add(n.id);
    }
    const indeg = new Map(nodes.map((n) => [n.id, blockersOf.get(n.id).length]));
    const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
    const placed = new Set();
    const place = (id) => {
      const n = byId.get(id);
      const s = blockersOf.get(id).reduce((m, b) => Math.max(m, end.get(b) || 0), 0);
      start.set(id, s);
      end.set(id, isClosed(n) ? s : s + value.get(id));
      placed.add(id);
    };
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      place(id);
      for (const t of blockedBy.get(id)) {
        indeg.set(t, indeg.get(t) - 1);
        if (indeg.get(t) === 0) queue.push(t);
      }
    }
    for (const n of nodes) if (!placed.has(n.id)) place(n.id); // unreachable for an acyclic set; keeps it bounded

    const openNodes = nodes.filter((n) => !isClosed(n));
    const length = openNodes.reduce((m, n) => Math.max(m, end.get(n.id)), 0);

    // --- Notices ---
    const notices = [];
    const comps = new Map(); // smallest id of the component -> { ids, back }
    const reach = (from, edgeList, dir) => {
      const adj = new Map();
      for (const e of edgeList) {
        const a = dir === "fwd" ? e.from : e.to;
        const b = dir === "fwd" ? e.to : e.from;
        if (!adj.has(a)) adj.set(a, []);
        adj.get(a).push(b);
      }
      const seen = new Set([from]);
      const stack = [from];
      while (stack.length) {
        for (const nx of adj.get(stack.pop()) || []) {
          if (seen.has(nx)) continue;
          seen.add(nx);
          stack.push(nx);
        }
      }
      return seen;
    };
    for (const e of backEdges) {
      const down = reach(e.to, internalEdges, "fwd");
      const up = reach(e.from, internalEdges, "back");
      const ids = [...down].filter((id) => up.has(id)).map((id) => byId.get(id).number).sort(byNumber);
      const key = ids[0];
      if (!comps.has(key)) comps.set(key, { ids, back: [] });
      comps.get(key).back.push(e);
    }
    for (const key of [...comps.keys()].sort(byNumber)) {
      const { ids, back } = comps.get(key);
      const dotted = back
        .map((e) => `#${byId.get(e.from).number} blocks #${byId.get(e.to).number}`)
        .sort(cmpText);
      notices.push({
        kind: "cycle",
        text: `Dependency cycle between ${listWithAnd(ids, MAX_LISTED)}: the dotted ${dotted.length === 1 ? "dependency" : "dependencies"} (${dotted.join(", ")}) ${dotted.length === 1 ? "is" : "are"} ignored in this schedule.`,
      });
    }
    const total = graph.subIssuesTotal;
    if (Number.isFinite(total) && total > nodes.length) {
      notices.push({
        kind: "truncated",
        text: `Only the first ${nodes.length} sub-issues are shown: the schedule, sums and histogram cover only these.`,
      });
    } else if (total == null && nodes.length === 100) {
      notices.push({
        kind: "truncated",
        text: "There may be more than 100 sub-issues: the schedule, sums and histogram cover only the first 100.",
      });
    }
    if (stepsMode) {
      notices.push({ kind: "steps", text: "No Effort values on these issues: every issue counts as one step." });
    }
    const teamOf = (n) => (typeof n.team === "string" && n.team.trim() ? n.team.trim() : null);
    if (openNodes.length && !openNodes.some(teamOf)) {
      notices.push({ kind: "team", text: "No Team field values on these issues: the histogram counts all open issues together." });
    }

    // --- Histogram series and their colour names ---
    const teamNames = [...new Set(openNodes.map(teamOf).filter(Boolean))].sort(cmpText);
    const someWithout = openNodes.some((n) => !teamOf(n));
    const series = [];
    const teamColors = new Map();
    for (const name of teamNames) {
      const key = `team:${name}`;
      series.push({ key, label: name, neutral: false });
      const withColor = openNodes
        .filter((n) => teamOf(n) === name && n.teamColor)
        .sort((a, b) => a.number - b.number)[0];
      teamColors.set(key, withColor ? withColor.teamColor : null);
    }
    if (openNodes.length && !teamNames.length) series.push({ key: "open", label: "Open issues", neutral: true });
    else if (teamNames.length && someWithout) series.push({ key: "none", label: "No team", neutral: true });
    assignColors(series, teamColors, PALETTE);
    const seriesKeyOf = (n) => (teamOf(n) ? `team:${teamOf(n)}` : teamNames.length ? "none" : "open");
    const seriesByKey = new Map(series.map((s) => [s.key, s]));

    // --- Closed rows: the open issues they still wait on ---
    function waitingOn(id) {
      const found = new Set();
      const seen = new Set([id]);
      const stack = [id];
      while (stack.length) {
        for (const b of blockersOf.get(stack.pop())) {
          if (seen.has(b)) continue;
          seen.add(b);
          if (isClosed(byId.get(b))) stack.push(b);
          else found.add(byId.get(b).number);
        }
      }
      return [...found].sort(byNumber);
    }

    // --- Rows ---
    const rows = new Map();
    for (const n of nodes) {
      const closed = isClosed(n);
      const id = n.id;
      const labelTitle = `#${n.number} ${n.title || ""}`.trim();
      const row = {
        id,
        number: n.number,
        title: n.title || "",
        url: n.url || "",
        closed,
        critical: !closed && !!n.critical,
        labelTitle,
        start: start.get(id),
        end: end.get(id),
        team: teamOf(n),
        statusName: n.status && n.status.name ? n.status.name : null, // the board Status colours the row's dot, as on a card
        statusColor: n.status && n.status.name ? n.status.color || null : null,
        seriesKey: closed ? null : seriesKeyOf(n),
        estimated: !closed && estimatedSet.has(id),
        value: closed ? null : value.get(id),
      };
      if (closed) {
        row.effortText = "—";
        const waiting = waitingOn(id);
        row.note = waiting.length
          ? `closed: not scheduled; still waiting on ${listWithMore(waiting, MAX_NOTE_BLOCKERS)}`
          : "closed: not scheduled, dependency satisfied";
        row.noteTitle = waiting.length
          ? `closed: not scheduled; still waiting on ${issueList(waiting).join(", ")}`
          : row.note;
      } else {
        const span = `${fmt(row.start)}–${fmt(row.end)} ${stepsMode ? "steps" : "pts"}`;
        const team = row.team ? ` · ${row.team}` : " · No team";
        let why = "";
        if (row.estimated) {
          const raw = nodes.find((x) => x.id === id).effort;
          if (stepsMode) why = " · estimated: no Effort values, 1 step";
          else if (raw == null) why = ` · estimated: median Effort ${fmt(assumed)} pts`;
          else why = ` · estimated: Effort "${String(raw)}" is not a number from 0 to ${MAX_EFFORT}; median ${fmt(assumed)} pts`;
        }
        row.effortText = `${row.estimated ? "~" : ""}${fmt(row.value)}`;
        row.barTitle = `${labelTitle} — ${span}${why}${team}`;
      }
      rows.set(id, row);
    }

    // --- Groups by milestone ---
    const anyKnown = nodes.some((n) => n.milestoneKnown);
    const anyMilestone = nodes.some((n) => n.milestone && n.milestone.title != null);
    let groupDefs; // [{ key, title, sort, ids }]
    if (!anyKnown) {
      const p = graph.parent;
      groupDefs = p ? [{ key: "parent", title: `#${p.number} ${p.title}`, ids: nodes.map((n) => n.id) }] : [{ key: "all", title: null, ids: nodes.map((n) => n.id) }];
    } else if (!anyMilestone) {
      groupDefs = [{ key: "all", title: null, ids: nodes.map((n) => n.id) }];
    } else {
      const map = new Map();
      for (const n of nodes) {
        const m = n.milestone;
        const key = m ? `m:${m.id}` : "none";
        if (!map.has(key)) map.set(key, { key, title: m ? m.title : "No milestone", dueOn: m ? m.dueOn || null : null, none: !m, ids: [] });
        map.get(key).ids.push(n.id);
      }
      groupDefs = [...map.values()].sort((a, b) => {
        if (a.none !== b.none) return a.none ? 1 : -1;
        if (!!a.dueOn !== !!b.dueOn) return a.dueOn ? -1 : 1;
        if (a.dueOn && b.dueOn && a.dueOn !== b.dueOn) return a.dueOn < b.dueOn ? -1 : 1;
        return cmpText(a.title, b.title);
      });
    }
    const sumText = (ids) => {
      const open = ids.map((id) => rows.get(id)).filter((r) => !r.closed);
      if (!open.length) return "—";
      const sum = open.reduce((s, r) => s + r.value, 0);
      return `${open.some((r) => r.estimated) ? "~" : ""}${fmt(sum)}`;
    };
    const items = [];
    const groups = [];
    for (const g of groupDefs) {
      const ordered = g.ids
        .map((id) => rows.get(id))
        .sort((a, b) => {
          if (a.closed !== b.closed) return a.closed ? -1 : 1;
          return (a.closed ? 0 : a.start - b.start) || a.number - b.number;
        });
      const group = { key: g.key, title: g.title, sumText: g.title == null ? null : sumText(g.ids), rows: ordered };
      groups.push(group);
      if (g.title != null) items.push({ kind: "group", title: g.title, sumText: group.sumText });
      for (const r of ordered) items.push({ kind: "row", row: r });
    }

    // --- Total ---
    const openRows = [...rows.values()].filter((r) => !r.closed);
    const totalValue = openRows.reduce((s, r) => s + r.value, 0);
    const totalText = openRows.length
      ? `${openRows.some((r) => r.estimated) ? "~" : ""}${fmt(totalValue)}`
      : "0";

    // --- Histogram: open bars covering each stretch of the axis ---
    const bars = openRows.filter((r) => r.end > r.start);
    const points = [...new Set(bars.flatMap((r) => [r.start, r.end]))].sort((a, b) => a - b);
    const raw = [];
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i];
      const b = points[i + 1];
      const counts = {};
      for (const r of bars) if (r.start <= a && r.end >= b) counts[r.seriesKey] = (counts[r.seriesKey] || 0) + 1;
      if (Object.keys(counts).length) raw.push({ from: a, to: b, counts });
    }
    const sameCounts = (x, y) => {
      const kx = Object.keys(x);
      return kx.length === Object.keys(y).length && kx.every((k) => x[k] === y[k]);
    };
    const intervals = [];
    for (const iv of raw) {
      const last = intervals[intervals.length - 1];
      if (last && last.to === iv.from && sameCounts(last.counts, iv.counts)) last.to = iv.to;
      else intervals.push({ ...iv });
    }
    for (const iv of intervals) {
      iv.total = Object.values(iv.counts).reduce((s, v) => s + v, 0);
      iv.titles = {};
      for (const [k, c] of Object.entries(iv.counts)) {
        iv.titles[k] = `${seriesByKey.get(k).label}: ${c} open issue${c === 1 ? "" : "s"}, ${fmt(iv.from)}–${fmt(iv.to)} ${unit}`;
      }
    }
    const maxCount = intervals.reduce((m, iv) => Math.max(m, iv.total), 1);

    // --- Arrows: literal blocked-by edges between open issues, reduced ---
    const isOpen = (id) => !isClosed(byId.get(id));
    const openIds = openNodes.map((n) => n.id);
    const arrowEdges = TRANSITIVE.hideTransitiveEdges(
      openIds,
      forward.filter((e) => isOpen(e.from) && isOpen(e.to))
    );
    const arrows = arrowEdges.map((e) => ({ from: e.from, to: e.to, critical: e.critical, cycle: false }));
    for (const e of backEdges) if (isOpen(e.from) && isOpen(e.to)) arrows.push({ from: e.from, to: e.to, critical: false, cycle: true });

    // --- Legend ---
    const legend = series.map((s) => ({ kind: "team", key: s.key, label: s.label, colorName: s.colorName }));
    legend.push({ kind: "critical", label: "Critical path" });
    legend.push({ kind: "estimated", label: stepsMode ? "Estimated (1 step each)" : "Estimated (median Effort)" });
    legend.push({ kind: "dependency", label: "Dependency" });
    if (backEdges.length) legend.push({ kind: "cycle", label: "Cycle, ignored" });

    const endLabel = stepsMode
      ? length === 1
        ? "1 step"
        : `${fmt(length)} steps`
      : `${fmt(length)} pts`;

    return {
      state: "ok",
      unit,
      stepsMode,
      length,
      endLabel,
      notices,
      columnTitle: stepsMode ? "Steps" : "Effort (pts)",
      total: { label: stepsMode ? "Total steps" : "Total effort", text: totalText },
      groups,
      items,
      rows: [...rows.values()],
      arrows,
      histogram: { series, intervals, maxCount },
      legend,
      hasCycle: backEdges.length > 0,
    };
  }

  global.GHDG_GANTT_MODEL = { build, usableEffort, tickStep, ticks, arrowPath, fmt };
})(typeof window !== "undefined" ? window : globalThis);
