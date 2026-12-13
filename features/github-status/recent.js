// features/github-status/recent.js — the pure rules of the "Last 30 days" row of
// the GitHub Status panel: which of GitHub's published incidents fall in the
// window, whether the feed covers the whole window, how many incidents each
// service had, and the exact strings the row shows. No DOM, no storage, no
// network: loaded before content.js and unit-tested on its own.

(function (global) {
  const DAY_MS = 86_400_000;
  const WINDOW_MS = 30 * DAY_MS;
  // incidents.json returns at most this many incidents.
  const LIMIT = 50;
  const OTHER = "Other";
  const LEVELS = { none: "None", minor: "Minor", major: "Major", critical: "Critical", maintenance: "Maintenance" };

  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  // Day and month in the browser's locale; a 30-day window cannot be ambiguous without the year.
  function dayMonth(ms) {
    return new Intl.DateTimeFormat(undefined, { day: "2-digit", month: "2-digit" }).format(new Date(ms));
  }

  const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

  // feed: { incidents: [{ id, createdAt (ms), impact, open, components: [name] }], total } as parsed by the
  // background. services: the status page's own top-level services, in its order (may be missing).
  // -> { state: "full" | "partial" | "none", summary, source, lines: [{ name, count, text }], quiet, count, start }
  function summarize(feed, services = [], now = Date.now(), fmt = dayMonth) {
    const all = [];
    const ids = new Set();
    for (const i of (feed && feed.incidents) || []) {
      if (!i || ids.has(i.id)) continue;
      ids.add(i.id);
      all.push(i);
    }
    const windowStart = now - WINDOW_MS;
    const oldest = all.length ? Math.min(...all.map((i) => i.createdAt)) : Infinity;
    const partial = ((feed && feed.total) || all.length) >= LIMIT && oldest > windowStart;
    const start = partial ? oldest : windowStart;
    const inside = all.filter((i) => i.createdAt >= start);

    if (!inside.length) {
      return { state: "none", summary: "no incidents", source: "No incidents published by GitHub in the last 30 days.", lines: [], quiet: "", count: 0, start };
    }

    const by = new Map();
    for (const i of inside) {
      const names = i.components && i.components.length ? [...new Set(i.components)] : [OTHER];
      for (const name of names) {
        const s = by.get(name) || { name, count: 0, latestAt: -Infinity, impact: "none" };
        s.count += 1;
        // An incident still open is dated today, whatever day it started: it is happening now.
        const at = i.open ? now : i.createdAt;
        if (at > s.latestAt) {
          s.latestAt = at;
          s.impact = i.impact;
        }
        by.set(name, s);
      }
    }
    const lines = [...by.values()]
      .sort((a, b) => b.count - a.count || b.latestAt - a.latestAt || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map((s) => ({
        name: s.name,
        count: s.count,
        text: `${plural(s.count, "incident")} · latest ${sameDay(s.latestAt, now) ? "today" : fmt(s.latestAt)} · ${LEVELS[s.impact] || LEVELS.none}`,
      }));

    const listed = new Set(lines.map((l) => l.name));
    const quietNames = (services || []).filter((n) => !listed.has(n));
    const quiet = quietNames.length ? `No incidents: ${quietNames.join(", ")}.` : "";

    if (partial) {
      return {
        state: "partial",
        summary: `since ${fmt(start)} · ${plural(inside.length, "incident")}`,
        source: `Data since ${fmt(start)}: GitHub publishes only its last ${LIMIT} incidents, so the 30 days are not fully covered.`,
        lines,
        quiet,
        count: inside.length,
        start,
      };
    }
    return {
      state: "full",
      summary: `${plural(inside.length, "incident")} · ${plural(lines.length, "service")}`,
      source: `Incidents published by GitHub from ${fmt(start)} to ${fmt(now)}.`,
      lines,
      quiet,
      count: inside.length,
      start,
    };
  }

  global.GHGS_RECENT = { summarize, WINDOW_MS, LIMIT, OTHER };
})(typeof window !== "undefined" ? window : globalThis);
