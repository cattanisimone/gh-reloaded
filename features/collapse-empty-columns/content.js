// features/collapse-empty-columns/content.js — on a GitHub Projects Board
// view, shrinks every empty column to a 40px strip that reopens on click,
// Enter or Space and while a card is dragged over it. Off by default,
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
  const DRAGGING = "ghce-dragging";
  const WIDTH_VAR = "--ghce-w";
  const STRIP_PX = 40;
  const HOVER_MS = 150;
  const SETTLE_MS = 300; // a dropped column waits this long for its count to change
  const OUTSIDE_MS = 600; // a column emptied by a drag closes this long after the pointer left it
  const MOVE_MS = 150;
  const SELECTED_TAB_SELECTOR = 'nav[aria-label="Select view"] [role="tab"][aria-selected="true"], nav[aria-label="Select view"] [role="tab"].selected';
  const COUNT_SELECTOR = '[data-component="CounterLabel"], [class*="AggregateLabels__"]';
  const DRAGGABLE_SELECTOR = '[aria-roledescription="draggable"]';

  let enabled = false;
  let applied = false;
  let boardPath = "";
  let userOpened = new Set();
  let dragOpened = new Set();
  let pending = new Map(); // key -> due timestamp (or null) of a column that was open and became empty
  let wasEmpty = new Map(); // key -> was empty at the previous scan
  let dragging = false;
  let dragKind = null; // "pointer" | "keyboard"
  let overKey = null; // the strip or column under the dragged card
  let hoverKey = null;
  let hoverTimer = 0;
  let settleTimer = 0;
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
      frame.querySelector(`:scope > .${BUTTON}`)?.remove();
    }
    notifyLayout();
  }

  function moveTo(frame, toStrip) {
    const isStrip = frame.classList.contains(STRIP);
    const moving = animations.has(frame);
    if (toStrip === isStrip && !moving) return;
    if (toStrip && isStrip && moving && animations.get(frame).toStrip) return;
    if (!toStrip && !isStrip) return;
    cancelMove(frame);
    frame.classList.remove("ghce-opening");
    const rect = frame.getBoundingClientRect();
    if (reduceMotion() || !rect.width || !document.body.contains(frame)) {
      frame.classList.toggle(STRIP, toStrip);
      frame.classList.remove("ghce-moving");
      frame.style.removeProperty(WIDTH_VAR);
      if (!toStrip) frame.querySelector(`:scope > .${BUTTON}`)?.remove();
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

  function applyStrips(frames, strips) {
    for (const f of frames) {
      const key = f.getAttribute("data-board-column");
      const want = strips.has(key);
      moveTo(f, want);
      const btn = f.querySelector(`:scope > .${BUTTON}`);
      if (want && headingOf(f) && !btn) f.append(buildButton(f, key));
      else if (!want && btn && !f.classList.contains(STRIP)) btn.remove();
    }
  }

  function notifyLayout() {
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => requestAnimationFrame(() => window.dispatchEvent(new Event("resize"))), 0);
  }

  function scan() {
    scanQueued = false;
    if (!applied) return;
    const path = location.pathname;
    if (path !== boardPath) {
      boardPath = path;
      userOpened = new Set();
      dragOpened = new Set();
      pending = new Map();
      wasEmpty = new Map();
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
    const strips = M.decide({ board, userOpened, dragOpened, dragging, pending, now });
    applyStrips(frames, strips);
    document.body.classList.toggle(DRAGGING, dragging);
  }

  // A column that has just been emptied closes OUTSIDE_MS after the pointer
  // is outside it, and never while it is under the pointer or during a drag.
  function armDue(board, now) {
    let next = Infinity;
    for (const [key, due] of pending) {
      if (!board.columns.some((c) => c.key === key)) { pending.delete(key); continue; }
      if (dragging) continue;
      if (columnUnderPointer() === key) { pending.set(key, null); continue; }
      if (due === null) pending.set(key, now + OUTSIDE_MS);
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

  function frameKeyAt(x, y, onlyStrips) {
    for (const f of document.querySelectorAll("[data-board-column]")) {
      if (f.closest(".board-view-column-card")) continue;
      if (onlyStrips && !f.classList.contains(STRIP)) continue;
      const r = f.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return f.getAttribute("data-board-column");
    }
    return null;
  }

  const columnUnderPointer = () => (pointer.x < 0 ? null : frameKeyAt(pointer.x, pointer.y, false));

  function startHover(key) {
    if (key === hoverKey) return;
    clearTimeout(hoverTimer);
    hoverKey = key;
    if (!key) return;
    const frame = document.querySelector(`[data-board-column="${CSS.escape(key)}"].${STRIP}`);
    if (!frame) return;
    hoverTimer = setTimeout(() => {
      hoverTimer = 0;
      if (dragging && hoverKey === key) {
        dragOpened.add(key);
        scan();
      }
    }, HOVER_MS);
  }

  function onPointerMove(e) {
    pointer = { x: e.clientX, y: e.clientY };
    if (!applied) return;
    if (dragging) {
      overKey = frameKeyAt(pointer.x, pointer.y, false);
      if (dragKind === "pointer") startHover(frameKeyAt(pointer.x, pointer.y, true));
    } else if (pending.size) {
      queueScan();
    }
  }

  function beginDrag(kind) {
    if (dragging) return;
    dragging = true;
    dragKind = kind;
    overKey = columnUnderPointer();
    clearTimeout(settleTimer);
    queueScan();
  }

  // A drop leaves the target column to GitHub: it gets SETTLE_MS to show
  // its card before it may close again. A cancelled drag closes at once.
  function endDrag(cancelled) {
    if (!dragging) return;
    const target = cancelled ? null : (dragKind === "pointer" ? columnUnderPointer() : overKey);
    dragging = false;
    clearTimeout(hoverTimer);
    hoverKey = null;
    for (const key of [...dragOpened]) if (key !== target) dragOpened.delete(key);
    // Columns emptied by this drag close now unless the pointer is inside.
    for (const [key] of pending) pending.set(key, columnUnderPointer() === key ? null : Date.now());
    dragKind = null;
    scan();
    if (dragOpened.size) {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        dragOpened.clear();
        scan();
      }, SETTLE_MS);
    }
  }

  // Keyboard drag: the strip under the moved card's centre is the one that opens.
  function followKeyboardCard() {
    if (!dragging || dragKind !== "keyboard") return;
    const card = document.querySelector(`${DRAGGABLE_SELECTOR}[aria-pressed="true"]`);
    if (!card) return;
    const r = card.getBoundingClientRect();
    const key = frameKeyAt(r.left + r.width / 2, r.top + r.height / 2, false);
    if (key && key !== overKey) {
      overKey = key;
      const frame = document.querySelector(`[data-board-column="${CSS.escape(key)}"]`);
      if (frame?.classList.contains(STRIP)) {
        dragOpened.add(key);
        scan();
      }
    } else if (key) {
      overKey = key;
    }
  }
  setInterval(followKeyboardCard, 100);

  function onKeyDown(e) {
    if (!applied) return;
    if (dragging) {
      if (e.key === "Escape") endDrag(true);
      else if (e.key === "Enter" || e.key === " " || e.key === "Tab") endDrag(false);
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && e.target instanceof Element && e.target.closest(DRAGGABLE_SELECTOR)) {
      pendingKeyboardStart = Date.now();
    }
  }
  let pendingKeyboardStart = 0;


  // GitHub's drag and drop (dnd-kit) announces its steps in a live region:
  // "Picked up…", "…was dropped…", "Dragging was cancelled…".
  function onAnnouncement(text) {
    if (!applied) return;
    if (/^\s*picked up/i.test(text)) {
      const kind = Date.now() - pendingKeyboardStart < 1500 ? "keyboard" : "pointer";
      pendingKeyboardStart = 0;
      beginDrag(kind);
    } else if (/cancel/i.test(text)) {
      endDrag(true);
    } else if (/was dropped/i.test(text)) {
      endDrag(false);
    }
  }

  let regionObserver = null;
  let observedRegion = null;
  function watchLiveRegion() {
    const region = document.querySelector('[id^="DndLiveRegion"]');
    if (region === observedRegion) return;
    regionObserver?.disconnect();
    observedRegion = region;
    if (!region) return;
    regionObserver = new MutationObserver(() => onAnnouncement(region.textContent || ""));
    regionObserver.observe(region, { childList: true, characterData: true, subtree: true });
  }

  // ---- Observing the board ----

  let boardObserver = null;
  let observedBoard = null;
  function watchBoard() {
    const board = document.querySelector("[data-board-column]")?.parentElement || null;
    if (board === observedBoard) return;
    boardObserver?.disconnect();
    observedBoard = board;
    if (!board) return;
    boardObserver = new MutationObserver(queueScan);
    boardObserver.observe(board, { childList: true, subtree: true, characterData: true });
  }

  function restoreAll() {
    clearTimeout(hoverTimer);
    clearTimeout(settleTimer);
    clearTimeout(dueTimer);
    boardObserver?.disconnect();
    boardObserver = null;
    observedBoard = null;
    regionObserver?.disconnect();
    regionObserver = null;
    observedRegion = null;
    for (const f of document.querySelectorAll(`.${STRIP}, .ghce-moving`)) {
      cancelMove(f);
      f.classList.remove(STRIP, "ghce-moving", "ghce-still", "ghce-opening");
      f.style.removeProperty(WIDTH_VAR);
    }
    for (const b of document.querySelectorAll(`.${BUTTON}`)) b.remove();
    document.body.classList.remove(BODY_CLASS, DRAGGING);
    userOpened = new Set();
    dragOpened = new Set();
    pending = new Map();
    wasEmpty = new Map();
    dragging = false;
    dragKind = null;
    boardPath = "";
  }

  let lastApplied = false;
  async function sync() {
    const stored = await chrome.storage.local.get(STORAGE_KEY);
    enabled = stored[STORAGE_KEY] === true;
    const should = enabled && isProjectsPage() && isBoardLayout();
    applied = should;
    if (should) {
      document.body.classList.add(BODY_CLASS);
      watchBoard();
      watchLiveRegion();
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
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      debouncedSync();
    } else if (applied) {
      watchBoard();
      watchLiveRegion();
      scan();
    } else if (enabled && isProjectsPage() && isBoardLayout()) {
      debouncedSync();
    }
  }, 800);

  sync();
})();
