// features/resolved-conversations/resolve-model.js — pure rules of the "Resolve all (N)"
// button of a pull request's Files changed tab: what a loaded review thread means (resolved?
// open? can the reader resolve it?), N and the excluded threads, the disabled reasons, every
// text of the button, the confirmation and the result, and the tally of a run. No DOM, no
// chrome.*: unit-tested through globalThis.GHRRA_MODEL.
//
// A thread descriptor is the plain object resolve-all.js builds from one loaded thread:
//   { headerLabels: string[],   trimmed visible text of each leaf of the thread's header
//     buttons: string[],        kinds of the thread's own native buttons that matter, from
//                               nativeKind(): "resolve" / "unresolve"
//     path: string | null, line: string | null }   where the thread sits, for the result
// Resolved-ness is read from GitHub's own signals only (the "Resolved" label of the header, the
// native Unresolve button), never from a comment's text, and the collapse toggle never
// matters: a thread is classified by its native buttons. Matched as English visible text, so a
// non-English interface recognises nothing (degrade, never guess).
//
// Threads in files that are not loaded cannot be resolved. `notLoaded` is how they are known:
// null = not countable on this page (the issue's fixed line says so), or a list of
// { path, line } read from GitHub's Comments panel (counted in E and listed). NOT_LOADED_VARIANT
// says which of the two the content script uses: "fixed" until the trial's check 4 passes.

(function () {
  const NATIVE_RESOLVE = "resolve";
  const NATIVE_UNRESOLVE = "unresolve";

  // What a native button of a thread is, from its VISIBLE text (its aria-label names the comment and its
  // time, so it varies): on Files changed GitHub's button reads "Resolve comment" (observed signed in as the
  // author, 8 of 8 open threads; the Conversation tab's reads "Resolve conversation"). No resolved thread
  // could be observed, so an unresolve button is anything whose text starts with "Unresolve".
  // Returns "resolve", "unresolve" or null.
  function nativeKind(text) {
    const t = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
    if (t === "Resolve comment" || t === "Resolve conversation") return NATIVE_RESOLVE;
    if (/^Unresolve\b/.test(t)) return NATIVE_UNRESOLVE;
    return null;
  }

  // How long one thread is given to show as resolved after its native button was pressed, and
  // how many threads in a row may fail before the run stops.
  const TIMEOUT_MS = 10000;
  const MAX_FAILS = 3;
  const POLL_MS = 100;

  // "fixed" (the issue's fixed line about files that are not loaded) or "count" (read from the
  // Comments panel). Set once, at the trial of the issue (its check 4).
  const NOT_LOADED_VARIANT = "fixed";

  const FIXED_LINE = "Conversations in files that are not loaded are not included and will stay open.";
  const REASON_NONE = "No open conversations are loaded.";
  const REASON_CANNOT = "You can't resolve conversations on this pull request.";
  const WHY_NOT_LOADED = "because its file is not loaded";
  const WHY_CANNOT = "because you can't resolve it";

  const squash = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();

  // Resolved only by GitHub's own signals; resolvable = open with a native Resolve button.
  function classify(d) {
    const labels = (d && d.headerLabels) || [];
    const buttons = ((d && d.buttons) || []).map(squash);
    const resolved = labels.some((s) => squash(s) === "Resolved") || buttons.includes(NATIVE_UNRESOLVE);
    const resolvable = !resolved && buttons.includes(NATIVE_RESOLVE);
    return { resolved, open: !resolved, resolvable };
  }

  const noun = (n) => (n === 1 ? "conversation" : "conversations");
  const threadNoun = (n) => (n === 1 ? "thread" : "threads");

  const label = (n) => `Resolve all (${n})`;

  // What the page holds. descriptors: the loaded threads; notLoaded: null or [{ path, line }].
  function summarize(descriptors, notLoaded) {
    let openCount = 0;
    let n = 0;
    let cannot = 0;
    for (const d of descriptors || []) {
      const c = classify(d);
      if (!c.open) continue;
      openCount++;
      if (c.resolvable) n++;
      else cannot++;
    }
    const counted = Array.isArray(notLoaded);
    const notLoadedCount = counted ? notLoaded.length : 0;
    const reason = n > 0 ? null : openCount === 0 ? REASON_NONE : REASON_CANNOT;
    return {
      n,
      openCount,
      cannot,
      notLoadedCount,
      excluded: cannot + notLoadedCount,
      fixedLine: counted ? null : FIXED_LINE,
      label: label(n),
      disabled: n === 0,
      reason,
    };
  }

  // The confirmation panel for a summary: { title, body, header, lines, fixedLine }.
  function confirmView(s) {
    const lines = [];
    if (s.notLoadedCount > 0) lines.push(`${s.notLoadedCount} ${WHY_NOT_LOADED}`);
    if (s.cannot > 0) lines.push(`${s.cannot} ${WHY_CANNOT}`);
    return {
      title: `Resolve ${s.n} ${noun(s.n)}?`,
      body: `${s.n} loaded ${threadNoun(s.n)} will be marked resolved for everyone on this pull request. Each one can be reopened.`,
      header: s.excluded > 0 ? (s.excluded === 1 ? "1 thread is excluded and will stay open:" : `${s.excluded} threads are excluded and will stay open:`) : null,
      lines,
      fixedLine: s.fixedLine,
      primary: `Resolve ${s.n} ${noun(s.n)}`,
    };
  }

  // Progress texts: the button's label and the live region's sentence.
  const progressLabel = (k, n) => `Resolving ${k} of ${n}…`;
  const progressStatus = (k, n) => `Resolving ${k} of ${n} ${noun(n)}…`;

  // "path:line", the path alone when the line is unknown.
  function where(loc) {
    const path = squash(loc && loc.path) || "unknown file";
    const line = squash(loc && loc.line);
    return line ? `${path}:${line}` : path;
  }

  // The outcome of a run: one entry per target, in page order.
  //   { status: "resolved" | "failed" | "skipped" | "notAttempted", loc, reason }
  function tally(outcomes) {
    const t = { resolved: 0, failed: 0, skipped: 0, notAttempted: 0 };
    for (const o of outcomes || []) if (o && o.status in t) t[o.status]++;
    return t;
  }

  // The summary line: "R resolved, F failed, E excluded", then ", A not attempted" only when A > 0.
  function summaryLine(t, excluded) {
    let s = `${t.resolved} resolved, ${t.failed} failed, ${excluded} excluded`;
    if (t.notAttempted > 0) s += `, ${t.notAttempted} not attempted`;
    return s;
  }

  // The result panel. outcomes: of the run; cannotLocs: loaded threads the reader can't resolve
  // ([{path, line}]); notLoaded: null or the list of the confirmation.
  function resultView({ outcomes, cannotLocs, notLoaded }) {
    const t = tally(outcomes);
    const counted = Array.isArray(notLoaded);
    const cannot = cannotLocs || [];
    const nl = counted ? notLoaded : [];
    const lines = [];
    for (const o of outcomes || []) if (o.status === "failed") lines.push(`${where(o.loc)} — failed: ${o.reason}`);
    for (const l of cannot) lines.push(`${where(l)} — excluded, you can't resolve it`);
    for (const l of nl) lines.push(`${where(l)} — excluded, file not loaded`);
    for (const o of outcomes || []) if (o.status === "notAttempted") lines.push(`${where(o.loc)} — not attempted, stopped after repeated failures`);
    return { summary: summaryLine(t, cannot.length + nl.length), fixedLine: counted ? null : FIXED_LINE, lines, tally: t };
  }

  // The text of an error GitHub showed, kept short.
  function trimMessage(text, max = 140) {
    const s = squash(text);
    return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
  }

  globalThis.GHRRA_MODEL = {
    NATIVE_RESOLVE,
    NATIVE_UNRESOLVE,
    nativeKind,
    TIMEOUT_MS,
    MAX_FAILS,
    POLL_MS,
    NOT_LOADED_VARIANT,
    FIXED_LINE,
    REASON_NONE,
    REASON_CANNOT,
    classify,
    summarize,
    confirmView,
    progressLabel,
    progressStatus,
    where,
    tally,
    summaryLine,
    resultView,
    trimMessage,
  };
})();
