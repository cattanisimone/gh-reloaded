// features/pr-dependencies/model.js — pure rules of "PR dependencies": the route, the copy of every state and every
// not-checked row, the groups, the order, the counts, the folding and the tone of the card. No DOM, no chrome.*:
// unit-tested through globalThis.GHPD_MODEL.
//
// The background (background/pr-dependencies.js) answers with data: dependency rows and not-checked entries, each
// with the cause it really had. This file turns that into what the card shows. The rule it keeps everywhere: a
// read that failed is never shown as "no dependency", and a card is only absent when every signal was checked and
// found nothing.

(function () {
  // The Conversation tab of a pull request: /owner/repo/pull/N, nothing after the number. Commits, Checks, Files
  // changed and every other tab have no merge box and get no card.
  function parseRoute(pathname) {
    const m = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/.exec(pathname || "");
    return m ? { owner: m[1], repo: m[2], number: Number(m[3]) } : null;
  }
  const keyOf = (r) => `${r.owner}/${r.repo}#${r.number}`.toLowerCase();

  // The phrases the description is searched for, immediately followed by a reference. The page only needs to know
  // that a candidate exists (the target itself is read by the background); kept in step with
  // background/pr-dependencies.js PHRASE_PATTERN by a unit test.
  const PHRASE = new RegExp(String.raw`(?:^|[^\w-])(?:depends-on:|depends on|blocked by)[ \t]*(?:#\d+|[\w.-]+/[\w.-]+#\d+|https://github\.com/[\w.-]+/[\w.-]+/(?:pull|issues)/\d+)`, "im");
  const hasPhrase = (text) => PHRASE.test(String(text || ""));

  // When the first read of the pull request failed, is a card owed? A candidate that was never checked must not
  // vanish: a phrase in the rendered description, or a base branch other than the default one, or a default branch
  // nobody knows. An access failure is a lasting condition of the repository, so it only counts when the page itself
  // shows a reason (a phrase, or a base different from a known default branch): it would label every pull request.
  function candidate({ cause, phrase, pageBase, knownDefault }) {
    if (phrase) return true;
    const known = !!(pageBase && knownDefault);
    if (cause === "access") return known && pageBase !== knownDefault;
    return !known || pageBase !== knownDefault;
  }

  const refText = (r) => (r.same ? `#${r.number}` : `${r.owner}/${r.repo}#${r.number}`);

  // --- rows ----------------------------------------------------------------------------------------------

  const WARNING = {
    unmerged: "Closed without merging: check it is still needed",
    not_planned: "Closed as not planned: check it is still needed",
    duplicate: "Closed as duplicate: check it is still needed",
    unknown: "Closed: check it is still needed",
  };

  function sourceText(s) {
    switch (s && s.type) {
      case "depends-on": return "Depends-On line in the description";
      case "blocked-by": return '"blocked by" reference in the description';
      case "depends-on-phrase": return '"depends on" reference in the description';
      case "base": return `This pull request is based on its branch, ${s.branch} (stacked by hand, not a GitHub stack)`;
      case "closing": return `Blocks #${s.number}${s.title ? ` (${s.title})` : ""}, which this pull request closes`;
      default: return "";
    }
  }

  // The state pill (icon + text, colour is never the only signal) and the state icon of a row.
  function stateLook(r) {
    if (r.notFound) return { icon: "alert", pill: null };
    if (r.kind === "pull") {
      if (r.state === "merged") return { icon: "pr-merged", pill: { label: "Merged", tone: "purple" } };
      if (r.state === "closed") return { icon: "pr-closed", pill: { label: "Closed", tone: "red" } };
      if (r.state === "draft") return { icon: "pr-draft", pill: { label: "Draft", tone: "grey" } };
      return { icon: "pr-open", pill: { label: "Open", tone: "green" } };
    }
    if (r.state === "open") return { icon: "issue-open", pill: { label: "Open", tone: "green" } };
    if (r.reason === "completed") return { icon: "issue-closed", pill: { label: "Closed", tone: "purple" } };
    return { icon: "issue-skipped", pill: { label: "Closed", tone: "grey" } };
  }

  // Which count a row belongs to (the order of COUNTS below is the order of the header).
  function countKey(r) {
    if (r.notFound) return "notfound";
    if (r.group === "unresolved") return "open";
    if (r.group === "resolved") return r.kind === "pull" ? "merged" : "completed";
    if (r.kind === "pull") return "unmerged";
    if (r.reason === "not_planned" || r.reason === "duplicate") return "notplanned";
    return "unknown";
  }

  const COUNTS = [
    ["open", (n) => `${n} open`],
    ["unmerged", (n) => `${n} closed without merge`],
    ["notplanned", (n) => `${n} closed as not planned`],
    ["unknown", (n) => `${n} closed, reason unknown`],
    ["notfound", (n) => `${n} not found`],
    ["notchecked", (n) => `${n} not checked`],
    ["merged", (n) => `${n} merged`],
    ["completed", (n) => `${n} completed`],
  ];

  function rowView(r, i) {
    const look = stateLook(r);
    const ref = refText(r);
    if (r.notFound) {
      return {
        id: `r${i}`, kind: "missing", group: "check", count: "notfound", icon: look.icon, pill: null, dimmed: false,
        title: `${ref}: not found`, number: null, url: null,
        warning: null,
        reason: `No pull request or issue ${ref} could be read in ${r.owner}/${r.repo}. Check the reference in the description.`,
        source: sourceText(r.source),
      };
    }
    return {
      id: `r${i}`, kind: "dep", group: r.group, count: countKey(r), icon: look.icon, pill: look.pill, dimmed: r.group === "resolved",
      title: r.title || ref, number: ref, url: r.url,
      warning: r.group === "check" ? WARNING[r.reason] || WARNING.unknown : null,
      reason: null,
      source: sourceText(r.source),
    };
  }

  // --- not-checked rows: the reason always matches the cause ------------------------------------------------

  const TOKEN_REMEDY = { text: "Add a GitHub token in the extension settings to check it.", action: "settings" };
  const RELOAD = { text: "Reload the page to check again.", action: null };
  const defaultFmt = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  function limitRow(c, ctx) {
    const hasToken = !!ctx.hasToken;
    const allowance = hasToken ? (c.limit ? `Your token's limit of ${c.limit} requests an hour is used up.` : "Your token's hourly request limit is used up.") : `Without a token GitHub allows ${c.limit || 60} requests an hour and they are used up.`;
    const reset = c.retryAt ? ` The limit resets at ${(ctx.fmtTime || defaultFmt)(c.retryAt)}.` : "";
    return {
      kind: "limit",
      title: "Dependencies not checked: GitHub request limit reached",
      reason: `${allowance} Nothing here means "no dependency".${reset}`,
      remedy: hasToken ? { text: "Wait for the limit to reset, then reload the page.", action: null } : { text: "Add a GitHub token in the extension settings to check dependencies without this limit.", action: "settings" },
    };
  }

  function simpleCause(cause, { access, tokenless }) {
    if (cause === "timeout") return { reason: "GitHub did not answer in time.", remedy: RELOAD };
    if (cause === "access") return { reason: access.reason, remedy: access.remedy };
    if (cause === "token") return { reason: tokenless || access.reason, remedy: TOKEN_REMEDY };
    return { reason: "GitHub could not be read.", remedy: RELOAD };
  }

  // One not-checked entry of the background (kind ref / base / stack / closing) or of the first read (kind "all")
  // as { kind, title, reason, remedy: { text, action } }. A request-limit cause of ref / base / all is the one
  // shared limit row, built by the caller (only once).
  function notCheckedView(c, ctx) {
    const owner = c.owner || "";
    if (c.kind === "ref") {
      const where = c.source === "depends-on" || !c.source ? "Named in the Depends-On line" : "Named in the description";
      const s = simpleCause(c.cause, {
        access: {
          reason: `${where}, but your access cannot read that repository, so its state is unknown. It is not shown as "no dependency".`,
          remedy: { text: `Add a GitHub token that can read ${owner || "that repository"} in the extension settings, or open it on GitHub.`, action: "settings" },
        },
      });
      const typed = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(c.typed || "");
      return { kind: "ref", title: `${c.ref}: not checked`, url: typed ? `https://github.com/${typed[1]}/${typed[2]}/issues/${typed[3]}` : null, ...s };
    }
    if (c.kind === "base") {
      if (c.cause === "pages") {
        return { kind: "base", title: `Base branch ${c.branch}: not checked`, reason: "More open pull requests than could be read have that branch as their head.", remedy: { text: "Open the repository's pull requests on GitHub to see them.", action: null } };
      }
      const s = simpleCause(c.cause, {
        access: { reason: "Your access cannot read this repository's open pull requests, so a dependency on the base branch could not be checked.", remedy: { text: "Add a GitHub token that can read this repository in the extension settings.", action: "settings" } },
      });
      return { kind: "base", title: `Base branch ${c.branch}: not checked`, ...s };
    }
    if (c.kind === "stack") {
      const head = `This pull request is based on its branch, ${c.branch}, and it could not be checked whether it is a GitHub stack.`;
      const title = `#${c.number}: not checked`;
      if (c.cause === "token") return { kind: "stack", title, reason: head, remedy: TOKEN_REMEDY };
      if (c.cause === "access") return { kind: "stack", title, reason: head, remedy: { text: `Check that your GitHub token can read ${c.owner || "this repository"} in the extension settings.`, action: "settings" } };
      if (c.cause === "timeout") return { kind: "stack", title, reason: "GitHub did not answer in time.", remedy: RELOAD };
      if (c.cause === "limit") {
        const lim = limitRow(c, ctx);
        return { kind: "stack", title, reason: "The request limit was reached before it could be checked whether it is a GitHub stack.", remedy: lim.remedy };
      }
      return { kind: "stack", title, reason: "GitHub could not be read.", remedy: RELOAD };
    }
    if (c.kind === "closing") {
      const title = "Issues closed by this pull request: not checked";
      if (c.cause === "pages") return { kind: "closing", title, reason: `#${c.number} has more blockers than could be read (over 1000).`, remedy: { text: `Open #${c.number} on GitHub to see them all.`, action: null } };
      if (c.cause === "limit") return { kind: "closing", title, reason: "The request limit was reached before their blockers could be read.", remedy: limitRow(c, ctx).remedy };
      const s = simpleCause(c.cause, { access: { reason: "Their blockers could not be read with the current access.", remedy: { text: "Add a GitHub token that can read this repository in the extension settings.", action: "settings" } } });
      return { kind: "closing", title, ...s };
    }
    // "all": the first read of the pull request failed
    const s = simpleCause(c.cause, {
      access: { reason: "Your access cannot read this repository through the API, so its dependencies could not be checked.", remedy: { text: "Add a GitHub token that can read this repository in the extension settings.", action: "settings" } },
    });
    return { kind: "all", title: "Dependencies not checked", ...s };
  }

  // --- the card --------------------------------------------------------------------------------------------

  // The rows visible before anything is folded, and how many rows fold. The issue: at most 5 dependency rows are
  // visible, not-checked rows are always visible and do not count; beyond 5 the resolved rows fold first, then the
  // unresolved and check-needed rows past the fifth.
  const VISIBLE = 5;

  // resp: the answer of the background (without ok/hasToken framing). ctx: { hasToken, fmtTime, phrase, pageBase,
  // knownDefault }. Returns null when no card is owed, otherwise the view.
  function buildView(resp, ctx = {}) {
    if (!resp || resp.closed) return null;
    let rows = [];
    let checks = [];
    if (resp.first) {
      // A 404/410 on the pull request itself is the repository being unreadable through the API: an access failure.
      const cause = resp.first.cause === "missing" ? "access" : resp.first.cause;
      if (!candidate({ cause, phrase: ctx.phrase, pageBase: ctx.pageBase, knownDefault: ctx.knownDefault })) return null;
      checks = [{ kind: "all", cause, retryAt: resp.first.retryAt, limit: resp.first.limit }];
    } else {
      rows = (resp.rows || []).map(rowView);
      checks = resp.notChecked || [];
    }

    // One request-limit row for every ref / base / all entry; stack and closing keep their own reason.
    const ncViews = [];
    let limitDone = false;
    const seenClosing = new Set();
    for (const c of checks) {
      if (c.cause === "limit" && (c.kind === "ref" || c.kind === "base" || c.kind === "all")) {
        if (limitDone) continue;
        limitDone = true;
        ncViews.push({ ...limitRow(c, ctx), soft: false });
        continue;
      }
      const v = notCheckedView(c, ctx);
      if (c.kind === "closing") {
        const k = `${v.reason}|${c.number || ""}`;
        if (seenClosing.has(k)) continue;
        seenClosing.add(k);
      }
      ncViews.push({ ...v, soft: !!c.soft });
    }

    // Issues closed by this pull request that could not be read are shown only on a card another row makes.
    const anchored = rows.length > 0 || ncViews.some((n) => !n.soft);
    if (!anchored) return null;
    const notChecked = ncViews.map((n, i) => ({ id: `n${i}`, kind: n.kind, title: n.title, reason: n.reason, remedy: n.remedy, url: n.url || null }));

    const tally = Object.fromEntries(COUNTS.map(([k]) => [k, 0]));
    for (const r of rows) tally[r.count] += 1;
    tally.notchecked = notChecked.length;
    const counts = COUNTS.filter(([k]) => tally[k] > 0).map(([k, fmt]) => ({ key: k, n: tally[k], text: fmt(tally[k]) }));

    const attention = notChecked.length > 0 || rows.some((r) => r.group !== "resolved");
    const allResolved = !attention && rows.length > 0;

    const order = { unresolved: 0, check: 1, resolved: 2 };
    const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => order[a.r.group] - order[b.r.group] || a.i - b.i).map((x) => x.r);
    let head = sorted.filter((r) => r.group !== "resolved");
    let resolved = sorted.filter((r) => r.group === "resolved");
    let more = [];
    let foldedResolved = [];
    if (!allResolved && rows.length > VISIBLE) {
      foldedResolved = resolved;
      resolved = [];
      if (head.length > VISIBLE) {
        more = head.slice(VISIBLE);
        head = head.slice(0, VISIBLE);
      }
    }

    return {
      tone: attention ? "amber" : "neutral",
      title: "Dependencies",
      counts,
      countsText: counts.map((c) => c.text).join(" · "),
      allResolved,
      summary: allResolved ? (rows.length === 1 ? "All 1 dependency resolved" : `All ${rows.length} dependencies resolved`) : null,
      expanded: attention,
      rows: head,
      more,
      notChecked,
      resolved,
      foldedResolved,
      total: rows.length,
    };
  }

  // The accessible name of the collapse button: the title and the counts ("Dependencies 2 open · 1 merged"), or the
  // summary line of an all-resolved card.
  const cardName = (v) => (v.allResolved ? `Dependencies ${v.summary}` : `${v.title}${v.countsText ? ` ${v.countsText}` : ""}`);

  globalThis.GHPD_MODEL = { parseRoute, keyOf, hasPhrase, candidate, buildView, notCheckedView, cardName, refText, sourceText, VISIBLE, COUNTS };
})();
