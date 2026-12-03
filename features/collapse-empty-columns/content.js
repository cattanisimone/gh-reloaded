// features/collapse-empty-columns/content.js — on a GitHub Projects Board
// view, shrinks every empty column to a 40px strip that reopens on click,
// Enter or Space. Off by default,
// switched from Settings only. No request, no write: GitHub's own drag and
// drop does every move; this script only changes how wide an empty column
// is. The rules (what is empty, what collapses) live in model.js.

(function () {
  const M = globalThis.GHCE_MODEL;
  if (!M) return;

  const STORAGE_KEY = "ghceEnabled";
  const BODY_CLASS = "ghce-active";
  const STRIP = "ghce-strip";
  const BUTTON = "ghce-button";
  const LANE_LABEL = "ghce-lane-label";
  const GROUPED = "ghce-grouped";
  const DRAGGING = "ghce-dragging";
  const WIDTH_VAR = "--ghce-w";
  const STRIP_PX = 40;
  const SETTLE_MS = 300; // after a drop a column that lost its last card waits this long for its count to settle
  const OUTSIDE_MS = 600; // a column emptied outside a drag closes this long after the pointer left it
  const MOVE_MS = 150;
  const SELECTED_TAB_SELECTOR = 'nav[aria-label="Select view"] [role="tab"][aria-selected="true"], nav[aria-label="Select view"] [role="tab"].selected';
  const COUNT_SELECTOR = '[data-component="CounterLabel"], [class*="AggregateLabels__"]';
  const DRAGGABLE_SELECTOR = '[aria-roledescription="draggable"]';

  let enabled = false;
  let applied = false;
  let boardPath = "";
  let userOpened = new Set();
  let pending = new Map(); // key -> due timestamp (or null) of a column that was open and became empty
  let wasEmpty = new Map(); // key -> was empty at the previous scan
  let dragging = false;
  let lastDragEnd = 0;
  let settled = false; // the board has had its first scan
  let dueTimer = 0;
  let pointer = { x: -1, y: -1 };
  let scanQueued = false;
  let notifyTimer = 0;
  const animations = new WeakMap();

  function isProjectsPage() {
    return /^\/(orgs|users)\/[^/]+\/projects\/\d+/.test(location.pathname);
  }

  // Same signal Full-width board uses: the selected view tab's own icon
  // says whether this is a Board (kanban), Table or Roadmap layout.
  function isBoardLayout() {
    const tab = document.querySelector(SELECTED_TAB_SELECTOR);
    const icon = tab?.querySelector('svg[class*="octicon-project"]');
    return !!icon && icon.classList.contains("octicon-project");
  }

  const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  // ---- Reading the board ----

  const cardsOf = (frame) => frame.querySelectorAll(".board-view-column-card").length;
  const headingOf = (frame) => [...frame.querySelectorAll("h2")].find((h) => !h.closest(".board-view-column-card")) || null;

  function countTextOf(frame) {
    for (const pill of frame.querySelectorAll(COUNT_SELECTOR)) {
      if (pill.closest(".board-view-column-card")) continue;
      const text = pill.textContent.trim();
      if (/^\d/.test(text)) return text;
    }
    return null;
  }

  function readBoard() {
    const frames = [...document.querySelectorAll("[data-board-column]")].filter((f) => !f.closest(".board-view-column-card"));
    const descs = frames.map((f) => {
      const h = headingOf(f);
      return { key: f.getAttribute("data-board-column"), heading: !!h, countText: h ? countTextOf(f) : null, cards: cardsOf(f) };
    });
    return { frames, board: M.columnsFromFrames(descs) };
  }

  // ---- The strip ----

  const SVG_NS = "http://www.w3.org/2000/svg";
  function chevron() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "ghce-chevron");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M6.22 3.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L9.94 8 6.22 4.28a.75.75 0 0 1 0-1.06Z");
    path.setAttribute("fill", "currentColor");
    svg.append(path);
    return svg;
  }

  // GitHub's own dot and count pill are cloned, so the strip wears the
  // column's own status colour and the pill's native look.
  function cloneOf(el, className) {
    if (!el) return null;
    const c = el.cloneNode(true);
    c.removeAttribute("id");
    c.removeAttribute("tabindex");
    for (const n of c.querySelectorAll("[id]")) n.removeAttribute("id");
    c.classList.add(className);
    c.setAttribute("aria-hidden", "true");
    return c;
  }

  function titleOf(frame) {
    return (headingOf(frame)?.textContent || frame.getAttribute("data-board-column") || "").replace(/\s+/g, " ").trim();
  }

  function buildButton(frame, key) {
    const title = titleOf(frame);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = BUTTON;
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-label", M.buttonLabel(title));
    btn.title = title;
    btn.dataset.ghceKey = key;
    const dot = cloneOf(frame.querySelector('[class*="ColorDecoratorMain__"]'), "ghce-dot");
    if (dot) btn.append(dot);
    const pill = cloneOf([...frame.querySelectorAll(COUNT_SELECTOR)].find((p) => !p.closest(".board-view-column-card") && /^\d/.test(p.textContent.trim())), "ghce-count");
    if (pill) btn.append(pill);
    const label = document.createElement("span");
    label.className = "ghce-title";
    label.textContent = title;
    btn.append(label, chevron());
    btn.addEventListener("click", () => open(key));
    return btn;
  }

  // On a board grouped by a field the header cell of a strip is as short as the
  // other headers (one row shared by every column), so it holds the dot and the
  // count only; the vertical title and the chevron sit in the strip's cell of
  // each group lane, where there is room. The label is not a second tab stop:
  // the header button stays the one keyboard stop and names the column.
  function buildLaneLabel(key, title) {
    const label = document.createElement("div");
    label.className = LANE_LABEL;
    label.setAttribute("aria-hidden", "true");
    label.title = title;
    const text = document.createElement("span");
    text.className = "ghce-title";
    text.textContent = title;
    label.append(text, chevron());
    label.addEventListener("click", () => open(key));
    return label;
  }

  const removeDecor = (frame) => frame.querySelectorAll(`:scope > .${BUTTON}, :scope > .${LANE_LABEL}`).forEach((n) => n.remove());

  function open(key) {
    userOpened.add(key);
    scan();
    // Focus stays reachable: the strip's button is replaced by GitHub's header.
    const frame = document.querySelector(`[data-board-column="${CSS.escape(key)}"]`);
    const target = frame?.querySelector("h2")?.closest('[tabindex="-1"]') || frame?.querySelector("h2");
    if (target) {
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
    }
  }

  // ---- Widths: --ghce-w moves between the natural width and 40px ----

  function naturalWidth(frame) {
    const had = frame.classList.contains(STRIP);
    frame.classList.remove(STRIP);
    const w = frame.getBoundingClientRect().width;
    if (had) frame.classList.add(STRIP);
    return w;
  }

  function cancelMove(frame) {
    const a = animations.get(frame);
    if (!a) return;
    clearTimeout(a.timer);
    frame.removeEventListener("transitionend", a.onEnd);
    animations.delete(frame);
  }

  function finishMove(frame, toStrip) {
    cancelMove(frame);
    frame.classList.remove("ghce-moving", "ghce-opening");
    frame.style.removeProperty(WIDTH_VAR);
    if (!toStrip) {
      frame.classList.remove(STRIP);
      removeDecor(frame);
    }
    notifyLayout();
  }

  function moveTo(frame, toStrip, instant) {
    const isStrip = frame.classList.contains(STRIP);
    const moving = animations.has(frame);
    if (moving) {
      if (animations.get(frame).toStrip === toStrip) return; // already on its way there
    } else if (toStrip === isStrip) {
      return;
    }
    cancelMove(frame);
    frame.classList.remove("ghce-opening");
    const rect = frame.getBoundingClientRect();
    if (instant || reduceMotion() || !rect.width || !document.body.contains(frame)) {
      frame.classList.toggle(STRIP, toStrip);
      frame.classList.remove("ghce-moving");
      frame.style.removeProperty(WIDTH_VAR);
      if (!toStrip) removeDecor(frame);
      notifyLayout();
      return;
    }
    const from = Math.round(rect.width);
    let to;
    if (toStrip) {
      to = STRIP_PX;
    } else {
      to = Math.round(naturalWidth(frame));
    }
    // Start from where the frame is now, with no transition, then let the
    // variable run to its target.
    frame.classList.add(STRIP, "ghce-moving", "ghce-still");
    frame.classList.toggle("ghce-opening", !toStrip);
    frame.style.setProperty(WIDTH_VAR, `${from}px`);
    void frame.offsetWidth;
    frame.classList.remove("ghce-still");
    frame.style.setProperty(WIDTH_VAR, `${to}px`);
    const onEnd = (e) => {
      if (e.target === frame && e.propertyName === WIDTH_VAR) finishMove(frame, toStrip);
    };
    const timer = setTimeout(() => finishMove(frame, toStrip), MOVE_MS + 100);
    animations.set(frame, { onEnd, timer, toStrip });
    frame.addEventListener("transitionend", onEnd);
  }

  // ---- Applying the decision ----

  function applyStrips(frames, board, strips, instant) {
    const grouped = new Set(board.columns.filter((c) => c.lanes > 0).map((c) => c.key));
    const titles = new Map();
    for (const f of frames) if (headingOf(f)) titles.set(f.getAttribute("data-board-column"), titleOf(f));
    for (const f of frames) {
      const key = f.getAttribute("data-board-column");
      const want = strips.has(key);
      moveTo(f, want, instant);
      const isHeader = !!headingOf(f);
      let btn = f.querySelector(`:scope > .${BUTTON}`);
      const label = f.querySelector(`:scope > .${LANE_LABEL}`);
      if (want && isHeader && !btn) {
        btn = buildButton(f, key);
        f.append(btn);
      } else if (!want && !f.classList.contains(STRIP)) {
        btn?.remove();
      }
      btn?.classList.toggle(GROUPED, grouped.has(key));
      if (want && !isHeader && grouped.has(key) && !label) f.append(buildLaneLabel(key, titles.get(key) || titleOf(f)));
      else if (label && (!want || !grouped.has(key)) && !f.classList.contains(STRIP)) label.remove();
    }
  }

  // Anything that measured the columns before a width change (board arrows,
  // for one) re-measures on a synthetic resize. Never during a drag: dnd-kit
  // cancels a drag on a window resize. It is sent once the drag has ended.
  let notifyAfterDrag = false;
  function notifyLayout() {
    if (dragging) {
      notifyAfterDrag = true;
      return;
    }
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => {
      if (!dragging) requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
      else notifyAfterDrag = true;
    }, 0);
  }

  function scan() {
    scanQueued = false;
    if (!applied) return;
    const path = location.pathname;
    if (path !== boardPath) {
      boardPath = path;
      userOpened = new Set();
      pending = new Map();
      wasEmpty = new Map();
      settled = false;
    }
    const { frames, board } = readBoard();
    const now = Date.now();
    for (const c of board.columns) {
      const empty = M.isEmpty(c);
      if (!empty) {
        pending.delete(c.key);
      } else if (wasEmpty.get(c.key) === false && !pending.has(c.key)) {
        pending.set(c.key, null);
      }
      wasEmpty.set(c.key, empty);
    }
    armDue(board, now);
    // The decision is frozen while a card is held: nothing opens or closes, so
    // no column moves under the card. Count changes were noted above and apply
    // when the drag ends.
    if (dragging) {
      document.body.classList.add(DRAGGING);
      return;
    }
    const strips = M.decide({ board, userOpened, dragging, pending, now });
    // A grouped board's header cell is too short for the title: it lives in the
    // column's lane cells. A column with no lane frame rendered (every group
    // folded, lanes not drawn yet) would be a strip with no name, so it stays
    // open until a lane shows up.
    const laneless = new Set(board.columns.filter((c) => c.lanes === 0).map((c) => c.key));
    for (const f of frames) {
      const key = f.getAttribute("data-board-column");
      if (laneless.has(key) && headingOf(f) && f.closest('[class*="horizontalGroupHeader"]')) strips.delete(key);
    }
    // The first scan of a board (page load, a new view) sets the strips with no
    // transition; only later changes animate.
    applyStrips(frames, board, strips, !settled);
    if (frames.length) settled = true;
    document.body.classList.remove(DRAGGING);
    if (!document.body.classList.contains(BODY_CLASS)) document.body.classList.add(BODY_CLASS);
  }

  // A column that has just been emptied closes OUTSIDE_MS after the pointer
  // is outside it, and never while it is under the pointer or during a drag.
  function armDue(board, now) {
    let next = Infinity;
    for (const [key, due] of pending) {
      if (!board.columns.some((c) => c.key === key)) { pending.delete(key); continue; }
      if (dragging) continue;
      if (columnUnderPointer() === key) { pending.set(key, null); continue; }
      if (due === null) pending.set(key, now + (now - lastDragEnd < 1000 ? 0 : OUTSIDE_MS));
      next = Math.min(next, pending.get(key));
    }
    clearTimeout(dueTimer);
    if (next < Infinity) dueTimer = setTimeout(queueScan, Math.max(0, next - now) + 5);
  }

  function queueScan() {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(scan);
  }

  // ---- Pointer position and drag tracking ----

  function frameKeyAt(x, y) {
    for (const f of document.querySelectorAll("[data-board-column]")) {
      if (f.closest(".board-view-column-card")) continue;
      const r = f.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return f.getAttribute("data-board-column");
    }
    return null;
  }

  const columnUnderPointer = () => (pointer.x < 0 ? null : frameKeyAt(pointer.x, pointer.y));

  function onPointerMove(e) {
    pointer = { x: e.clientX, y: e.clientY };
    if (!applied || dragging) return;
    if (pending.size) queueScan();
  }

  // The strips never change width while a card is dragged: gate G2 of the plan
  // found no way to widen a column during, or at the start of, a GitHub drag
  // that keeps its drop targets right (see the pull request). The drag is only
  // tracked, so that nothing moves under it and the resize event waits.
  function beginDrag() {
    if (dragging) return;
    dragging = true;
    scan();
  }

  // A column that has lost its last card closes at once when the drag is
  // cancelled, SETTLE_MS after a drop, and never while the pointer is in it.
  function endDrag(cancelled) {
    if (!dragging) return;
    dragging = false;
    lastDragEnd = Date.now();
    for (const [key] of pending) pending.set(key, columnUnderPointer() === key ? null : lastDragEnd + (cancelled ? 0 : SETTLE_MS));
    scan();
    if (notifyAfterDrag) {
      notifyAfterDrag = false;
      notifyLayout();
    }
  }

  function onKeyDown(e) {
    if (!applied || !dragging) return;
    if (e.key === "Escape") endDrag(true);
    // Enter, Space and Tab end a keyboard move but not a pointer drag: let GitHub
    // update its card first and follow what it says (aria-pressed).
    else if (e.key === "Enter" || e.key === " " || e.key === "Tab") setTimeout(syncDragState, 100);
  }

  // GitHub's drag and drop (dnd-kit) marks the card being moved with
  // aria-pressed="true", for a pointer drag and a keyboard move alike. Its
  // appearance is the start of a drag, its removal the end (a drop or a
  // cancel; Esc and pointercancel are handled earlier, on the event).
  function syncDragState() {
    const active = document.querySelector(`${DRAGGABLE_SELECTOR}[aria-pressed="true"]`);
    if (active && !dragging) {
      beginDrag();
    } else if (!active && dragging) {
      endDrag(false);
    }
  }

  // ---- Observing the board ----

  let boardObserver = null;
  let observedBoard = null;

  // The lowest element that holds every column frame (the board's scroller,
  // whatever GitHub calls it today), so one observer sees header frames, lane
  // frames and the cards being dragged.
  function boardRoot() {
    const frames = [...document.querySelectorAll("[data-board-column]")];
    if (!frames.length) return null;
    let node = frames[0].parentElement;
    while (node && !frames.every((f) => node.contains(f))) node = node.parentElement;
    return node;
  }

  function watchBoard() {
    const board = boardRoot();
    if (board === observedBoard) return;
    boardObserver?.disconnect();
    observedBoard = board;
    if (!board) return;
    boardObserver = new MutationObserver((records) => {
      if (records.some((r) => r.type === "attributes")) syncDragState();
      queueScan();
    });
    boardObserver.observe(board, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-pressed"] });
  }

  function restoreAll() {
    clearTimeout(dueTimer);
    boardObserver?.disconnect();
    boardObserver = null;
    observedBoard = null;
    for (const f of document.querySelectorAll(`.${STRIP}, .ghce-moving`)) {
      cancelMove(f);
      f.classList.remove(STRIP, "ghce-moving", "ghce-still", "ghce-opening");
      f.style.removeProperty(WIDTH_VAR);
    }
    for (const b of document.querySelectorAll(`.${BUTTON}, .${LANE_LABEL}`)) b.remove();
    document.body.classList.remove(BODY_CLASS, DRAGGING);
    userOpened = new Set();
    pending = new Map();
    wasEmpty = new Map();
    dragging = false;
    settled = false;
    boardPath = "";
  }

  // GitHub's page rewrites <body>'s class in some flows (seen live after an
  // Esc-cancelled card drag) and our class is gone: strips would widen to
  // 350px. While the feature applies, put it back at once.
  // Turbo can swap <body> for a new element, so it is re-attached when it changes.
  let bodyObserver = null;
  let observedBody = null;
  function watchBody() {
    if (observedBody === document.body) return;
    bodyObserver?.disconnect();
    observedBody = document.body;
    bodyObserver = new MutationObserver(() => {
      if (applied && !document.body.classList.contains(BODY_CLASS)) document.body.classList.add(BODY_CLASS);
    });
    bodyObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  }
  watchBody();

  let lastApplied = false;
  async function sync() {
    watchBody();
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    enabled = stored[STORAGE_KEY] === true;
    const should = enabled && isProjectsPage() && isBoardLayout();
    applied = should;
    if (should) {
      document.body.classList.add(BODY_CLASS);
      watchBoard();
      scan();
    } else {
      restoreAll();
    }
    if (lastApplied !== should) notifyLayout();
    lastApplied = should;
  }

  chrome.storage.onChanged.addListener((changes) => {
    if (changes[STORAGE_KEY]) sync();
  });

  document.addEventListener("pointermove", onPointerMove, true);
  document.addEventListener("pointerup", () => endDrag(false), true);
  document.addEventListener("pointercancel", () => endDrag(true), true);
  document.addEventListener("keydown", onKeyDown, true);

  let syncTimer = 0;
  const debouncedSync = () => {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(sync, 150);
  };
  document.addEventListener("turbo:load", debouncedSync);
  document.addEventListener("turbo:render", debouncedSync);
  document.addEventListener("pjax:end", debouncedSync);
  window.addEventListener("popstate", debouncedSync);

  // A safety net behind the observers: re-evaluate the page and the board
  // whenever the URL changes or the board was re-created.
  let lastUrl = location.href;
  setInterval(() => {
    watchBody();
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      debouncedSync();
    } else if (applied) {
      watchBoard();
      scan();
    } else if (enabled && isProjectsPage() && isBoardLayout()) {
      debouncedSync();
    }
  }, 800);

  sync();
})();
