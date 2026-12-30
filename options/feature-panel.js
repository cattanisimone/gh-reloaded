// The Options panel of a feature: one modal dialog on the right of the
// Features list, holding that feature's existing controls (the page moved them
// here, same ids and keys). It owns what is generic: open and close, the title
// as the first focus, the list inert behind it, the highlighted row, Esc / a
// click outside / × returning focus to the Options button, and the "currently
// On/Off" line. What a feature needs besides that (the Quick-create unsaved
// edits) plugs in through canClose() and onEscape().
//
// It is a div with role="dialog" and aria-modal, with inert on the rest of the
// page, rather than <dialog>.showModal(): Chrome force-closes a modal <dialog>
// on a second Esc that has no user activation in between, and the Quick-create
// notice needs that second Esc to dismiss the notice and keep the panel open.

const $ = (id) => document.getElementById(id);

export function createFeaturePanel({ canClose = () => true, onEscape = () => false, onClosed = () => {}, onOpened = () => {} } = {}) {
  const panel = $("feature-panel");
  const scrim = $("fp-scrim");
  const titleEl = $("fp-title");
  const subEl = $("fp-sub");
  const sentenceEl = $("fp-sentence");
  const closeBtn = $("fp-close");
  const behind = [document.querySelector(".topbar"), document.querySelector(".shell")].filter(Boolean);
  let current = null; // {id, opener, row}
  let observer = null;

  const rowOf = (id) => document.querySelector(`.row[data-feature="${CSS.escape(id)}"]`);
  const switchOf = (row) => row?.querySelector('[role="switch"]');

  function renderSub() {
    if (!current) return;
    const group = current.row?.closest(".group")?.querySelector(".group-title")?.textContent || "";
    const on = switchOf(current.row)?.getAttribute("aria-checked") === "true";
    subEl.textContent = `${group} · currently ${on ? "On" : "Off"}`;
  }

  function open(id, { opener } = {}) {
    const section = panel.querySelector(`.fp-section[data-feature="${CSS.escape(id)}"]`);
    if (!section) return false;
    if (current) hide();
    const row = rowOf(id);
    current = { id, row, opener: opener || row?.querySelector(".opt-btn") || null };
    for (const s of panel.querySelectorAll(".fp-section")) s.hidden = s !== section;
    titleEl.textContent = section.dataset.title;
    sentenceEl.textContent = section.dataset.sentence;
    const qc = section.dataset.foot === "qc";
    $("fp-foot-qc").hidden = !qc;
    $("fp-foot-generic").hidden = qc;
    row?.classList.add("is-active");
    renderSub();
    observer = new MutationObserver(renderSub);
    const sw = switchOf(row);
    if (sw) observer.observe(sw, { attributes: true, attributeFilter: ["aria-checked"] });
    panel.hidden = false;
    scrim.hidden = false;
    for (const el of behind) el.setAttribute("inert", "");
    panel.scrollTop = 0;
    panel.querySelector(".fp-body").scrollTop = 0;
    titleEl.focus({ preventScroll: true });
    onOpened(id);
    return true;
  }

  function hide() {
    observer?.disconnect();
    observer = null;
    current?.row?.classList.remove("is-active");
    panel.hidden = true;
    scrim.hidden = true;
    for (const el of behind) el.removeAttribute("inert");
  }

  // Closes unless the feature's canClose() refuses (it then shows its own
  // notice). Returns whether the panel is closed.
  function requestClose({ restoreFocus = true, force = false } = {}) {
    if (!current) return true;
    if (!force && !canClose(current.id)) return false;
    const { opener, id } = current;
    hide();
    current = null;
    if (restoreFocus && opener && opener.isConnected && !opener.hidden) opener.focus();
    onClosed(id);
    return true;
  }

  closeBtn.addEventListener("click", () => requestClose());
  scrim.addEventListener("click", () => requestClose());
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !current || e.defaultPrevented) return;
    e.preventDefault();
    if (onEscape(current.id)) return;
    requestClose();
  });

  return { open, requestClose, isOpen: () => !!current, current: () => current && current.id, openers: () => [...document.querySelectorAll(".opt-btn")] };
}
