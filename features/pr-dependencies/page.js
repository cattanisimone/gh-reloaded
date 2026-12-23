// features/pr-dependencies/page.js — what "PR dependencies" reads from the pull request page, one function per
// anchor, kept apart so a test covers each one. Exposed as globalThis.GHPD_PAGE. Reads only: nothing here changes
// the page.
//
// Anchors, from the plan's table (live probe of public pull requests):
//  - mount point: .discussion-timeline-actions (a classic Rails class, not a CSS module);
//  - merge box: the first bordered box in it, measured, not named;
//  - state: the visible text of the header's state label ([class*="StateLabel"]);
//  - base branch: the first /tree/ link of the header sentence "… into <base> from <head>";
//  - native stack: GitHub's header stack badge (aria-label "Navigate pull request stack…", or a class that contains
//    "stackBadge", matched on its stable middle);
//  - closing issues: the sidebar item whose heading text is "Development";
//  - description: the first .js-comment-body (the opening comment).
// A missing anchor answers null / "unknown": the caller does nothing and tries again on the next scan.

(function () {
  const MOUNT = ".discussion-timeline-actions";

  const mount = () => document.querySelector(MOUNT);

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

  // The merge box: the first bordered box (border-top >= 1px, width >= half of its parent) in the mount point,
  // skipping the card and anything another feature marked as its own panel. Measured, so it works with and without
  // the signed-in icon gutter. Returns the element or null.
  function mergeBox(container, own) {
    const cw = container.getBoundingClientRect().width;
    for (const el of container.querySelectorAll("*")) {
      if (own && (own === el || own.contains(el))) continue;
      if (el.closest("[data-ghr-merge-blockers], [data-ghr-pr-dependencies]")) continue;
      const cs = getComputedStyle(el);
      if (parseFloat(cs.borderTopWidth) < 1 || cs.borderTopStyle === "none") continue;
      const r = el.getBoundingClientRect();
      if (r.width < 0.5 * cw || r.height < 8) continue;
      return el;
    }
    return null;
  }

  globalThis.GHPD_PAGE = { MOUNT, mount, state, stack, base, development, description, number, mergeBox };
})();
