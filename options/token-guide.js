// The GitHub tokens page as a guide, as data. guideView() reads the state the
// page already has (the saved tokens, their last tests, the feature switches)
// and returns what to show: which of the three steps is open, the lines of
// step 1 (one per permission, with every feature that uses it, generated from
// token-requirements.js), the verified summary and the banner. The guide always
// describes the DEFAULT token and its last test; a token saved for another owner
// never changes it (it only feeds the "More" title and its own banner).
// No DOM and no chrome.* here: unit tests import it directly.
import { tokenState, lastTestLabel, countOk, TYPES } from "./token-test.js";
import { enabledFeatures, requiredTypes, permissionMap, warningFor, NOTIF_ID } from "./token-requirements.js";
import { displayName, tokenView, escapeHtml } from "./token-view.js";

// The five permissions of step 1, in the order of the guide.
export const GUIDE_ORDER = ["issues", "pulls", "projects", "contents", "actions"];
const NOTES = { contents: "private repositories only", actions: "optional" };

export const INTRO = "A token lets GH Reloaded read from api.github.com what some features show. It only reads. It stays in this browser and is never shown again once saved.";
export const CREATE_URL = "https://github.com/settings/personal-access-tokens/new";

// "A", "A and B", "A, B and C", then "A, B, C and N more".
export function listNames(names, max = 3) {
  const list = [...names];
  if (list.length <= 1) return list[0] || "";
  if (list.length <= max) return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  const more = list.length - max;
  return `${list.slice(0, max).join(", ")} and ${more} more`;
}

const typeOf = (id) => TYPES.find((t) => t.id === id);

// "What works without a token", from what the code does (no request, public
// repositories only, needs a token...). It never promises more than that.
export const WITHOUT_TOKEN = [
  { names: "Full-width board, Quick-create button, Resolved conversations, GitHub Status, Collapse empty board columns, Split diff: one column, Remembered list order, Issue search tokens", text: "Work with no request to api.github.com (GitHub Status reads githubstatus.com)." },
  { names: "Dependency graph, Board dependency arrows, HTML preview, Image gallery", text: "Work on public repositories, within the lower limit GitHub sets for requests without a token. Projects status is not read." },
  { names: "PR dependencies, Viewed per folder", text: "Work on public repositories within that limit; exact counts on large pull requests, private repositories and some blockers need a token." },
  { names: "PR triage, Linked PR status", text: "Do not run: the page tells you they need a token." },
  { names: "Standup mode", text: "Layout, priority chip and Blocked label only. Stale, blocked and at-risk signals need a token." },
  { names: "Notification reason tags", text: "Rows it cannot verify show “Unverifiable”." },
  { names: "Actions log shortcuts", text: "Copy gh command and Go to failed step work. Open raw log does not show." },
  { names: "Quick assignment", text: "The change is made; the token only confirms it." },
  { names: "My Issues by project", text: "Needs a token." },
  { names: "Quick jump", text: "Does not run without a token." },
];

// One line of step 1 / "What each permission is for".
function permissionLines({ stored, codes, required, withStatus }) {
  return GUIDE_ORDER.map((id) => {
    const t = typeOf(id);
    const features = permissionMap(id, stored);
    let status = "";
    if (withStatus) {
      const code = codes ? codes[id] : undefined;
      status = code === "denied" ? (required.has(id) ? "missing" : "unavailable") : code === "available" ? "available" : code === "unverified" ? "unverified" : "not-checked";
    }
    return { id, name: t.name, how: t.how, note: NOTES[id] || "", features, status };
  });
}

export const STATUS_WORD = { missing: "Missing", unavailable: "Not available", available: "Available", unverified: "Can't verify", "not-checked": "Not checked" };

// The default token's own banner: the features that are on and the permission
// they cannot read (or may not be able to read yet).
function defaultBanner(w, name, codes) {
  const perms = w.perms.filter((p) => p.type !== NOTIF_ID);
  if (!perms.length) return null; // the notifications scope is not a step-1 permission
  const what = listNames(perms.map((p) => `${p.name}: Read-only`));
  // Only the features the step-1 permissions block are named: one that is held
  // back by the notifications scope alone has nothing to fix in step 1.
  const hit = (type) => perms.some((p) => p.type === type) && (w.maybe ? codes?.[type] === undefined : codes?.[type] === "denied");
  const blocked = w.features.filter((f) => f.types.some((type) => type !== NOTIF_ID && hit(type)));
  const subject = listNames(blocked.map((f) => f.name));
  const n = blocked.length;
  // A denied notifications scope is not one of the five permissions of step 1:
  // say so, and point to where it is added.
  const notif = !w.maybe && w.perms.some((p) => p.type === NOTIF_ID) ? " Reading notifications beyond the loaded page also needs a classic token with the notifications permission; it is added under More." : "";
  if (w.maybe) {
    return {
      kind: "may-need", ids: w.ids, title: `${subject} may need ${what}`,
      body: `Your token “${name}” was last tested before this was checked, so we can't tell yet. Press Test again to find out.`,
      notifications: false, perms: w.perms.map((p) => ({ name: p.name, tag: "Read-only", reasons: p.reasons })), uses: w.details, readOnly: "Read-only: GH Reloaded never writes to GitHub.", fix: false, edit: null,
    };
  }
  return {
    kind: "missing", ids: w.ids, title: `${subject} ${n === 1 ? "needs" : "need"} ${what}`,
    body: `Your token “${name}” doesn't have ${perms.length === 1 ? "it" : "them"}, so ${n === 1 ? "it" : `these ${n}`} can't read ${listNames(perms.map((p) => p.name))}. Everything else keeps working.${notif}`,
    notifications: false, perms: w.perms.map((p) => ({ name: p.name, tag: "Read-only", reasons: p.reasons })), uses: w.details, readOnly: "Read-only: GH Reloaded never writes to GitHub.", fix: true, edit: null,
  };
}

// state: {entries, tests, switches, version, results (Map, the session's test results), ui}
export function guideView({ entries, tests = {}, switches = {}, version = "", now = new Date() }) {
  const features = enabledFeatures(switches);
  const required = requiredTypes(features);
  const def = entries.find((e) => e.isDefault);
  const owners = entries.filter((e) => !e.isDefault && e.token);
  const hasDefault = !!def?.token;
  const rec = hasDefault ? tests[def.id] || null : null;
  const st = tokenState({ hasToken: hasDefault, rec, required });
  const defToken = hasDefault ? [{ id: def.id, name: displayName(def), codes: rec?.codes || null, isDefault: true }] : [];
  const w = hasDefault ? warningFor({ features, tokens: defToken, version }) : null;
  const banner = w ? defaultBanner(w, displayName(def), rec?.codes) : null;

  let state = st.state;
  if (state === "not-tested") state = "saved";
  else if (state === "works" && w && w.maybe) state = "may-need";
  // A proven denial of a type nothing on needs is not a failure: tokenState already says Works.

  const showStatuses = ["works", "may-need", "missing", "cant-verify"].includes(state);
  const lines = permissionLines({ stored: switches, codes: rec?.codes || null, required, withStatus: showStatuses });

  // The owner tokens and what they need (the More title and the owner banner).
  const ownerStates = owners.map((e) => ({ id: e.id, owner: e.owner, name: displayName(e), ...tokenState({ hasToken: true, rec: tests[e.id] || null, required }) }));
  const attention = ownerStates.filter((o) => o.state === "missing" || o.state === "not-working").length;
  const ownerNames = owners.map((e) => e.owner).filter(Boolean);

  const { ok, total } = rec ? countOk(rec) : { ok: 0, total: 0 };
  const summary = state === "works" ? { title: "Your token works", text: `Every feature that is on can read what it needs. Last test: ${lastTestLabel(rec, now)}.` } : null;

  return {
    state,
    note: st.note,
    hasDefault,
    defaultId: def?.id || null,
    defaultName: def ? displayName(def) : "",
    // The steps are open unless the token is verified; the summary replaces them.
    stepsOpen: state !== "works",
    done: { 1: hasDefault, 2: hasDefault && state !== "not-working", 3: state === "works" },
    step3: state === "works" ? "done" : hasDefault ? "active" : "idle",
    step3Button: state === "saved" ? "Test" : hasDefault ? "Test again" : "",
    step3Title: ["missing", "may-need"].includes(state) ? "Check again" : "Check what works",
    redoStep2: state === "not-working",
    lines,
    showStatuses,
    summary,
    okCount: { ok, total },
    banner,
    ownerLine: !hasDefault && ownerNames.length ? `You have tokens for ${listNames(ownerNames)} under More. They are used for those owners' repositories; everything else runs without a token until you add a default one.` : "",
    withoutTitle: !hasDefault && ownerNames.length ? "What works without a token (repositories of other owners)" : "What works without a token",
    moreOpen: !hasDefault && ownerNames.length > 0,
    moreTitle: `More: other owners, notifications, classic tokens, SSO${attention ? ` · ${attention === 1 ? "1 token needs" : `${attention} tokens need`} attention` : ""}`,
    attention,
  };
}

// The banner of the page: the default token's, else the one of an owner token
// (today's warning, which already names the token and its owner), else the
// notifications one. entries/tests as in tokenView.
export function bannerView({ entries, tests, features, version, ui, guide }) {
  const base = (list) => tokenView({ entries: list, tests, results: new Map(), runs: new Set(), required: requiredTypes(features), features, version, ui: { laterHidden: false, stepsKey: ui.stepsKey || null, editingId: null, diags: new Set() } }).warning;
  if (ui.laterHidden) return null;
  if (guide.banner) return { ...guide.banner, steps: { key: "", url: "", rest: [], shown: false } };
  const owners = entries.filter((e) => !e.isDefault);
  const o = base(owners);
  const d = base(entries.filter((e) => e.isDefault));
  const w = o || d;
  if (!w) return null;
  const onlyNotifications = w.notifications && w.perms.length === 1;
  const ownerEntry = o && !onlyNotifications ? entries.find((e) => w.ids.includes(e.id)) : null;
  if (ownerEntry) {
    const named = `Token “${displayName(ownerEntry)}” for ${ownerEntry.owner}`;
    return { ...w, kind: "owner", fix: false, edit: ownerEntry.id, body: `${named} ${w.maybe ? "was last tested before this was checked, so we can't tell yet." : "doesn't have it."} Features you already use keep working.` };
  }
  return { ...w, kind: onlyNotifications ? "notifications" : "owner", fix: false, edit: null };
}

// --- HTML builders (strings; every dynamic value goes through escapeHtml) ---

function usesHtml(features) {
  return features.map((f) => `<span class="perm-feature">${escapeHtml(f.name)}${f.note ? `: ${escapeHtml(f.note)}` : ""}${f.offByDefault ? ' <em class="perm-off">off by default</em>' : ""}</span>`).join(" · ");
}

export function permissionLinesHtml(lines, { withStatus = false } = {}) {
  return `<ul class="perm-lines">${lines.map((l) => `<li class="perm-line" data-type="${l.id}"${l.status ? ` data-status="${l.status}"` : ""}>
      <span class="perm-main"><strong class="perm-name">${escapeHtml(l.name)}</strong>${l.note ? ` <small>(${escapeHtml(l.note)})</small>` : ""}${withStatus && l.status ? ` <span class="perm-status is-${l.status}">${escapeHtml(STATUS_WORD[l.status])}</span>` : ""}</span>
      <span class="perm-ro">Read-only</span>
      <span class="perm-uses">${usesHtml(l.features)}</span>
    </li>`).join("")}</ul>`;
}

const step = (n, state, title, body) => `<li class="step" data-step="${n}" data-state="${state}"><span class="step-num" aria-hidden="true">${state === "done" ? "✓" : n}</span><div class="step-main"><h2 class="step-title" id="step-${n}-title" tabindex="-1">${title}</h2>${body}</div></li>`;

function withoutTokenHtml(title) {
  return `<details class="without" id="without-token" data-d="without"><summary>${escapeHtml(title)}</summary><ul class="without-list">${WITHOUT_TOKEN.map((w) => `<li><strong>${escapeHtml(w.names)}</strong> — ${escapeHtml(w.text)}</li>`).join("")}</ul></details>`;
}

// v: guideView(); testing: the default token's test is running; open: the user's own choice for the two <details>.
export function guideHtml(v, { testing = false, open = {} } = {}) {
  const isOpen = (k) => (open[k] ? " open" : "");
  if (v.state === "works") {
    return `<div class="verified" data-state="works">
      <p class="verified-steps"><span>✓ Created</span> <span>✓ Pasted</span> <span>✓ Checked</span></p>
      <h2 class="verified-title" id="verified-title" tabindex="-1">${escapeHtml(v.summary.title)}</h2>
      <p class="verified-text">${escapeHtml(v.summary.text)}</p>
      <details class="what-for" id="what-for" data-d="what-for"${isOpen("what-for")}><summary>What each permission is for</summary>
        ${permissionLinesHtml(v.lines, { withStatus: true })}
        <p class="what-for-note">Read-only: GH Reloaded never writes to GitHub. A feature you switch off no longer counts toward “Missing permissions”.</p>
      </details>
    </div>`;
  }
  const s1 = step(1, v.hasDefault ? "done" : "active", "Create a token on GitHub",
    `<p class="step-text">Give it these permissions, all Read-only. Each line says which features use it.</p>${permissionLinesHtml(v.lines, { withStatus: v.showStatuses })}<a class="btn btn-secondary create-link" href="${CREATE_URL}" target="_blank" rel="noopener">Create a fine-grained token ↗</a>`);
  const pasteText = v.state === "missing" ? "Nothing to paste if you edited the same token: it keeps working here." : "It is stored in this browser and sent only to api.github.com.";
  const s2state = !v.hasDefault || v.redoStep2 ? "active" : "done";
  const redo = v.redoStep2 ? `<p class="step-text step-warn">GitHub rejected this token: it is invalid, expired or revoked. Create a new one and replace this token.</p>` : "";
  const s2 = step(2, s2state, "Paste it here", `<p class="step-text">${escapeHtml(pasteText)}</p>${redo}<button type="button" class="btn ${s2state === "active" ? "btn-primary" : "btn-secondary"}" id="guide-add" data-guide="paste">${v.hasDefault ? "Edit token" : "Add token"}</button>`);
  let s3body;
  if (!v.hasDefault) {
    s3body = `<p class="step-text">After you save a token, press Test: one read-only check per permission. Nothing is changed on GitHub.</p>${withoutTokenHtml(v.withoutTitle)}`;
  } else {
    const msg = v.state === "cant-verify" ? `<p class="step-text step-warn">${escapeHtml(v.note || "Some checks could not be verified, so nothing is marked missing and the token is not called working.")}</p>` : v.state === "may-need" ? `<p class="step-text step-warn">This token was last tested before a feature you use checked a permission, so we can't tell yet.</p>` : "";
    s3body = `<p class="step-text">${v.state === "saved" ? "Press Test: one read-only check per permission. Nothing is changed on GitHub." : "Press the button to check again: one read-only check per permission. Nothing is changed on GitHub."}</p>${msg}<button type="button" class="btn btn-primary" id="guide-test" data-guide="test"${testing ? " disabled" : ""}>${testing ? "Testing…" : escapeHtml(v.step3Button)}</button>${withoutTokenHtml("What works without a token")}`;
  }
  const s3 = step(3, v.step3 === "active" ? "active" : "idle", escapeHtml(v.step3Title), s3body);
  return `<ol class="steps" data-state="${v.state}">${s1}${s2}${s3}</ol>`;
}
