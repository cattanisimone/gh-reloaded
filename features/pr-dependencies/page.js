// features/pr-dependencies/page.js — what "PR dependencies" reads from the pull request page, one function per
// anchor, kept apart so a test covers each one. Exposed as globalThis.GHPD_PAGE. Reads only: nothing here changes
// the page.
//
// Anchors, from the plan's table (live probe of public pull requests):
//  - merge box: found from its visible name "Merge info". Live (measured signed in, 1440px) that name is a visually
//    hidden heading inside an unbordered wrapper (832px at x152) and is a SIBLING of the bordered box (816px at x168,
//    border 1px), not an ancestor and with no aria-label; so the box is the first bordered element that follows the
//    name inside its closest ancestor that holds one (at most 3 levels up), or that is the name's own element
//    (aria-label) or contains it. Measured, not by a class. It is NOT inside `.discussion-timeline-actions`, which
//    holds only the deployments box, so that class is not an anchor;
//  - insertion point: the merge box, or the closest ancestor of it that has something in the flow before it and is
//    not a row (a flex row or a grid would squeeze the card): the card goes right before that element, so the
//    git-merge icon beside the box stays level with the merge box, not with the card (live: the wrapper);
//  - state: the visible text of the header's state label ([class*="StateLabel"]);
//  - base branch: the first /tree/ link of the header sentence "… into <base> from <head>";
//  - native stack: GitHub's header stack badge (aria-label "Navigate pull request stack…", or a class that contains
//    "stackBadge", matched on its stable middle);
//  - closing issues: the sidebar item whose heading text is "Development";
//  - description: the first .js-comment-body (the opening comment).
// A missing anchor answers null / "unknown": the caller does nothing and tries again on the next scan.

(function () {
  const MERGE_NAME = "Merge info";

  // The header state label: Open, Draft, Merged or Closed (lower-cased), or null when the page does not show one yet.
  // The first label in document order is the header's: the timeline comes after it.
  function state() {
    for (const el of document.querySelectorAll('[class*="StateLabel"]')) {
      const t = (el.textContent || "").trim().toLowerCase();
      if (t === "open" || t === "draft" || t === "merged" || t === "closed") return t;
      if (t) return null; // a label we do not know the meaning of: wait, never request
    }
    return null;
  }

  // The header block that holds the state label and the "… into base from head" sentence.
  function headerOf() {
    const label = document.querySelector('[class*="StateLabel"]');
    if (!label) return null;
    return label.closest("#partial-discussion-header") || label.closest(".gh-header-meta") || label.parentElement?.parentElement || label.parentElement;
  }

  // GitHub's native stack: "badge" when the header shows its badge, "none" when the header is on the page without
  // one, "unknown" when the header cannot be found (nothing can be said).
  function stack() {
    const head = headerOf();
    if (!head) return "unknown";
    if (head.querySelector('button[aria-label^="Navigate pull request stack"], a[aria-label^="Navigate pull request stack"], [class*="stackBadge"]')) return "badge";
    return "none";
  }

  // The base branch of the "wants to merge … into <base> from <head>" sentence: the first link to /tree/….
  function base(owner, repo) {
    const head = headerOf();
    if (!head) return null;
    const prefix = `/${owner}/${repo}/tree/`.toLowerCase();
    for (const a of head.querySelectorAll('a[href*="/tree/"]')) {
      const path = (a.getAttribute("href") || "").replace(/^https:\/\/github\.com/, "");
      if (!path.toLowerCase().startsWith(prefix)) continue;
      const text = (a.textContent || "").trim();
      if (text) return text;
      try {
        return decodeURIComponent(path.slice(prefix.length).split(/[?#]/)[0]);
      } catch {
        return null;
      }
    }
    return null;
  }

  // The Development field of the sidebar: { found, issues: [{ owner, repo, number, title }] }. `found` is false while
  // the heading is not on the page (the sidebar loads lazily); a heading with no issue link is "checked, none". Only
  // a heading inside the sidebar counts, never one in the description or a comment (a "## Development" section).
  const SIDEBAR = "#partial-discussion-sidebar, .discussion-sidebar-item, .Layout-sidebar, aside, [class*='sidebar' i]";
  function development() {
    const candidates = document.querySelectorAll("h1, h2, h3, h4, h5, h6, [role='heading'], summary, button, span, div");
    let heading = null;
    for (const h of candidates) {
      if ((h.textContent || "").trim() !== "Development" || h.children.length > 1) continue;
      if (h.querySelector("h1, h2, h3, h4, h5, h6, [role='heading']")) continue;
      if (h.closest(".markdown-body, .js-comment-body, .comment-body") || !h.closest(SIDEBAR)) continue;
      heading = h;
      break;
    }
    if (!heading) return { found: false, issues: [] };
    const item = heading.closest(".discussion-sidebar-item") || heading.parentElement?.parentElement || heading.parentElement || heading;
    const issues = [];
    const seen = new Set();
    for (const a of item.querySelectorAll('a[data-hovercard-type="issue"], a[href*="/issues/"]')) {
      const m = /^(?:https:\/\/github\.com)?\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)(?:[/?#].*)?$/.exec(a.getAttribute("href") || "");
      if (!m) continue;
      const key = `${m[1]}/${m[2]}#${m[3]}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      issues.push({ owner: m[1], repo: m[2], number: Number(m[3]), title: (a.textContent || "").replace(/\s+/g, " ").trim() });
    }
    return { found: true, issues };
  }

  // The pull request number the page shows, from its title ("… · Pull Request #7 · acme/web"), or null when the title
  // does not say. Turbo changes the address before the new page renders: the number tells which page is on screen.
  function number() {
    const m = /pull request\s+#(\d+)/i.exec(document.title || "");
    return m ? Number(m[1]) : null;
  }

  // The description of the opening comment: its text (for the phrase test) and a signature that changes when it is
  // edited in place.
  function description() {
    const el = document.querySelector(".js-comment-body");
    const text = el ? el.textContent || "" : "";
    return { text, signature: `${text.length}:${text.slice(0, 200)}:${text.slice(-200)}` };
  }

  const isPanel = (el) => !!(el.matches && el.matches("[data-ghr-merge-blockers], [data-ghr-pr-dependencies]"));
  const ownNode = (el) => !!el.closest("[data-ghr-merge-blockers], [data-ghr-pr-dependencies]");
  // Something that takes room in the flow: not a 1px visually hidden element, not out of the flow, and an element that
  // only passes its children through (display: contents, GitHub's partials) counts when a child does.
  function inFlow(el) {
    const cs = getComputedStyle(el);
    if (cs.display === "contents") return [...el.children].some(inFlow);
    if (cs.position === "absolute" || cs.position === "fixed") return false;
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2;
  }

  // The elements that name the merge box: aria-label="Merge info", a heading whose whole text is "Merge info", or any
  // other element with that whole text that is visually hidden (at most 2px square: live, the name is a hidden heading;
  // a visible title or label that happens to say the same is not a name). Never one inside a comment, the description
  // or our own panels.
  function mergeNames() {
    const found = [];
    for (const el of document.querySelectorAll("[aria-label]")) {
      if ((el.getAttribute("aria-label") || "").trim() === MERGE_NAME && !ownNode(el)) found.push(el);
    }
    for (const el of document.querySelectorAll("h1, h2, h3, h4, h5, h6, [role='heading'], legend, summary, span, div")) {
      if (el.children.length > 0 || (el.textContent || "").trim() !== MERGE_NAME) continue;
      if (el.closest(".markdown-body, .js-comment-body, .comment-body") || ownNode(el)) continue;
      if (!el.matches("h1, h2, h3, h4, h5, h6, [role='heading']")) {
        const r = el.getBoundingClientRect();
        if (r.width > 2 || r.height > 2) continue;
      }
      found.push(el);
    }
    return found;
  }

  const bordered = (el) => {
    const cs = getComputedStyle(el);
    return parseFloat(cs.borderTopWidth) >= 1 && cs.borderTopStyle !== "none" && el.getBoundingClientRect().width >= 100 && el.getBoundingClientRect().height >= 8;
  };

  // The merge box: the first bordered box (border-top >= 1px, at least 100px wide) that is the name's element, or
  // contains it, or follows it, found from the closest ancestor of the name that holds one (at most 3 levels up). Live,
  // the hidden "Merge info" heading is a SIBLING of the bordered box inside an unbordered wrapper, so a box that is only
  // an ancestor of the name is not enough; a box that carries the name itself (aria-label) or contains it is too.
  // Measured, never named by a class. Returns the element or null.
  function boxFor(name) {
    let root = name;
    for (let level = 0; root && root !== document.body && level <= 3; level++, root = root.parentElement) {
      for (const el of [root, ...root.querySelectorAll("*")]) {
        if (ownNode(el)) continue;
        if (el !== name && !el.contains(name) && !(name.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        if (bordered(el)) return el;
      }
    }
    return null;
  }

  // The scan runs on every DOM change and the search for the name is a page-wide walk: the name that gave a box is
  // remembered while it is on the page, and forgotten as soon as it gives none.
  let knownName = null;
  function mergeBox() {
    if (knownName && knownName.isConnected) {
      const box = boxFor(knownName);
      if (box) return box;
    }
    knownName = null;
    for (const name of mergeNames()) {
      const box = boxFor(name);
      if (box) {
        knownName = name;
        return box;
      }
    }
    return null;
  }

  // Where the card goes: { box, ref } with `ref` the element the card is inserted before (`ref.parentElement` is its
  // parent), or null when the merge box is not on the page. From the merge box it climbs while the parent would put
  // the card in a row (flex row, grid, inline) or has nothing in the flow before the child (a gutter wrapper around
  // the merge box): the icon gutter of a signed-in page stays beside the merge box, not beside the card. It stops at
  // the discussion container, at <main> and below <body>. Our own card and another feature's panel are not "before".
  function target() {
    const box = mergeBox();
    if (!box) return null;
    let ref = box;
    for (;;) {
      const parent = ref.parentElement;
      if (!parent || parent === document.body || parent.matches("main, [role='main'], .js-discussion, #discussion_bucket")) break;
      const ps = getComputedStyle(parent);
      const row = ps.display.includes("grid") || ps.display.includes("inline") || (ps.display.includes("flex") && !ps.flexDirection.startsWith("column"));
      let before = false;
      for (const sib of parent.children) {
        if (sib === ref) break;
        if (isPanel(sib) || !inFlow(sib)) continue;
        before = true;
        break;
      }
      if (!row && before) break;
      ref = parent;
    }
    // A merge-blockers panel that is a sibling right before the merge box (the contract of README.md) keeps the top
    // of the merge area: the card goes before the panel.
    // (Our own card may sit between: it is walked past, so a panel that rendered later takes the card's place below it.)
    let first = ref;
    for (let p = ref.previousElementSibling; p && isPanel(p); p = p.previousElementSibling) {
      if (p.matches("[data-ghr-merge-blockers]")) first = p;
    }
    return { box, ref: first };
  }

  globalThis.GHPD_PAGE = { state, stack, base, development, description, number, mergeBox, target };
})();
