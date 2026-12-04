// features/sort-order/model.js — pure rules of "Remembered list order": which routes are a repository's
// pull request or issue list, the six orders and their copy, the quote-aware tokenizer for `q`, the effective
// order, the arrival conditions, the URL builder that keeps every other byte of the URL, the total strip
// state table and the storage reducers. No DOM, no chrome.*: unit-tested through globalThis.GHSO_MODEL.
//
// Shapes
//   route   { list: "pulls"|"issues", owner, repo, key, alias: null | { qualifier, login } }
//   S       { kind: "none" } | { kind: "order", order } | { kind: "unsupported" }   (the sort: in the current q)
//   E       { order, scope: "repo"|"global" } | null                                   (the effective order)
//   store   { pulls: { global: order|null, repos: { "owner/repo": order } }, issues: { … } }
//           orders: newest created-asc updated-desc updated-asc comments-desc comments-asc
//           ("newest" only as a repository entry: it keeps GitHub's default against a global order)

(function () {
  const ORDER_KEYS = ["newest", "created-asc", "updated-desc", "updated-asc", "comments-desc", "comments-asc"];
  const INFO = {
    newest: { token: null, wording: "Newest", short: "Newest", by: "created", dir: "desc" },
    "created-asc": { token: "sort:created-asc", wording: "Oldest first", short: "Oldest", by: "created", dir: "asc" },
    "updated-desc": { token: "sort:updated-desc", wording: "Last updated, newest first", short: "Last updated", by: "updated", dir: "desc" },
    "updated-asc": { token: "sort:updated-asc", wording: "Last updated, oldest first", short: "Least recently updated", by: "updated", dir: "asc" },
    "comments-desc": { token: "sort:comments-desc", wording: "Most comments first", short: "Most comments", by: "comments", dir: "desc" },
    "comments-asc": { token: "sort:comments-asc", wording: "Fewest comments first", short: "Fewest comments", by: "comments", dir: "asc" },
  };
  const LISTS = ["pulls", "issues"];
  const DEFAULT_Q = { pulls: "is:pr state:open", issues: "is:issue state:open" };
  const LIST_LABEL = { pulls: "pull requests", issues: "issues" };
  // GitHub's own expansion of /<repo>/pulls/<login> and its three siblings (observed live).
  const ALIAS = { assigned: "assignee", mentioned: "mentions", "review-requested": "review-requested" };
  const RESERVED_OWNERS = new Set(["orgs", "users", "settings", "search", "topics", "collections", "sponsors", "features", "marketplace", "notifications", "explore", "pulls", "issues", "codespaces", "account", "login", "join", "organizations", "apps"]);

  const qualifier = (o) => INFO[o]?.token ?? null;
  const wording = (o) => INFO[o]?.wording ?? "";
  const shortLabel = (o) => INFO[o]?.short ?? "";
  const repoKey = (owner, repo) => `${owner}/${repo}`.toLowerCase();
  const isOrder = (o) => ORDER_KEYS.includes(o);

  // --- routes ---------------------------------------------------------------

  function parseRoute(pathname) {
    const parts = String(pathname || "").split("/").filter((s, i, a) => s !== "" || (i > 0 && i < a.length - 1));
    if (parts.some((s) => s === "")) return null;
    const [owner, repo, list, a, b, ...rest] = parts;
    if (!owner || !repo || rest.length) return null;
    if (RESERVED_OWNERS.has(owner.toLowerCase())) return null;
    const route = { list, owner, repo, key: repoKey(owner, repo), alias: null };
    if (list === "issues") return a === undefined ? route : null;
    if (list !== "pulls") return null;
    if (a === undefined) return route;
    if (ALIAS[a]) {
      if (!b) return null;
      route.alias = { qualifier: ALIAS[a], login: b };
      return route;
    }
    if (b !== undefined) return null;
    route.alias = { qualifier: "author", login: a };
    return route;
  }

  // --- the search text --------------------------------------------------------

  // Whitespace separated tokens; a double quote opens a phrase that keeps its whitespace.
  function tokenize(q) {
    const s = String(q || "");
    const tokens = [];
    let start = -1;
    let quoted = false;
    for (let i = 0; i <= s.length; i++) {
      const c = s[i];
      const space = c === undefined || (!quoted && /\s/.test(c));
      if (space) {
        if (start >= 0) tokens.push({ text: s.slice(start, i), start, end: i });
        start = -1;
        continue;
      }
      if (start < 0) start = i;
      if (c === '"') quoted = !quoted;
    }
    return tokens;
  }

  const SORT_TOKEN = /^sort:/i;
  const ORDER_OF_TOKEN = Object.fromEntries(ORDER_KEYS.filter((k) => INFO[k].token).map((k) => [INFO[k].token, k]));

  function sortTokens(q) {
    return tokenize(q).filter((t) => SORT_TOKEN.test(t.text));
  }

  function sortOf(q) {
    const found = sortTokens(q);
    if (!found.length) return { kind: "none" };
    if (found.length > 1) return { kind: "unsupported" };
    const order = ORDER_OF_TOKEN[found[0].text.toLowerCase()];
    return order ? { kind: "order", order } : { kind: "unsupported" };
  }

  function splitSearch(search) {
    const s = String(search || "");
    const body = s.startsWith("?") ? s.slice(1) : s;
    return body === "" ? [] : body.split("&");
  }
  const pairName = (pair) => {
    const i = pair.indexOf("=");
    return decodeSafe((i < 0 ? pair : pair.slice(0, i)).replace(/\+/g, " "));
  };
  const pairValue = (pair) => {
    const i = pair.indexOf("=");
    return i < 0 ? "" : pair.slice(i + 1);
  };
  function decodeSafe(s) {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  }
  const decodeQ = (raw) => decodeSafe(String(raw).replace(/\+/g, " "));
  const encodeQ = (s) => encodeURIComponent(s).replace(/%20/g, "+");

  function currentQ(search) {
    const pair = splitSearch(search).find((p) => pairName(p) === "q");
    const q = pair === undefined ? "" : decodeQ(pairValue(pair));
    return q.trim() === "" ? "" : q;
  }

  function pageOk(search) {
    const pair = splitSearch(search).find((p) => pairName(p) === "page");
    if (pair === undefined) return true;
    return decodeQ(pairValue(pair)) === "1";
  }

  // The q the page really searches with: the one in the URL, else the alias expansion, else the list's default.
  function baseQ(route, search) {
    const q = currentQ(search);
    if (q) return q;
    if (route.alias) return `${DEFAULT_Q.pulls} ${route.alias.qualifier}:${route.alias.login}`;
    return DEFAULT_Q[route.list];
  }

  // --- orders and arrivals ----------------------------------------------------

  function effectiveOrder(store, list, key) {
    const l = store && store[list];
    if (!l) return null;
    const own = l.repos && l.repos[key];
    if (isOrder(own)) return { order: own, scope: "repo" };
    if (isOrder(l.global) && l.global !== "newest") return { order: l.global, scope: "global" };
    return null;
  }

  // The six conditions of an arrival, in order; the first failing one is the reason.
  function shouldApply({ route, search, recognised, effective, done }) {
    const no = (reason) => ({ apply: false, reason });
    if (!route) return no("route");
    if (sortOf(currentQ(search)).kind !== "none") return no("sort");
    if (!pageOk(search)) return no("page");
    if (!recognised) return no("unrecognised");
    if (!effective || effective.order === "newest") return no("no-order");
    if (done) return no("done");
    return { apply: true, reason: "" };
  }

  // --- URLs -------------------------------------------------------------------


  // The raw q with the sort: token replaced by `token` (or dropped with one neighbouring separator when it is
  // null), every other byte untouched; null when the raw pieces do not match the decoded tokens one to one.
  function replaceRawToken(rawQ, decoded, found, token) {
    const parts = rawQ.split(/((?:\+|%20)+)/i); // even: pieces, odd: separators
    // Group the raw pieces into tokens the way tokenize() does: a double quote (raw or %22) opens a phrase that keeps
    // its separators.
    const groups = [];
    let open = null;
    let quoted = false;
    parts.forEach((p, i) => {
      if (i % 2 === 1) {
        if (quoted && open) open.to = i;
        return;
      }
      if (p === "" && !quoted) return;
      if (!open) { open = { from: i, to: i }; groups.push(open); } else open.to = i;
      if ((p.match(/"|%22/gi) || []).length % 2 === 1) quoted = !quoted;
      if (!quoted) open = null;
    });
    const tokens = tokenize(decoded);
    if (groups.length !== tokens.length) return null;
    const k = tokens.findIndex((x) => x.start === found.start);
    if (k < 0 || tokens.some((x, n) => decodeQ(parts.slice(groups[n].from, groups[n].to + 1).join("")) !== x.text)) return null;
    if (groups[k].from !== groups[k].to) return null;
    const i = groups[k].from;
    if (token) parts[i] = encodeQ(token);
    else {
      parts[i] = "";
      if (parts[i + 1]) parts[i + 1] = "";
      else if (parts[i - 1]) parts[i - 1] = "";
    }
    return parts.join("");
  }

  // The URL for `order` ("newest" removes the sort), keeping the fragment, every other parameter and the rest
  // of q as they are. An alias route ends on the list with GitHub's own expansion as q.
  function buildUrl(loc, route, order, opts = {}) {
    const pairs = splitSearch(loc.search);
    const qi = pairs.findIndex((p) => pairName(p) === "q");
    const rawQ = qi >= 0 ? pairValue(pairs[qi]) : "";
    const decoded = qi >= 0 ? decodeQ(rawQ) : "";
    const empty = decoded.trim() === "";
    const token = qualifier(order);
    let path = loc.pathname;
    let newPair = null; // replaces / adds the q parameter

    if (empty) {
      if (token) {
        newPair = `q=${encodeQ(`${baseQ(route, "")} ${token}`)}`;
      }
    } else {
      const existing = sortTokens(decoded);
      if (existing.length === 1) {
        // Replace or remove only the bytes of the sort: token; the rest of q stays as it was served. If the raw
        // text and the decoded tokens do not line up (a quoted phrase with spaces, a stray %), q is rebuilt instead.
        const rawResult = replaceRawToken(rawQ, decoded, existing[0], token);
        if (rawResult !== null) newPair = `q=${rawResult}`;
        else {
          const t = existing[0];
          let start = t.start;
          let end = t.end;
          while (end < decoded.length && /\s/.test(decoded[end])) end++;
          if (end === t.end) while (start > 0 && /\s/.test(decoded[start - 1])) start--;
          const rest = decoded.slice(0, start) + decoded.slice(end);
          newPair = `q=${encodeQ(token ? `${rest.replace(/\s+$/, "")} ${token}`.trim() : rest.trim())}`;
        }
      } else if (token) {
        newPair = `q=${rawQ}${/(\+|%20)$/i.test(rawQ) ? "" : "+"}${encodeQ(token)}`;
      }
    }
    if (route.alias && token) path = `/${route.owner}/${route.repo}/${route.list}`;

    const out = pairs.filter((p) => !(opts.dropPage && pairName(p) === "page"));
    if (newPair) {
      const at = out.findIndex((p) => pairName(p) === "q");
      if (at >= 0) out[at] = newPair;
      else out.push(newPair);
    }
    return `${path}${out.length ? `?${out.join("&")}` : ""}${loc.hash || ""}`;
  }

  const sameUrl = (loc, target) => `${loc.pathname}${loc.search || ""}${loc.hash || ""}` === target;

  // --- the strip ----------------------------------------------------------------

  const seg = (t, b = false) => ({ t, b });
  const listLabel = (list) => LIST_LABEL[list];

  function scopeText(list, repo, scope) {
    return `${listLabel(list)} in ${scope === "global" ? "all repositories" : repo}`;
  }

  // The total table: every combination of the sort in q (S), the effective order (E) and the two page flags
  // falls in exactly one row. Returns null (no strip) or { kind, parts: [{t, b}], actions: [{id, label, …}] }.
  function stripState({ list, repo, S, E, global, applied, cleared }) {
    if (S.kind === "unsupported") return null;
    const where = `${listLabel(list)} in ${repo}`;
    // Actions that store something or open the menu are default buttons, actions that only navigate are links.
    const change = { id: "change", label: "Change order ▾", menu: true, style: "default" };
    const reset = { id: "reset", label: "Reset to Newest", style: "link" };

    if (S.kind === "none") {
      const eNewest = E && E.order === "newest";
      if (cleared && (!E || eNewest)) {
        const parts = [seg("Back to GitHub's default order ("), seg("Newest", true), seg(`) for ${where}.`)];
        if (global) {
          parts.push(seg(" Your order for all repositories ("), seg(wording(global), true), seg(") no longer applies here."));
        }
        return { kind: "cleared", parts, actions: [{ id: "remember-menu", label: "Remember an order ▾", menu: true, style: "default" }] };
      }
      if (!E) return null;
      if (eNewest) {
        return { kind: "default-kept", parts: [seg("GitHub's default order ("), seg("Newest", true), seg(`) is kept for ${where}.`)], actions: [change] };
      }
      const scope = scopeText(list, repo, E.scope);
      if (applied) {
        return { kind: "applied", parts: [seg("Your order for "), seg(scope, true), seg(" is applied: "), seg(wording(E.order), true), seg(".")], actions: [change, reset] };
      }
      return {
        kind: "not-applied",
        parts: [seg("Showing GitHub's default order ("), seg("Newest", true), seg("). Your order for "), seg(scope), seg(" is "), seg(wording(E.order), true), seg(".")],
        actions: [{ id: "use", label: `Use ${shortLabel(E.order)}`, order: E.order, style: "link" }, change],
      };
    }

    if (!E) {
      return { kind: "offer", parts: [seg("Sorted by "), seg(wording(S.order), true), seg(" for this visit.")], actions: [{ id: "remember", label: `Remember for ${where}`, order: S.order, style: "default" }] };
    }
    if (E.order === S.order) {
      const scope = scopeText(list, repo, E.scope);
      return { kind: "applied", parts: [seg("Your order for "), seg(scope, true), seg(" is applied: "), seg(wording(E.order), true), seg(".")], actions: [change, reset] };
    }
    const scope = scopeText(list, repo, E.scope);
    return {
      kind: "differs",
      parts: [seg("Showing "), seg(wording(S.order), true), seg(". Your order for "), seg(scope), seg(" is "), seg(wording(E.order), true), seg(".")],
      actions: [
        { id: "make", label: `Make ${shortLabel(S.order)} my order`, order: S.order, style: "default" },
        { id: "use", label: `Use ${shortLabel(E.order)}`, order: E.order, style: "link" },
      ],
    };
  }

  // --- the menu ----------------------------------------------------------------

  const menuState = (order) => ({ by: INFO[order].by, dir: INFO[order].dir });
  const menuOrder = (by, dir) => ORDER_KEYS.find((k) => INFO[k].by === by && INFO[k].dir === dir);

  // The rows of the menu, in the order they are drawn (the element inventory of the plan): the renderer has one branch per
  // kind. `showing` is the order of the page, `global` whether an order for all repositories is stored.
  const GLOBAL_HELP_ID = "ghso-global-help";
  function menuView({ list, repo, showing, global }) {
    const { by, dir } = menuState(showing);
    const radios = (group, current, rows) => rows.map(([value, text]) => ({ kind: "radio", group, value, text, checked: value === current }));
    return [
      { kind: "title", text: `Order for ${listLabel(list)} in ${repo}` },
      { kind: "heading", id: "ghso-by", text: "Sort by" },
      ...radios("by", by, [["created", "Created on"], ["updated", "Last updated"], ["comments", "Total comments"]]),
      { kind: "separator" },
      { kind: "heading", id: "ghso-dir", text: "Order" },
      ...radios("dir", dir, [["asc", "Oldest"], ["desc", "Newest"]]),
      { kind: "separator" },
      { kind: "checkbox", text: "Use for all repositories", checked: !!global, disabled: showing === "newest", describedBy: GLOBAL_HELP_ID },
      { kind: "help", id: GLOBAL_HELP_ID, text: "Only fills repositories that have no order of their own." },
      { kind: "separator" },
      { kind: "item", text: "Reset to Newest", id: "reset" },
    ];
  }

  // --- storage -------------------------------------------------------------------

  function normalizeStore(raw) {
    const out = {};
    for (const list of LISTS) {
      const src = raw && typeof raw === "object" && raw[list] && typeof raw[list] === "object" ? raw[list] : {};
      const repos = {};
      if (src.repos && typeof src.repos === "object") {
        for (const [k, v] of Object.entries(src.repos)) if (isOrder(v) && /^[^/\s]+\/[^/\s]+$/.test(k)) repos[k.toLowerCase()] = v;
      }
      out[list] = { global: isOrder(src.global) && src.global !== "newest" ? src.global : null, repos };
    }
    return out;
  }

  function withList(store, list, change) {
    const next = normalizeStore(store);
    change(next[list]);
    return next;
  }
  const rememberOrder = (store, list, key, order) => withList(store, list, (l) => { if (isOrder(order)) l.repos[key.toLowerCase()] = order; });
  const setGlobal = (store, list, order) =>
    withList(store, list, (l) => {
      if (order === null) l.global = null;
      else if (isOrder(order) && order !== "newest") l.global = order;
    });
  const resetRepo = (store, list, key) =>
    withList(store, list, (l) => {
      if (l.global) l.repos[key.toLowerCase()] = "newest";
      else delete l.repos[key.toLowerCase()];
    });

  globalThis.GHSO_MODEL = {
    ORDER_KEYS, DEFAULT_Q, qualifier, wording, shortLabel, repoKey, parseRoute, tokenize, sortOf, currentQ, pageOk, baseQ,
    effectiveOrder, shouldApply, buildUrl, sameUrl, stripState, menuState, menuOrder, menuView, normalizeStore, rememberOrder, setGlobal, resetRepo, listLabel,
  };
})();
