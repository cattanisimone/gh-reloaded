// content/content.js — finds the "Sub-issues" section on a GitHub issue
// page (or on the issue-preview side panel of a Projects board) and injects
// a left-to-right dependency graph right after it.

(function () {
  const ROOT_ID = "ghdg-root";

  // Reloading/updating the extension while this content script is still
  // running on an already-open tab orphans it: chrome.* calls start
  // throwing "Extension context invalidated" instead of doing anything.
  // There's nothing useful to do at that point except stop trying — the
  // tab needs a real reload to get a fresh, working instance.
  function extensionAlive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  // The Status / Business Value / Team colours come from palette.js, the one
  // colour table the node view and the Gantt share.
  const paletteFor = (colorName, theme) => window.GHDG_PALETTE.paletteFor(colorName, theme);

  // Shared between internal and external cards so status reads identically
  // either way. Always trusts whatever the board's own Status field says —
  // no hardcoded override for "done" or any other state. If the actual
  // "done" column on the board is colored green, the card is green; there's
  // no assumption baked in here about what that column should look like.
  // Only falls back to a plain open/closed dot when there's no project
  // Status data at all (not in a project, or the field couldn't be read).
  function statusStyle(node, theme) {
    const closed = node.state === "closed";
    const statusName = node.status && node.status.name;
    const cls = [];
    let style = "";
    let dotStyle = "";

    if (statusName) {
      const p = paletteFor(node.status.color, theme);
      style = `background:${p.bg}; border-color:${p.fg};`;
      dotStyle = `background:${p.fg};`;
    } else {
      dotStyle = closed ? "background:var(--ghdg-closed);" : "background:var(--ghdg-open);";
    }

    const borderStyle = statusName ? `border-color:${paletteFor(node.status.color, theme).fg};` : "";

    return { cls, style, borderStyle, dotStyle, statusName, closed };
  }

  function debounce(fn, ms) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  // An issue can be identified two ways depending on where we are:
  //  - a plain issue page:        /{owner}/{repo}/issues/{number}
  //  - a Projects board's issue   /orgs/{org}/projects/{n}/views/{v}
  //    preview side panel:          ?pane=issue&issue={owner}|{repo}|{number}
  function parseIssueUrl() {
    const pathMatch = location.pathname.match(/^\/([^/]+)\/([^/]+)\/issues\/(\d+)/);
    if (pathMatch) {
      return { owner: pathMatch[1], repo: pathMatch[2], issueNumber: Number(pathMatch[3]) };
    }
    const params = new URLSearchParams(location.search);
    if (params.get("pane") === "issue") {
      const raw = params.get("issue") || "";
      const [owner, repo, numStr] = raw.split("|");
      const issueNumber = Number(numStr);
      if (owner && repo && Number.isFinite(issueNumber)) {
        return { owner, repo, issueNumber };
      }
    }
    return null;
  }

  // GitHub's markup for this section changes across redesigns; anchoring on
  // the visible "Sub-issues" heading text is more likely to survive that
  // than a specific class or data-testid. Works the same way inside the
  // Projects issue-preview side panel, which reuses the same issue view.
  function findSubIssuesAnchor() {
    const candidates = document.querySelectorAll(
      'h1, h2, h3, h4, [role="heading"], summary'
    );
    for (const el of candidates) {
      const text = (el.textContent || "").trim();
      if (/^sub-issues\b/i.test(text)) {
        return el.closest("section, div[class]") || el.parentElement;
      }
    }
    return null;
  }

  function waitFor(fn, { timeout = 8000, interval = 250 } = {}) {
    return new Promise((resolve) => {
      const start = Date.now();
      const tick = () => {
        const v = fn();
        if (v) return resolve(v);
        if (Date.now() - start > timeout) return resolve(null);
        setTimeout(tick, interval);
      };
      tick();
    });
  }

  function githubTheme() {
    const html = document.documentElement;
    const mode = html.getAttribute("data-color-mode");
    if (mode === "dark") return "dark";
    if (mode === "light") return "light";
    // "auto" (or missing attribute) — fall back to the OS preference.
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[c]);
  }

  // A tiny "open in new tab" icon, kept separate from the rest of the card
  // so the card itself isn't one giant link (avoids stealing clicks meant
  // for future in-card interaction, and makes "navigate" an explicit,
  // deliberate action rather than an easy misclick).
  function linkIconHtml(url, label) {
    return `
      <a class="ghdg-node-link" href="${url}" target="_blank" rel="noopener"
         title="${escapeHtml(label)}" onclick="event.stopPropagation()">
        <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true">
          <path d="M3.75 2h3.5a.75.75 0 0 1 0 1.5h-3.5a.25.25 0 0 0-.25.25v8.5c0 .138.112.25.25.25h8.5a.25.25 0 0 0 .25-.25v-3.5a.75.75 0 0 1 1.5 0v3.5A1.75 1.75 0 0 1 12.25 14h-8.5A1.75 1.75 0 0 1 2 12.25v-8.5C2 2.784 2.784 2 3.75 2Zm6.854-1h4.146a.25.25 0 0 1 .25.25v4.146a.25.25 0 0 1-.427.177L13.03 4.03 9.28 7.78a.751.751 0 0 1-1.062-1.06l3.75-3.75-1.543-1.543A.25.25 0 0 1 10.604 1Z"></path>
        </svg>
      </a>`;
  }

  // Header icon buttons. Primer-style glyphs, kept inline (no remotely
  // hosted assets): a refresh arrow, a diagonal "expand" for full-screen,
  // and an X for closing it.
  function refreshIconHtml() {
    return `<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 2.5a5.487 5.487 0 0 0-4.131 1.869l1.204 1.204A.25.25 0 0 1 4.896 6H1.25A.25.25 0 0 1 1 5.75V2.104a.25.25 0 0 1 .427-.177l1.38 1.38A7 7 0 1 1 1.05 9.11a.75.75 0 1 1 1.49-.172A5.501 5.501 0 1 0 8 2.5Z"></path></svg>`;
  }
  function expandIconHtml() {
    return `<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M3.25 1h3a.75.75 0 0 1 0 1.5H4.56l2.22 2.22a.75.75 0 1 1-1.06 1.06L3.5 3.56v1.69a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 2.75 1Zm10 0a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0V3.56l-2.22 2.22a.75.75 0 1 1-1.06-1.06l2.22-2.22H9.75a.75.75 0 0 1 0-1.5ZM2.75 9.75a.75.75 0 0 1 .75.75v1.69l2.22-2.22a.75.75 0 1 1 1.06 1.06L4.56 13.25h1.69a.75.75 0 0 1 0 1.5h-3.5a.75.75 0 0 1-.75-.75v-3.5a.75.75 0 0 1 .75-.75Zm10.5 0a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-.75.75h-3.5a.75.75 0 0 1 0-1.5h1.69l-2.22-2.22a.75.75 0 1 1 1.06-1.06l2.22 2.22V10.5a.75.75 0 0 1 .75-.75Z"></path></svg>`;
  }
  function closeIconHtml() {
    return `<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.75.75 0 1 1 1.06 1.06L9.06 8l3.22 3.22a.75.75 0 1 1-1.06 1.06L8 9.06l-3.22 3.22a.75.75 0 0 1-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"></path></svg>`;
  }

  // A board Status, spelled out by name (not just encoded in the card's
  // fill), for the roomier full-screen cards. Colored with the field's own
  // configured color, same as the fill.
  function statusChipHtml(node, theme) {
    if (!node.status || !node.status.name) return "";
    const fg = paletteFor(node.status.color, theme).fg;
    return `<span class="ghdg-node-status" style="color:${fg}">${escapeHtml(node.status.name)}</span>`;
  }

  function internalNodeHtml(node, x, y, theme, dims, large) {
    const { NODE_W: w, NODE_H: h } = dims;
    const title = escapeHtml(node.title || "");
    const bv = node.businessValue; // { value, color } | null
    const s = statusStyle(node, theme);

    const cls = ["ghdg-node", "is-internal", s.closed ? "is-closed" : "is-open", ...s.cls];
    if (large) cls.push("is-large");
    if (node.critical) cls.push("is-critical");
    const style = `left:${x}px; top:${y}px; width:${w}px; height:${h}px; ${s.style}`;

    const bvHtml = bv
      ? `<span class="ghdg-node-bv" style="color:${paletteFor(bv.color, theme).fg}">${escapeHtml(bv.value)}</span>`
      : "";
    const effortHtml =
      node.effort != null ? `<span class="ghdg-node-effort" title="Effort: ${node.effort}">${escapeHtml(node.effort)} pts</span>` : "";
    // Full-screen cards have the room to spell out the Status and the
    // owning Team as well; the compact inline card leaves them implicit.
    const statusHtml = large ? statusChipHtml(node, theme) : "";
    const teamHtml =
      large && node.team ? `<span class="ghdg-node-team">${escapeHtml(node.team)}</span>` : "";

    const titleAttr = escapeHtml(
      `#${node.number} ${node.title || ""}${s.statusName ? ` — ${s.statusName}` : ""}${
        node.effort != null ? ` — Effort: ${node.effort}` : ""
      }${node.critical ? " — on critical path" : ""}`
    );

    return `
      <div class="${cls.join(" ")}" data-id="${escapeHtml(node.id)}" role="button" tabindex="0" aria-pressed="false" title="${titleAttr}" style="${style}">
        ${linkIconHtml(node.url, `Open #${node.number}`)}
        <span class="ghdg-node-top">
          <span class="ghdg-node-dot" style="${s.dotStyle}"></span>
          <span class="ghdg-node-num">#${node.number}</span>
          ${effortHtml}
        </span>
        <span class="ghdg-node-title">${title}</span>
        <span class="ghdg-node-meta">${statusHtml}${bvHtml}${teamHtml}</span>
      </div>`;
  }

  function externalNodeHtml(node, x, y, theme, dims, large) {
    const { NODE_W: w, NODE_H: h } = dims;
    const title = escapeHtml(node.title || "");
    const label = `${escapeHtml(node.owner)}/${escapeHtml(node.repo)}#${node.number}`;
    const statusHtml = large ? statusChipHtml(node, theme) : "";
    const teamHtml = node.team
      ? `<span class="ghdg-node-team">${escapeHtml(node.team)}</span>`
      : "";
    const s = statusStyle(node, theme);
    const cls = ["ghdg-node", "is-external", ...s.cls];
    if (large) cls.push("is-large");
    // Status shows through the border and dot only: the tinted status fill
    // would grey the card, and external cards must stay on a plain surface.
    const style = `left:${x}px; top:${y}px; width:${w}px; height:${h}px; ${s.borderStyle}`;

    const titleAttr = escapeHtml(
      `${node.owner}/${node.repo}#${node.number} ${node.title || ""}${s.statusName ? ` — ${s.statusName}` : ""}`
    );

    return `
      <div class="${cls.join(" ")}" data-id="${escapeHtml(node.id)}" role="button" tabindex="0" aria-pressed="false" title="${titleAttr}" style="${style}">
        ${linkIconHtml(node.url, `Open ${node.owner}/${node.repo}#${node.number}`)}
        <span class="ghdg-node-top">
          <span class="ghdg-node-dot" style="${s.dotStyle}"></span>
          <span class="ghdg-node-num">${label}</span>
        </span>
        <span class="ghdg-node-title">${title}</span>
        <span class="ghdg-node-meta">${statusHtml}${teamHtml}</span>
      </div>`;
  }

  // Fades everything outside the selected card's lineage (itself, all of its
  // upstream and all of its downstream) and rings the selected card. Reads
  // the graph back from the DOM it was rendered into (cards and edges carry
  // their ids), so a selection change updates classes in place, without a
  // re-render that would reset the scroll position. A null selection clears it.
  function applyHighlight(root, selectedId) {
    const stage = root.querySelector(".ghdg-graph-stage");
    if (!stage) return;
    const edgeEls = [...stage.querySelectorAll("path.ghdg-edge")];
    const keep =
      selectedId == null
        ? null
        : window.GHDG_LINEAGE.lineage(
            selectedId,
            edgeEls.map((p) => ({ from: p.dataset.from, to: p.dataset.to }))
          );
    stage.classList.toggle("has-selection", !!keep);
    for (const el of stage.querySelectorAll(".ghdg-node")) {
      el.classList.toggle("is-dimmed", !!keep && !keep.has(el.dataset.id));
      const isSelected = !!keep && el.dataset.id === selectedId;
      el.classList.toggle("is-selected", isSelected);
      el.setAttribute("aria-pressed", String(isSelected));
    }
    for (const p of edgeEls) {
      p.classList.toggle("is-dimmed", !!keep && !(keep.has(p.dataset.from) && keep.has(p.dataset.to)));
    }
  }

  function renderGraph(body, graph, theme, align, dims, large, selectedId, seed, boxesOn = false) {
    const { nodes, edges } = graph;
    body.innerHTML = "";

    if (!nodes.length) {
      body.innerHTML = '<div class="ghdg-status">No sub-issues found.</div>';
      return null;
    }

    // Milestone boxes on: the layout also gets the bands. Off: the call is exactly today's.
    let bandInfo = null;
    let result;
    if (boxesOn) {
      bandInfo = window.GHDG_MILESTONES.bandsOf(nodes);
      result = window.GHDG_LAYOUT.layout(nodes, edges, align, dims, seed, { bandOf: bandInfo.bandOf, last: bandInfo.last });
    } else {
      result = window.GHDG_LAYOUT.layout(nodes, edges, align, dims, seed);
    }
    const { positions, width, height, routes, order } = result;
    const externalIds = new Set(nodes.filter((n) => n.external).map((n) => n.id));

    const scroll = document.createElement("div");
    scroll.className = "ghdg-graph-scroll";

    const stage = document.createElement("div");
    stage.className = "ghdg-graph-stage";
    stage.style.width = width + "px";
    stage.style.height = height + "px";

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "ghdg-edges");
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.innerHTML = `
      <defs>
        <marker id="ghdg-arrow" viewBox="0 0 10 10" refX="8" refY="5"
                markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" class="ghdg-arrowhead"></path>
        </marker>
        <marker id="ghdg-arrow-critical" viewBox="0 0 10 10" refX="8" refY="5"
                markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" class="ghdg-arrowhead-critical"></path>
        </marker>
      </defs>`;

    // With the boxes on the critical path is drawn after the other arrows, on top of them.
    const drawn = boxesOn ? [...edges.filter((e) => !e.critical), ...edges.filter((e) => e.critical)] : edges;
    for (const e of drawn) {
      // Routes are keyed by the ids as strings; an edge whose end is not a
      // card (or a repeated edge) has none or shares one.
      const route = routes.get(`${e.from}\u0000${e.to}`);
      if (!route) continue;
      const isExternal = externalIds.has(e.from) || externalIds.has(e.to);
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", route.d);
      path.setAttribute(
        "class",
        "ghdg-edge" +
          (isExternal ? " is-external" : "") +
          (e.critical ? " is-critical" : "") +
          (route.back ? " is-cycle" : "")
      );
      path.dataset.from = String(e.from);
      path.dataset.to = String(e.to);
      path.setAttribute("marker-end", e.critical ? "url(#ghdg-arrow-critical)" : "url(#ghdg-arrow)");
      if (route.back) {
        const tip = document.createElementNS("http://www.w3.org/2000/svg", "title");
        tip.textContent = "cycle";
        path.appendChild(tip);
      }
      svg.appendChild(path);
    }
    if (boxesOn) {
      const boxes = window.GHDG_MILESTONES.boxesOf(result, bandInfo, dims);
      const boxLayer = document.createElement("div");
      boxLayer.className = "ghdg-milestone-boxes";
      boxLayer.setAttribute("aria-hidden", "true");
      const labelLayer = document.createElement("div");
      labelLayer.className = "ghdg-milestone-labels";
      for (const b of boxes) {
        const box = document.createElement("div");
        box.className = "ghdg-milestone-box";
        box.dataset.milestone = b.key;
        box.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px`;
        boxLayer.appendChild(box);
        // The label sits in the box's header strip, 6px in from the box edge plus 4px of its own padding
        // (its text starts 10px in), above any arrow; it never grows past the box.
        const label = document.createElement("div");
        label.className = "ghdg-milestone-label";
        label.dataset.milestone = b.key;
        label.title = b.label.text;
        const labelH = dims.BOX_HEAD - 6;
        label.style.cssText = `left:${b.x + 6}px;top:${b.y + 3}px;max-width:${Math.max(0, b.w - 16)}px;height:${labelH}px;line-height:${labelH}px`;
        const title = document.createElement("span");
        title.className = "ghdg-milestone-title";
        title.textContent = b.label.title;
        label.appendChild(title);
        if (b.label.due) {
          const due = document.createElement("span");
          due.className = "ghdg-milestone-due";
          due.textContent = ` · ${b.label.due}`;
          label.appendChild(due);
        }
        labelLayer.appendChild(label);
      }
      stage.appendChild(boxLayer); // under the arrows
      stage.appendChild(svg);
      stage.appendChild(labelLayer); // above them
    } else {
      stage.appendChild(svg);
    }

    const nodesLayer = document.createElement("div");
    nodesLayer.className = "ghdg-nodes";
    nodesLayer.innerHTML = nodes
      .map((n) => {
        const p = positions.get(n.id);
        return n.external
          ? externalNodeHtml(n, p.x, p.y, theme, dims, large)
          : internalNodeHtml(n, p.x, p.y, theme, dims, large);
      })
      .join("");
    stage.appendChild(nodesLayer);

    scroll.appendChild(stage);
    body.appendChild(scroll);
    applyHighlight(body, selectedId);
    return order;
  }

  // "full": everything. "open": drop external nodes that aren't actually
  // active anymore (closed) — a resolved dependency isn't blocking (or
  // blocked) in any way that still matters. "off": internal sub-issues only.
  function applyDependencyMode(graph, mode) {
    if (mode === "full") return graph;
    const nodes = graph.nodes.filter((n) => {
      if (!n.external) return true;
      if (mode === "off") return false;
      return n.state !== "closed";
    });
    const ids = new Set(nodes.map((n) => n.id));
    const edges = graph.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
    return { ...graph, nodes, edges };
  }

  // Transitive reduction, done at render time on the graph as currently
  // shown, so it toggles without a refetch and respects the external mode.
  // Only edges are hidden — cards never are.
  function applyTransitiveMode(graph, hide) {
    if (!hide) return graph;
    const edges = window.GHDG_TRANSITIVE.hideTransitiveEdges(
      graph.nodes.map((n) => n.id),
      graph.edges
    );
    return { ...graph, edges };
  }

  function renderStatus(body, kind, text) {
    body.innerHTML = "";
    const p = document.createElement("div");
    p.className = "ghdg-status";
    p.textContent = text;
    if (kind === "locked") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ghdg-btn";
      btn.textContent = "Set GitHub token";
      btn.addEventListener("click", () => chrome.runtime.openOptionsPage());
      p.appendChild(document.createElement("br"));
      p.appendChild(btn);
    }
    body.appendChild(p);
  }

  // Render state, keyed purely by "owner/repo#number" — deliberately NOT
  // tied to whether #ghdg-root is currently in the DOM. Two concurrent
  // init() calls for the same issue (e.g. a turbo:load event firing right
  // next to the URL-polling fallback) must not both decide to fetch+insert:
  // that produced two duplicate graphs in testing. Claiming the key
  // synchronously, before the first `await`, closes that race.
  // `view` is the explicit Graph | Gantt choice the user made on this issue
  // (null = none yet, so the Advanced setting decides). It lives next to the
  // key because GitHub can re-render the same issue and rebuild the card on a
  // new controller; an automatic default must never override that choice. It is
  // reset with the key, and never written to storage.
  let state = { key: null, phase: "idle", view: null }; // phase: 'idle' | 'pending' | 'done'

  // Tears down the controller for the currently-injected graph: its
  // auto-refresh timer, its document-level listeners, and any open
  // full-screen overlay. A fresh init() installs a new one; calling this
  // first keeps a SPA navigation from leaking timers/listeners or stranding
  // an overlay from the previous issue.
  let teardown = null;

  // Each automatic refresh bypasses the shared cache and fans out to
  // several REST/GraphQL calls per node (sub-issues, both dependency
  // directions, Status and field values), so a fast cadence on a large
  // graph can burn through GitHub's hourly rate limit on its own. The
  // default is deliberately a minute rather than a few seconds: returning
  // to a tab refreshes immediately (see onVisibility), so steady-state
  // polling only needs to catch changes made while the tab is already in
  // front of you, and can afford to be gentle on the API.
  const AUTO_REFRESH_MS_DEFAULT = 60000;
  const AUTO_REFRESH_MS_MIN = 250; // floor, so a stray tiny override can't hammer the API
  // When an automatic refresh fails, back off instead of retrying at the
  // same cadence — hardest on a rate-limit response — and climb back down
  // to the base cadence once one succeeds, so a throttled or offline tab
  // stops adding to the problem rather than hammering through it.
  const AUTO_REFRESH_MS_MAX = 5 * 60 * 1000; // backoff ceiling
  const AUTO_BACKOFF_FACTOR = 2;
  const AUTO_BACKOFF_FACTOR_RATE_LIMITED = 4;

  // Remove the injected graph (and its full-screen overlay) and dispose of
  // its controller. Safe to call when nothing is injected.
  function removeRoot() {
    if (teardown) {
      try {
        teardown();
      } catch {
        /* best-effort cleanup */
      }
      teardown = null;
    }
    document.getElementById(ROOT_ID)?.remove();
  }

  function headerTitleText(graph) {
    if (!graph) return "Dependency graph";
    const { criticalPathEffort: eff, criticalPathLength: len } = graph;
    if (len > 1) {
      return eff > 0
        ? `Dependency graph · Critical path effort: ${eff} (${len} steps)`
        : `Dependency graph · Critical path: ${len} steps`;
    }
    return "Dependency graph";
  }

  // The graphed issue itself, for the full-screen header: title plus the
  // same metadata a card carries.
  function parentHeaderHtml(parent, theme) {
    if (!parent) return "";
    const closed = parent.state === "closed";
    const chips = [
      statusChipHtml(parent, theme),
      parent.businessValue
        ? `<span class="ghdg-node-bv" style="color:${paletteFor(parent.businessValue.color, theme).fg}">${escapeHtml(parent.businessValue.value)}</span>`
        : "",
      parent.effort != null ? `<span class="ghdg-node-effort">${escapeHtml(parent.effort)} pts</span>` : "",
      parent.team ? `<span class="ghdg-node-team">${escapeHtml(parent.team)}</span>` : "",
    ].join("");
    const dot = `<span class="ghdg-node-dot" style="background:var(${closed ? "--ghdg-closed" : "--ghdg-open"})"></span>`;
    const titleHtml = parent.url
      ? `<a class="ghdg-fs-parent-title" href="${escapeHtml(parent.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(parent.title)}</a>`
      : `<span class="ghdg-fs-parent-title">${escapeHtml(parent.title)}</span>`;
    return `${dot}<span class="ghdg-node-num">#${parent.number}</span>${titleHtml}<span class="ghdg-fs-parent-meta">${chips}</span>`;
  }

  // The control cluster (align, mode, refresh, and either an enter- or
  // exit-full-screen button) rendered into both the embedded header and
  // the full-screen header, so the two presentations share one set of
  // controls and can't drift apart.
  function controlsHtml({ fullscreen }) {
    return (
      '<span class="ghdg-view-switch" role="group" aria-label="View">' +
      '<button type="button" class="ghdg-view-btn" data-view="graph" aria-pressed="true">Graph</button>' +
      '<button type="button" class="ghdg-view-btn" data-view="gantt" aria-pressed="false">Gantt</button>' +
      "</span>" +
      '<select class="ghdg-align-select" title="Column alignment">' +
      '<option value="right">Align: near dependents</option>' +
      '<option value="left">Align: as early as possible</option>' +
      "</select>" +
      '<select class="ghdg-mode-select" title="External dependencies">' +
      '<option value="full">Full dependencies</option>' +
      '<option value="open">Open dependencies only</option>' +
      '<option value="off">Hide external dependencies</option>' +
      "</select>" +
      '<label class="ghdg-transitive-toggle" title="Hide dependency edges already implied by a longer path">' +
      '<input type="checkbox" class="ghdg-transitive-check" />' +
      "<span>Hide transitive dependencies</span>" +
      "</label>" +
      '<label class="ghdg-milestone-toggle" title="Draw a dashed box around the sub-issues of each milestone" hidden>' +
      '<input type="checkbox" class="ghdg-milestone-check" />' +
      "<span>Milestone boxes</span>" +
      "</label>" +
      `<button type="button" class="ghdg-icon-btn ghdg-refresh-btn" title="Refresh graph" aria-label="Refresh graph">${refreshIconHtml()}</button>` +
      (fullscreen
        ? `<button type="button" class="ghdg-icon-btn ghdg-close-btn" title="Exit full screen (Esc)" aria-label="Exit full screen">${closeIconHtml()}</button>`
        : `<button type="button" class="ghdg-icon-btn ghdg-fs-btn" title="Open full screen" aria-label="Open full screen">${expandIconHtml()}</button>`)
    );
  }

  async function init() {
    if (!extensionAlive()) return;
    const { ghdgEnabled } = await chrome.storage.local.get("ghdgEnabled");
    if (ghdgEnabled === false) {
      removeRoot();
      state = { key: null, phase: "idle", view: null };
      return;
    }
    const info = parseIssueUrl();
    const key = info ? `${info.owner}/${info.repo}#${info.issueNumber}` : null;

    if (!info) {
      removeRoot();
      state = { key: null, phase: "idle", view: null };
      return;
    }

    const existing = document.getElementById(ROOT_ID);

    if (state.key === key) {
      if (state.phase === "pending") return; // already fetching for this issue
      if (state.phase === "done" && existing && document.contains(existing)) return; // already rendered
      // else: rendered before, but GitHub's SPA wiped our node from the DOM
      // (e.g. a Turbo re-render without a URL change) — fall through and redo.
    } else {
      removeRoot(); // navigated to a different issue — drop the stale graph now
    }

    const keptView = state.key === key ? state.view : null; // read before the first await
    state = { key, phase: "pending", view: keptView }; // claim this key before any await

    const anchor = await waitFor(findSubIssuesAnchor);
    if (!anchor) {
      state = { key, phase: "idle", view: keptView }; // no sub-issues (yet) — allow a later retry on this same key
      return;
    }

    // The URL may have changed again while we were waiting for the anchor.
    if (parseIssueUrl()?.issueNumber !== info.issueNumber) return;

    removeRoot(); // clear any leftover (and its controller) from a previous attempt

    const { ghdgDepMode, ghdgAlignMode, ghdgHideTransitive, ghdgMilestoneBoxes, ghdgAutoRefreshMs, ghdgDefaultView } = await chrome.storage.local.get([
      "ghdgDepMode",
      "ghdgAlignMode",
      "ghdgHideTransitive",
      "ghdgMilestoneBoxes",
      "ghdgAutoRefreshMs",
      "ghdgDefaultView",
    ]);
    // The view a graph opens in: only "gantt" selects Gantt, anything else
    // (unset, unknown) is the node view. Read once per init(); used only while
    // the user has made no explicit choice for this issue.
    const settingView = ghdgDefaultView === "gantt" ? "gantt" : "graph";
    let depMode = ghdgDepMode || "full";
    let alignMode = ghdgAlignMode || "right";
    // Enabled by default: an unset preference means "hide transitive edges".
    let hideTransitive = ghdgHideTransitive !== false;
    // Off until the user ticks it. Whether it takes effect also depends on the graph (see milestoneBoxesOn).
    let milestoneBoxes = ghdgMilestoneBoxes === true;
    const autoRefreshMs = Math.max(
      AUTO_REFRESH_MS_MIN,
      Number(ghdgAutoRefreshMs) || AUTO_REFRESH_MS_DEFAULT
    );

    // The URL may have changed again while we were waiting on storage too.
    if (parseIssueUrl()?.issueNumber !== info.issueNumber) return;

    const theme = githubTheme();
    const { EMBEDDED_DIMS, FULLSCREEN_DIMS } = window.GHDG_LAYOUT;

    const container = document.createElement("div");
    container.id = ROOT_ID;
    container.className = "ghdg-root ghdg-scope";
    container.dataset.theme = theme;
    container.innerHTML =
      '<div class="ghdg-header">' +
      '<span class="ghdg-header-title">Dependency graph</span>' +
      `<span class="ghdg-header-controls">${controlsHtml({ fullscreen: false })}</span>` +
      "</div>" +
      '<div class="ghdg-notice" hidden></div>' +
      '<div class="ghdg-body"><div class="ghdg-status">Loading dependency graph…</div></div>';
    anchor.insertAdjacentElement("afterend", container);

    const embeddedBody = container.querySelector(".ghdg-body");
    state = { key, phase: "done", view: keptView };

    // ---- controller: shared state for the embedded graph and its
    // optional full-screen twin, plus the refresh lifecycle ----
    let currentGraph = null; // last successfully fetched+laid-out graph
    let refreshing = false; // a background refresh is in flight
    let noticeText = null; // text of the retry banner when a refresh failed, else null
    let fsOverlay = null; // the full-screen overlay element, or null when closed
    let autoTimer = null;
    let selectedId = null; // id (string) of the clicked card whose lineage is highlighted, or null
    let autoDelay = autoRefreshMs; // current auto-refresh cadence; grows on failure, resets on success

    const isStale = () => state.key !== key || !document.contains(container);

    // DOM lookups that should span both the embedded header and the
    // full-screen overlay when one is open.
    function scopes() {
      return fsOverlay ? [container, fsOverlay] : [container];
    }
    function allOf(selector) {
      return scopes().flatMap((root) => [...root.querySelectorAll(selector)]);
    }

    const currentView = () => state.view ?? settingView;

    // Pressed state of the switch, and the controls that only make sense for
    // the node view (their values are kept; they come back with the node view).
    function syncView() {
      const view = currentView();
      for (const b of allOf(".ghdg-view-btn")) b.setAttribute("aria-pressed", String(b.dataset.view === view));
      for (const el of allOf(".ghdg-align-select, .ghdg-mode-select, .ghdg-transitive-toggle")) el.hidden = view === "gantt";
      // Milestone boxes: offered only in the node view and only when a sub-issue has a milestone (its value is kept either way).
      for (const el of allOf(".ghdg-milestone-toggle")) el.hidden = view === "gantt" || !window.GHDG_MILESTONES.isOffered(currentGraph);
    }

    // The boxes are drawn only when the saved value is true AND the control is offered.
    const milestoneBoxesOn = () => window.GHDG_MILESTONES.isActive(milestoneBoxes, currentGraph);

    function setView(view) {
      if (isStale() || view === currentView()) return;
      state.view = view; // an explicit choice; the setting is never written
      syncView();
      renderAll();
    }

    function syncSelects() {
      for (const s of allOf(".ghdg-align-select")) s.value = alignMode;
      for (const s of allOf(".ghdg-mode-select")) s.value = depMode;
      for (const c of allOf(".ghdg-transitive-check")) c.checked = hideTransitive;
      for (const c of allOf(".ghdg-milestone-check")) c.checked = milestoneBoxes;
    }

    // The card order of the last layout of each view, kept in memory only. It
    // seeds the next layout of that same view, so a refresh that adds or drops a card leaves the others
    // where they were, and the full-screen view shows the embedded order.
    const lastOrders = new Map(); // one per view: alignment, external mode, transitive

    function renderInto(bodyEl, titleEl, dims, large) {
      const g = applyTransitiveMode(applyDependencyMode(currentGraph, depMode), hideTransitive);
      if (currentView() === "gantt") {
        // Gantt: computed from the graph as fetched (every relation, external
        // dependencies left out), so the node view's own controls do not apply.
        const oldScroll = bodyEl.querySelector(".ghdg-gantt-scroll");
        const model = window.GHDG_GANTT_MODEL.build(currentGraph);
        window.GHDG_GANTT.render(bodyEl, model, theme, large, { scrollLeft: oldScroll ? oldScroll.scrollLeft : 0 });
        if (titleEl) titleEl.textContent = headerTitleText(currentGraph);
        return g;
      }
      // A selection only survives while its card is still on screen.
      if (selectedId != null && !g.nodes.some((n) => String(n.id) === selectedId)) selectedId = null;
      const boxesOn = milestoneBoxesOn();
      const view = `${alignMode}|${depMode}|${hideTransitive}|${boxesOn}`;
      const order = renderGraph(bodyEl, g, theme, alignMode, dims, large, selectedId, lastOrders.get(view) || null, boxesOn);
      if (order) lastOrders.set(view, order);
      if (titleEl) titleEl.textContent = headerTitleText(currentGraph);
      return g;
    }

    function renderAll() {
      if (!currentGraph) return;
      syncView(); // a refresh can bring or take away the last milestone
      const g = renderInto(
        embeddedBody,
        container.querySelector(".ghdg-header-title"),
        EMBEDDED_DIMS,
        false
      );
      // Full-screen only makes sense once there's actually a graph to blow up.
      for (const b of allOf(".ghdg-fs-btn")) b.disabled = g.nodes.length === 0;
      if (fsOverlay) {
        renderInto(
          fsOverlay.querySelector(".ghdg-fs-body"),
          fsOverlay.querySelector(".ghdg-fs-title"),
          FULLSCREEN_DIMS,
          true
        );
        const parentEl = fsOverlay.querySelector(".ghdg-fs-parent");
        parentEl.innerHTML = parentHeaderHtml(currentGraph.parent, theme);
        parentEl.hidden = !currentGraph.parent;
      }
    }

    function setSelection(id) {
      selectedId = id;
      for (const root of scopes()) applyHighlight(root, selectedId);
    }

    // Clicking a card selects it (clicking it again clears); clicking the
    // empty graph area clears. The card's link icon keeps its own behavior.
    function onGraphClick(e) {
      if (!e.target.closest || !e.target.closest(".ghdg-graph-scroll")) return;
      if (e.target.closest(".ghdg-node-link")) return;
      const card = e.target.closest(".ghdg-node");
      if (!card) return setSelection(null);
      setSelection(card.dataset.id === selectedId ? null : card.dataset.id);
    }

    // Enter or Space on a focused card toggles it, like a click. Keys pressed
    // on the card's link icon keep their own behavior.
    function onGraphKeydown(e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      const card = e.target.closest && e.target.closest(".ghdg-node");
      if (!card || e.target !== card) return;
      e.preventDefault();
      setSelection(card.dataset.id === selectedId ? null : card.dataset.id);
    }

    function setRefreshing(on) {
      for (const b of allOf(".ghdg-refresh-btn")) {
        b.disabled = on;
        b.classList.toggle("is-spinning", on);
      }
    }

    function showNotice(text) {
      noticeText = text;
      for (const el of allOf(".ghdg-notice")) {
        el.textContent = text + " ";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "ghdg-btn ghdg-retry-btn";
        retry.textContent = "Retry";
        retry.addEventListener("click", () => refresh());
        el.appendChild(retry);
        el.hidden = false;
      }
    }
    function clearNotice() {
      noticeText = null;
      for (const el of allOf(".ghdg-notice")) {
        el.hidden = true;
        el.textContent = "";
      }
    }

    function fetchGraph(fresh) {
      return new Promise((resolve) => {
        if (!extensionAlive()) return resolve({ ok: false, error: "extension context invalidated" });
        chrome.runtime.sendMessage({ type: "GHDG_FETCH_GRAPH", payload: { ...info, fresh } }, (resp) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(resp || { ok: false, error: "no response" });
          }
        });
      });
    }

    // Background refresh (manual button, auto timer, or retry). The current
    // graph stays visible and interactive throughout; it's replaced in one
    // step only once the new one is fetched and laid out. A failure leaves
    // the last good graph untouched and shows a retry affordance instead.
    async function refresh() {
      if (refreshing || !currentGraph) return null;
      refreshing = true;
      setRefreshing(true);
      const resp = await fetchGraph(true);
      refreshing = false;
      if (isStale()) return resp;
      setRefreshing(false);
      if (resp && resp.ok) {
        currentGraph = resp.graph;
        autoDelay = autoRefreshMs; // any success restores the base cadence
        clearNotice();
        renderAll();
      } else {
        showNotice("Couldn’t refresh the dependency graph — showing the last loaded version.");
      }
      return resp;
    }

    // A self-rescheduling timeout rather than a fixed-period interval, so
    // the cadence can stretch after a failure (adaptive backoff) and the
    // next tick never overlaps one that's still running.
    function startAuto() {
      if (autoTimer) return;
      autoDelay = autoRefreshMs;
      autoTimer = setTimeout(autoTick, autoDelay);
    }
    function stopAuto() {
      if (autoTimer) {
        clearTimeout(autoTimer);
        autoTimer = null;
      }
    }
    async function autoTick() {
      autoTimer = null;
      if (!extensionAlive()) return stopAuto();
      // Pause polling while the tab isn't visible — don't poll in the
      // background. onVisibility refreshes immediately on the way back.
      if (!document.hidden) {
        const resp = await refresh();
        if (isStale()) return;
        if (resp && !resp.ok) {
          // A successful refresh resets autoDelay inside refresh(); a
          // failure grows it, backing off hardest on a rate-limit reply.
          const rateLimited = resp.status === 403 || resp.status === 429;
          const factor = rateLimited ? AUTO_BACKOFF_FACTOR_RATE_LIMITED : AUTO_BACKOFF_FACTOR;
          autoDelay = Math.min(AUTO_REFRESH_MS_MAX, Math.max(autoDelay, autoRefreshMs) * factor);
        }
      }
      if (isStale()) return;
      autoTimer = setTimeout(autoTick, autoDelay);
    }
    function onVisibility() {
      // Coming back to a tab that was hidden: pick up anything added while away.
      if (!document.hidden && !isStale()) refresh();
    }

    function openFullscreen() {
      if (fsOverlay || !currentGraph) return;
      const overlay = document.createElement("div");
      overlay.id = "ghdg-fs";
      overlay.className = "ghdg-fs ghdg-scope";
      overlay.dataset.theme = theme;
      overlay.innerHTML =
        '<div class="ghdg-fs-header">' +
        '<div class="ghdg-fs-heading">' +
        '<div class="ghdg-fs-parent" hidden></div>' +
        '<span class="ghdg-header-title ghdg-fs-title">Dependency graph</span>' +
        "</div>" +
        `<span class="ghdg-header-controls">${controlsHtml({ fullscreen: true })}</span>` +
        "</div>" +
        '<div class="ghdg-notice" hidden></div>' +
        '<div class="ghdg-fs-body"></div>';
      document.body.appendChild(overlay);
      fsOverlay = overlay;
      wireControls(overlay);
      syncView();
      overlay.addEventListener("click", onGraphClick);
      overlay.addEventListener("keydown", onGraphKeydown);
      if (noticeText) showNotice(noticeText); // mirror an outstanding refresh error
      renderAll();
      overlay.querySelector(".ghdg-close-btn")?.focus();
    }
    function closeFullscreen() {
      if (!fsOverlay) return;
      fsOverlay.remove();
      fsOverlay = null;
    }

    function wireControls(root) {
      const alignSelect = root.querySelector(".ghdg-align-select");
      const modeSelect = root.querySelector(".ghdg-mode-select");
      alignSelect.value = alignMode;
      modeSelect.value = depMode;
      const transitiveCheck = root.querySelector(".ghdg-transitive-check");
      transitiveCheck.checked = hideTransitive;
      const milestoneCheck = root.querySelector(".ghdg-milestone-check");
      milestoneCheck.checked = milestoneBoxes;
      alignSelect.addEventListener("change", () => {
        alignMode = alignSelect.value;
        chrome.storage.local.set({ ghdgAlignMode: alignMode });
        syncSelects();
        renderAll();
      });
      modeSelect.addEventListener("change", () => {
        depMode = modeSelect.value;
        chrome.storage.local.set({ ghdgDepMode: depMode });
        syncSelects();
        renderAll();
      });
      transitiveCheck.addEventListener("change", () => {
        hideTransitive = transitiveCheck.checked;
        chrome.storage.local.set({ ghdgHideTransitive: hideTransitive });
        syncSelects();
        renderAll();
      });
      milestoneCheck.addEventListener("change", () => {
        milestoneBoxes = milestoneCheck.checked;
        chrome.storage.local.set({ ghdgMilestoneBoxes: milestoneBoxes });
        syncSelects();
        renderAll();
      });
      for (const b of root.querySelectorAll(".ghdg-view-btn")) b.addEventListener("click", () => setView(b.dataset.view));
      root.querySelector(".ghdg-refresh-btn").addEventListener("click", () => refresh());
      root.querySelector(".ghdg-fs-btn")?.addEventListener("click", openFullscreen);
      root.querySelector(".ghdg-close-btn")?.addEventListener("click", closeFullscreen);
    }

    // Escape peels one layer: first the selection, then the full-screen view.
    function onKeydown(e) {
      if (e.key !== "Escape") return;
      // A selection that is kept while Gantt is shown cannot be seen there, so
      // Escape must not spend itself on it.
      if (selectedId != null && currentView() !== "gantt") {
        if (fsOverlay) e.preventDefault();
        setSelection(null);
      } else if (fsOverlay) {
        e.preventDefault();
        closeFullscreen();
      }
    }

    wireControls(container);
    syncView();
    container.addEventListener("click", onGraphClick);
    container.addEventListener("keydown", onGraphKeydown);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("keydown", onKeydown);
    teardown = () => {
      stopAuto();
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("keydown", onKeydown);
      closeFullscreen();
    };

    // Initial load uses the shared cache (it dedupes the SPA-nav burst);
    // every refresh after this bypasses it so it actually sees new data.
    const resp = await fetchGraph(false);
    if (isStale()) return;
    if (!resp || !resp.ok) {
      const status = resp?.status;
      if (status === 401 || status === 403 || !resp?.hasToken) {
        renderStatus(
          embeddedBody,
          "locked",
          "Set a GitHub token in the extension options to load the dependency graph."
        );
      } else {
        renderStatus(embeddedBody, "error", `Could not load the graph: ${resp?.error || "unknown error"}`);
      }
      return;
    }
    currentGraph = resp.graph;
    renderAll();
    startAuto();
  }

  // --- Re-run on GitHub's SPA navigations. Belt-and-suspenders: Turbo
  // events are the primary signal, a URL-polling fallback covers the case
  // where GitHub renames/changes its navigation events again, or where
  // opening/closing the Projects issue-preview panel only changes the
  // query string via history.pushState without firing a Turbo event. ---
  const debouncedInit = debounce(init, 150);
  document.addEventListener("turbo:load", debouncedInit);
  document.addEventListener("turbo:render", debouncedInit);
  document.addEventListener("pjax:end", debouncedInit);

  chrome.storage.onChanged.addListener((changes) => {
    if (extensionAlive() && changes.ghdgEnabled) debouncedInit();
  });

  let lastUrl = location.href;
  const pollId = setInterval(() => {
    if (!extensionAlive()) {
      clearInterval(pollId);
      return;
    }
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      debouncedInit();
    }
  }, 800);

  init();
})();
