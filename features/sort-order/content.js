// features/sort-order/content.js — on a repository's Pull requests and Issues lists, applies the order the user
// chose (once per arrival) and shows a one-line "List order" strip under the search box that says which order is
// showing, with a way to change it or go back to GitHub's default. Only the order is remembered: the `sort:`
// qualifier inside q. Filters stay exactly as the page or the link has them.
//
// Nothing native is hidden, moved or rewritten, no link is touched, nothing is fetched and no token is read.
// Anchors are the search landmark (role + ARIA label) and the list labelled by its heading, never a CSS-module
// class; if one is missing the script does nothing and tries again on the next scan. The rules live in model.js
// (loaded first): this file reads the page, applies the outcome and renders.

(function () {
  const M = globalThis.GHSO_MODEL;
  const STRIP_ID = "ghso-strip";
  const KEY_ENABLED = "ghsoEnabled";
  const KEY_ORDERS = "ghsoOrders";
  const FLAG = "ghso:nav"; // sessionStorage: the one load that follows a navigation of ours
  const FLAG_TTL_MS = 15_000;
  const LABEL = { pulls: "Pull requests", issues: "Issues" };

  let enabled = true;
  let store = M.normalizeStore(undefined);
  let strip = null;
  let observed = null;
  let resizeObserver = null;
  let menuAnchor = "";
  let lastPath = null;
  let lastSearch = "";
  // The current arrival: done once the extension decided (applied or not), applied/cleared say what the page
  // shows after a navigation of ours. Never stored.
  let arrival = { done: false, applied: false, cleared: false };

  function extensionAlive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  const ready = (async () => {
    try {
      const stored = await chrome.storage.local.get([KEY_ENABLED, KEY_ORDERS]);
      enabled = stored[KEY_ENABLED] !== false;
      store = M.normalizeStore(stored[KEY_ORDERS]);
    } catch {}
  })();

  // --- the page ---------------------------------------------------------------

  // The search landmark and the list of the page, both found through roles, labels and visible text.
  function findAnchors(list) {
    const label = LABEL[list].toLowerCase();
    const search = [...document.querySelectorAll('[role="search"]')].find((el) => (el.getAttribute("aria-label") || "").trim().toLowerCase() === label);
    if (!search) return null;
    // The list is labelled by its heading; on an empty Issues result GitHub drops the label from the list but keeps
    // the heading, so the heading itself is the second anchor.
    const heading = (id) => id && (document.getElementById(id)?.textContent || "").trim().toLowerCase() === label;
    const listEl = [...document.querySelectorAll('[role="list"]')].find((el) => (el.getAttribute("aria-labelledby") || "").split(/\s+/).some(heading))
      || [...document.querySelectorAll('[id$="list-view-container-title"]')].find((h) => heading(h.id));
    return listEl ? { search, list: listEl } : null;
  }

  const display = (el) => getComputedStyle(el).display;
  const isFlex = (el) => /flex$/.test(display(el));
  const isRow = (el) => isFlex(el) && /^row/.test(getComputedStyle(el).flexDirection);

  // After the search box (block flow), or, when the box sits in a flex row (Issues: beside the Save view button),
  // after that row, in the column that holds it. Never inside the row, never above the box.
  function insertionPoint(search) {
    let node = search;
    while (node.parentElement && isRow(node.parentElement)) node = node.parentElement;
    const parent = node.parentElement;
    return { after: node, gap: !!parent && isFlex(parent) && !isRow(parent) };
  }

  function sizeStrip() {
    if (!strip || !observed) return;
    const w = observed.getBoundingClientRect().width;
    if (w > 0) strip.style.width = `${w}px`;
  }

  function observe(search) {
    if (observed === search) return;
    resizeObserver?.disconnect();
    observed = search;
    resizeObserver = new ResizeObserver(sizeStrip);
    resizeObserver.observe(search);
  }

  // --- navigation ---------------------------------------------------------------

  function go(url, kind) {
    try {
      sessionStorage.setItem(FLAG, JSON.stringify({ kind, at: Date.now() }));
    } catch {}
    location.replace(url);
  }

  const here = () => ({ pathname: location.pathname, search: location.search, hash: location.hash });

  // The load that follows a navigation of ours is not a new arrival; it carries the strip it ends with.
  function readFlag() {
    try {
      const raw = sessionStorage.getItem(FLAG);
      sessionStorage.removeItem(FLAG);
      const flag = raw && JSON.parse(raw);
      if (flag && Date.now() - Number(flag.at) < FLAG_TTL_MS) return flag;
    } catch {}
    return null;
  }

  function startArrival(fullLoad) {
    arrival = { done: false, applied: false, cleared: false };
    const flag = fullLoad ? readFlag() : null;
    if (flag) {
      arrival.done = true;
      if (flag.kind === "clear") arrival.cleared = true;
      else arrival.applied = true;
    }
    closeMenu(false);
  }

  function trackArrival() {
    if (location.pathname !== lastPath) {
      startArrival(lastPath === null);
      lastPath = location.pathname;
      lastSearch = location.search;
    } else if (location.search !== lastSearch) {
      // A change of q on the same list (search box, native Sort, filters): never an arrival.
      lastSearch = location.search;
      arrival.done = true; // an arrival still waiting for its anchors ends here: this change is the user's
      arrival.applied = false;
      arrival.cleared = false;
    }
  }

  // --- storage ---------------------------------------------------------------------

  async function save(next) {
    store = next;
    try {
      await chrome.storage.local.set({ [KEY_ORDERS]: store });
    } catch {}
  }

  // --- actions ---------------------------------------------------------------------

  function navigateTo(route, order, kind) {
    const target = M.buildUrl(here(), route, order, { dropPage: true });
    if (M.sameUrl(here(), target)) {
      // Nothing to load (no sort: to remove, no page to drop): only the strip changes.
      arrival.cleared = kind === "clear";
      arrival.applied = kind !== "clear";
      schedule();
      return;
    }
    arrival.done = true;
    go(target, kind);
  }

  async function reset(route) {
    await save(M.resetRepo(store, route.list, route.key));
    navigateTo(route, "newest", "clear");
  }

  async function pick(route, order) {
    if (order === "newest") return reset(route);
    await save(M.rememberOrder(store, route.list, route.key, order));
    navigateTo(route, order, "pick");
  }

  async function onAction(route, action, order, button) {
    if (action === "remember" || action === "make") {
      await save(M.rememberOrder(store, route.list, route.key, order));
      arrival.applied = true;
      schedule();
    } else if (action === "use") {
      navigateTo(route, order, "use");
    } else if (action === "reset") {
      await reset(route);
    } else if (action === "change" || action === "remember-menu") {
      toggleMenu(route, button, action);
    }
  }

  // --- the strip -----------------------------------------------------------------------

  function currentSort() {
    return M.sortOf(M.currentQ(location.search));
  }

  function buildButton(a, route) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `ghso-btn ghso-${a.style === "link" ? "link" : "default"}`;
    b.dataset.action = a.id;
    if (a.order) b.dataset.order = a.order;
    if (a.menu) {
      b.setAttribute("aria-haspopup", "menu");
      b.setAttribute("aria-expanded", "false");
      b.append(a.label.replace(/ ▾$/, ""));
      const caret = document.createElement("span");
      caret.setAttribute("aria-hidden", "true");
      caret.textContent = " ▾";
      b.append(caret);
    } else {
      b.textContent = a.label;
    }
    b.addEventListener("click", () => onAction(route, a.id, a.order, b));
    return b;
  }

  function ensureStrip(route, anchors) {
    if (!strip) {
      strip = document.createElement("div");
      strip.id = STRIP_ID;
      strip.className = "ghso-strip";
      strip.setAttribute("role", "region");
      strip.setAttribute("aria-label", "List order");
      strip.innerHTML = '<span class="ghso-text"></span><div class="ghso-actions"></div>';
    }
    const point = insertionPoint(anchors.search);
    if (strip.previousElementSibling !== point.after || !strip.isConnected) point.after.after(strip);
    strip.classList.toggle("ghso-in-gap", point.gap);
    observe(anchors.search);
    sizeStrip();
  }

  function renderStrip(route, state) {
    const key = JSON.stringify([route.key, route.list, state.kind, state.parts, state.actions]);
    if (strip.dataset.key === key) return;
    const hadFocus = strip.contains(document.activeElement) && document.activeElement.closest(".ghso-menu") === null;
    const focused = hadFocus ? document.activeElement.dataset.action : null;
    strip.dataset.key = key;
    const text = strip.querySelector(".ghso-text");
    text.replaceChildren(...state.parts.map((p) => {
      if (!p.b) return document.createTextNode(p.t);
      const s = document.createElement("strong");
      s.textContent = p.t;
      return s;
    }));
    if (state.kind === "applied" || state.kind === "cleared") text.setAttribute("role", "status");
    else text.removeAttribute("role");
    const actions = strip.querySelector(".ghso-actions");
    actions.replaceChildren(...state.actions.map((a) => buildButton(a, route)));
    if (menuAnchor && !actions.querySelector(`[data-action="${menuAnchor}"]`)) {
      const inMenu = strip.querySelector(".ghso-menu")?.contains(document.activeElement);
      closeMenu(false);
      if (inMenu) actions.querySelector("button")?.focus();
    } else if (menuAnchor && menuEl()) {
      // The buttons were rebuilt under an open menu: its button must keep saying so.
      actions.querySelector(`[data-action="${menuAnchor}"]`).setAttribute("aria-expanded", "true");
    }
    if (hadFocus) (actions.querySelector(`[data-action="${focused}"]`) || actions.querySelector("button"))?.focus();
  }

  // --- the menu ---------------------------------------------------------------------------

  function menuEl() {
    return strip?.querySelector(".ghso-menu") || null;
  }

  function closeMenu(returnFocus) {
    const menu = menuEl();
    if (menu) {
      const btn = strip.querySelector(`[data-action="${menuAnchor}"]`);
      menu.remove();
      if (btn) btn.setAttribute("aria-expanded", "false");
      if (returnFocus && btn) btn.focus();
    }
    menuAnchor = "";
    document.removeEventListener("pointerdown", onOutside, true);
    window.removeEventListener("resize", onResize);
  }
  const onOutside = (e) => {
    if (strip && !strip.contains(e.target)) closeMenu(false);
  };
  const onResize = () => closeMenu(false);

  function showingOrder() {
    const s = currentSort();
    return s.kind === "order" ? s.order : "newest";
  }

  const SVG_NS = "http://www.w3.org/2000/svg";
  // Octicon "check" (16px), drawn here so nothing is fetched.
  const CHECK_PATH = "M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z";

  function icon(cls, size) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", cls);
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "currentColor");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", CHECK_PATH);
    svg.append(path);
    return svg;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // A menu row: a 16px slot (the check icon of a radio, the box of the checkbox, empty for an item) and the label.
  function menuRow(role, label, attrs, lead) {
    const b = el("button", "ghso-row");
    b.type = "button";
    b.setAttribute("role", role);
    b.tabIndex = -1;
    for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
    const slot = el("span", "ghso-lead");
    slot.setAttribute("aria-hidden", "true");
    if (lead) slot.append(lead);
    b.append(slot, el("span", "ghso-label", label));
    return b;
  }

  // The checkbox's square: the tick exists only while it is checked, never the radio's check icon.
  function setBox(box, checked) {
    box.querySelector(".ghso-tick")?.remove();
    if (checked) box.append(icon("ghso-tick", 12));
  }

  // One branch per row kind of M.menuView(): the menu is exactly that list.
  function renderMenu(rows, label) {
    const menu = el("div", "ghso-menu");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", label);
    let group = null;
    for (const r of rows) {
      if (r.kind !== "radio") group = null;
      if (r.kind === "title") {
        const t = el("div", "ghso-title", r.text);
        t.setAttribute("role", "none");
        t.setAttribute("aria-hidden", "true");
        menu.append(t);
      } else if (r.kind === "heading") {
        group = el("div");
        group.setAttribute("role", "group");
        group.setAttribute("aria-labelledby", r.id);
        const h = el("div", "ghso-menu-h", r.text);
        h.id = r.id;
        group.append(h);
        menu.append(group);
      } else if (r.kind === "radio") {
        (group || menu).append(menuRow("menuitemradio", r.text, { [`data-${r.group}`]: r.value, "aria-checked": String(r.checked) }, r.checked ? icon("ghso-check", 16) : null));
      } else if (r.kind === "separator") {
        menu.append(document.createElement("hr"));
      } else if (r.kind === "checkbox") {
        const box = el("span", "ghso-box");
        setBox(box, r.checked);
        const attrs = { "aria-checked": String(r.checked), "aria-describedby": r.describedBy, "data-global": "1" };
        if (r.disabled) attrs["aria-disabled"] = "true";
        menu.append(menuRow("menuitemcheckbox", r.text, attrs, box));
      } else if (r.kind === "help") {
        const h = el("div", "ghso-help", r.text);
        h.id = r.id;
        menu.append(h);
      } else if (r.kind === "item") {
        menu.append(menuRow("menuitem", r.text, { [`data-${r.id}`]: "1" }));
      }
    }
    return menu;
  }

  function toggleMenu(route, button, action) {
    if (menuAnchor === action) return closeMenu(true);
    closeMenu(false);
    menuAnchor = action;
    button.setAttribute("aria-expanded", "true");
    const cur = showingOrder();
    const rows = M.menuView({ list: route.list, repo: route.repo, showing: cur, global: !!store[route.list].global });
    const menu = renderMenu(rows, rows[0].text);
    menu.addEventListener("click", (e) => onMenuClick(e, route, cur));
    menu.addEventListener("keydown", (e) => onMenuKey(e));
    strip.append(menu);
    place(menu, button);
    document.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("resize", onResize);
    (menu.querySelector('[aria-checked="true"]') || menu.querySelector("button"))?.focus();
  }

  // Primer's anchored-overlay rule: below the button, its left edge on the button's left edge, flipped to end on
  // the button's right edge when it would run past the window, then clamped 8px inside the window.
  function place(menu, button) {
    const sr = strip.getBoundingClientRect();
    const br = button.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const mw = menu.offsetWidth;
    let left = br.left;
    if (left + mw > vw - 8) left = br.right - mw;
    left = Math.max(8, Math.min(left, vw - 8 - mw));
    menu.style.left = `${left - sr.left - strip.clientLeft}px`;
    menu.style.top = `${br.bottom - sr.top - strip.clientTop + 4}px`;
  }

  function onMenuClick(e, route, cur) {
    const item = e.target.closest("button");
    if (!item) return;
    if (item.dataset.reset) {
      closeMenu(false);
      return void reset(route);
    }
    if (item.dataset.global) {
      if (item.getAttribute("aria-disabled") === "true") return;
      const on = item.getAttribute("aria-checked") !== "true";
      item.setAttribute("aria-checked", String(on));
      setBox(item.querySelector(".ghso-box"), on);
      save(M.setGlobal(store, route.list, on ? cur : null)).then(schedule);
      return;
    }
    if (!item.dataset.by && !item.dataset.dir) return;
    const m = M.menuState(cur);
    const next = M.menuOrder(item.dataset.by || m.by, item.dataset.dir || m.dir);
    const anchor = strip.querySelector(`[data-action="${menuAnchor}"]`);
    closeMenu(false);
    // The order already showing: nothing to store, so no repository entry shadows a global order.
    if (next === cur) return void anchor?.focus();
    // Nothing is stored and Newest is showing: there is nothing to pick or to clear.
    if (next === "newest" && cur === "newest" && !M.effectiveOrder(store, route.list, route.key)) return void anchor?.focus();
    pick(route, next);
  }

  function onMenuKey(e) {
    // A disabled row stays in the arrow order (it is announced as unavailable); a click on it does nothing.
    const items = [...menuEl().querySelectorAll("button")];
    const at = items.indexOf(document.activeElement);
    const move = (i) => { e.preventDefault(); items[(i + items.length) % items.length]?.focus(); };
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
    else if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(items.length - 1);
    else if (e.key === "Tab") closeMenu(false);
  }

  // --- the scan --------------------------------------------------------------------------------

  function teardown() {
    closeMenu(false);
    strip?.remove();
    strip = null;
    resizeObserver?.disconnect();
    resizeObserver = null;
    observed = null;
  }

  async function sync() {
    if (!extensionAlive()) return;
    await ready;
    const route = M.parseRoute(location.pathname);
    trackArrival();
    if (!enabled) {
      // Switching the feature on later is not an arrival: it must never navigate an open list.
      arrival.done = true;
      return teardown();
    }
    if (!route) return teardown();
    if (strip && strip.dataset.list && strip.dataset.list !== `${route.key}|${route.list}`) teardown();
    const anchors = findAnchors(route.list);
    const effective = M.effectiveOrder(store, route.list, route.key);
    const decision = M.shouldApply({ route, search: location.search, recognised: !!anchors, effective, done: arrival.done });
    if (decision.apply) {
      arrival.done = true;
      return go(M.buildUrl(here(), route, effective.order), "apply");
    }
    if (decision.reason !== "unrecognised") arrival.done = true;
    if (!anchors) return teardown(); // no anchor: no strip, retry on the next scan
    const state = M.stripState({
      list: route.list,
      repo: route.repo,
      S: currentSort(),
      E: effective,
      global: store[route.list].global,
      applied: arrival.applied,
      cleared: arrival.cleared,
    });
    if (!state) return teardown();
    ensureStrip(route, anchors);
    strip.dataset.list = `${route.key}|${route.list}`;
    renderStrip(route, state);
  }

  let timer;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(sync, 150);
  }

  document.addEventListener("turbo:load", schedule);
  document.addEventListener("turbo:render", schedule);
  document.addEventListener("pjax:end", schedule);
  window.addEventListener("popstate", schedule);
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) {
      lastPath = null;
      schedule();
    }
  });
  try {
    window.navigation?.addEventListener("currententrychange", schedule);
  } catch {}

  chrome.storage.onChanged.addListener((changes) => {
    if (!extensionAlive()) return;
    if (changes[KEY_ENABLED]) enabled = changes[KEY_ENABLED].newValue !== false;
    if (changes[KEY_ORDERS]) store = M.normalizeStore(changes[KEY_ORDERS].newValue);
    if (changes[KEY_ENABLED] || changes[KEY_ORDERS]) schedule();
  });

  // React re-renders the list page and may drop our node, or bring an anchor late: watch the document.
  // sync() is idempotent, so our own mutations settle after one more pass.
  const observer = new MutationObserver((records) => {
    if (!extensionAlive()) return observer.disconnect();
    if (strip && records.every((r) => strip.contains(r.target))) return;
    if (M.parseRoute(location.pathname) || strip) schedule();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-label", "aria-labelledby", "role"] });

  let lastUrl = location.href;
  const pollId = setInterval(() => {
    if (!extensionAlive()) return clearInterval(pollId);
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      schedule();
    }
  }, 800);

  schedule();
})();
