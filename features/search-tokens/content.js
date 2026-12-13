// features/search-tokens/content.js — on a repository's Issues list (experimental, off by default), shows each
// representable condition of the native search text as a token inside the native search field, and lets the user
// read, change, add and remove them. The query text is the only source of truth: tokens are re-derived from it, and
// every edit rewrites one fragment of it and applies it by following a link to the list with the new `q=`.
//
// The native input is never replaced or moved: at rest a layer drawn over it covers its text; as soon as the user
// puts the caret in the field (click, Tab, `/`, typing) the layer hides and the field is GitHub's own. Anchors are the
// search landmark (role + ARIA label), the combobox named "Search issues", the aria-hidden highlight layer whose text
// is the query, the field box (first ancestor with a border) and the clear button; never a CSS class. If one is
// missing, nothing is drawn and the next scan tries again. No request, no token, nothing stored but the on/off choice.
// The rules of the text live in model.js (loaded first); this file reads the page, renders and handles events.

(function () {
  const M = globalThis.GHST_MODEL;
  const KEY_ENABLED = "ghstEnabled";
  const NS = "ghst-";
  const NATIVE_H = 32;

  let enabled = false;
  let ctx = null; // the anchors of the current draw: { landmark, input, fieldBox, container, clear, searchRow, ... }
  let layer = null;
  let live = null;
  let resetRow = null;
  let editor = null; // { seg, draft, opener, el, … }
  let mode = "rest"; // "rest": the layer is shown; "typing": the native field is used
  let drawnText = null;
  let saved = null; // inline styles we set, to put back exactly: { box, minHeight, row, alignItems }
  let pressing = false;
  let redrawPending = false;
  let keyBlur = false;
  let pendingFocus = null; // { index, at }: focus this token after the navigation
  let resizeObserver = null;
  let expandedObserver = null;
  let observedInput = null;

  function extensionAlive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  const ready = (async () => {
    try {
      const stored = await chrome.storage.local.get(KEY_ENABLED);
      enabled = stored[KEY_ENABLED] === true;
    } catch {}
  })();

  // --- small DOM helpers -------------------------------------------------------------------------

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls.split(" ").map((c) => NS + c).join(" ");
    if (text != null) el.textContent = text;
    return el;
  }
  const px = (v) => parseFloat(v) || 0;
  const norm = (s) => String(s ?? "").replace(/ /g, " ");
  const isOurs = (node) => !!(node && node.nodeType === 1 ? node : node?.parentElement)?.closest?.(".ghst-layer, .ghst-editor, .ghst-reset-row, .ghst-live");

  const display = (el) => getComputedStyle(el).display;
  const isFlex = (el) => /flex$/.test(display(el));
  const isRow = (el) => isFlex(el) && /^row/.test(getComputedStyle(el).flexDirection);
  const isColumn = (el) => isFlex(el) && /^column/.test(getComputedStyle(el).flexDirection);

  // --- anchors ------------------------------------------------------------------------------------

  function nameOf(input) {
    const label = input.getAttribute("aria-label");
    if (label) return label;
    const by = input.getAttribute("aria-labelledby");
    if (by) return by.split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ");
    return [...(input.labels || [])].map((l) => l.textContent).join(" ");
  }

  function findClear(fieldBox, input) {
    return [...fieldBox.querySelectorAll("button")].find((b) => !b.closest(".ghst-layer") && input.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) || null;
  }

  function findAnchors() {
    const landmark = [...document.querySelectorAll('[role="search"]')].find((el) => (el.getAttribute("aria-label") || "").trim().toLowerCase() === "issues");
    if (!landmark) return null;
    const input = [...landmark.querySelectorAll('input[role="combobox"]')].find((i) => nameOf(i).trim().toLowerCase() === "search issues");
    if (!input) return null;
    // the field box: nearest ancestor of the input, below the landmark, with a border
    let fieldBox = null;
    for (let n = input.parentElement; n && n !== landmark; n = n.parentElement) {
      if (px(getComputedStyle(n).borderTopWidth) >= 1) { fieldBox = n; break; }
    }
    if (!fieldBox) return null;
    // the highlight layer: an aria-hidden element of the field whose text is the query
    const value = norm(input.value);
    const highlight = [...fieldBox.querySelectorAll('[aria-hidden="true"]')].find(
      (el) => !el.contains(input) && el.parentElement !== fieldBox && !el.closest("button") && norm(el.textContent) === value,
    );
    if (!highlight) return null;
    // the container of the input that is a direct child of the field box
    let container = input;
    while (container.parentElement && container.parentElement !== fieldBox) container = container.parentElement;
    if (container.parentElement !== fieldBox) return null;
    // the clear button: the button of the field box after the input; GitHub renders none while the field is empty
    const clear = findClear(fieldBox, input);
    if (!clear && value !== "") return null;
    // the search row (alignment and Reset): the outermost flex row above the landmark
    let searchRow = null;
    if (landmark.parentElement && isRow(landmark.parentElement)) {
      searchRow = landmark.parentElement;
      while (searchRow.parentElement && isRow(searchRow.parentElement)) searchRow = searchRow.parentElement;
    }
    return { landmark, input, fieldBox, container, clear, searchRow, highlight };
  }

  function resetSlot(a) {
    const row = a.searchRow;
    const col = row?.parentElement;
    if (!row || !col || !isColumn(col)) return null;
    const next = row.nextElementSibling;
    const strip = next && next !== resetRow && next.matches('[role="region"][aria-label="List order"]') ? next : null;
    return { col, after: strip || row };
  }

  // --- values the page shows (for suggestions) -----------------------------------------------------

  // Label names come from the label pills of the list rows: each is a button named "Filter by label <name>" on the live page
  // (a span-based pill, no href). Never from links, whose hrefs carry the current q= (state tabs, pagination, New issue).
  // A field with no source on the page (Milestone) suggests only the values already in the query.
  function pageValues() {
    const text = (els) => [...new Set([...els].map((e) => (e.textContent || "").trim()).filter(Boolean))];
    const PREFIX = "Filter by label ";
    const labels = [...new Set([...document.querySelectorAll("button[aria-label]")]
      .map((b) => b.getAttribute("aria-label") || "")
      .filter((n) => n.startsWith(PREFIX))
      .map((n) => n.slice(PREFIX.length).trim())
      .filter(Boolean))];
    const logins = text(document.querySelectorAll('a[data-hovercard-type="user"]')).map((s) => s.replace(/^@/, ""));
    const query = M.tokensOf(M.parse(ctx?.input.value || "").items);
    const of = (f) => query.filter((t) => t.field === f).flatMap((t) => t.values);
    return { labels, logins: [...logins, ...of("assignee")], milestones: [], query, of };
  }

  // --- navigation ----------------------------------------------------------------------------------

  function announce(msg) {
    if (!live || !live.isConnected) {
      live = h("div", "live");
      live.setAttribute("role", "status");
      live.setAttribute("aria-live", "polite");
      document.body.append(live);
    }
    live.textContent = msg;
  }

  // A link to the new list address, clicked from script: GitHub's router follows it as it would any link of the page.
  function navigate(href) {
    const a = document.createElement("a");
    a.href = href;
    a.hidden = true;
    document.body.append(a);
    a.click();
    a.remove();
  }

  function apply(text, said, focusIndex) {
    closeEditor(false);
    announce(said);
    pendingFocus = focusIndex == null ? null : { index: focusIndex, at: Date.now(), text };
    navigate(M.listUrl(location.href, text));
  }

  // --- rendering -------------------------------------------------------------------------------------

  function highlightText(raw) {
    const frag = document.createDocumentFragment();
    const parts = raw.split(/(\s+)/);
    for (const part of parts) {
      if (part === "OR") frag.append(h("span", "or", part));
      else if (/^-?[A-Za-z]+:.+/.test(part)) {
        const i = part.indexOf(":");
        frag.append(document.createTextNode(part.slice(0, i + 1)));
        frag.append(h("span", "val", part.slice(i + 1)));
      } else frag.append(document.createTextNode(part));
    }
    return frag;
  }

  function tokenEl(t, index) {
    const el = h("span", "token");
    el.setAttribute("role", "button");
    el.tabIndex = -1;
    el.setAttribute("aria-label", M.accessibleName(t));
    el.dataset.start = String(t.start);
    el.dataset.index = String(index);
    const f = h("span", "f", M.fieldTitle(t.field));
    const parts = [f];
    const op = M.operatorShown(t);
    if (op) parts.push(h("span", "o", t.op === "none" ? "is" : op));
    parts.push(h("span", "v", M.valueShown(t)));
    for (const p of parts) p.setAttribute("aria-hidden", "true");
    el.append(...parts);
    const x = h("button", "remove", "×");
    x.type = "button";
    x.tabIndex = -1;
    x.setAttribute("aria-label", M.removeName(t));
    el.append(x);
    return el;
  }

  function buildLayer(parsed) {
    layer.textContent = "";
    let index = 0;
    for (const it of parsed.items) {
      if (it.kind === "token") layer.append(tokenEl(it, index++));
      else if (it.kind === "group") {
        const g = h("span", "group");
        g.setAttribute("role", "group");
        g.setAttribute("aria-label", "Any of");
        g.append(h("span", "paren", "("));
        it.members.forEach((m, k) => {
          if (k > 0) g.append(h("span", "or", "OR"));
          g.append(tokenEl(m, index++));
        });
        g.append(h("span", "paren", ")"));
        layer.append(g);
      } else {
        const t = h("span", "text");
        t.dataset.start = String(it.start);
        t.append(highlightText(it.raw));
        layer.append(t);
      }
    }
    const add = h("button", "add", "+ Add condition");
    add.type = "button";
    layer.append(add);
    const stops = [...layer.querySelectorAll(".ghst-token")];
    stops.forEach((s, i) => (s.tabIndex = i === 0 ? 0 : -1));
  }

  function rowBackground(el) {
    for (let n = el; n; n = n.parentElement) {
      const bg = getComputedStyle(n).backgroundColor;
      if (bg && bg !== "transparent" && !/rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)/.test(bg)) return bg;
    }
    return getComputedStyle(document.documentElement).backgroundColor;
  }

  function remember() {
    if (saved) return;
    saved = { box: ctx.fieldBox, minHeight: ctx.fieldBox.style.minHeight, row: null, alignItems: "" };
  }
  function restoreStyles() {
    if (!saved) return;
    saved.box.style.minHeight = saved.minHeight;
    if (!saved.box.getAttribute("style")) saved.box.removeAttribute("style");
    if (saved.row) {
      saved.row.style.alignItems = saved.alignItems;
      if (!saved.row.getAttribute("style")) saved.row.removeAttribute("style");
    }
    saved = null;
  }

  // Position the layer over the native text and grow the field box to hold it.
  function layout() {
    if (!ctx || !layer || mode !== "rest") return;
    const { input, fieldBox, searchRow } = ctx;
    // GitHub renders the clear button a moment after the first character: ask the field now, not the last scan
    const clear = ctx.clear?.isConnected ? ctx.clear : findClear(fieldBox, input);
    ctx.clear = clear;
    remember();
    fieldBox.style.minHeight = saved.minHeight;
    if (saved.row) saved.row.style.alignItems = saved.alignItems;
    const cs = getComputedStyle(fieldBox);
    const natural = fieldBox.getBoundingClientRect().height;
    const bt = px(cs.borderTopWidth);
    const bb = px(cs.borderBottomWidth);
    const ics = getComputedStyle(input);
    const ir = input.getBoundingClientRect();
    const fb = fieldBox.getBoundingClientRect();
    const left = ir.left + px(ics.paddingLeft) + px(ics.borderLeftWidth);
    const right = clear ? clear.getBoundingClientRect().left : fb.right - px(cs.borderRightWidth) - px(cs.paddingRight);
    layer.style.display = "";
    layer.style.width = `${Math.max(0, right - left)}px`;
    layer.style.minHeight = `${Math.max(0, natural - bt - bb)}px`;
    layer.style.background = rowBackground(fieldBox.parentElement || fieldBox);
    layer.style.left = "0px";
    layer.style.top = "0px";
    const r0 = layer.getBoundingClientRect();
    layer.style.left = `${left - r0.left}px`;
    layer.style.top = `${fb.top + bt - r0.top}px`;
    const need = layer.getBoundingClientRect().height + bt + bb;
    if (need > natural + 0.5) {
      fieldBox.style.minHeight = `${need}px`;
      if (searchRow) {
        const cur = getComputedStyle(searchRow).alignItems;
        if (cur === "stretch" || cur === "normal") {
          saved.row = searchRow;
          saved.alignItems = searchRow.style.alignItems;
          searchRow.style.alignItems = "center";
        }
      }
    }
  }

  function showReset() {
    const slot = ctx && M.showReset(location.search) ? resetSlot(ctx) : null;
    if (!slot) {
      resetRow?.remove();
      resetRow = null;
      return;
    }
    if (!resetRow) {
      resetRow = h("div", "reset-row");
      const a = h("a", "reset");
      const icon = h("span", "reset-icon", "↻");
      icon.setAttribute("aria-hidden", "true");
      a.append(icon, document.createTextNode("Reset to default view"));
      resetRow.append(a);
    }
    resetRow.querySelector(".ghst-reset").setAttribute("href", M.resetUrl(location.href));
    if (resetRow.parentElement !== slot.col || resetRow.previousElementSibling !== slot.after) slot.after.after(resetRow);
  }

  function ensureLayer() {
    if (!layer) {
      layer = h("div", "layer");
      layer.setAttribute("role", "group");
      layer.setAttribute("aria-label", "Active conditions");
    }
    if (layer.parentElement !== ctx.fieldBox || layer.previousElementSibling !== ctx.container) ctx.container.after(layer);
    if (resizeObserver && !layer.__observed) { layer.__observed = true; resizeObserver.observe(layer); }
  }

  function watchInput() {
    if (observedInput === ctx.input) return;
    expandedObserver?.disconnect();
    observedInput = ctx.input;
    expandedObserver = new MutationObserver(() => {
      if (redrawPending && ctx?.input.getAttribute("aria-expanded") !== "true") checkRedraw();
    });
    expandedObserver.observe(ctx.input, { attributes: true, attributeFilter: ["aria-expanded"] });
    resizeObserver?.disconnect();
    resizeObserver = new ResizeObserver(() => { if (mode === "rest") layout(); });
    resizeObserver.observe(ctx.landmark);
    if (layer) resizeObserver.observe(layer);
  }

  let typingSearch = "";
  function goTyping() {
    mode = "typing";
    typingSearch = location.search;
    redrawPending = false;
    if (layer) layer.style.display = "none";
    restoreStyles();
  }

  function goRest() {
    mode = "rest";
    redrawPending = false;
    draw();
  }

  // Draw (or redraw) the layer from the text of the native field.
  function draw() {
    if (!M.isListPath(location.pathname)) return teardown(); // a deferred redraw after a click that left the list
    ensureLayer();
    const text = ctx.input.value;
    if (text !== drawnText || !layer.firstChild) {
      buildLayer(M.parse(text));
      drawnText = text;
    }
    layout();
    showReset();
    if (pendingFocus && Date.now() - pendingFocus.at >= 8000) pendingFocus = null;
    // only once the field holds the text we applied: before that the layer is still the old one
    if (pendingFocus && text.trim() === pendingFocus.text.trim()) {
      const stops = [...layer.querySelectorAll(".ghst-token")];
      const target = stops[pendingFocus.index];
      pendingFocus = null;
      if (target) focusToken(target);
      else focusInput(text.length);
    }
  }

  // `keepLive`: GitHub replaced the nodes of the list on the same path (after one of our navigations): the
  // announcement of that change must survive it.
  function teardown(keepLive) {
    closeEditor(false);
    layer?.remove();
    layer = null;
    if (!keepLive) {
      live?.remove();
      live = null;
    }
    resetRow?.remove();
    resetRow = null;
    restoreStyles();
    expandedObserver?.disconnect();
    expandedObserver = null;
    observedInput = null;
    resizeObserver?.disconnect();
    resizeObserver = null;
    pressing = false;
    redrawPending = false;
    keyBlur = false;
    drawnText = null;
    ctx = null;
    mode = "rest";
  }

  async function sync() {
    if (!extensionAlive()) return;
    await ready;
    if (!enabled || !M.isListPath(location.pathname)) return teardown();
    const a = findAnchors();
    if (!a) return teardown(!!live && M.isListPath(location.pathname)); // criterion 14: nothing drawn, try again on the next scan
    // GitHub put new nodes where ours were: start over on them
    if (ctx && (ctx.input !== a.input || ctx.fieldBox !== a.fieldBox || ctx.landmark !== a.landmark)) {
      const wasTyping = mode === "typing";
      teardown(true);
      mode = wasTyping && document.activeElement === a.input ? "typing" : "rest";
    }
    ctx = a;
    watchInput();
    if (mode === "typing") {
      if (document.activeElement !== a.input && !pressing && a.input.getAttribute("aria-expanded") !== "true") return goRest();
      // the search ran (the address carries what the field holds) while the input kept the focus: tokens again
      const ran = location.search !== typingSearch && norm(a.input.value).trim() === (new URLSearchParams(location.search).get("q") || "").trim();
      if (ran && !pressing) {
        goRest();
        a.input.blur();
      }
      return;
    }
    if (document.activeElement === a.input && !keyBlur) return goTyping();
    draw();
  }

  let timer;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(sync, 150);
  }

  // --- focus ---------------------------------------------------------------------------------------

  function stops() {
    return layer ? [...layer.querySelectorAll(".ghst-token")] : [];
  }
  function focusToken(el) {
    for (const s of stops()) s.tabIndex = s === el ? 0 : -1;
    el.focus({ preventScroll: true });
  }
  function focusInput(offset) {
    goTyping();
    const input = ctx.input;
    input.focus({ preventScroll: true });
    const o = offset == null ? input.value.length : offset;
    try { input.setSelectionRange(o, o); } catch {}
  }

  // --- pointer presses, focus loss and keys (registered once) ----------------------------------------------

  function checkRedraw() {
    if (!ctx || mode !== "typing") return;
    if (pressing || ctx.input.getAttribute("aria-expanded") === "true" || document.activeElement === ctx.input) return;
    goRest();
  }

  document.addEventListener("pointerdown", (e) => {
    pressing = true;
    // a press outside an open editor closes it, leaving focus where the press puts it
    if (editor && !editor.el.contains(e.target) && !(editor.opener && editor.opener.contains(e.target))) closeEditor(false);
  }, true);
  const released = () => {
    if (!pressing) return;
    pressing = false;
    if (redrawPending) setTimeout(checkRedraw, 0);
  };
  document.addEventListener("pointerup", released, true);
  document.addEventListener("pointercancel", released, true);
  window.addEventListener("blur", (e) => { if (e.target === window) released(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) released(); });

  document.addEventListener("focusin", (e) => {
    if (ctx && e.target === ctx.input && mode === "rest" && layer) goTyping();
  }, true);

  document.addEventListener("focusout", (e) => {
    if (!ctx || e.target !== ctx.input || mode !== "typing") return;
    if (keyBlur) { keyBlur = false; return goRest(); }
    if (pressing || ctx.input.getAttribute("aria-expanded") === "true") { redrawPending = true; return; }
    goRest();
  }, true);

  // Tab and Shift+Tab leave the input: a key moves no pointer target, so the layer is drawn at once (even with
  // GitHub's suggestion list open), and Tab lands on the token group.
  document.addEventListener("keydown", (e) => {
    if (!ctx || e.target !== ctx.input || e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey) return;
    keyBlur = true;
    setTimeout(() => { keyBlur = false; }, 0);
    if (e.shiftKey) return;
    mode = "rest";
    draw();
    const first = stops()[0] || layer.querySelector(".ghst-add");
    e.preventDefault();
    first.focus({ preventScroll: true });
  }, true);

  // --- the layer's own events ------------------------------------------------------------------------------

  // Where in the native text a press landed: the text segment's offset, or the end of the text.
  function offsetAt(e) {
    const seg = e.target.closest?.(".ghst-text");
    if (!seg) return null;
    let node = null;
    let off = 0;
    if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(e.clientX, e.clientY);
      if (p) { node = p.offsetNode; off = p.offset; }
    } else if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (r) { node = r.startContainer; off = r.startOffset; }
    }
    if (!node || !seg.contains(node)) return Number(seg.dataset.start) + seg.textContent.length;
    const walker = document.createTreeWalker(seg, NodeFilter.SHOW_TEXT);
    let count = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n === node) return Number(seg.dataset.start) + count + off;
      count += n.textContent.length;
    }
    return Number(seg.dataset.start) + count;
  }

  let pressOffset = null;
  document.addEventListener("mousedown", (e) => {
    if (!layer || !layer.contains(e.target)) return;
    e.preventDefault(); // focus does not move on the press: the action runs on click
    pressOffset = offsetAt(e);
  }, true);

  document.addEventListener("click", (e) => {
    if (!layer || !e.target.closest || !layer.contains(e.target)) return;
    const remove = e.target.closest(".ghst-remove");
    const token = e.target.closest(".ghst-token");
    if (remove && token) return removeToken(token);
    if (token) return openEditor(tokenSeg(token), token);
    if (e.target.closest(".ghst-add")) return openEditor(null, e.target.closest(".ghst-add"));
    // plain text or empty space: the native field with the caret there
    focusInput(pressOffset);
  }, true);

  function tokenSeg(el) {
    const parsed = M.parse(ctx.input.value);
    return M.tokensOf(parsed.items).find((t) => t.start === Number(el.dataset.start)) || null;
  }

  function removeToken(el) {
    const seg = tokenSeg(el);
    if (!seg) return;
    const text = ctx.input.value;
    const parsed = M.parse(text);
    const next = M.removeSegment(text, parsed, seg);
    apply(next, `Removed ${M.accessibleName(seg)}`, Number(el.dataset.index));
  }

  document.addEventListener("keydown", (e) => {
    if (!layer || !layer.contains(e.target) || editor?.el.contains(e.target)) return;
    const token = e.target.closest?.(".ghst-token");
    if (!token || e.target !== token) return;
    const all = stops();
    const i = all.indexOf(token);
    if (e.key === "ArrowRight") {
      e.preventDefault();
      if (i < all.length - 1) focusToken(all[i + 1]);
      else focusInput();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (i > 0) focusToken(all[i - 1]);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openEditor(tokenSeg(token), token);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      removeToken(token);
    } else if (e.key === "Escape") {
      e.preventDefault();
      focusInput();
    }
  }, true);

  // --- the editor ------------------------------------------------------------------------------------------

  function closeEditor(returnFocus) {
    if (!editor) return;
    const { el, opener } = editor;
    editor = null;
    el.remove();
    if (returnFocus && opener && opener.isConnected) opener.focus({ preventScroll: true });
  }

  function placeEditor() {
    const { el, opener } = editor;
    const vw = document.documentElement.clientWidth;
    el.style.top = "0px";
    el.style.left = "0px";
    const sx = window.scrollX;
    const sy = window.scrollY;
    if (vw < 544) {
      const box = ctx.landmark.getBoundingClientRect();
      const fb = ctx.fieldBox.getBoundingClientRect();
      el.classList.add("ghst-card");
      el.style.width = `${box.width}px`;
      el.style.left = `${box.left + sx}px`;
      el.style.top = `${fb.bottom + sy + 4}px`;
      return;
    }
    el.classList.remove("ghst-card");
    el.style.width = "";
    const o = opener.getBoundingClientRect();
    const w = el.offsetWidth;
    const hgt = el.offsetHeight;
    let left = Math.min(Math.max(8, o.left), vw - w - 8);
    let top = o.bottom + 4;
    if (top + hgt > window.innerHeight - 8 && o.top - hgt - 4 > 8) top = o.top - hgt - 4; // flips above
    el.style.left = `${left + sx}px`;
    el.style.top = `${top + sy}px`;
  }

  function openEditor(seg, opener) {
    closeEditor(false);
    const draft = seg ? { field: seg.field, op: seg.op, values: [...seg.values] } : { field: "", op: "", values: [] };
    const el = h("div", "editor");
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", seg ? `Edit condition ${seg.raw}` : "Add condition");
    el.append(Object.assign(h("div", "ed-title"), { textContent: seg ? `Edit condition ${seg.raw}` : "Add condition" }));

    const row = (label, control) => {
      const r = h("div", "ed-row");
      r.append(h("span", "ed-label", label), control);
      return r;
    };
    const group = (label, cls) => {
      const g = h("div", cls);
      g.setAttribute("role", "group");
      g.setAttribute("aria-label", label);
      // moving through the choices moves the focus only; Enter or Space (a click) chooses
      g.addEventListener("keydown", (ev) => {
        if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(ev.key)) return;
        const all = [...g.querySelectorAll("button")];
        const i = all.indexOf(document.activeElement);
        if (i < 0) return;
        ev.preventDefault();
        all[(i + (/Right|Down/.test(ev.key) ? 1 : all.length - 1)) % all.length].focus();
      });
      return g;
    };
    const fieldSel = group("Field", "ed-field");
    const opSel = group("Operator", "ed-op");
    const value = h("input", "ed-value");
    value.type = "text";
    value.setAttribute("role", "combobox");
    value.setAttribute("aria-label", "Value");
    value.setAttribute("aria-autocomplete", "list");
    value.setAttribute("aria-expanded", "false");
    value.autocomplete = "off";
    value.spellcheck = false;
    value.placeholder = "Filter values";
    const list = h("ul", "ed-list");
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", "Suggestions");
    list.id = "ghst-ed-list";
    value.setAttribute("aria-controls", list.id);
    const chips = h("div", "ed-chips");
    const valueBox = h("div", "ed-valuebox");
    valueBox.append(chips, value, list);
    const opRow = row("Operator", opSel);
    const valRow = h("div", "ed-row");
    valRow.append(h("span", "ed-label", "Value"), valueBox);
    el.append(row("Field", fieldSel), opRow, valRow);
    document.body.append(el);
    editor = { seg, draft, opener, el, active: -1 };

    const choice = (g, text, selected, onPick) => {
      const b = h("button", "ed-choice", text);
      b.type = "button";
      b.setAttribute("aria-pressed", String(selected));
      b.addEventListener("click", onPick);
      g.append(b);
    };
    function fillField() {
      fieldSel.textContent = "";
      for (const f of M.FIELDS) choice(fieldSel, M.fieldTitle(f), f === draft.field, () => pickField(f));
    }
    function fillOp() {
      opSel.textContent = "";
      const ops = draft.field ? M.OPS[draft.field] : [];
      for (const o of ops) choice(opSel, o, o === draft.op, () => pickOp(o));
      opRow.hidden = !draft.field || draft.field === "sort" || ops.length < 2;
    }
    function fillChips() {
      chips.textContent = "";
      const multi = draft.op === "is any of";
      chips.hidden = !multi || draft.values.length === 0;
      if (!multi) return;
      for (const v of draft.values) {
        const c = h("span", "chip", v);
        const x = h("button", "chip-x", "×");
        x.type = "button";
        x.setAttribute("aria-label", `Remove ${v}`);
        x.addEventListener("click", () => { draft.values = draft.values.filter((p) => p !== v); fillChips(); value.focus(); });
        c.append(x);
        chips.append(c);
      }
    }
    function fillList() {
      list.textContent = "";
      editor.active = -1;
      const typed = value.value.trim().toLowerCase();
      const pv = pageValues();
      const base = draft.field ? M.suggestions(draft.field, { labels: pv.labels, logins: pv.logins, milestones: pv.milestones, query: pv.of(draft.field) }) : [];
      const cur = draft.op !== "is any of" && draft.field !== "type" ? draft.values[0] : null;
      const all = cur ? [...new Set([cur, ...base])] : base;
      const picked = new Set(draft.values);
      const shown = all.filter((s) => s.toLowerCase().includes(typed) && !(draft.op === "is any of" && picked.has(s))).slice(0, 8);
      shown.forEach((s, i) => {
        const li = h("li", "ed-opt", s);
        li.setAttribute("role", "option");
        li.id = `ghst-opt-${i}`;
        li.addEventListener("pointerdown", (ev) => ev.preventDefault());
        li.addEventListener("click", () => pick(s));
        if (draft.op !== "is any of" && draft.values[0] === s) {
          li.setAttribute("aria-selected", "true");
          li.classList.add("ghst-selected");
        }
        list.append(li);
      });
      list.hidden = shown.length === 0;
      value.setAttribute("aria-expanded", String(shown.length > 0));
    }
    function fillValue() {
      const none = draft.op === "none";
      valRow.hidden = none || !draft.field;
      value.disabled = none;
      fillChips();
      fillList();
    }
    function refresh() {
      fillField();
      fillOp();
      fillValue();
      placeEditor();
    }
    editor.refresh = refresh;

    function finish() {
      const text = ctx.input.value;
      const d = { field: draft.field, op: draft.op, values: draft.field === "type" ? ["issue"] : draft.values };
      if (!M.isComplete(d)) return false;
      const out = M.applyDraft(text, editor.seg, d);
      apply(out.text, out.said, null);
      return true;
    }
    function pick(s) {
      if (draft.op === "is any of") {
        if (!draft.values.includes(s)) draft.values.push(s);
        value.value = "";
        fillChips();
        fillList();
        placeEditor();
        value.focus();
        return;
      }
      draft.values = [s];
      value.value = s;
      if (!finish()) { fillList(); value.focus(); }
    }

    function pickField(f) {
      draft.field = f;
      const ops = M.OPS[f];
      draft.op = ops.length === 1 ? ops[0] : "";
      draft.values = [];
      value.value = "";
      refresh();
      (ops.length === 1 ? value : opSel.querySelector("button")).focus();
    }
    function pickOp(op) {
      const r = M.changeOperator({ field: draft.field, op: draft.op, values: draft.values }, op);
      if (!r) return;
      draft.op = r.draft.op;
      draft.values = r.draft.values;
      if (r.apply && finish()) return;
      refresh();
      if (draft.op !== "none") value.focus();
    }
    value.addEventListener("input", () => { fillList(); placeEditor(); });
    value.addEventListener("keydown", (ev) => {
      const opts = [...list.querySelectorAll(".ghst-ed-opt")];
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        if (!opts.length) return;
        const n = opts.length;
        editor.active = ev.key === "ArrowDown" ? (editor.active + 1) % n : (editor.active - 1 + n) % n;
        opts.forEach((o, i) => o.classList.toggle("ghst-active", i === editor.active));
        value.setAttribute("aria-activedescendant", opts[editor.active].id);
      } else if (ev.key === "Enter") {
        ev.preventDefault();
        const typed = value.value.trim();
        if (editor.active >= 0 && opts[editor.active]) return pick(opts[editor.active].textContent);
        if (draft.op === "is any of") {
          if (typed) { pick(typed); return; }
          if (draft.values.length) finish();
          return;
        }
        if (typed) { draft.values = [typed]; finish(); } else if (M.isComplete(draft)) finish();
      }
    });
    el.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        closeEditor(true);
      } else if (ev.key === "Tab") {
        const focusable = [...el.querySelectorAll("input:not(:disabled), button")].filter((n) => n.offsetParent !== null);
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if ((!ev.shiftKey && ev.target === last) || (ev.shiftKey && ev.target === first)) {
          ev.preventDefault();
          closeEditor(true);
        }
      }
    });

    refresh();
    const first = (g) => g.querySelector('[aria-pressed="true"]') || g.querySelector("button");
    const target = draft.field && draft.op && draft.op !== "none" ? value : !draft.field ? first(fieldSel) : opRow.hidden ? value : first(opSel);
    target.focus({ preventScroll: true });
  }

  // --- lifecycle: scans and storage ----------------------------------------------------------------------

  document.addEventListener("turbo:load", schedule);
  document.addEventListener("turbo:render", schedule);
  document.addEventListener("pjax:end", schedule);
  window.addEventListener("popstate", schedule);
  window.addEventListener("pageshow", (e) => { if (e.persisted) schedule(); });
  try {
    window.navigation?.addEventListener("currententrychange", schedule);
  } catch {}

  chrome.storage.onChanged.addListener((changes) => {
    if (!extensionAlive() || !changes[KEY_ENABLED]) return;
    enabled = changes[KEY_ENABLED].newValue === true;
    schedule();
  });

  // GitHub re-renders the list and may drop our nodes or bring an anchor late: watch the document. sync() is
  // idempotent, so our own mutations settle after one more pass.
  const observer = new MutationObserver((records) => {
    if (!extensionAlive()) return observer.disconnect();
    // our own nodes coming and going settle by themselves
    if (records.every((r) => isOurs(r.target) || [...r.addedNodes, ...r.removedNodes].every(isOurs))) return;
    if (enabled && (M.isListPath(location.pathname) || ctx)) schedule();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  // a web font arriving later changes the width of the tokens
  try {
    document.fonts?.addEventListener("loadingdone", () => { if (ctx && mode === "rest") layout(); });
  } catch {}

  let lastUrl = location.href;
  const pollId = setInterval(() => {
    if (!extensionAlive()) return clearInterval(pollId);
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      schedule();
    } else if (ctx && mode === "rest" && ctx.input.value !== drawnText) schedule();
    // a Reset slot that was missing (or lost) is looked for again on the next scan
    else if (ctx && M.showReset(location.search) && (!resetRow || !resetRow.isConnected)) schedule();
  }, 800);

  schedule();
})();
