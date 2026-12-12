// features/html-preview/content.js — renders HTML files instead of
// leaving them as plain source:
//
//  - On a pull request's "Files changed" page, a globe button next to
//    each HTML file's "..." (More options) menu opens the rendered file
//    in a new tab.
//  - On a single file's blob page, a "Preview" tab next to Code/Blame
//    renders the file inline, the same way GitHub already does for
//    Markdown.
//
// Both reuse the same background fetch (see background/html-preview.js) and
// hand the result off to preview.html/preview.js to actually render — this
// file only ever embeds that page (as its own tab, or as a "bare" inline
// iframe here), it never touches the previewed file's HTML directly. See
// sandbox.js for where and why that content is actually isolated.

(function () {
  const STORAGE_KEY = "ghhpEnabled";

  function extensionAlive() {
    try {
      return !!(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function debounce(fn, ms) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  function isHtmlPath(path) {
    return /\.html?$/i.test(path || "");
  }

  // Icon-only controls carry their real label as aria-label (screen
  // readers), a tooltip title, or — increasingly, since GitHub moved
  // several icon buttons (like "More options") to Primer's TooltipV2 —
  // aria-labelledby pointing at a separate visually-hidden span that
  // holds the actual label text. Any of these is a much better anchor
  // than a class name, which is the closest thing to "visible text" an
  // icon-only button otherwise has.
  function accessibleName(el) {
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent || "")
        .join(" ")
        .trim();
      if (text) return text;
    }
    return (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "").trim();
  }

  // GitHub commonly keeps a hidden legacy/responsive-breakpoint copy of
  // a control alongside the one actually on screen — accessibleName()
  // alone can't tell them apart, so anything anchored on visible text
  // needs this to avoid also matching the hidden twin.
  function isVisible(el) {
    return !!el.offsetParent;
  }

  function globeIconHtml() {
    return `
      <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.1" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25"></circle>
        <ellipse cx="8" cy="8" rx="2.6" ry="6.25"></ellipse>
        <line x1="1.9" y1="8" x2="14.1" y2="8"></line>
        <line x1="2.7" y1="4.6" x2="13.3" y2="4.6"></line>
        <line x1="2.7" y1="11.4" x2="13.3" y2="11.4"></line>
      </svg>`;
  }

  // `segments` carries the raw, unsplit /blob/<rest> path when the ref
  // itself might contain a slash (branch names like "feature/x" make the
  // ref/path boundary ambiguous from the URL alone — see parseBlobUrl and
  // background/html-preview.js, which does the actual resolving).
  function previewUrl({ owner, repo, ref, path, segments, bare }) {
    const url = new URL(chrome.runtime.getURL("features/html-preview/preview.html"));
    url.searchParams.set("owner", owner);
    url.searchParams.set("repo", repo);
    if (segments) url.searchParams.set("segments", segments.join("/"));
    else {
      url.searchParams.set("ref", ref);
      url.searchParams.set("path", path);
    }
    if (bare) url.searchParams.set("bare", "1");
    return url.toString();
  }

  // --- PR "Files changed" page ---------------------------------------

  // GitHub renamed this tab's route from /files to /changes at some
  // point — accept both since old links/bookmarks can still land on the
  // former before GitHub's own client-side redirect kicks in.
  function isFilesChangedPage() {
    return /\/pull\/\d+\/(files|changes)/.test(location.pathname);
  }

  // Nothing on this page links to a blob anymore, so there's no ref to
  // read either — but the PR header's "<base> wants to merge ... from
  // <head>" line still links each side to its branch's /tree/ root, and
  // that owner/repo/branch is exactly what the Contents API needs as
  // `ref` (a branch name works as well as a commit sha). Reading it from
  // here rather than resolving it through the Pull Requests API also
  // gets forked PRs right for free: the head branch can live in a
  // different repo than the one this page's URL is for.
  function findHeadRepo() {
    const seen = [];
    for (const a of document.querySelectorAll('a[href*="/tree/"]')) {
      const href = a.getAttribute("href");
      if (!seen.includes(href)) seen.push(href);
      if (seen.length >= 2) break;
    }
    const m = seen[1] && /^\/([^/]+)\/([^/]+)\/tree\/(.+)$/.exec(seen[1]);
    return m ? { owner: m[1], repo: m[2], branch: decodeURIComponent(m[3]) } : null;
  }

  // GitHub's redesigned diff viewer no longer links each file's name to
  // its blob (only to an in-page #diff-<hash> anchor), so there's no
  // href left to read a path or ref from. The file's <h3> heading in the
  // header still carries the full path (wrapped in invisible bidi marks
  // GitHub adds around it) — and unlike the "Expand all lines" fallback
  // below, it's there even when the diff itself is collapsed behind a
  // "Large diffs are not rendered by default" placeholder.
  function findFilePath(scope) {
    const code = scope.querySelector('[class*="file-name"] code');
    if (code) {
      const path = code.textContent.replace(/[‎‏]/g, "").trim();
      if (path) return path;
    }
    const btn = Array.from(scope.querySelectorAll("button")).find((el) =>
      /^expand all lines:/i.test(accessibleName(el))
    );
    return btn ? accessibleName(btn).replace(/^expand all lines:\s*/i, "") : null;
  }

  function findCopyNameButton(scope) {
    // Same hidden-duplicate trap as the kebab itself (see isVisible's
    // use in injectDiffPreviewButtons): `scope` can contain two matching
    // "Copy file name" buttons, one of them permanently offsetParent-
    // hidden. Anchoring our button on whichever comes first in document
    // order — confirmed live to be the hidden one — planted it
    // out of sight even after the kebab-selection fix picked the
    // visible kebab, since this lookup ran independently of that.
    return Array.from(scope.querySelectorAll("button")).find(
      (el) => isVisible(el) && /^copy file name to clipboard$/i.test(accessibleName(el))
    );
  }

  function findKebabButtons() {
    return Array.from(document.querySelectorAll("summary, button")).filter((el) =>
      /^more options$/i.test(accessibleName(el))
    );
  }

  function injectDiffPreviewButtons() {
    const head = findHeadRepo();
    const injectedPaths = new Set(
      Array.from(document.querySelectorAll(".ghhp-preview-btn"), (b) => b.dataset.ghhpPath)
    );

    for (const kebab of findKebabButtons()) {
      const anchor = kebab.closest("details") || kebab;
      const row = anchor.parentElement;
      if (!row) continue;

      // The "Expand all lines" button that carries this file's full path
      // usually isn't in the exact same row as the kebab, but it is a
      // nearby ancestor — climbing to the whole file header/card is
      // enough to find it without also picking up a sibling file's.
      const scope =
        row.closest('[data-tagsearch-path], [id^="diff-"], .file, .file-header')?.parentElement ||
        row.closest('[data-tagsearch-path], [id^="diff-"], .file, .file-header') ||
        row;

      // "skip" means this scope was already confirmed not to be an HTML
      // file — permanent, since that can't change. Left unmarked (and
      // retried on the next scan) whenever the path isn't resolvable
      // yet, e.g. during progressive/lazy diff rendering.
      if (scope.dataset.ghhpChecked === "skip") continue;

      const path = findFilePath(scope);
      if (!path) continue; // not resolvable yet — retry on the next scan
      if (!isHtmlPath(path)) {
        scope.dataset.ghhpChecked = "skip";
        continue;
      }

      // GitHub really does render two matching kebabs for the same file
      // side by side — confirmed live: one a permanently-hidden legacy/
      // responsive-breakpoint duplicate of the whole file header, not
      // just of the kebab itself, offsetParent-hidden regardless of how
      // long this waits. Skipping (never marking) an invisible one here
      // lets a visible sibling still get processed later in this exact
      // scan instead of losing the path to whichever happened to come
      // first in document order — the hidden one, in practice, which
      // otherwise plants the button somewhere the user can never see,
      // permanently, since path-based dedup below would then also
      // consider it already handled.
      if (!isVisible(kebab)) continue;

      // Dedupe by the resolved file path rather than by DOM identity
      // (`scope`/`row`): a re-render can wipe a previously-injected
      // button without touching `scope` itself, and checking the live
      // DOM for a button that already carries this same path — gathered
      // once above before this loop mutates it — sidesteps guessing
      // which DOM node is "the" one to mark and stays correct across
      // that.
      if (injectedPaths.has(path)) continue;
      if (!head) continue; // couldn't read the head branch yet — retry on the next scan

      const { owner, repo, branch } = head;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "ghhp-preview-btn";
      btn.dataset.ghhpPath = path;
      btn.title = "Preview rendered HTML";
      btn.setAttribute("aria-label", "Preview rendered HTML");
      btn.innerHTML = globeIconHtml();
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        window.open(previewUrl({ owner, repo, ref: branch, path }), "_blank", "noopener");
      });
      // Next to the filename itself, right after "Copy file name to
      // clipboard" — that section spaces its buttons with individual
      // margins rather than a flex gap, so ours carries the matching
      // margin in content.css instead of relying on the parent for it.
      const copyBtn = findCopyNameButton(scope);
      if (copyBtn) copyBtn.insertAdjacentElement("afterend", btn);
      else row.insertBefore(btn, row.firstChild); // fallback: previous spot, before "Viewed"
      injectedPaths.add(path);
    }
  }

  // --- Single-file blob page ------------------------------------------

  // A branch name can itself contain a slash ("feature/x"), which makes
  // the exact ref/path split genuinely ambiguous from the URL alone —
  // `ref`/`path` below are only a naive first guess (first segment is
  // the ref), good enough for the isHtmlPath check and as a stable
  // per-URL dedup key, but `segments` (the untouched, unsplit list) is
  // what actually goes into the fetch — background/html-preview.js
  // resolves the real split against the Contents API.
  function parseBlobUrl() {
    const m = location.pathname.match(/^\/([^/]+)\/([^/]+)\/(blob|blame)\/(.+)$/);
    if (!m) return null;
    const segments = m[4].split("/").map(decodeURIComponent);
    return { owner: m[1], repo: m[2], route: m[3], ref: segments[0], path: segments.slice(1).join("/"), segments };
  }

  // GitHub's own "Code | Preview" toggle for Markdown files is exactly
  // the pattern this mirrors for HTML — found the same way, by the
  // visible name of the tabs rather than a class name that could easily
  // be specific to that toggle's own React component.
  function findCodeBlameTabs() {
    const tabs = Array.from(document.querySelectorAll('[role="tab"], a, button'));
    const codes = tabs.filter((el) => isVisible(el) && accessibleName(el).toLowerCase() === "code");
    const blames = tabs.filter((el) => isVisible(el) && accessibleName(el).toLowerCase() === "blame");
    // Anchor on "Blame" first: the repo's own top nav has a "Code" tab too
    // (Code | Issues | Pull requests | ...), so picking the first "Code"
    // match in document order can land on that instead of the blob
    // view's own toggle. "Blame" only exists on the blob view, so walking
    // up from it to the nearest ancestor that also contains a "Code"
    // reliably finds the real pair.
    for (const blame of blames) {
      let container = blame.parentElement;
      while (container) {
        const code = codes.find((el) => container.contains(el));
        if (code) return { container, code, blame };
        container = container.parentElement;
      }
    }
    return null;
  }

  // Our "Preview" list and GitHub's own Code|Blame list are deliberately
  // two separate <ul>s (see injectBlobPreviewTab for why), so the single
  // continuous pill is an illusion: content.css squares off the two
  // corners where they touch, which only reads as one shape if literally
  // nothing sits between them. The toolbar row they share can space its
  // children with a flex `gap` we neither set nor can predict, so measure
  // whatever is actually rendered between the two and pull ours right by
  // exactly that much. Re-measured on every tick rather than once, since
  // a zoom or font-size change moves it and the lists start out 0x0 while
  // the page is still laying out; the correction converges instead of
  // accumulating, because once the gap measures 0 the margin stops
  // changing.
  function joinTabLists(ourList) {
    const realList = ourList && ourList.nextElementSibling;
    if (!realList || realList.tagName !== "UL") return null;
    const gap = realList.getBoundingClientRect().left - ourList.getBoundingClientRect().right;
    if (Math.abs(gap) >= 0.5) {
      const current = parseFloat(ourList.style.marginRight) || 0;
      ourList.style.marginRight = `${current - gap}px`;
    }
    return gap;
  }

  let blobKey = null;
  let blobTabs = null;

  // Preview is the default tab for an HTML file, but not when the user
  // just asked for the code: clicking "Code" on the Blame page lands on
  // the blob route, where forcing Preview would show the rendered page
  // after they chose Code. The Blame page has none of our controls, so
  // remember the click here (capture phase, ahead of GitHub's own
  // handlers) and let the next blob render skip the auto-select.
  const CODE_CLICK_WINDOW_MS = 5000;
  let codeClickedAt = 0;
  document.addEventListener(
    "click",
    (e) => {
      const el = e.target instanceof Element ? e.target.closest("a, button") : null;
      if (el && el.textContent.trim() === "Code" && el.closest("ul[aria-label]")) codeClickedAt = Date.now();
    },
    true
  );

  // --- Focus mode ("Expand preview to fill the window") -------------------
  //
  // An expand button in the file header's right-hand actions, next to
  // Raw / Copy raw file / Download raw file (and, below 360px of viewport
  // where that row has no room, in the panel's own corner) restyles the existing preview panel to cover the viewport, under an
  // Exit bar. The iframe is never moved or re-created — that would reload
  // the document and lose its scroll — so everything else is added around
  // it: a bar before it, a focus guard after it, a placeholder before the
  // panel that keeps GitHub's page the same length. All of it is undone by
  // exitFocusMode(), which every teardown path calls.
  const EXPAND_LABEL = "Expand preview to fill the window";
  const EXIT_LABEL = "Exit expanded preview";
  const DIALOG_LABEL = "Expanded HTML preview";

  const ICON_FULL =
    '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M1.75 10a.75.75 0 0 1 .75.75v2.5c0 .138.112.25.25.25h2.5a.75.75 0 0 1 0 1.5h-2.5A1.75 1.75 0 0 1 1 13.25v-2.5a.75.75 0 0 1 .75-.75Zm12.5 0a.75.75 0 0 1 .75.75v2.5A1.75 1.75 0 0 1 13.25 15h-2.5a.75.75 0 0 1 0-1.5h2.5a.25.25 0 0 0 .25-.25v-2.5a.75.75 0 0 1 .75-.75ZM2.75 2.5a.25.25 0 0 0-.25.25v2.5a.75.75 0 0 1-1.5 0v-2.5C1 1.784 1.784 1 2.75 1h2.5a.75.75 0 0 1 0 1.5ZM10.75 1h2.5c.966 0 1.75.784 1.75 1.75v2.5a.75.75 0 0 1-1.5 0v-2.5a.25.25 0 0 0-.25-.25h-2.5a.75.75 0 0 1 0-1.5Z"></path></svg>';
  const ICON_NORMAL =
    '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M10.75 1a.75.75 0 0 1 .75.75v1.5c0 .138.112.25.25.25h1.5a.75.75 0 0 1 0 1.5h-1.5A1.75 1.75 0 0 1 10 3.25v-1.5a.75.75 0 0 1 .75-.75Zm-5.5 0a.75.75 0 0 1 .75.75v1.5A1.75 1.75 0 0 1 4.25 5h-1.5a.75.75 0 0 1 0-1.5h1.5a.25.25 0 0 0 .25-.25v-1.5A.75.75 0 0 1 5.25 1ZM1 10.75a.75.75 0 0 1 .75-.75h1.5c.966 0 1.75.784 1.75 1.75v1.5a.75.75 0 0 1-1.5 0v-1.5a.25.25 0 0 0-.25-.25h-1.5a.75.75 0 0 1-.75-.75Zm9 1c0-.966.784-1.75 1.75-1.75h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v1.5a.75.75 0 0 1-1.5 0Z"></path></svg>';

  // Set while the mode is open: { panel, frame, placeholder, bar, guards,
  // exitBtn, scrollY, url, onKey, onFocusIn }.
  let focusState = null;
  // The two expand buttons of the current blob page (toolbar and corner twin).
  let expandBtns = null;

  function isShown(el) {
    return !!el && el.isConnected && (typeof el.checkVisibility === "function" ? el.checkVisibility() : !!el.offsetParent);
  }

  function makeExpandButton(kind) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `ghhp-expand ghhp-expand-${kind}`;
    if (kind === "toolbar") btn.id = "ghhp-expand";
    btn.title = EXPAND_LABEL;
    btn.setAttribute("aria-label", EXPAND_LABEL);
    btn.innerHTML = ICON_FULL;
    return btn;
  }

  // The item of GitHub's right-hand file actions row that holds the "Raw"
  // link: the anchor the toolbar expand button follows. Found by visible
  // text and href, never by class: the Raw link, then up to the first
  // ancestor that also holds the "Edit and raw actions" text (the row);
  // the item is the row's child that contains the link. Signed in, that
  // item also holds the "Edit this file" pencil, so the button lands after
  // the whole group. Returns null when the row is not there (yet): the
  // caller then inserts nothing and the next scan retries — never another
  // container.
  function findRawActionsItem() {
    const hasText = (el, text) =>
      (el.textContent || "").includes(text) || !!el.querySelector(`[aria-label="${text}"], [title="${text}"]`);
    for (const link of document.querySelectorAll('a[href*="/raw/"]')) {
      if (link.textContent.trim() !== "Raw" || link.closest("#ghhp-blob-panel")) continue;
      for (let row = link.parentElement; row && row !== document.body; row = row.parentElement) {
        if (row.querySelector('ul[aria-label="File view"]')) break; // too high: the whole header row
        if (!hasText(row, "Edit and raw actions")) continue;
        let item = link;
        while (item.parentElement !== row) item = item.parentElement;
        return item;
      }
    }
    return null;
  }

  // Puts the toolbar expand button back as the next sibling of the Raw
  // item when it is missing or GitHub re-rendered the row without it.
  // Idempotent; does nothing without the anchor.
  function attachToolbarExpand() {
    if (!expandBtns) return;
    const anchor = findRawActionsItem();
    if (anchor && expandBtns.toolbar.previousElementSibling !== anchor) {
      anchor.insertAdjacentElement("afterend", expandBtns.toolbar);
    }
  }

  // "<repo>/<path>" for the Exit bar. A ref can contain a slash, so the
  // ref/path split comes from GitHub's page title ("<repo>/<path> at <ref>
  // · <owner>/<repo>") when it agrees with the URL, else from the first
  // segment.
  function displayPath(info) {
    const joined = info.segments.join("/");
    let path = info.segments.slice(1).join("/");
    const m = /\bat (.+?) · [^·]+/.exec(document.title || "");
    if (m && joined.startsWith(`${m[1]}/`)) path = joined.slice(m[1].length + 1);
    return `${info.repo}/${path}`;
  }

  function enterFocusMode(ctx) {
    if (focusState || !ctx.panel.isConnected || ctx.panel.hidden) return;
    const { panel, frame, info } = ctx;
    const doc = document.documentElement;
    const placeholder = document.createElement("div");
    placeholder.className = "ghhp-placeholder";
    const cs = getComputedStyle(panel);
    placeholder.style.height = `${panel.getBoundingClientRect().height}px`;
    placeholder.style.marginTop = cs.marginTop;
    const savedScroll = window.scrollY;

    const bar = document.createElement("div");
    bar.className = "ghhp-expand-bar";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", DIALOG_LABEL);
    const path = document.createElement("span");
    path.className = "ghhp-expand-path";
    const text = displayPath(info);
    path.textContent = text;
    path.title = text;
    const hint = document.createElement("span");
    hint.className = "ghhp-expand-hint";
    hint.innerHTML = "Press <kbd>Esc</kbd> to exit";
    const exitBtn = document.createElement("button");
    exitBtn.type = "button";
    exitBtn.className = "ghhp-exit";
    exitBtn.setAttribute("aria-label", EXIT_LABEL);
    exitBtn.innerHTML = `${ICON_NORMAL}<span>Exit</span>`;
    bar.append(path, hint, exitBtn);

    const startGuard = document.createElement("span");
    const endGuard = document.createElement("span");
    for (const g of [startGuard, endGuard]) {
      g.className = "ghhp-guard";
      g.tabIndex = 0;
    }

    panel.before(placeholder);
    panel.prepend(startGuard, bar);
    frame.after(endGuard);
    panel.classList.add("ghhp-expanded");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-label", DIALOG_LABEL);
    doc.classList.add("ghhp-scroll-lock");

    // Tab stays between the bar and the document: past the document's last
    // element it lands on the end guard (back to Exit); Shift+Tab from Exit
    // lands on the start guard (into the document).
    endGuard.addEventListener("focus", () => exitBtn.focus());
    startGuard.addEventListener("focus", () => frame.focus());
    exitBtn.addEventListener("click", () => exitFocusMode({ restoreFocus: true }));

    // While open, GitHub's own hotkeys (t, /, ?, ...) must not see the keys:
    // window capture runs before any document listener. Esc closes the mode
    // unless the preview iframe holds focus, so the document's own Esc
    // handling is never cut short. Default actions (Tab, Enter on Exit) are
    // left alone.
    const onKey = (e) => {
      e.stopPropagation();
      if (e.type === "keydown" && e.key === "Escape" && document.activeElement !== frame) {
        exitFocusMode({ restoreFocus: true });
      }
    };
    const onFocusIn = (e) => {
      if (!panel.contains(e.target)) exitBtn.focus();
    };
    for (const type of ["keydown", "keypress", "keyup"]) window.addEventListener(type, onKey, true);
    document.addEventListener("focusin", onFocusIn, true);

    focusState = { panel, frame, placeholder, bar, guards: [startGuard, endGuard], exitBtn, scrollY: savedScroll, url: location.href, onKey, onFocusIn };
    exitBtn.focus();
  }

  // Closes the mode and removes everything it added. `restoreFocus` (a user
  // exit) also puts the page scroll back and focuses whichever expand button
  // is visible at that moment; a teardown (navigation, Code, feature off)
  // leaves both alone.
  function exitFocusMode({ restoreFocus = false } = {}) {
    const st = focusState;
    if (!st) return;
    focusState = null;
    for (const type of ["keydown", "keypress", "keyup"]) window.removeEventListener(type, st.onKey, true);
    document.removeEventListener("focusin", st.onFocusIn, true);
    st.panel.classList.remove("ghhp-expanded");
    st.panel.removeAttribute("role");
    st.panel.removeAttribute("aria-modal");
    st.panel.removeAttribute("aria-label");
    st.bar.remove();
    st.guards.forEach((g) => g.remove());
    st.placeholder.remove();
    document.documentElement.classList.remove("ghhp-scroll-lock");
    if (restoreFocus) {
      window.scrollTo(0, st.scrollY); // the browser clamps it to the page's current length
      const target = [expandBtns?.toolbar, expandBtns?.corner].find(isShown);
      target?.focus({ preventScroll: true });
    }
  }

  // A panel GitHub dropped without going through our teardown must not
  // leave the scroll lock and the placeholder behind.
  function reconcileFocusMode() {
    if (focusState && (!focusState.panel.isConnected || focusState.url !== location.href)) exitFocusMode();
  }

  window.addEventListener("popstate", () => {
    exitFocusMode();
    endVisitIfMoved();
  });

  // --- Fallback to GitHub's own view ---------------------------------------
  //
  // When the preview cannot be read (F1) or its frame leaves the rendered
  // document (F2), preview.js tells this page once. The reader then gets
  // exactly what GitHub shows without the extension: Preview, its panel and
  // the expand buttons are removed, Code is selected (unless the reader is
  // already on Code or Blame), and nothing is added. `failedFile` lives in
  // memory only, so a reload or a new visit tries the preview again.
  let failedFile = null;
  // The current blob page's panel, set by injectBlobPreviewTab:
  // { key, frame, fallBack() }: `key` is the file this panel was built for.
  let blobPanelCtx = null;
  const EXTENSION_ORIGIN = (() => {
    try {
      return new URL(chrome.runtime.getURL("")).origin;
    } catch {
      return null;
    }
  })();

  // One key per file whatever the route, so Code, Blame and back stay one visit.
  function fileKey(info) {
    return info ? `${info.owner}/${info.repo}/${info.segments.join("/")}` : null;
  }

  // Another file or page: the visit ended, the next arrival tries again.
  // Called synchronously by the navigation events as well as by sync(), so
  // a quick there-and-back (faster than the debounce) is still a new visit.
  function endVisitIfMoved() {
    if (failedFile && failedFile !== fileKey(parseBlobUrl())) failedFile = null;
  }
  for (const type of ["turbo:load", "turbo:render", "pjax:end"]) document.addEventListener(type, endVisitIfMoved);

  window.addEventListener("message", (e) => {
    const ctx = blobPanelCtx;
    // Only the preview page inside our own panel may report a failure: not
    // the page's main world (origin github.com), nor the previewed document
    // (opaque origin, and a different window).
    if (!ctx || !EXTENSION_ORIGIN || e.origin !== EXTENSION_ORIGIN) return;
    if (e.source !== ctx.frame.contentWindow || e.data?.ghhpPreview !== "failed") return;
    // A report from the panel of a file the reader already left (the page
    // moved on but this panel is not rebuilt yet) says nothing about the
    // file shown now: the next scan rebuilds the panel for it.
    if (ctx.key !== fileKey(parseBlobUrl())) return;
    failedFile = ctx.key;
    ctx.fallBack();
    removeBlobControls();
  });

  // Removes everything injectBlobPreviewTab added — the whole tab list
  // (not just the button inside it, or an empty <ul> is left behind) and
  // the panel — and gives the code section back if Preview had hidden it.
  function removeBlobControls() {
    exitFocusMode();
    document.querySelectorAll(".ghhp-expand").forEach((b) => b.remove());
    expandBtns = null;
    document.querySelector("ul.ghhp-tab-list")?.remove();
    document.getElementById("ghhp-blob-tab")?.remove();
    document.getElementById("ghhp-blob-panel")?.remove();
    findBlobCodeSection()?.removeAttribute("hidden");
    blobTabs = null;
    blobPanelCtx = null;
  }

  // The section holding the file's code, which our panel takes the slot of.
  // GitHub's CSS-module class on it has been renamed before (the
  // "BlobContent-module__" prefix is gone on the live site), so match the
  // stable part of the class and fall back to the section labelled by the
  // file name. Never matches anything inside the toolbar row.
  function findBlobCodeSection() {
    return (
      document.querySelector('section[class*="blobContentSection"]') ||
      document.querySelector('section[aria-labelledby*="file-name-id"]')
    );
  }

  function injectBlobPreviewTab() {
    const info = parseBlobUrl();
    const key = info ? `${info.route}:${info.owner}/${info.repo}/${info.ref}/${info.path}` : null;
    // The Blame page keeps the same three-way toggle as the blob page, so
    // Preview doesn't vanish from it — but there it is only a link back to
    // the blob route (which opens on Preview), with no panel of its own.
    const isBlame = info?.route === "blame";

    // Preview already failed for this file during this visit: leave the
    // native view alone (nothing to rebuild, nothing to add), Blame included.
    if (failedFile && info && failedFile === fileKey(info)) {
      blobKey = null;
      removeBlobControls();
      return;
    }

    if (!info || !isHtmlPath(info.path)) {
      blobKey = null;
      // Not a blob route (e.g. the Blame page, or anywhere else) — clean
      // up deterministically instead of relying on whatever re-render
      // this other route happens to do to our injected nodes. Without
      // this, a tab/panel that survives that re-render intact keeps its
      // listeners bound to a now-stale `tabs`/`codeArea` closure from the
      // blob route, which is a worse state than just not being there.
      removeBlobControls();
      return;
    }

    // "Already rendered" means every piece is still live in the DOM: our
    // tab, our panel, and the Code/Blame buttons our click handlers are
    // bound to. If GitHub re-rendered any of them (replacing its own tab
    // list leaves our handlers on detached buttons), fall through and
    // rebuild instead of trusting the key alone.
    const ourTab = document.getElementById("ghhp-blob-tab");
    if (
      blobKey === key &&
      ourTab &&
      (isBlame || document.getElementById("ghhp-blob-panel")) &&
      blobTabs?.code.isConnected &&
      blobTabs?.blame.isConnected
    ) {
      joinTabLists(ourTab.closest("ul.ghhp-tab-list"));
      // The actions row can render after our tab, or be re-rendered without
      // the expand button: attach it (or put it back) next to Raw.
      attachToolbarExpand();
      return;
    }

    removeBlobControls();

    // Code/Blame may not be rendered yet (direct load before hydration,
    // or SPA navigation ahead of the toolbar). Leave blobKey unset so the
    // next scan retries rather than treating this URL as handled.
    const tabs = findCodeBlameTabs();
    if (!tabs) {
      blobKey = null;
      return;
    }
    blobKey = key;
    blobTabs = tabs;

    // Clone Blame's own tab so ours picks up GitHub's exact styling for
    // free, then strip it down to a plain toggle button. Crucially,
    // don't splice it into GitHub's own <ul> as a third <li>: that list
    // is a live React component, and switching to Blame re-renders it —
    // React's reconciliation removes any child it didn't create, so our
    // <li> vanished on Blame and only came back once the poller noticed
    // and re-inserted it on the next tick (confirmed by testing this).
    // A MutationObserver could put it back faster, but only *after* the
    // removal, and the observed re-render replaces the whole <ul> rather
    // than diffing its children — so there'd still be a window with no
    // Preview tab, and we'd be racing React's commit forever. A separate
    // <ul> carrying the real one's own attributes is never part of
    // React's tree at all, and the seam between the two is closed purely
    // in CSS (see joinTabLists above and content.css), which keeps the
    // one-continuous-pill look self-healing: the styling is a sibling
    // selector, so it re-applies on its own even if React swaps the real
    // <ul> for a brand new element.
    const blameItem = tabs.blame.closest("li") || tabs.blame;
    const tabItem = blameItem.cloneNode(true);
    const tab = blameItem === tabs.blame ? tabItem : tabItem.querySelector("button, a, [role='tab']") || tabItem;
    tab.id = "ghhp-blob-tab";
    tab.removeAttribute("href");
    tab.classList.add("ghhp-tab");
    // Inherited from cloning the (unselected, non-first) Blame button —
    // GitHub's own selected-and-first segment uses transparent instead,
    // so this segment doesn't draw a divider against its own edge.
    tab.style.setProperty("--separator-color", "transparent");
    // The label text sits in a nested [data-text] span for GitHub's own
    // Markdown "Preview" tab (confirmed from its real markup) rather
    // than as the button's direct text — updating that node in place
    // instead of the whole button's textContent keeps that structure,
    // in case anything else reads the data-text attribute for styling.
    const textNode = tab.querySelector("[data-text]");
    if (textNode) {
      textNode.textContent = "Preview";
      textNode.setAttribute("data-text", "Preview");
    } else {
      tab.textContent = "Preview";
    }

    const ourList = document.createElement("ul");
    for (const attr of tabs.container.attributes) {
      if (attr.name === "aria-label") continue; // ours says "HTML preview" below, not "File view"
      ourList.setAttribute(attr.name, attr.value);
    }
    ourList.classList.add("ghhp-tab-list");
    ourList.setAttribute("aria-label", "HTML preview");
    ourList.appendChild(tabItem);
    // GitHub's own Markdown "Preview" tab always comes first, before
    // Code and Blame — match that instead of appending after Blame.
    // Being the *immediately* preceding sibling also matters beyond
    // ordering: content.css squares off the real list's left corners
    // through an adjacent-sibling selector.
    tabs.container.insertAdjacentElement("beforebegin", ourList);
    joinTabLists(ourList);

    if (isBlame) {
      // Cloned from the Blame tab, which is the selected one on this page.
      tabItem.removeAttribute("data-selected");
      tab.removeAttribute("aria-current");
      tab.setAttribute("aria-pressed", "false");
      const blobPath = `/${info.owner}/${info.repo}/blob/${info.segments.map(encodeURIComponent).join("/")}`;
      if (tab.tagName === "A") {
        // A real link: GitHub's own client-side navigation handles it.
        tab.setAttribute("href", blobPath);
      } else {
        tab.addEventListener("click", (e) => {
          e.preventDefault();
          location.assign(blobPath);
        });
      }
      return;
    }

    // The actual code content lives in its own full-width section below
    // the header/toolbar row the tabs sit in (confirmed from GitHub's
    // own Markdown preview markup: a <section class="...BlobContent-
    // module__blobContentSection...">) — inserting our panel next to
    // the header instead put it inside that narrow toolbar's own layout
    // context, rendering as a small stray box instead of a proper
    // full-width pane. Anchoring on this section instead means our
    // panel takes over the same slot, at the same width, that the
    // Code/Blame view already renders in.
    const codeSection = findBlobCodeSection();
    // A full ARIA tabs implementation ties a tab to its panel via
    // aria-controls — kept as a fallback for older markup that doesn't
    // have the section above.
    const codePanelId = tabs.code.getAttribute("aria-controls");
    const codePanel = codePanelId ? document.getElementById(codePanelId) : null;
    const codeArea = codeSection || codePanel;

    // Without the code area there is no safe slot for the panel: the only
    // other anchor is the toolbar row, a flex container that squeezes the
    // panel into a thin strip. Not rendered yet (or markup we don't know),
    // so take our tab list back out and let the next scan retry.
    if (!codeArea) {
      ourList.remove();
      blobKey = null;
      blobTabs = null;
      return;
    }

    // The panel is just a cross-origin iframe onto preview.html (the
    // same page the PR "Files changed" globe button opens as its own
    // tab, in "bare" mode to skip its header bar here) — not a directly
    // injected srcdoc. An <iframe srcdoc> document inherits the CSP of
    // *this* page (github.com's own, which blocks the <base> tag a
    // relative link needs and any inline <script> in the previewed
    // file); a same-extension-origin page has no such inherited CSP.
    // The untrusted file content itself never reaches this page at
    // all — preview.js hands it off again, to the manifest-declared
    // sandbox page in sandbox.js, which is where it's actually isolated.
    const panel = document.createElement("div");
    panel.id = "ghhp-blob-panel";
    panel.className = "ghhp-panel";
    panel.hidden = true;
    // The code section carries its own margin-top to clear the sticky
    // file-header bar above it (confirmed from GitHub's own markup) —
    // our panel takes its place in the same spot when Preview is active,
    // so it needs the same offset, or its top edge sits under that bar.
    if (codeArea) panel.style.marginTop = getComputedStyle(codeArea).marginTop;
    panel.innerHTML = '<iframe class="ghhp-frame" title="HTML preview"></iframe>';
    (codeArea || tabs.container).insertAdjacentElement("afterend", panel);

    const frame = panel.querySelector("iframe");
    let loaded = false;

    // Expand control: next sibling of the Raw item in the right-hand file
    // actions, whose flex gap spaces it (see findRawActionsItem; inserted by
    // attachToolbarExpand, now or on a later scan when the row is not there
    // yet). Below 360px the row has no room, so a twin sits in the panel's
    // corner instead (CSS picks which shows).
    const expandToolbar = makeExpandButton("toolbar");
    const expandCorner = makeExpandButton("corner");
    expandBtns = { toolbar: expandToolbar, corner: expandCorner };
    attachToolbarExpand();
    panel.prepend(expandCorner);
    for (const b of [expandToolbar, expandCorner]) {
      b.hidden = true;
      b.addEventListener("click", () => enterFocusMode({ panel, frame, info }));
    }

    // This component marks the active tab with aria-pressed on the
    // button and data-selected on its <li> (confirmed from GitHub's own
    // Markdown "Preview" tab markup) — not aria-selected. Real Code and
    // Blame stay under GitHub's own control (see above); here we also
    // flip their attributes for the visual "selected" state only, since
    // we're the one hiding them — clicking either directly re-selects
    // itself through GitHub's own handler regardless.
    function showPreview() {
      tab.setAttribute("aria-pressed", "true");
      tabItem.setAttribute("data-selected", "");
      tabs.code.setAttribute("aria-pressed", "false");
      tabs.code.closest("li")?.removeAttribute("data-selected");
      tabs.blame.setAttribute("aria-pressed", "false");
      tabs.blame.closest("li")?.removeAttribute("data-selected");
      if (codeArea) codeArea.hidden = true;
      panel.hidden = false;
      expandToolbar.hidden = false;
      expandCorner.hidden = false;
      if (!loaded) {
        loaded = true;
        frame.src = previewUrl({ owner: info.owner, repo: info.repo, segments: info.segments, bare: true });
      }
    }

    // Takes the tab the user actually clicked (Code or Blame) so it's the
    // one that gets marked selected — showPreview() above always turns
    // both off, so whichever this leaves untouched would otherwise stay
    // stuck looking unselected forever after the first switch back.
    function showNative(activeTab) {
      tab.setAttribute("aria-pressed", "false");
      tabItem.removeAttribute("data-selected");
      activeTab.setAttribute("aria-pressed", "true");
      activeTab.closest("li")?.setAttribute("data-selected", "");
      exitFocusMode();
      panel.hidden = true;
      expandToolbar.hidden = true;
      expandCorner.hidden = true;
      if (codeArea) codeArea.hidden = false;
    }

    // Preview failed: if it is the selected tab, select Code (which also
    // leaves focus mode); on Code or Blame that view stays as it is.
    blobPanelCtx = {
      key: fileKey(info),
      frame,
      fallBack() {
        if (!panel.hidden) showNative(tabs.code);
      },
    };

    tab.addEventListener("click", (e) => {
      e.preventDefault();
      showPreview();
    });
    tabs.code.addEventListener("click", () => {
      if (!panel.hidden) showNative(tabs.code);
    });
    tabs.blame.addEventListener("click", () => {
      if (!panel.hidden) showNative(tabs.blame);
    });

    // Preview is the default landing tab for this file type, same as
    // it is for Markdown — no reason to make the user click through to
    // it every time — unless the user just picked Code (see above), in
    // which case the panel stays hidden and the native code view stays.
    if (Date.now() - codeClickedAt > CODE_CLICK_WINDOW_MS) showPreview();
  }

  // Undoes injectDiffPreviewButtons/injectBlobPreviewTab's DOM changes —
  // called when the feature is switched off from Settings while a
  // matching page is already open, so the injected controls (and their
  // still-live click handlers) don't linger until the next reload.
  function teardown() {
    // Nothing to undo on `scope.dataset.ghhpChecked` here: it only ever
    // holds "skip" (this file isn't HTML, which stays true regardless
    // of whether the feature is on), never a "this has a button" state
    // — injectDiffPreviewButtons re-derives that by querying the live
    // DOM for `.ghhp-preview-btn` instead, so removing those is enough.
    document.querySelectorAll(".ghhp-preview-btn").forEach((btn) => btn.remove());
    removeBlobControls();
    blobKey = null;
  }

  // The manifest injects this script on every github.com page: Chrome
  // decides that once per full page load, so a script limited to the
  // pull-request and blob URLs would never run after a client-side
  // navigation from any other page. Cheap early exit for everything else.
  function isRelevantPage() {
    return (
      isFilesChangedPage() ||
      !!parseBlobUrl() ||
      !!document.querySelector(".ghhp-preview-btn, ul.ghhp-tab-list, #ghhp-blob-panel")
    );
  }

  async function sync() {
    if (!extensionAlive()) return;
    reconcileFocusMode();
    endVisitIfMoved();
    if (!isRelevantPage()) return;
    const { [STORAGE_KEY]: enabled } = await chrome.storage.local.get(STORAGE_KEY);
    if (enabled === false) {
      teardown();
      return;
    }

    if (isFilesChangedPage()) {
      injectDiffPreviewButtons();
    }
    injectBlobPreviewTab();
  }

  // Re-run on GitHub's SPA navigations. Diffs and file lists on the
  // "Files changed" page can also load progressively without a URL
  // change (pagination, "Load diff"), so the polling fallback re-scans
  // on every tick, not just on a URL change — cheap since
  // injectDiffPreviewButtons/injectBlobPreviewTab both skip work that's
  // already done.
  const debouncedSync = debounce(sync, 200);
  document.addEventListener("turbo:load", debouncedSync);
  document.addEventListener("turbo:render", debouncedSync);
  document.addEventListener("pjax:end", debouncedSync);

  chrome.storage.onChanged.addListener((changes) => {
    if (extensionAlive() && changes[STORAGE_KEY]) debouncedSync();
  });

  let lastUrl = location.href;
  setInterval(() => {
    if (!extensionAlive()) return;
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      debouncedSync();
    } else {
      sync();
    }
  }, 800);

  sync();
})();
