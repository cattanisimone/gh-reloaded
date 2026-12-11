// features/resolved-conversations/files-model.js — pure rules of the "Collapse
// all resolved" / "Expand all resolved" button of a pull request's Files
// changed tab: the route, what a review thread descriptor means (resolved?
// open?), the label and the status texts, the width at which the button goes
// icon-only. No DOM, no chrome.*: unit-tested through globalThis.GHRCF_MODEL.
//
// A thread descriptor is the plain object files.js builds from one thread:
//   { headerLabels: string[],            trimmed visible text of each leaf element of the thread's header
//     bodyText: string,                  the text of the comment bodies (never read for resolved-ness)
//     toggle: { expanded: "true" | "false" | null, label: string | null, labelledBy: string | null } | null }
// "Resolved" is matched as English visible text, so a non-English interface
// recognises no thread and shows no control (degrade, never guess).

(function () {
  // The toolbar (not the window) narrower than this shows the icon alone.
  const COMPACT_PX = 900;
  // How long a press is given to show its result before the thread is read again, and the retry's.
  const SETTLE_MS = 1500;
  const RETRY_MS = 1000;

  const COLLAPSE = "Collapse all resolved";
  const EXPAND = "Expand all resolved";

  // Files changed of a pull request: /pull/N/files, /pull/N/changes, with a commit range after it.
  function isRoute(pathname) {
    return /^\/[^/]+\/[^/]+\/pull\/\d+\/(?:files|changes)(?:\/.*)?$/.test(pathname || "");
  }

  // The toolbar's screen-reader counter: "0 of 210 files viewed", "1 of 1 file viewed", "All 3 files viewed".
  function isCounterText(text) {
    return /^(?:\d[\d,]*\s+of\s+\d[\d,]*|All\s+\d[\d,]*)\s+files?\s+viewed$/i.test(String(text || "").replace(/\s+/g, " ").trim());
  }

  // Open / closed from the thread's own toggle: aria-expanded when present, else its accessible name
  // ("Collapse comment" = open, "Expand comment" = closed). GitHub names the toggle through aria-labelledby
  // (the text of a hidden span of the thread), which wins as in the accessible name computation; aria-label
  // is the fallback. Otherwise unknown.
  function openState(toggle) {
    if (!toggle) return null;
    if (toggle.expanded === "true") return true;
    if (toggle.expanded === "false") return false;
    const name = String(toggle.labelledBy || toggle.label || "").trim().toLowerCase();
    if (name.startsWith("collapse")) return true;
    if (name.startsWith("expand")) return false;
    return null;
  }

  // Resolved only when a leaf of the header says exactly "Resolved": a comment whose
  // body says it never counts.
  function classify(d) {
    const labels = (d && d.headerLabels) || [];
    return { resolved: labels.some((s) => String(s).trim() === "Resolved"), open: openState(d && d.toggle) };
  }

  // What the page holds: how many resolved threads can be acted on (those whose state is readable),
  // how many of them are open, and the label of the button (null: no button).
  function summarize(descriptors) {
    let resolvedCount = 0;
    let openResolvedCount = 0;
    for (const d of descriptors || []) {
      const c = classify(d);
      if (!c.resolved || c.open === null) continue;
      resolvedCount++;
      if (c.open) openResolvedCount++;
    }
    const label = resolvedCount === 0 ? null : openResolvedCount > 0 ? COLLAPSE : EXPAND;
    return { resolvedCount, openResolvedCount, label };
  }

  const noun = (n) => (n === 1 ? "resolved conversation" : "resolved conversations");

  // Polite announcement at the end of an action. n = the threads the action had to change,
  // k = how many of them are in the wanted state at the end.
  function status({ kind, n, k }) {
    const verb = kind === "expanded" ? "expanded" : "collapsed";
    if (k >= n) return `${n} ${noun(n)} ${verb}`;
    return `${k} of ${n} ${noun(n)} ${verb}`;
  }

  const compact = (width) => Number.isFinite(width) && width > 0 && width < COMPACT_PX;

  globalThis.GHRCF_MODEL = { COMPACT_PX, SETTLE_MS, RETRY_MS, COLLAPSE, EXPAND, isRoute, isCounterText, classify, summarize, status, compact };
})();
