// features/resolved-conversations/resolve-all.js — "Resolve all (N)" on the Files changed tab of a
// pull request: one toolbar button, right after "Collapse all resolved" (just before the "N / M
// viewed" counter), that resolves the open review threads loaded in the page, after a
// confirmation, and reports exactly what it did.
//
// The only mechanism: it activates, one thread at a time, the native "Resolve comment" button
// GitHub itself renders in that thread for the signed-in reader, the way a reader would. GitHub's
// own permissions decide who can resolve (a thread without that button is never resolved), the
// writes are the ones that button sends with the reader's session, and the extension itself
// sends no request, sends no message to the worker, reads no credential and stores nothing. The
// pure rules (what a thread is, N, every text, the tally) live in resolve-model.js
// (globalThis.GHRRA_MODEL); the toolbar and thread readers are shared with files.js
// (globalThis.GHRCF_DOM).
//
// Threads in files that are not loaded are never resolved. With NOT_LOADED_VARIANT "count" they
// are read from GitHub's Comments panel (only when it is open and every open card can be matched
// to a file of the page; otherwise the fixed line is shown, a count is never guessed); with
// "fixed" the fixed line says so.
//
// Where it goes: directly before the counter box (the anchor Collapse all resolved uses); files.js
// learns to put Collapse before this wrapper, so the order is [Collapse][Resolve all][counter].
// No anchor: no control, no error, the next scan retries. Nothing is inserted into another container.

(function () {
  const M = globalThis.GHRRA_MODEL;
  const F = globalThis.GHRCF_MODEL;
  const DOM = globalThis.GHRCF_DOM;
  if (!M || !F || !DOM) return;

  const KEY_ENABLED = "ghrcEnabled";
  const SCAN_MS = 150;
  const POLL_PATH_MS = 400;
  const ATTR = "data-ghrra"; // "wrap" | "btn" | "status" | "desc" | "tip" | "panel": everything this script puts on the page
  const SVG_NS = "http://www.w3.org/2000/svg";
  const CHECK = "M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z";
  const SPIN = "M8 0a8 8 0 1 0 8 8h-1.5A6.5 6.5 0 1 1 8 1.5V0Z";

  let enabled = true;
  let scanTimer = null;
  let run = null; // the run in progress: { key, abort, k, n }
  let ui = { key: routeKey(), panel: null, result: null, page: null }; // panel: null | "confirm" | "result"
  let current = null; // the control on the page: { wrap, btn, status, desc, tip, anchor }
  const live = new WeakSet(); // controls this script built: a Turbo snapshot clone has the markup but no listeners
  const watched = new WeakSet();
  let resizer = null;

  function extensionAlive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  // The page the reader is on, for deciding when the panels and a run must end. GitHub rewrites
  // /pull/N/files to /pull/N/changes (and back) on its own, shortly after the page loads: that is the same page, so
  // both spell the same key. A commit range after it, another tab or another pull request is another page.
  function routeKey(pathname) {
    const p = pathname == null ? location.pathname : pathname;
    const m = /^(\/[^/]+\/[^/]+\/pull\/\d+)\/(?:files|changes)(\/.*)?$/.exec(p);
    return m ? m[1] + "/files" + (m[2] || "") : p;
  }

  const squash = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isTextLeaf = (e) => !e.childElementCount || ![...e.children].some((c) => squash(c.textContent));

  // --- reading the page ----------------------------------------------------

  // The thread's own native buttons that matter (Resolve / Unresolve), by visible text (the aria-label of
  // GitHub's button names the comment and its time): not the buttons of a thread nested inside it.
  function nativeButtons(thread) {
    const out = [];
    for (const b of thread.querySelectorAll("button")) {
      if (b.closest("[data-marker-id]") !== thread) continue;
      const name = M.nativeKind(b.textContent);
      if (name) out.push({ name, el: b });
    }
    return out;
  }

  function pathOf(thread) {
    const table = thread.closest('table[aria-label^="Diff for"]');
    if (table) return squash(table.getAttribute("aria-label").replace(/^Diff for:?\s*/, "")) || null;
    const region = thread.closest('[role="region"][id^="diff-"]');
    const h = region && region.querySelector('h1, h2, h3, h4, [role="heading"]');
    return h ? squash(h.textContent) || null : null;
  }

  // The line of the nearest diff row above the thread; null when none is found, never guessed.
  function lineOf(thread) {
    let row = thread.closest("tr");
    for (row = row && row.previousElementSibling; row; row = row.previousElementSibling) {
      const cells = row.querySelectorAll("[data-line-number]");
      if (cells.length) return cells[cells.length - 1].getAttribute("data-line-number");
    }
    return null;
  }

  // Every loaded review thread (toggle or not): { thread, id, descriptor, cls, resolveBtn }.
  function readAll() {
    return DOM.threadNodes().map(({ thread, toggle }) => {
      const d = DOM.describe(thread, toggle);
      const btns = nativeButtons(thread);
      const descriptor = { headerLabels: d.headerLabels, buttons: btns.map((b) => b.name), path: pathOf(thread), line: lineOf(thread) };
      const resolve = btns.find((b) => b.name === M.NATIVE_RESOLVE);
      return { thread, id: thread.getAttribute("data-marker-id"), descriptor, cls: M.classify(descriptor), resolveBtn: resolve ? resolve.el : null };
    });
  }

  // The same thread after a press, even if GitHub re-rendered it.
  function refind(t) {
    if (t.thread.isConnected) return readAll().find((x) => x.thread === t.thread) || null;
    return readAll().find((x) => x.id === t.id) || null;
  }

  // The files of the page: path -> is its diff loaded (a diff table, not a "Load diff" button).
  function filesOfPage() {
    const files = new Map();
    for (const r of document.querySelectorAll('[role="region"][id^="diff-"]')) {
      const table = r.querySelector('table[aria-label^="Diff for"]');
      const h = r.querySelector('h1, h2, h3, h4, [role="heading"]');
      const path = table ? squash(table.getAttribute("aria-label").replace(/^Diff for:?\s*/, "")) : h ? squash(h.textContent) : "";
      if (path) files.set(path, !!table);
    }
    return files;
  }

  // The visible texts of a Comments-panel card before its first comment body (a file path is longer than a label).
  function cardTexts(card) {
    const out = [];
    const bodyStart = card.querySelector(".markdown-body, textarea, form");
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n === bodyStart) break;
      if (!isTextLeaf(n)) continue;
      const t = squash(n.textContent);
      if (t && t.length <= 300) out.push(t);
    }
    return out;
  }

  // The open threads of files that are not loaded, read from GitHub's Comments panel: [{ path, line }], or null
  // when that cannot be told (panel closed, or an open card that matches no file of the page).
  function notLoadedThreads() {
    const panel = [...document.querySelectorAll('[aria-label="Comments"]')].find((e) => e.tagName !== "BUTTON" && !e.closest(DOM.DIFF_REGION));
    if (!panel) return null;
    const files = filesOfPage();
    const ids = new Set(DOM.threadNodes().map((x) => x.thread.getAttribute("data-marker-id")));
    const out = [];
    const seen = new Set();
    for (const card of panel.querySelectorAll("[data-marker-id]")) {
      const outer = card.parentElement && card.parentElement.closest("[data-marker-id]");
      if ((outer && seen.has(outer)) || card.closest(DOM.DIFF_REGION)) continue;
      seen.add(card);
      const d = DOM.describe(card, null);
      if (M.classify({ headerLabels: d.headerLabels, buttons: nativeButtons(card).map((b) => b.name) }).resolved) continue;
      if (ids.has(card.getAttribute("data-marker-id"))) continue; // already covered by its loaded diff
      const texts = cardTexts(card);
      const path = texts.find((t) => files.has(t));
      if (!path) return null; // an open card that matches no file: a count would be a guess
      if (files.get(path)) continue; // its file is loaded: the diff holds the thread
      const lineText = texts.map((t) => /\bline\s+(\d+)\b/i.exec(t)).find(Boolean);
      out.push({ path, line: lineText ? lineText[1] : null });
    }
    return out;
  }

  function compute() {
    const loaded = readAll();
    const notLoaded = M.NOT_LOADED_VARIANT === "count" ? notLoadedThreads() : null;
    return { loaded, notLoaded, s: M.summarize(loaded.map((t) => t.descriptor), notLoaded) };
  }

  const locOf = (t) => ({ path: t.descriptor.path, line: t.descriptor.line });

  // --- the control ---------------------------------------------------------

  function svg(path, cls) {
    const icon = document.createElementNS(SVG_NS, "svg");
    icon.setAttribute("class", cls);
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("width", "16");
    icon.setAttribute("height", "16");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    icon.setAttribute("fill", "currentColor");
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", path);
    icon.appendChild(p);
    return icon;
  }

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    e.append(...kids);
    return e;
  }

  function newControl() {
    const wrap = el("span", { [ATTR]: "wrap", class: "ghrra-wrap" });
    const status = el("span", { [ATTR]: "status", class: "ghrra-hidden", role: "status", "aria-live": "polite", "aria-atomic": "true" });
    const desc = el("span", { [ATTR]: "desc", class: "ghrra-hidden", id: "ghrra-desc" });
    const btn = el("button", { [ATTR]: "btn", type: "button", class: "ghrra-btn" });
    btn.append(svg(CHECK, "ghrra-icon"), svg(SPIN, "ghrra-spin"), el("span", { class: "ghrra-label" }));
    btn.addEventListener("click", onClick);
    // The tooltip: a real element in the top layer (like the panels), so it can be kept inside the viewport.
    const tip = el("span", { [ATTR]: "tip", class: "ghrra-tip", popover: "manual", "aria-hidden": "true" });
    btn.addEventListener("pointerenter", () => syncTip(current, { hover: true }));
    btn.addEventListener("pointerleave", () => syncTip(current, { hover: false }));
    btn.addEventListener("focus", () => syncTip(current, { focus: btn.matches(":focus-visible") }));
    btn.addEventListener("blur", () => syncTip(current, { focus: false }));
    wrap.append(status, desc, btn, tip);
    live.add(wrap);
    return { wrap, btn, status, desc };
  }

  // The control sitting right before the anchor. While one of ours is on the page it is the same node for good: when
  // GitHub re-renders the counter or the toolbar around it, it is moved back before the anchor, never replaced (a
  // pointer that went down on the old node would otherwise come up on a new one and the click would be lost).
  // A new control is built only when there is none.
  function ensure(a) {
    const isOurs = (n) => !!(n && n.getAttribute && n.getAttribute(ATTR) === "wrap" && live.has(n));
    let wrap = a.before.previousElementSibling;
    if (!isOurs(wrap)) {
      const old = current && current.wrap.isConnected && isOurs(current.wrap) ? current.wrap : controls().find(isOurs);
      if (old) {
        a.parent.insertBefore(old, a.before);
        wrap = old;
      } else {
        const c = newControl();
        a.parent.insertBefore(c.wrap, a.before);
        wrap = c.wrap;
      }
    }
    const part = (name) => wrap.querySelector(`:scope > [${ATTR}="${name}"]`);
    return { wrap, btn: part("btn"), status: part("status"), desc: part("desc"), tip: part("tip"), anchor: a };
  }

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text; // an identical write is still a mutation
  }

  function setAttr(node, name, value) {
    if (value == null) {
      if (node.hasAttribute(name)) node.removeAttribute(name);
    } else if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  }

  function watch(node) {
    if (typeof ResizeObserver !== "function" || !node || watched.has(node)) return;
    watched.add(node);
    if (!resizer) {
      resizer = new ResizeObserver(() => {
        place();
        queue();
      });
    }
    resizer.observe(node);
  }

  function render(c, s) {
    const toolbar = DOM.toolbarOf(c.anchor);
    const compact = F.compact(toolbar.getBoundingClientRect().width);
    const label = run ? M.progressLabel(run.k, run.n) : s.label;
    setText(c.btn.querySelector(".ghrra-label"), label);
    const disabled = !!run || s.disabled;
    setAttr(c.btn, "aria-disabled", disabled ? "true" : null);
    const reason = run ? null : s.reason;
    setText(c.desc, reason || "");
    setAttr(c.btn, "aria-describedby", reason ? c.desc.id : null);
    setAttr(c.btn, "data-running", run ? "true" : null);
    setAttr(c.btn, "data-compact", compact ? "true" : null);
    // During a run the held width applies to the labelled form only (the icon-only form is always a 28px square); a
    // run that started in one form and meets the other measures its hold then.
    if (run) {
      if (!compact && !run.hold) holdWidth(c, run.n);
      const want = compact || !run.hold ? "" : `${run.hold}px`;
      if (c.btn.style.width !== want) c.btn.style.width = want;
    }
    // The tooltip: the reason when disabled, the label alone in the icon-only form.
    const tip = reason ? (compact ? `${label}. ${reason}` : reason) : compact ? label : null;
    setAttr(c.btn, "data-tip", tip);
    setText(c.tip, tip || "");
    syncTip(c);
    watch(c.btn);
    watch(toolbar);
    watch(c.anchor.parent);
  }

  // The tooltip shows on hover and on keyboard focus (never while a panel is open), is a popover of its own and is
  // kept 8px inside the viewport: right edge on the button's right edge, shifted left when it would not fit.
  // `hint` carries the state an event just reported ({ hover } or { focus }); the other is read from the page.
  function syncTip(c, hint) {
    if (!c || !c.btn.isConnected || !c.tip) return;
    const hover = hint && "hover" in hint ? hint.hover : c.btn.matches(":hover");
    const focus = hint && "focus" in hint ? hint.focus : c.btn.matches(":focus-visible");
    const want = !!c.btn.getAttribute("data-tip") && !ui.panel && (hover || focus);
    if (!want) {
      try {
        if (c.tip.matches(":popover-open")) c.tip.hidePopover();
      } catch {
        /* not a popover */
      }
      setAttr(c.tip, "data-open", null);
      return;
    }
    try {
      if (!c.tip.matches(":popover-open")) c.tip.showPopover();
    } catch {
      setAttr(c.tip, "data-open", "true"); // no popover support: fixed in the page
    }
    placeTip(c);
  }

  const isOpen = (n) => {
    try {
      return n.matches(":popover-open") || n.hasAttribute("data-open");
    } catch {
      return n.hasAttribute("data-open"); // no popover support
    }
  };

  function placeTip(c) {
    if (!isOpen(c.tip)) return;
    const r = c.btn.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const w = c.tip.offsetWidth;
    const left = Math.max(8, Math.min(r.right - w, vw - 8 - w));
    c.tip.style.left = `${left}px`;
    c.tip.style.top = `${r.bottom + 6}px`;
  }

  const controls = () => [...document.querySelectorAll(`[${ATTR}="wrap"]`)];

  function resetUi() {
    ui = { key: routeKey(), panel: null, result: null, page: null };
  }

  // The content of the page the panels and a run belong to: replaced when the page is rendered anew (a Turbo render,
  // a soft reload), left in place when GitHub only re-renders the toolbar around our control.
  const pageRoot = () => document.querySelector("main") || document.body;

  function scan() {
    if (!extensionAlive()) return;
    if (ui.key !== routeKey()) {
      if (run) run.abort = true;
      resetUi();
    }
    if (!enabled || !F.isRoute(location.pathname)) {
      if (run) run.abort = true;
      resetUi();
      current = null;
      controls().forEach((n) => n.remove());
      return;
    }
    const places = DOM.anchors();
    if (!places.length) {
      current = null;
      controls().forEach((n) => n.remove());
      return;
    }
    const c = ensure(places[0]);
    for (const n of controls()) if (n !== c.wrap) n.remove();
    current = c;
    const view = compute();
    render(c, view.s);
    syncPanel(c, view);
  }

  function queue() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, SCAN_MS);
  }

  // --- the panels ----------------------------------------------------------

  const panelOf = (c) => c.wrap.querySelector(`:scope > [${ATTR}="panel"]`);

  function button(role, text, cls) {
    const b = el("button", { type: "button", class: cls, "data-role": role });
    b.textContent = text;
    return b;
  }

  function fillList(ul, lines) {
    const sig = lines.join("\n");
    if (ul.dataset.sig === sig) return;
    ul.dataset.sig = sig;
    ul.replaceChildren(...lines.map((l) => el("li", {}, l)));
  }

  function newPanel(kind) {
    const p = el("div", { [ATTR]: "panel", class: "ghrra-panel", popover: "manual", role: "dialog", "data-kind": kind });
    if (kind === "confirm") {
      const title = el("h2", { class: "ghrra-title", id: "ghrra-title" });
      const text = el("p", { class: "ghrra-text", id: "ghrra-text" });
      const head = el("p", { class: "ghrra-text", "data-part": "header" });
      const list = el("ul", { class: "ghrra-list", "data-part": "lines" });
      const fixed = el("p", { class: "ghrra-text ghrra-fixed", "data-part": "fixed" });
      const actions = el("div", { class: "ghrra-actions" }, button("cancel", "Cancel", "ghrra-pbtn"), button("confirm", "", "ghrra-pbtn ghrra-primary"));
      p.append(title, text, head, list, fixed, actions);
      p.setAttribute("aria-labelledby", "ghrra-title");
      p.setAttribute("aria-describedby", "ghrra-text");
    } else {
      const head = el("div", { class: "ghrra-head" }, el("h2", { class: "ghrra-title", id: "ghrra-title", "data-part": "summary" }), button("close", "Close", "ghrra-pbtn"));
      const fixed = el("p", { class: "ghrra-text ghrra-fixed", "data-part": "fixed" });
      const list = el("ul", { class: "ghrra-list", "data-part": "lines" });
      p.append(head, fixed, list);
      p.setAttribute("aria-labelledby", "ghrra-title");
    }
    p.addEventListener("click", onPanelClick);
    p.addEventListener("keydown", onPanelKey);
    return p;
  }

  function part(p, name) {
    return p.querySelector(`[data-part="${name}"]`);
  }

  function fillOptional(node, text) {
    node.hidden = !text;
    setText(node, text || "");
  }

  function fillPanel(p, view) {
    if (ui.panel === "confirm") {
      const v = M.confirmView(view.s);
      setText(p.querySelector(".ghrra-title"), v.title);
      setText(p.querySelector("#ghrra-text"), v.body);
      fillOptional(part(p, "header"), v.header);
      const ul = part(p, "lines");
      ul.hidden = !v.lines.length;
      fillList(ul, v.lines);
      fillOptional(part(p, "fixed"), v.fixedLine);
      setText(p.querySelector('[data-role="confirm"]'), v.primary);
    } else {
      const r = ui.result;
      setText(part(p, "summary"), r.summary);
      fillOptional(part(p, "fixed"), r.fixedLine);
      const ul = part(p, "lines");
      ul.hidden = !r.lines.length;
      fillList(ul, r.lines);
    }
  }

  function showPanel(p) {
    try {
      if (!p.matches(":popover-open")) p.showPopover();
    } catch {
      p.setAttribute("data-open", "true"); // no popover support: the same panel, fixed in the page
    }
  }

  function hidePanel(p) {
    try {
      if (p.matches(":popover-open")) p.hidePopover();
    } catch {
      /* not a popover */
    }
    p.remove();
  }

  // Opens, updates or closes the panel the state asks for.
  function syncPanel(c, view) {
    let p = panelOf(c);
    if (ui.panel === "confirm" && (run || view.s.n === 0)) {
      // Everything was resolved elsewhere while the confirmation was open: it offers nothing any more.
      ui.panel = null;
      if (!run) setText(c.status, view.s.reason || "");
    }
    if (ui.panel === "result" && !ui.result) ui.panel = null;
    const dropPanel = () => {
      const focused = p.contains(document.activeElement);
      hidePanel(p);
      if (focused) c.btn.focus(); // never leave the keyboard user on the page's body
    };
    if (!ui.panel) {
      if (p) dropPanel();
      syncTip(c); // the panel is gone: a pointer or a focus still on the button shows the tooltip again
      return;
    }
    if (p && p.getAttribute("data-kind") !== ui.panel) {
      dropPanel();
      p = null;
    }
    // A panel the page closed under us (moving the control back before its anchor removes it from the page for a
    // moment, which hides a popover) is shown again as a fresh one, focus on Cancel included.
    const fresh = !p || !isOpen(p);
    if (!p) {
      p = newPanel(ui.panel);
      c.wrap.append(p);
    }
    fillPanel(p, view);
    if (fresh) showPanel(p);
    place();
    if (fresh && ui.panel === "confirm") p.querySelector('[data-role="cancel"]').focus();
    syncTip(c); // a panel open hides the tooltip
  }

  // Left edge on the button's left edge, 4px under it; shifted left to end 8px inside the viewport.
  function place() {
    if (!current || !current.btn.isConnected) return;
    placeTip(current);
    const p = panelOf(current);
    if (!p) return;
    const r = current.btn.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const w = p.offsetWidth;
    const left = r.left + w > vw - 8 ? Math.max(8, vw - 8 - w) : r.left;
    p.style.left = `${left}px`;
    p.style.top = `${r.bottom + 4}px`;
  }

  function closePanel(refocus) {
    ui.panel = null;
    if (current) syncPanel(current, compute());
    if (refocus && current) current.btn.focus();
  }

  // --- acting ---------------------------------------------------------------

  function onClick() {
    if (Date.now() - fallbackAt < 600) return; // a touch tap already acted on at its pointer-up sends its click too
    activate();
  }

  // The activation of the live control, by its own click or by the pointer fallback below.
  function activate() {
    if (run || !current) return;
    const btn = current.btn;
    if (ui.panel === "confirm") return closePanel(true);
    // The page may have changed since the last scan (threads that arrived a moment ago leave the button marked
    // disabled until the next scan): the recount decides, never the button's last rendering. A click on a button
    // that is really disabled recounts to zero and only announces its reason.
    const view = compute();
    if (view.s.n === 0) {
      ui.panel = null;
      render(current, view.s);
      syncPanel(current, view);
      setText(current.status, view.s.reason || "");
      btn.focus();
      return;
    }
    ui.result = null;
    ui.panel = "confirm";
    ui.page = pageRoot();
    render(current, view.s);
    syncPanel(current, view);
  }

  function onPanelClick(e) {
    const b = e.target.closest ? e.target.closest("button[data-role]") : null;
    if (!b) return;
    const role = b.getAttribute("data-role");
    if (role === "cancel") closePanel(true);
    else if (role === "close") {
      ui.result = null;
      closePanel(true);
    } else if (role === "confirm") startRun();
  }

  function onPanelKey(e) {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    if (ui.panel === "result") ui.result = null;
    closePanel(true);
  }

  // A click outside the confirmation closes it with no change.
  function onDocClick(e) {
    if (Date.now() - fallbackAt < 600) return; // the click that follows a press we already acted on
    if (ui.panel !== "confirm" || !current) return;
    const t = e.target;
    if (t && t.closest && t.closest(`[${ATTR}="panel"], [${ATTR}="btn"]`)) return;
    closePanel(false);
    const a = document.activeElement;
    if (!a || a === document.body) current.btn.focus();
  }

  // A press that went down on one node of the control and came up on another (GitHub rebuilt the toolbar between
  // the two) produces no click on any button: the browser has no common target, or drops the click when the node
  // it went down on is gone. The pointer's own up event still lands on the live control, so it counts as the
  // click. A press that stayed on one node is left to that node's own click.
  const btnOf = (t) => (t && t.closest ? t.closest(`[${ATTR}="btn"]`) : null);
  let downOn = null;
  let fallbackAt = 0;

  function onPointerDown(e) {
    downOn = e.button === 0 ? btnOf(e.target) : null;
  }

  function onPointerUp(e) {
    const d = downOn;
    downOn = null;
    if (!d || e.button !== 0) return;
    if (current && current.btn === d && d.isConnected && btnOf(e.target) === d) return; // one node all along: its own click
    // The rebuilt control exists only after a scan, which would run a moment too late for a quick press: scan now,
    // then ask what is under the pointer.
    scan();
    if (!current || !current.btn.isConnected) return;
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    if (btnOf(hit) !== current.btn) return;
    fallbackAt = Date.now();
    activate();
  }

  function onDocKey(e) {
    if (e.key !== "Escape" || ui.panel !== "confirm" || !current) return;
    const p = panelOf(current);
    if (!p || !p.contains(document.activeElement)) closePanel(true); // focus inside is the panel's own handler
  }

  const aborted = () => !run || run.abort || !extensionAlive() || !enabled || routeKey() !== run.key;

  const alerts = () => new Set([...document.querySelectorAll('[role="alert"]')].filter((a) => !a.closest(`[${ATTR}]`)));

  // The text of a new alert GitHub showed after the press: in the thread first, then in the page.
  function newAlert(seen, t) {
    const now = [...alerts()].filter((a) => !seen.has(a) && squash(a.textContent));
    const inThread = now.find((a) => t.thread.contains(a));
    const a = inThread || now[0];
    return a ? M.trimMessage(a.textContent) : null;
  }

  // One target: press its native button and wait for the thread to show as resolved.
  async function resolveOne(t) {
    const cur = refind(t);
    if (!cur) return { status: "failed", reason: "native button not found" };
    if (cur.cls.resolved) return { status: "skipped" };
    if (!cur.resolveBtn) return { status: "failed", reason: "native button not found" };
    const seen = alerts();
    cur.resolveBtn.click();
    const end = Date.now() + M.TIMEOUT_MS;
    for (;;) {
      await sleep(M.POLL_MS);
      if (aborted()) return { status: "aborted" };
      const now = refind(t);
      if (now && now.cls.resolved) return { status: "resolved" };
      const message = newAlert(seen, t);
      if (message) return { status: "failed", reason: message };
      if (Date.now() >= end) {
        // A slow answer is not a failure before the wait is over (GitHub may relabel or hide the button meanwhile);
        // at the end, a thread that lost its native button says so, any other still shows as open.
        const hasButton = !!now && now.descriptor.buttons.length > 0;
        return { status: "failed", reason: hasButton ? "still open after the click" : "native button not found" };
      }
    }
  }

  // Keeps the button's width from the start of the run to its end: the wider of the idle label and the
  // widest progress label, so the controls next to it do not move while the count grows.
  function holdWidth(c, n) {
    if (c.btn.hasAttribute("data-compact")) return;
    const label = c.btn.querySelector(".ghrra-label");
    const idle = c.btn.getBoundingClientRect().width;
    const keep = label.textContent;
    c.btn.setAttribute("data-running", "true");
    label.textContent = M.progressLabel(n, n);
    c.btn.style.width = "";
    const wide = c.btn.getBoundingClientRect().width;
    label.textContent = keep;
    run.hold = Math.ceil(Math.max(idle, wide));
    c.btn.style.width = `${run.hold}px`;
  }

  function progress(c) {
    setText(c.btn.querySelector(".ghrra-label"), M.progressLabel(run.k, run.n));
    setText(c.status, M.progressStatus(run.k, run.n));
  }

  async function startRun() {
    if (run || !current) return;
    const c = current;
    const view = compute();
    if (view.s.n === 0) {
      ui.panel = null;
      render(c, view.s);
      syncPanel(c, view);
      setText(c.status, view.s.reason || "");
      c.btn.focus();
      return;
    }
    const targets = view.loaded.filter((t) => t.cls.resolvable).map((t) => ({ thread: t.thread, id: t.id, loc: locOf(t) }));
    const snap = {
      cannotLocs: view.loaded.filter((t) => t.cls.open && !t.cls.resolvable).map(locOf),
      notLoaded: view.notLoaded,
    };
    ui.panel = null;
    ui.result = null;
    ui.page = pageRoot();
    syncPanel(c, view);
    run = { key: routeKey(), abort: false, k: 0, n: targets.length };
    holdWidth(c, run.n);
    run.k = 1;
    render(c, view.s);
    progress(c);
    c.btn.focus();
    const outcomes = [];
    let streak = 0;
    for (let i = 0; i < targets.length; i++) {
      if (aborted()) break;
      run.k = i + 1;
      progress(c);
      const o = await resolveOne(targets[i]);
      if (o.status === "aborted") break;
      outcomes.push({ ...o, loc: targets[i].loc });
      if (o.status === "failed") streak++;
      else if (o.status === "resolved") streak = 0;
      if (streak >= M.MAX_FAILS) {
        for (let j = i + 1; j < targets.length; j++) outcomes.push({ status: "notAttempted", loc: targets[j].loc });
        break;
      }
    }
    const stopped = aborted();
    run = null;
    c.btn.style.width = "";
    if (stopped) {
      // Navigation, the switch or the page ended the run: no result is carried to another page.
      resetUi();
      scan();
      return;
    }
    const result = M.resultView({ outcomes, cannotLocs: snap.cannotLocs, notLoaded: snap.notLoaded });
    ui.result = result;
    scan(); // the final label first ("Resolve all (N)" recounted, or disabled with its reason)
    if (current) setText(current.status, result.summary);
    requestAnimationFrame(() => {
      if (run || !ui.result || !current) return;
      ui.panel = "result";
      syncPanel(current, compute());
    });
  }

  // --- start ----------------------------------------------------------------

  const ours = (n) => {
    const e = n.nodeType === 1 ? n : n.parentElement;
    return !!(e && e.closest(`[${ATTR}], [data-ghrcf]`));
  };

  function start() {
    try {
      chrome.storage.local.get({ [KEY_ENABLED]: true }, (o) => {
        enabled = o[KEY_ENABLED] !== false;
        scan();
      });
      chrome.storage.onChanged.addListener((changes) => {
        if (changes[KEY_ENABLED]) {
          enabled = changes[KEY_ENABLED].newValue !== false;
          scan();
        }
      });
    } catch {
      return;
    }
    // A Turbo snapshot restore brings back a clone of the control with no listeners: replace it at once.
    // A Turbo render or restore, or a soft reload, that replaced the page's content (our control is gone or is a clone)
    // stops the run, closes the panels and rebuilds the control. One that left our control in place changes nothing
    // here: GitHub fires these events while it loads, and a panel the reader just opened must stay open.
    // A control GitHub removed together with its toolbar, with no copy of it left on the page, changes nothing here
    // either: the open panel is shown again by the next scan, next to the control that replaces it.
    const onNavigate = () => {
      const clone = controls().some((n) => !live.has(n));
      const replaced = !!ui.page && !ui.page.isConnected;
      if (clone || replaced || ui.key !== routeKey()) {
        if (run) run.abort = true;
        resetUi();
      }
      scan();
    };
    for (const ev of ["turbo:render", "turbo:load", "pjax:end"]) document.addEventListener(ev, onNavigate);
    window.addEventListener("popstate", queue);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("click", onDocClick, true);
    document.addEventListener("keydown", onDocKey, true);
    window.addEventListener("scroll", place, { capture: true, passive: true });
    window.addEventListener("resize", () => {
      place();
      queue();
    });
    new MutationObserver((records) => {
      if (records.some((r) => !ours(r.target))) queue();
    }).observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-expanded", "aria-label", "aria-labelledby", "class", "hidden"],
    });
    // A route change that swaps no DOM (history.pushState alone) fires no mutation: watch the path too.
    let lastKey = routeKey();
    setInterval(() => {
      if (routeKey() !== lastKey) {
        lastKey = routeKey();
        if (run) run.abort = true;
        queue();
      }
    }, POLL_PATH_MS);
  }

  start();
})();
