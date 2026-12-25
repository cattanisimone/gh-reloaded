// features/pr-dependencies/content.js — "PR dependencies": a read-only Dependencies card on the Conversation tab of
// an open pull request, directly above GitHub's merge box, listing the pull requests and issues it waits for.
//
// It only reads and shows. It never creates a native GitHub block, never disables or delays the merge button and
// never writes to GitHub. The reads are made by the background (background/pr-dependencies.js, one message); the
// rules for what to show (groups, order, counts, folding, copy) are in model.js, the page anchors in page.js.
//
// Rules this file keeps:
//  - The anchor is GitHub's `.discussion-timeline-actions` and the merge box measured inside it. A missing anchor
//    means no card and no error: there is no fallback container, the next scan retries.
//  - Nothing is rendered while the reads are in flight, and nothing when every signal was checked and found nothing.
//  - A merged or closed pull request, and every tab but Conversation, get no card and no request.
//  - One card at most, always for the pull request in the address bar; a late answer for another pull request is
//    dropped. Results are reused for the same pull request in this tab for 5 minutes.
//  - Contract with the merge-blockers panel of another GH Reloaded feature (written in README.md): that panel marks
//    its root `data-ghr-merge-blockers`; the card sits immediately before it, or is the container's first child, and
//    moves back above the panel on the next scan if the panel took the top.

(function () {
  const M = globalThis.GHPD_MODEL;
  const P = globalThis.GHPD_PAGE;
  if (!M || !P) return;

  const KEY_ENABLED = "ghpdEnabled";
  const MESSAGE_TYPE = "PR_DEPENDENCIES_FETCH";
  const SCAN_MS = 40;
  const POLL_PATH_MS = 400;
  const TTL_MS = 5 * 60 * 1000; // results are reused for the same pull request in this tab
  const DEV_WAIT_MS = 6000; // the Development field loads lazily: how long a scan waits for its heading
  const GAP_PX = 16; // card to merge box
  const NS = "http://www.w3.org/2000/svg";

  // The 16px Octicons path data, as published in primer/octicons (the issue-opened icon's two paths are joined into one).
  const PATHS = {
    link: "m7.775 3.275 1.25-1.25a3.5 3.5 0 1 1 4.95 4.95l-2.5 2.5a3.5 3.5 0 0 1-4.95 0 .751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018 1.998 1.998 0 0 0 2.83 0l2.5-2.5a2.002 2.002 0 0 0-2.83-2.83l-1.25 1.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042Zm-4.69 9.64a1.998 1.998 0 0 0 2.83 0l1.25-1.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042l-1.25 1.25a3.5 3.5 0 1 1-4.95-4.95l2.5-2.5a3.5 3.5 0 0 1 4.95 0 .751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018 1.998 1.998 0 0 0-2.83 0l-2.5 2.5a1.998 1.998 0 0 0 0 2.83Z",
    "chevron-down": "M12.78 5.22a.749.749 0 0 1 0 1.06l-4.25 4.25a.749.749 0 0 1-1.06 0L3.22 6.28a.749.749 0 1 1 1.06-1.06L8 8.939l3.72-3.719a.749.749 0 0 1 1.06 0Z",
    "chevron-up": "M3.22 10.53a.749.749 0 0 1 0-1.06l4.25-4.25a.749.749 0 0 1 1.06 0l4.25 4.25a.749.749 0 1 1-1.06 1.06L8 6.811 4.28 10.53a.749.749 0 0 1-1.06 0Z",
    "pr-open": "M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z",
    "pr-draft": "M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 14a2.25 2.25 0 1 1 0-4.5 2.25 2.25 0 0 1 0 4.5ZM2.5 3.25a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0ZM3.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM14 7.5a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Zm0-4.25a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Z",
    "pr-closed": "M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 5.5a.75.75 0 0 1 .75.75v3.378a2.251 2.251 0 1 1-1.5 0V7.25a.75.75 0 0 1 .75-.75Zm-2.03-5.273a.75.75 0 0 1 1.06 0l.97.97.97-.97a.748.748 0 0 1 1.265.332.75.75 0 0 1-.205.729l-.97.97.97.97a.751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018l-.97-.97-.97.97a.749.749 0 0 1-1.275-.326.749.749 0 0 1 .215-.734l.97-.97-.97-.97a.75.75 0 0 1 0-1.06ZM2.5 3.25a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0ZM3.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z",
    "pr-merged": "M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218ZM4.25 13.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm8.5-4.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM5 3.25a.75.75 0 1 0 0 .005V3.25Z",
    "issue-open": "M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z",
    "issue-closed": "M11.28 6.78a.75.75 0 0 0-1.06-1.06L7.25 8.69 5.78 7.22a.75.75 0 0 0-1.06 1.06l2 2a.75.75 0 0 0 1.06 0l3.5-3.5ZM16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0Zm-1.5 0a6.5 6.5 0 1 0-13 0 6.5 6.5 0 0 0 13 0Z",
    "issue-skipped": "M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Zm9.78-2.22-5.5 5.5a.749.749 0 0 1-1.275-.326.749.749 0 0 1 .215-.734l5.5-5.5a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042Z",
    alert: "M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
    info: "M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z",
  };

  let enabled = true;
  let scanTimer = null;
  let lastPath = location.pathname;
  let nextId = 0;
  let reqSeq = 0;
  let resizeObserver = null;
  let observedContainer = null;
  let alignFrame = null;

  // What survives a navigation inside this tab: answers for 5 minutes and the default branch of each repository.
  const cache = new Map(); // key -> { at, sig, resp, phrase, pageBase }
  const defaults = new Map(); // owner/repo (lower case) -> branch

  function fresh(key, route) {
    return { key, route, uid: 0, req: 0, requested: false, pending: false, sig: null, resp: null, phrase: false, pageBase: null, waitSince: 0, view: null, viewJson: "", card: null, open: null, moreOpen: false, resolvedOpen: false };
  }
  let st = fresh(null, null);

  function extensionAlive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  // --- DOM helpers ---------------------------------------------------------------------------------------------

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function icon(name, cls) {
    const s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 16 16");
    s.setAttribute("width", "16");
    s.setAttribute("height", "16");
    s.setAttribute("aria-hidden", "true");
    s.setAttribute("focusable", "false");
    s.setAttribute("class", `ghpd-icon${cls ? " " + cls : ""}`);
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", PATHS[name] || PATHS.info);
    s.appendChild(p);
    return s;
  }

  const safeUrl = (u) => (typeof u === "string" && /^https:\/\/github\.com\//.test(u) ? u : null);

  function openSettings() {
    try {
      chrome.runtime.openOptionsPage();
    } catch {
      /* the extension was reloaded: nothing to open */
    }
  }

  // A reference as `owner/repo#N` that breaks only after the slash, never inside a part or before the number.
  function refNode(text) {
    const wrap = el("span", "ghpd-num-text");
    const slash = text.indexOf("/");
    if (slash < 0) {
      wrap.appendChild(el("span", "ghpd-nb", text));
      return wrap;
    }
    wrap.appendChild(el("span", "ghpd-nb", text.slice(0, slash + 1)));
    wrap.appendChild(document.createElement("wbr"));
    wrap.appendChild(el("span", "ghpd-nb", text.slice(slash + 1)));
    return wrap;
  }

  // --- the card ----------------------------------------------------------------------------------------------

  function rowNode(r) {
    const li = el("li", "ghpd-row");
    li.dataset.group = r.group;
    li.dataset.kind = r.kind;
    li.dataset.count = r.count;
    if (r.dimmed) li.classList.add("ghpd-dimmed");
    li.appendChild(icon(r.icon, `ghpd-state ghpd-state-${r.icon}`));
    const body = el("div", "ghpd-row-body");
    const line = el("div", "ghpd-line");
    const href = safeUrl(r.url);
    if (r.kind === "missing") {
      line.appendChild(el("span", "ghpd-title", r.title));
    } else {
      const t = href ? el("a", "ghpd-title ghpd-link", r.title) : el("span", "ghpd-title", r.title);
      if (href) t.href = href;
      line.appendChild(t);
      line.append(" ");
      const n = href ? el("a", "ghpd-num ghpd-link") : el("span", "ghpd-num");
      if (href) n.href = href;
      n.appendChild(refNode(r.number));
      line.appendChild(n);
      if (r.pill) {
        line.append(" ");
        const pill = el("span", `ghpd-pill ghpd-pill-${r.pill.tone}`);
        pill.appendChild(icon(r.icon, "ghpd-pill-icon"));
        pill.appendChild(el("span", "ghpd-pill-text", r.pill.label));
        line.appendChild(pill);
      }
      if (r.warning) {
        line.append(" ");
        const w = el("span", "ghpd-warning");
        w.appendChild(icon("alert", "ghpd-warning-icon"));
        w.appendChild(el("span", "ghpd-warning-text", r.warning));
        line.appendChild(w);
      }
    }
    body.appendChild(line);
    if (r.reason) body.appendChild(el("div", "ghpd-reason", r.reason));
    if (r.source) body.appendChild(el("div", "ghpd-source", r.source));
    li.appendChild(body);
    return li;
  }

  // A sentence with the phrase "extension settings" as a button that opens Settings, and "open it on GitHub" as a
  // link when the entry knows where it is.
  function remedyNode(rem, url) {
    const p = el("div", "ghpd-remedy");
    let text = rem.text;
    const parts = [];
    const cut = (needle, make) => {
      const i = text.indexOf(needle);
      if (i < 0) return;
      parts.push({ at: i, len: needle.length, make });
    };
    if (rem.action === "settings") {
      cut("extension settings", () => {
        const b = el("button", "ghpd-link ghpd-link-button", "extension settings");
        b.type = "button";
        b.addEventListener("click", openSettings);
        return b;
      });
    }
    if (url) {
      cut("open it on GitHub", () => {
        const a = el("a", "ghpd-link", "open it on GitHub");
        a.href = url;
        return a;
      });
    }
    parts.sort((a, b) => a.at - b.at);
    let pos = 0;
    for (const part of parts) {
      if (part.at < pos) continue;
      p.append(text.slice(pos, part.at));
      p.appendChild(part.make());
      pos = part.at + part.len;
    }
    p.append(text.slice(pos));
    return p;
  }

  function notCheckedNode(n) {
    const li = el("li", "ghpd-row ghpd-notchecked");
    li.dataset.group = "notchecked";
    li.dataset.kind = n.kind;
    li.appendChild(icon("info", "ghpd-state ghpd-state-info"));
    const body = el("div", "ghpd-row-body");
    body.appendChild(el("div", "ghpd-nc-title", n.title));
    body.appendChild(el("div", "ghpd-reason", n.reason));
    body.appendChild(remedyNode(n.remedy, n.url ? safeUrl(n.url) : null));
    li.appendChild(body);
    return li;
  }

  // The chevron of a disclosure button follows its state; the button itself is never rebuilt, so focus stays.
  function setChevron(button, open) {
    const path = button.querySelector("svg path");
    if (path) path.setAttribute("d", PATHS[open ? "chevron-up" : "chevron-down"]);
  }

  // A fold: a small invisible text button that shows or hides `region`. The label is constant, aria-expanded says the state.
  function foldNode(label, region, open, remember) {
    const wrap = el("div", "ghpd-fold-row");
    const b = el("button", "ghpd-fold");
    b.type = "button";
    b.setAttribute("aria-expanded", String(open));
    b.setAttribute("aria-controls", region.id);
    b.appendChild(el("span", "ghpd-fold-label", label));
    b.appendChild(icon(open ? "chevron-up" : "chevron-down", "ghpd-fold-chevron"));
    b.addEventListener("click", () => {
      const next = region.hidden;
      region.hidden = !next;
      b.setAttribute("aria-expanded", String(next));
      setChevron(b, next);
      remember(next);
    });
    wrap.appendChild(b);
    return wrap;
  }

  function list(rows, id) {
    const ul = el("ul", "ghpd-rows");
    if (id) ul.id = id;
    for (const r of rows) ul.appendChild(rowNode(r));
    return ul;
  }

  function buildCard(view) {
    const uid = st.uid || (st.uid = ++nextId);
    const titleId = `ghpd-title-${uid}`;
    const countsId = `ghpd-counts-${uid}`;
    const bodyId = `ghpd-body-${uid}`;
    const open = st.open === null ? view.expanded : st.open;

    const card = el("section", "ghpd-card");
    card.setAttribute("data-ghr-pr-dependencies", "");
    card.dataset.tone = view.tone;
    card.dataset.open = String(open);
    card.dataset.key = st.key;
    card.setAttribute("aria-labelledby", titleId);

    const head = el("div", "ghpd-head");
    const main = el("div", "ghpd-main");
    const title = el("span", "ghpd-heading");
    title.appendChild(icon("link", "ghpd-head-icon"));
    const t = el("span", "ghpd-title-text", view.title);
    t.id = titleId;
    title.appendChild(t);
    main.appendChild(title);

    const counts = el("span", "ghpd-counts");
    counts.id = countsId;
    if (view.allResolved) {
      counts.appendChild(el("span", "ghpd-count", view.summary));
    } else {
      view.counts.forEach((c, i) => {
        if (i) counts.appendChild(el("span", "ghpd-sep", " · "));
        counts.appendChild(el("span", "ghpd-count", c.text));
      });
    }
    main.appendChild(counts);
    main.appendChild(el("span", "ghpd-note", "GH Reloaded · shows, does not block the merge"));
    head.appendChild(main);

    const toggle = el("button", "ghpd-toggle");
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-controls", bodyId);
    toggle.setAttribute("aria-labelledby", `${titleId} ${countsId}`);
    toggle.appendChild(icon(open ? "chevron-up" : "chevron-down", "ghpd-toggle-icon"));
    toggle.addEventListener("click", () => {
      const next = body.hidden;
      st.open = next;
      body.hidden = !next;
      card.dataset.open = String(next);
      toggle.setAttribute("aria-expanded", String(next));
      setChevron(toggle, next);
      scheduleAlign();
    });
    head.appendChild(toggle);
    card.appendChild(head);

    const body = el("div", "ghpd-body");
    body.id = bodyId;
    body.hidden = !open;

    const moreId = `ghpd-more-${uid}`;
    const resolvedId = `ghpd-resolved-${uid}`;
    if (view.rows.length) body.appendChild(list(view.rows));
    if (view.more.length) {
      const region = list(view.more, moreId);
      region.hidden = !st.moreOpen;
      body.appendChild(region);
      body.appendChild(foldNode(`Show ${view.more.length} more`, region, st.moreOpen, (v) => { st.moreOpen = v; }));
    }
    if (view.notChecked.length) {
      const ul = el("ul", "ghpd-rows");
      for (const n of view.notChecked) ul.appendChild(notCheckedNode(n));
      body.appendChild(ul);
    }
    if (view.resolved.length) body.appendChild(list(view.resolved));
    if (view.foldedResolved.length) {
      const region = list(view.foldedResolved, resolvedId);
      region.hidden = !st.resolvedOpen;
      body.appendChild(region);
      body.appendChild(foldNode(`${view.foldedResolved.length} resolved`, region, st.resolvedOpen, (v) => { st.resolvedOpen = v; }));
    }
    card.appendChild(body);
    return card;
  }

  // --- placement and alignment --------------------------------------------------------------------------------

  // The card goes immediately before the merge-blockers panel when it is there, else it is the container's first
  // child; it moves back above the panel if the panel took the top. Nothing moves when the order is right.
  function place(container, card) {
    const panel = [...container.children].find((c) => c.matches && c.matches("[data-ghr-merge-blockers]"));
    if (panel) {
      if (card.parentElement !== container || card.nextElementSibling !== panel) container.insertBefore(card, panel);
    } else if (card.parentElement !== container || container.firstElementChild !== card) {
      container.insertBefore(card, container.firstChild);
    }
  }

  // The card's left and right border edges sit on the merge box's, and the gap above the merge box is 16px. Measured
  // at run time (no class names), so it holds with and without the signed-in icon gutter.
  function align() {
    alignFrame = null;
    const card = st.card;
    const container = P.mount();
    if (!card || !container || !card.isConnected) return;
    const box = P.mergeBox(container, card);
    if (!box) {
      card.hidden = true; // the anchor is missing: no card until the next scan finds it
      return;
    }
    card.hidden = false;
    card.style.setProperty("--ghpd-ml", "0px");
    card.style.setProperty("--ghpd-mr", "0px");
    const b = box.getBoundingClientRect();
    const c = card.getBoundingClientRect();
    card.style.setProperty("--ghpd-ml", `${Math.max(0, b.left - c.left)}px`);
    card.style.setProperty("--ghpd-mr", `${Math.max(0, c.right - b.right)}px`);
    // The gap is to whatever follows the card (the merge-blockers panel when it is there, else the merge box's
    // wrapper): start from 16px and correct by what is measured, so collapsed and added margins both land on 16.
    const next = card.nextElementSibling || box;
    card.style.setProperty("--ghpd-mb", `${GAP_PX}px`);
    const gap = next.getBoundingClientRect().top - card.getBoundingClientRect().bottom;
    if (Math.abs(gap - GAP_PX) > 0.5) card.style.setProperty("--ghpd-mb", `${Math.max(0, GAP_PX + (GAP_PX - gap))}px`);
  }

  function scheduleAlign() {
    if (alignFrame != null) return;
    alignFrame = requestAnimationFrame(align);
  }

  function observe(container) {
    if (observedContainer === container) return;
    if (resizeObserver) resizeObserver.disconnect();
    observedContainer = container;
    if (typeof ResizeObserver === "function") {
      resizeObserver = new ResizeObserver(scheduleAlign);
      resizeObserver.observe(container);
    }
  }

  // --- the view of the current answer --------------------------------------------------------------------------

  function viewFor() {
    if (!st.resp) return null;
    const repoKey = `${st.route.owner}/${st.route.repo}`.toLowerCase();
    return M.buildView(st.resp, { hasToken: !!st.resp.hasToken, phrase: st.phrase, pageBase: st.pageBase, knownDefault: defaults.get(repoKey) || null });
  }

  function removeCard() {
    if (st.card) st.card.remove();
    st.card = null;
    st.view = null;
    st.viewJson = "";
  }

  function render(container) {
    const view = viewFor();
    if (!view) {
      removeCard();
      return;
    }
    const json = JSON.stringify(view);
    if (!st.card || json !== st.viewJson) {
      st.view = view;
      st.viewJson = json;
      if (st.card) st.card.remove();
      st.card = buildCard(view);
    }
    place(container, st.card);
    observe(container);
    align();
  }

  // --- the page: when to read, when to ask -------------------------------------------------------------------------

  function send(payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: MESSAGE_TYPE, payload }, (resp) => {
          void chrome.runtime.lastError;
          resolve(resp || null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  function remember(resp) {
    const def = resp && resp.pr && resp.pr.defaultBranch;
    if (def && st.route) defaults.set(`${st.route.owner}/${st.route.repo}`.toLowerCase(), def);
  }

  function teardown() {
    removeCard();
    if (resizeObserver) resizeObserver.disconnect();
    resizeObserver = null;
    observedContainer = null;
    st = fresh(null, null);
  }

  function scan() {
    scanTimer = null;
    if (!extensionAlive()) return;
    const route = enabled ? M.parseRoute(location.pathname) : null;
    if (!route) {
      if (st.key || st.card) teardown();
      return;
    }
    const key = M.keyOf(route);
    if (st.key !== key) {
      teardown();
      st = fresh(key, route);
    }

    // Turbo changes the address before the new page renders: while the page on screen is another pull request's, wait.
    const shown = P.number();
    if (shown !== null && shown !== route.number) {
      removeCard();
      return;
    }

    // Merged or closed (also while the page is open): no card, no request.
    const state = P.state();
    if (state === "merged" || state === "closed") {
      removeCard();
      return;
    }
    if (state !== "open" && state !== "draft") return; // the header is not there yet: wait

    const container = P.mount();
    if (!container) {
      removeCard(); // Overview layout or not rendered yet: nothing, retry on the next scan
      return;
    }

    const desc = P.description();
    if (st.requested && st.sig !== null && desc.signature !== st.sig && !st.pending) {
      // The description was edited in place: the answer is stale.
      cache.delete(key);
      st.req += 1;
      st.requested = false;
      st.resp = null;
      removeCard();
    }

    if (!st.requested) {
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < TTL_MS && hit.sig === desc.signature) {
        st.requested = true;
        st.sig = desc.signature;
        st.resp = hit.resp;
        st.phrase = hit.phrase;
        st.pageBase = hit.pageBase;
      } else {
        const dev = P.development();
        if (!dev.found) {
          if (!st.waitSince) st.waitSince = Date.now();
          if (Date.now() - st.waitSince < DEV_WAIT_MS) {
            scheduleScan(200);
            return;
          }
        }
        st.requested = true;
        st.pending = true;
        st.sig = desc.signature;
        st.phrase = M.hasPhrase(desc.text);
        st.pageBase = P.base(route.owner, route.repo);
        const id = ++st.req;
        const mine = st;
        send({ owner: route.owner, repo: route.repo, number: route.number, stack: P.stack(), closing: dev.found ? dev.issues : null }).then((raw) => {
          if (st !== mine || st.req !== id) return; // another pull request, or a newer read: drop it
          st.pending = false;
          const resp = raw && raw.ok !== false ? raw : { first: { cause: "error", retryAt: null, limit: null }, hasToken: !!(raw && raw.hasToken) };
          if (!raw) return; // the extension went away: render nothing
          st.resp = resp;
          remember(resp);
          if (!resp.first) cache.set(key, { at: Date.now(), sig: st.sig, resp, phrase: st.phrase, pageBase: st.pageBase });
          scheduleScan(0);
        });
      }
    }
    if (st.resp) render(container);
  }

  function scheduleScan(ms = SCAN_MS) {
    if (scanTimer != null) return;
    scanTimer = setTimeout(scan, ms);
  }

  // --- start -------------------------------------------------------------------------------------------------------

  function start() {
    chrome.storage.local.get(KEY_ENABLED).then((v) => {
      enabled = v[KEY_ENABLED] !== false;
      scheduleScan(0);
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[KEY_ENABLED]) return;
      enabled = changes[KEY_ENABLED].newValue !== false;
      if (!enabled) teardown();
      scheduleScan(0);
    });
    new MutationObserver(() => scheduleScan()).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    for (const ev of ["turbo:load", "turbo:render", "pjax:end", "popstate"]) document.addEventListener(ev, () => scheduleScan(0));
    window.addEventListener("popstate", () => scheduleScan(0));
    window.addEventListener("resize", scheduleAlign);
    setInterval(() => {
      if (location.pathname !== lastPath) {
        lastPath = location.pathname;
        scheduleScan(0);
      }
    }, POLL_PATH_MS);
  }

  start();
})();
