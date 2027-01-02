// background/html-preview-landing.js — the tab side of "Comment on line" in the HTML Preview
// (see features/html-preview/): opening the preview with the context it needs, and bringing the
// reviewer back to the diff line. Four message types, each its own router entry in background.js.
//
// No new permission. host_permissions holds only api.github.com, so the background cannot read a
// github.com tab's url: it asks the source tab's own content script (landing.js) where it is
// (tabs.sendMessage), and opens a new Files changed tab when that tab does not answer or answers from
// elsewhere. A landing that waits for a new tab is kept in chrome.storage.session (memory only, never on
// disk) for at most two minutes, because an idle Manifest V3 worker stops and would lose it.
// Nothing here writes to GitHub.

import "../features/html-preview/lines-model.js";

const model = () => globalThis.GHHP_LINES;

const KEY_ENABLED = "ghhpEnabled";
export const KEY_LANDING = "ghhpLanding";
export const ASK_TIMEOUT_MS = 1500;
const NAME = /^[A-Za-z0-9._-]+$/;
const SHA = /^[0-9a-f]{7,40}$/i;

async function enabled() {
  const o = await chrome.storage.local.get({ [KEY_ENABLED]: true });
  return o[KEY_ENABLED] !== false;
}

const previewPageUrl = () => chrome.runtime.getURL("features/html-preview/preview.html");

// Only the extension's own preview page may ask for a landing or a commit check.
function fromPreviewPage(sender) {
  return sender?.id === chrome.runtime.id && typeof sender.url === "string" && sender.url.startsWith(previewPageUrl());
}

// Only a github.com page (a content script of this extension) may open a preview or take its landing.
function fromGithubTab(sender) {
  return sender?.id === chrome.runtime.id && Number.isInteger(sender.tab?.id) && typeof sender.url === "string" && sender.url.startsWith("https://github.com/");
}

// tabs.sendMessage with a deadline: an answer, or null when the tab is gone, has no listener or is too slow.
export function askTab(tabId, message) {
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(v ?? null);
    };
    timer = setTimeout(() => finish(null), ASK_TIMEOUT_MS);
    try {
      chrome.tabs.sendMessage(tabId, message, (answer) => {
        void chrome.runtime.lastError; // no receiver: the tab is gone or elsewhere
        finish(answer);
      });
    } catch {
      finish(null);
    }
  });
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function readLandings() {
  const o = await chrome.storage.session.get(KEY_LANDING);
  return model().pruneLandings(o[KEY_LANDING], Date.now());
}

// The globe: opens the preview in a new tab next to the Files changed tab, carrying what the preview needs to
// come back: the source tab, the PR and the diff's head commit.
export const openPreview = {
  MESSAGE_TYPE: "GHHP_OPEN_PREVIEW",
  async handleMessage(payload, sender) {
    if (!fromGithubTab(sender)) throw new Error("Not allowed");
    const { owner, repo, ref, path, pr, commit } = payload || {};
    if (![owner, repo].every((x) => typeof x === "string" && NAME.test(x)) || typeof path !== "string" || !path || typeof ref !== "string" || !ref) {
      throw new Error("Missing file information.");
    }
    const url = new URL(previewPageUrl());
    url.searchParams.set("owner", owner);
    url.searchParams.set("repo", repo);
    const sha = typeof commit === "string" && SHA.test(commit) ? commit.toLowerCase() : "";
    url.searchParams.set("ref", sha || ref);
    url.searchParams.set("path", path);
    if (Number.isInteger(pr) && pr > 0) {
      url.searchParams.set("pr", String(pr));
      url.searchParams.set("src", String(sender.tab.id));
      if (sha) url.searchParams.set("commit", sha);
    }
    const created = await chrome.tabs.create({
      url: url.toString(),
      active: true,
      index: Number.isInteger(sender.tab.index) ? sender.tab.index + 1 : undefined,
      openerTabId: sender.tab.id,
    });
    return { opened: true, tab: created?.id ?? null };
  },
};

// Is the source tab still on this PR's Files changed, and at which commit? (It answers; the background never reads its url.)
export const diffCommit = {
  MESSAGE_TYPE: "GHHP_DIFF_COMMIT",
  async handleMessage(payload, sender) {
    if (!(await enabled())) throw new Error("HTML Preview is off");
    if (!fromPreviewPage(sender)) throw new Error("Not allowed");
    const tab = Number(payload?.sourceTab);
    if (!Number.isInteger(tab)) return { reachable: false };
    const where = await askTab(tab, { ghhpWhere: true });
    if (!where || typeof where !== "object") return { reachable: false };
    const here = where.files === true && where.owner === payload.owner && where.repo === payload.repo && where.pr === Number(payload.pr);
    return { reachable: true, here, commit: typeof where.commit === "string" ? where.commit : null };
  },
};

// The action was activated: bring the reviewer to the line. Reuses the Files changed tab the globe was pressed in,
// or opens a new one and keeps the landing for it.
export const land = {
  MESSAGE_TYPE: "GHHP_LAND",
  async handleMessage(payload, sender) {
    if (!(await enabled())) throw new Error("HTML Preview is off");
    if (!fromPreviewPage(sender)) throw new Error("Not allowed");
    const landing = model().cleanLanding({ ...payload?.landing, previewTab: sender.tab?.id });
    if (!landing) throw new Error("Not a landing");
    const sourceTab = Number(payload?.sourceTab);
    const where = Number.isInteger(sourceTab) ? await askTab(sourceTab, { ghhpWhere: true }) : null;
    const here = !!where && where.files === true && where.owner === landing.owner && where.repo === landing.repo && where.pr === landing.pr;
    if (here) {
      const diff = typeof where.commit === "string" ? where.commit : null;
      if (!model().sameCommit(diff, landing.commit)) return { landed: "mismatch", diffCommit: diff };
      const tab = await chrome.tabs.update(sourceTab, { active: true });
      if (Number.isInteger(tab?.windowId)) await chrome.windows.update(tab.windowId, { focused: true });
      const sent = await askTab(sourceTab, { ghhpLand: landing });
      if (sent?.ok) return { landed: "reused" };
    }
    const hash = await sha256Hex(landing.path);
    const created = await chrome.tabs.create({
      url: `https://github.com/${landing.owner}/${landing.repo}/pull/${landing.pr}/files#diff-${hash}`,
      active: true,
    });
    if (!Number.isInteger(created?.id)) throw new Error("Could not open Files changed");
    const pending = await readLandings();
    pending[String(created.id)] = { ...landing, expires: Date.now() + model().LANDING_TTL_MS };
    await chrome.storage.session.set({ [KEY_LANDING]: pending });
    return { landed: "new" };
  },
};

// A new Files changed tab asks for the landing waiting for it: one shot, matched on the tab id, never replayed.
export const takeLanding = {
  MESSAGE_TYPE: "GHHP_TAKE_LANDING",
  async handleMessage(_payload, sender) {
    if (!fromGithubTab(sender)) throw new Error("Not allowed");
    const pending = await readLandings();
    const key = String(sender.tab.id);
    const mine = pending[key];
    if (mine) delete pending[key];
    await chrome.storage.session.set({ [KEY_LANDING]: pending }); // also drops what has expired
    if (!mine || !(await enabled())) return { landing: null };
    const { expires: _expires, ...landing } = mine;
    return { landing };
  },
};

// landing.js found another commit than the preview showed: tell the preview tab so it shows the banner.
export const revision = {
  MESSAGE_TYPE: "GHHP_REVISION",
  async handleMessage(payload, sender) {
    if (!fromGithubTab(sender)) throw new Error("Not allowed");
    if (!(await enabled())) return { told: false };
    const tab = Number(payload?.previewTab);
    if (!Number.isInteger(tab)) return { told: false };
    const diff = typeof payload?.diffCommit === "string" && SHA.test(payload.diffCommit) ? payload.diffCommit.toLowerCase() : null;
    const answer = await askTab(tab, { ghhpRevision: { diffCommit: diff } });
    return { told: !!answer };
  },
};

export const HANDLERS = [openPreview, diffCommit, land, takeLanding, revision];
