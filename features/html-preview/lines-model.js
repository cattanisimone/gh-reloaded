// features/html-preview/lines-model.js — the pure rules of "Comment on line" in
// the HTML Preview: which commit a diff page shows, the strings of the action,
// the hint, the note, the label and the banner, which picks of the sandbox are
// believable, where the action goes (clamp, flip, pin), the hover grace, the
// head-column lookup of a diff table and the shape of a landing. No DOM and no
// chrome.*, so the preview page, the landing content script, the background
// worker and the unit tests share it. Exposed as globalThis.GHHP_LINES.

(function () {
  const BRIDGE = 6; // px of transparent hit box between an element and its action
  const GRACE_MS = 300; // the overlay outlives a sandbox "leave" by this much
  const EDGE = 8; // px kept from both viewport edges
  const ACTION_H = 28; // one line of the action (Primer small button)
  const LANDING_TTL_MS = 2 * 60_000; // a landing waiting for a new tab

  const SHA = /^[0-9a-f]{40}$/i;
  const SHORT_SHA = /^[0-9a-f]{7,40}$/i;

  // ---- which commit a diff shows -----------------------------------------------------

  // 1. a commit range or a single commit in the URL; 2. the classic markup's progressive-diff URLs
  // (end_commit_oid= / sha2=); 3. the React payload's head oid. `html` is the page's markup.
  function readDiffCommit(pathname, html) {
    const path = String(pathname || "");
    let m = /\/pull\/\d+\/(?:files|changes)\/[0-9a-f]{7,40}\.\.([0-9a-f]{7,40})(?:\/|$)/i.exec(path);
    if (m) return m[1].toLowerCase();
    m = /\/pull\/\d+\/(?:commits|changes)\/([0-9a-f]{7,40})(?:\/|$)/i.exec(path);
    if (m) return m[1].toLowerCase();
    const text = String(html || "");
    m = /[?&;](?:amp;)?(?:end_commit_oid|sha2)=([0-9a-f]{40})\b/i.exec(text);
    if (m) return m[1].toLowerCase();
    m = /"(?:headCommitOid|headRefOid|headOid|headSha|endOid)"\s*:\s*"([0-9a-f]{40})"/i.exec(text);
    return m ? m[1].toLowerCase() : null;
  }

  // Two commit ids name the same commit when both are known and one is a prefix of the other.
  function sameCommit(a, b) {
    if (!a || !b) return false;
    const x = String(a).toLowerCase();
    const y = String(b).toLowerCase();
    if (!SHORT_SHA.test(x) || !SHORT_SHA.test(y)) return false;
    return x.startsWith(y) || y.startsWith(x);
  }

  const shortSha = (s) => String(s || "").slice(0, 7);

  // /owner/repo/pull/N/files|changes[...] → { owner, repo, pr } or null.
  function parseFilesPath(pathname) {
    const m = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)\/(files|changes)(?:\/|$)/.exec(String(pathname || ""));
    return m ? { owner: m[1], repo: m[2], pr: Number(m[3]) } : null;
  }

  // ---- strings -----------------------------------------------------------------------

  const FILE_LINE = 1;

  // entry: { line, tag } from the table, or { file: true } for the file case.
  function actionText(entry) {
    if (entry.file) return `Comment on line ${FILE_LINE} (file)`;
    return `Comment on line ${entry.line} <${entry.tag}>`;
  }
  // "container" (script-created content or a frame) and "file" (no marked ancestor) get a hint.
  function hintText(kind) {
    if (kind === "file") return "Dynamic content: the comment goes to the file";
    if (kind === "container") return "Dynamic content: the comment goes to its container";
    return "";
  }
  function noteText(kind) {
    if (kind === "file") return "Note: this comment may refer to dynamic content generated in this file.";
    if (kind === "container") return "Note: this comment may refer to dynamic content generated inside this element.";
    return "";
  }
  function labelText(landing) {
    if (landing.kind === "file") return `Opened from preview: line ${FILE_LINE} (file)`;
    return `Opened from preview: line ${landing.line} <${landing.tag}>`;
  }
  const notVisibleText = (line) => `Line ${line} is not visible in this diff`;
  const BANNER_TITLE = "The preview does not match the diff";
  const BANNER_LINK = "Open file in diff";
  // previewCommit / diffCommit: known full ids or null.
  function bannerDetail(previewCommit, diffCommit) {
    if (previewCommit && diffCommit) return `The preview shows commit ${shortSha(previewCommit)}, the diff is at commit ${shortSha(diffCommit)}.`;
    if (previewCommit) return `The preview shows commit ${shortSha(previewCommit)}; the commit of the diff could not be read.`;
    if (diffCommit) return `The diff is at commit ${shortSha(diffCommit)}; the commit of the preview is not known.`;
    return "The commit of the diff could not be read.";
  }

  // ---- picks coming from the sandbox -------------------------------------------------

  // table: array of { line, tag } indexed by marker id. A pick is { id, kind } (id -1 = the file case),
  // and it may carry `line` and `tag` (a forged page could send any): they must match the table.
  // Returns { id, kind, entry } or null. Only a line where markup is written, or the file's line 1, is ever returned.
  function validatePick(pick, table) {
    if (!pick || typeof pick !== "object" || !Array.isArray(table)) return null;
    const kind = pick.kind;
    if (kind !== "own" && kind !== "container" && kind !== "file") return null;
    if (kind === "file") {
      if (pick.id !== -1) return null;
      if (pick.line !== undefined && pick.line !== FILE_LINE) return null;
      return { id: -1, kind, entry: { file: true, line: FILE_LINE } };
    }
    if (!Number.isInteger(pick.id) || pick.id < 0 || pick.id >= table.length) return null;
    const row = table[pick.id];
    if (!row || !Number.isInteger(row.line) || row.line < 1 || typeof row.tag !== "string") return null;
    if (pick.line !== undefined && pick.line !== row.line) return null;
    if (pick.tag !== undefined && pick.tag !== row.tag) return null;
    return { id: pick.id, kind, entry: { line: row.line, tag: row.tag } };
  }

  // A frame-like element shows content of another document: its own line, with the container hint.
  const FRAME_TAGS = new Set(["iframe", "object", "embed"]);
  const isFrameTag = (tag) => FRAME_TAGS.has(String(tag || "").toLowerCase());

  // ---- placement ---------------------------------------------------------------------

  // rect: the element's box in the frame's own viewport; frame: { left, top, width, height } of the frame in the page;
  // size: the action's measured { width, height }; viewportW: the page's width.
  // Above the element when there is room (top ≥ height + 6), else 6 px below it, else (an element that fills the frame)
  // pinned 6 px inside the frame's top edge. Clamped 8 px from both page edges; wider than that → it wraps.
  function placeAction({ rect, frame, size, viewportW }) {
    const height = size.height || ACTION_H;
    const maxW = Math.max(0, viewportW - EDGE * 2);
    const width = Math.min(size.width, maxW);
    let place = "above";
    let top;
    if (rect.top >= height + BRIDGE) top = rect.top - BRIDGE - height;
    else if (rect.bottom + BRIDGE + height <= frame.height) {
      place = "below";
      top = rect.bottom + BRIDGE;
    } else {
      place = "pinned";
      top = BRIDGE;
    }
    let left = frame.left + rect.left;
    left = Math.max(EDGE, Math.min(left, viewportW - EDGE - width));
    return { left, top: frame.top + top, width, place, bridge: BRIDGE };
  }

  // The hint: its left edge on the action's left edge; 6 px below the element, or 6 px below the action when flipped or pinned.
  function placeHint({ rect, frame, action, hintHeight }) {
    void hintHeight;
    const below = action.place === "above" ? frame.top + rect.bottom + BRIDGE : action.top + (action.height || ACTION_H) + BRIDGE;
    return { left: action.left, top: below };
  }

  // ---- hover grace -------------------------------------------------------------------

  // Who keeps the overlay alive. The sandbox reports "pick" (another element, at once), "leave" (the pointer left the
  // element or the document); the overlay reports "enter" / "leave" (action, bridge or hint) and "focus" / "blur" (the action).
  // After a sandbox leave the overlay waits GRACE_MS; a pointer over the overlay, or focus in the action, keeps it.
  function createHover({ onHide, setTimer = setTimeout, clearTimer = clearTimeout, graceMs = GRACE_MS } = {}) {
    let timer = null;
    let overOverlay = 0;
    let focused = false;
    let visible = false;
    const cancel = () => {
      if (timer !== null) clearTimer(timer);
      timer = null;
    };
    const arm = () => {
      cancel();
      if (overOverlay > 0 || focused || !visible) return;
      timer = setTimer(() => {
        timer = null;
        if (overOverlay > 0 || focused || !visible) return;
        visible = false;
        onHide();
      }, graceMs);
    };
    return {
      pick() {
        visible = true;
        cancel();
      },
      sandboxLeave() {
        if (visible) arm();
      },
      enterOverlay() {
        overOverlay += 1;
        cancel();
      },
      leaveOverlay() {
        overOverlay = Math.max(0, overOverlay - 1);
        arm();
      },
      focusAction() {
        focused = true;
        cancel();
      },
      blurAction() {
        focused = false;
        arm();
      },
      hideNow() {
        cancel();
        overOverlay = 0;
        focused = false;
        if (visible) {
          visible = false;
          onHide();
        }
      },
      isVisible: () => visible,
    };
  }

  // ---- the head column of a diff table -----------------------------------------------

  // The names GitHub gives the column of head-side line numbers, by visible text.
  const HEAD_HEADER = /^\s*diff line number\s*$/i;
  function headColumnIndex(headerTexts) {
    const list = Array.isArray(headerTexts) ? headerTexts : [];
    return list.findIndex((t) => HEAD_HEADER.test(String(t || "")));
  }

  // ---- a landing ---------------------------------------------------------------------

  function cleanLanding(x) {
    if (!x || typeof x !== "object") return null;
    const kind = x.kind;
    if (kind !== "own" && kind !== "container" && kind !== "file") return null;
    const ok = typeof x.owner === "string" && typeof x.repo === "string" && typeof x.path === "string" && x.owner && x.repo && x.path;
    if (!ok || !Number.isInteger(x.pr) || x.pr < 1) return null;
    if (!Number.isInteger(x.line) || x.line < 1) return null;
    if (kind === "file" && x.line !== FILE_LINE) return null;
    if (kind !== "file" && (typeof x.tag !== "string" || !/^[a-z][a-z0-9:-]*$/i.test(x.tag))) return null;
    const out = { owner: x.owner, repo: x.repo, pr: x.pr, path: x.path, line: x.line, kind, commit: typeof x.commit === "string" && SHORT_SHA.test(x.commit) ? x.commit.toLowerCase() : null };
    if (kind !== "file") out.tag = x.tag;
    if (Number.isInteger(x.previewTab)) out.previewTab = x.previewTab;
    return out;
  }

  // Pending landings, keyed by tab id: drop the expired ones.
  function pruneLandings(map, now) {
    const out = {};
    for (const [k, v] of Object.entries(map && typeof map === "object" ? map : {})) {
      if (v && typeof v.expires === "number" && v.expires > now) out[k] = v;
    }
    return out;
  }

  const api = {
    BRIDGE, GRACE_MS, EDGE, ACTION_H, LANDING_TTL_MS, FILE_LINE, BANNER_TITLE, BANNER_LINK,
    SHA, readDiffCommit, sameCommit, shortSha, parseFilesPath,
    actionText, hintText, noteText, labelText, notVisibleText, bannerDetail,
    validatePick, isFrameTag, placeAction, placeHint, createHover, headColumnIndex, cleanLanding, pruneLandings,
  };
  (typeof globalThis !== "undefined" ? globalThis : window).GHHP_LINES = api;
})();
