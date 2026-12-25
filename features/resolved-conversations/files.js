// features/resolved-conversations/files.js — Resolved conversations on the
// Files changed tab of a pull request: one toolbar button, just before the
// "N / M viewed" counter, that collapses every open resolved review thread of
// the page in one click and expands them again.
//
// Like the Conversation-tab bar (content.js), it only presses each thread's
// own toggle button, as a reader would: it resolves nothing, sends no request,
// reads no token and stores nothing (GitHub keeps the state of a thread the
// reader opened or closed). The pure rules (what a thread descriptor means,
// the label, the status texts, the icon-only width) live in files-model.js
// (globalThis.GHRCF_MODEL).
//
// Where it goes: the counter box, found structurally from the toolbar's own
// screen-reader text "N of M files viewed" (climb to the outermost ancestor
// that holds no button and no "Submit review" / "Review" text), and the control
// becomes its previous sibling. Without a counter: before "Submit review" /
// "Review". Neither: no control, no error, the next scan retries. There is no
// floating button and nothing is ever inserted into another container.

(function () {
  const M = globalThis.GHRCF_MODEL;
  if (!M) return;

  const KEY_ENABLED = "ghrcEnabled";
  const SCAN_MS = 150;
  const POLL_PATH_MS = 400;
  const POLL_MS = 40;
  const ATTR = "data-ghrcf"; // "btn" | "status": everything this script puts on the page
  const DIFF_REGION = '[role="region"][id^="diff-"], table[aria-label^="Diff for"]';
  const OVERLAY = '[role="dialog"], dialog, [role="menu"], [role="listbox"]';
  const FOLD = "M10.896 2H8.75V.75a.75.75 0 0 0-1.5 0V2H5.104a.25.25 0 0 0-.177.427l2.896 2.896a.25.25 0 0 0 .354 0l2.896-2.896A.25.25 0 0 0 10.896 2ZM8.75 15.25a.75.75 0 0 1-1.5 0V14H5.104a.25.25 0 0 1-.177-.427l2.896-2.896a.25.25 0 0 1 .354 0l2.896 2.896a.25.25 0 0 1-.177.427H8.75v1.25Zm-6.5-6.5a.75.75 0 0 0 0-1.5h-1.5a.75.75 0 0 0 0 1.5h1.5ZM6 8a.75.75 0 0 1-.75.75h-.5a.75.75 0 0 1 0-1.5h.5A.75.75 0 0 1 6 8Zm2.25.75a.75.75 0 0 0 0-1.5h-.5a.75.75 0 0 0 0 1.5h.5ZM12 8a.75.75 0 0 1-.75.75h-.5a.75.75 0 0 1 0-1.5h.5A.75.75 0 0 1 12 8Zm2.25.75a.75.75 0 0 0 0-1.5h-1.5a.75.75 0 0 0 0 1.5h1.5Z";
  const UNFOLD = "m8.177.677 2.896 2.896a.25.25 0 0 1-.177.427H8.75v1.25a.75.75 0 0 1-1.5 0V4H5.104a.25.25 0 0 1-.177-.427L7.823.677a.25.25 0 0 1 .354 0ZM7.25 10.75a.75.75 0 0 1 1.5 0V12h2.146a.25.25 0 0 1 .177.427l-2.896 2.896a.25.25 0 0 1-.354 0l-2.896-2.896A.25.25 0 0 1 5.104 12H7.25v-1.25Zm-5-2a.75.75 0 0 0 0-1.5h-.5a.75.75 0 0 0 0 1.5h.5ZM6 8a.75.75 0 0 1-.75.75h-.5a.75.75 0 0 1 0-1.5h.5A.75.75 0 0 1 6 8Zm2.25.75a.75.75 0 0 0 0-1.5h-.5a.75.75 0 0 0 0 1.5h.5ZM12 8a.75.75 0 0 1-.75.75h-.5a.75.75 0 0 1 0-1.5h.5A.75.75 0 0 1 12 8Zm2.25.75a.75.75 0 0 0 0-1.5h-.5a.75.75 0 0 0 0 1.5h.5Z";

  let enabled = true;
  let scanTimer = null;
  let busy = false; // a press is being settled
  const live = new WeakSet(); // controls this script built: a Turbo snapshot clone has the markup but no listeners
  const resized = new WeakSet(); // toolbars the ResizeObserver already watches
  let resizer = null;

  function extensionAlive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  const squash = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // --- reading the threads ------------------------------------------------

  // A thread has text of its own when one of its element children says something: an icon
  // (svg) next to the word does not make "Resolved" a container.
  const isTextLeaf = (e) => !e.childElementCount || ![...e.children].some((c) => squash(c.textContent));

  // The toggle's accessible name through aria-labelledby: the text of the element(s) it points at (GitHub's
  // hidden "Expand comment" / "Collapse comment" span), looked up in the thread first, then in the page.
  function nameOf(thread, toggle) {
    const ids = (toggle.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
    if (!ids.length) return null;
    const parts = ids.map((id) => {
      const el = thread.querySelector("[id=\"" + CSS.escape(id) + "\"]") || document.getElementById(id);
      return el ? squash(el.textContent) : "";
    });
    return squash(parts.join(" ")) || null;
  }

  // The descriptor of files-model.js, from one thread element: the visible text of the header (the
  // part before the first comment body, so a comment that says "Resolved" never counts), the
  // text of the first body, and the toggle's own state attributes.
  function describe(thread, toggle) {
    const bodyStart = thread.querySelector(".markdown-body, textarea, form");
    const headerLabels = [];
    const walker = document.createTreeWalker(thread, NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n === bodyStart) break;
      if (!isTextLeaf(n)) continue;
      const t = squash(n.textContent);
      if (t && t.length <= 60) headerLabels.push(t);
    }
    const body = thread.querySelector(".markdown-body");
    return {
      headerLabels,
      bodyText: body ? squash(body.textContent).slice(0, 500) : "",
      toggle: toggle ? { expanded: toggle.getAttribute("aria-expanded"), label: toggle.getAttribute("aria-label"), labelledBy: nameOf(thread, toggle) } : null,
    };
  }

  // The outermost review threads of the diffs of the page: [data-marker-id] elements inside a diff
  // region (the Comments panel's cards are outside any), with GitHub's own first-collapse button
  // when they have one. Collapse all resolved needs the button (it presses it); Resolve all
  // (resolve-all.js) does not, so it reads them through here.
  function threadNodes() {
    const out = [];
    const seen = new Set();
    for (const thread of document.querySelectorAll("[data-marker-id]")) {
      const outer = thread.parentElement && thread.parentElement.closest("[data-marker-id]");
      if (outer && seen.has(outer)) continue;
      if (!thread.closest(DIFF_REGION)) continue;
      seen.add(thread);
      out.push({ thread, toggle: thread.querySelector("button[data-is-first-collapse-button]") });
    }
    return out;
  }

  // The threads Collapse all resolved acts on: those with a toggle.
  function threads() {
    const out = [];
    for (const { thread, toggle } of threadNodes()) {
      if (!toggle) continue;
      const descriptor = describe(thread, toggle);
      out.push({ thread, toggle, descriptor, cls: M.classify(descriptor) });
    }
    return out;
  }

  // The same thread after a press, even if GitHub re-rendered it.
  function fresh(p) {
    if (p.thread.isConnected && p.toggle.isConnected) {
      const descriptor = describe(p.thread, p.toggle);
      return { ...p, descriptor, cls: M.classify(descriptor) };
    }
    const id = p.thread.getAttribute("data-marker-id");
    for (const q of threads()) if (q.thread.getAttribute("data-marker-id") === id) return q;
    return null;
  }

  // --- finding the toolbar ------------------------------------------------

  const isReviewText = (t) => t === "Submit review" || t === "Review";

  // Does this ancestor hold a button, or something whose visible text is "Submit review" / "Review"?
  function holdsControls(el) {
    if (el.querySelector('button, [role="button"]')) return true;
    for (const e of el.querySelectorAll("*")) if (!e.childElementCount && isReviewText(squash(e.textContent))) return true;
    return false;
  }

  // The outermost ancestor of the counter text that holds no button and no review text: the
  // counter box. It stops at the first ancestor that does, so it never leaves the toolbar.
  function counterBox(span) {
    let box = span;
    for (let i = 0; i < 8; i++) {
      const up = box.parentElement;
      if (!up || up === document.body || up === document.documentElement || holdsControls(up)) break;
      box = up;
    }
    return box === span ? null : box;
  }

  const outsideToolbar = (el) => !!el.closest(`${DIFF_REGION}, [data-marker-id]`);

  // Where the controls go, as the page has them: { before, parent }. The counter box first; else the review button.
  function anchorBoxes() {
    const out = [];
    for (const span of document.querySelectorAll('.sr-only, [class*="sr-only"]')) {
      if (span.textContent.length > 60 || !M.isCounterText(span.textContent) || outsideToolbar(span)) continue;
      const box = counterBox(span);
      if (box && box.parentElement && !out.some((a) => a.before === box)) out.push({ before: box, parent: box.parentElement });
    }
    if (out.length) return out;
    for (const b of document.querySelectorAll("button")) {
      if (b.textContent.length > 20 || !isReviewText(squash(b.textContent)) || b.closest(OVERLAY) || outsideToolbar(b) || !b.parentElement) continue;
      out.push({ before: b, parent: b.parentElement });
      break;
    }
    return out;
  }

  // Where Collapse goes: the anchor, or the Resolve all wrapper (resolve-all.js) when it sits right before it,
  // so the order is always [Collapse][Resolve all][counter].
  function anchors() {
    return anchorBoxes().map((a) => {
      const prev = a.before.previousElementSibling;
      return prev && prev.getAttribute("data-ghrra") === "wrap" ? { before: prev, parent: a.parent } : a;
    });
  }

  // Width of the toolbar itself (never the window): decides label or icon only.
  function toolbarOf(a) {
    return a.parent.closest('[class*="toolbar"]') || a.parent.closest('[class*="stickyHeader"]') || a.parent;
  }

  // --- the control --------------------------------------------------------

  const SVG_NS = "http://www.w3.org/2000/svg";

  function newControl() {
    const status = document.createElement("span");
    status.setAttribute(ATTR, "status");
    status.className = "ghrcf-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.setAttribute("aria-atomic", "true");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute(ATTR, "btn");
    btn.className = "ghrcf-btn";
    const icon = document.createElementNS(SVG_NS, "svg");
    icon.setAttribute("class", "ghrcf-icon");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("width", "16");
    icon.setAttribute("height", "16");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    icon.setAttribute("fill", "currentColor");
    icon.appendChild(document.createElementNS(SVG_NS, "path"));
    const label = document.createElement("span");
    label.className = "ghrcf-label";
    btn.append(icon, label);
    btn.addEventListener("click", onClick);
    live.add(btn);
    live.add(status);
    return { btn, status };
  }

  // The control sitting right before the anchor, region -> button -> anchor, or a new one.
  function ensure(a) {
    let btn = a.before.previousElementSibling;
    if (!(btn && btn.getAttribute(ATTR) === "btn" && live.has(btn))) {
      const c = newControl();
      a.parent.insertBefore(c.status, a.before);
      a.parent.insertBefore(c.btn, a.before);
      return c;
    }
    let status = btn.previousElementSibling;
    if (!(status && status.getAttribute(ATTR) === "status" && live.has(status))) {
      status = newControl().status;
      a.parent.insertBefore(status, btn);
    }
    return { btn, status };
  }

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text; // an identical write is still a mutation
  }

  function setAttr(node, name, value) {
    if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  }

  function watchWidth(el) {
    if (typeof ResizeObserver !== "function" || resized.has(el)) return;
    resized.add(el);
    if (!resizer) resizer = new ResizeObserver(queue);
    resizer.observe(el);
  }

  function render(c, a, label) {
    setText(c.btn.querySelector(".ghrcf-label"), label);
    setAttr(c.btn.querySelector("path"), "d", label === M.COLLAPSE ? FOLD : UNFOLD);
    const toolbar = toolbarOf(a);
    watchWidth(toolbar);
    if (M.compact(toolbar.getBoundingClientRect().width)) {
      setAttr(c.btn, "data-compact", "true");
      setAttr(c.btn, "data-tip", label);
    } else {
      if (c.btn.hasAttribute("data-compact")) c.btn.removeAttribute("data-compact");
      if (c.btn.hasAttribute("data-tip")) c.btn.removeAttribute("data-tip");
    }
  }

  const controls = () => [...document.querySelectorAll(`[${ATTR}]`)];

  function scan() {
    if (!extensionAlive()) return;
    if (!enabled || !M.isRoute(location.pathname)) return controls().forEach((n) => n.remove());
    const label = M.summarize(threads().map((p) => p.descriptor)).label;
    const places = label ? anchors() : [];
    const keep = new Set();
    for (const a of places) {
      const c = ensure(a);
      keep.add(c.btn);
      keep.add(c.status);
      render(c, a, label);
    }
    for (const n of controls()) if (!keep.has(n)) n.remove();
  }

  function queue() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, SCAN_MS);
  }

  // --- acting ---------------------------------------------------------------

  // The diff row at the top edge of the visible part of the page, with where it is: after a
  // Collapse the page is scrolled back so the line the reader was looking at has not moved.
  function lineAnchor(btn) {
    const tb = btn.closest('[class*="toolbar"], [class*="stickyHeader"]') || btn.parentElement;
    const box = tb.getBoundingClientRect();
    const x = Math.min(Math.max(box.left + box.width / 2, 0), window.innerWidth - 1);
    const y = Math.min(Math.max(box.bottom, 0) + 2, window.innerHeight - 1);
    let el = document.elementFromPoint(x, y);
    if (!el) return null;
    let row = el.closest("tr");
    if (row) {
      // The first visible diff line, not a thread: when the top of the page is inside a thread, it is the line
      // after the thread (the thread shrinks and the lines below it move up); only at the end of the table
      // does the line before it do.
      const holdsThread = (r) => !!(r.closest("[data-marker-id]") || r.querySelector("[data-marker-id]"));
      let line = row;
      while (line && holdsThread(line)) line = line.nextElementSibling;
      if (!line) {
        line = row;
        while (line && holdsThread(line)) line = line.previousElementSibling;
      }
      el = line || el;
    }
    return { el, top: el.getBoundingClientRect().top };
  }

  function restore(anchor) {
    if (!anchor || !anchor.el.isConnected) return;
    const d = anchor.el.getBoundingClientRect().top - anchor.top;
    if (Math.abs(d) > 0.5) window.scrollBy(0, d);
  }

  const inState = (p, wantOpen) => {
    const f = fresh(p);
    return !!f && f.cls.open === wantOpen;
  };

  // Waits until every target shows the wanted state, or the bound elapses. `reached` collects the targets
  // seen in the wanted state at least once, so a thread the reader moves afterwards is not mistaken for a press
  // GitHub ignored.
  async function settle(targets, wantOpen, ms, reached) {
    const end = Date.now() + ms;
    for (;;) {
      for (const p of targets) if (!reached.has(p) && inState(p, wantOpen)) reached.add(p);
      if (targets.every((p) => reached.has(p))) return;
      if (Date.now() >= end) return;
      await sleep(POLL_MS);
    }
  }

  async function act(c, kind) {
    const wantOpen = kind === "expanded";
    // Resolved threads that are not yet in the wanted state; unresolved or unreadable ones are never in it.
    const targets = threads().filter((p) => p.cls.resolved && p.cls.open === !wantOpen);
    if (!targets.length) return;
    setText(c.status, "");
    const anchor = wantOpen ? null : lineAnchor(c.btn);
    for (const p of targets) p.toggle.click();
    const reached = new Set();
    await settle(targets, wantOpen, M.SETTLE_MS, reached);
    // A press GitHub ignored (seen once right after page load): the threads that never showed the wanted state
    // and still show the old one get one more press. A thread that moved, even late, or that the reader moved
    // by hand after it had moved, is left alone.
    const pending = targets.filter((p) => {
      if (reached.has(p)) return false;
      const f = fresh(p);
      return !!f && f.cls.open === !wantOpen;
    });
    if (pending.length) {
      for (const p of pending) {
        const f = fresh(p);
        if (f && f.cls.open === !wantOpen) f.toggle.click();
      }
      await settle(pending, wantOpen, M.RETRY_MS, reached);
    }
    restore(anchor);
    const k = targets.filter((p) => inState(p, wantOpen)).length;
    scan();
    setText(c.status, M.status({ kind, n: targets.length, k }));
  }

  async function onClick(e) {
    if (busy) return;
    const btn = e.currentTarget;
    const status = btn.previousElementSibling;
    if (!status || status.getAttribute(ATTR) !== "status") return;
    const label = M.summarize(threads().map((p) => p.descriptor)).label;
    if (!label) return;
    busy = true;
    try {
      await act({ btn, status }, label === M.COLLAPSE ? "collapsed" : "expanded");
    } finally {
      busy = false;
      scan();
    }
  }

  // --- start ----------------------------------------------------------------

  const ours = (n) => {
    const e = n.nodeType === 1 ? n : n.parentElement;
    return !!(e && e.closest(`[${ATTR}]`));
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
    for (const ev of ["turbo:render", "turbo:load", "pjax:end"]) document.addEventListener(ev, scan);
    window.addEventListener("popstate", queue);
    // aria-label and aria-labelledby are watched (the text of the span it points at through characterData / childList)
    // because they are the only state signal of a toggle with no aria-expanded.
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
    let lastPath = location.pathname;
    setInterval(() => {
      if (location.pathname !== lastPath) {
        lastPath = location.pathname;
        queue();
      }
    }, POLL_PATH_MS);
  }

  // What the Resolve all control (resolve-all.js) shares: one toolbar reader, one thread reader.
  globalThis.GHRCF_DOM = { anchors: anchorBoxes, toolbarOf, describe, threadNodes, DIFF_REGION, OVERLAY };

  start();
})();
