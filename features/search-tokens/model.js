// features/search-tokens/model.js — pure rules of "Issue search tokens": the quote-aware parser of the Issues search
// text with source ranges, the field / operator table, the fragment writer, the edit rules (replace, remove, append,
// each rewriting only the range it touches), the accessible names and the list URL. No DOM, no chrome.*: unit-tested
// through globalThis.GHST_MODEL.
//
// Shapes
//   token  { kind: "token", field, op, values, form, start, end, raw }          one representable condition
//   group  { kind: "group", start, end, raw, members: [token…] }                (a OR b) with two or more members
//   text   { kind: "text", start, end, raw }                                    anything else, kept as written
//   field  "type" | "state" | "label" | "author" | "assignee" | "milestone" | "sort"
//   op     "is" | "is not" | "is any of" | "none"      (sort: "is", shown with no operator)
//   form   "is" | "state" for the State field (the author's own spelling is kept when the value is edited)

(function () {
  const FIELDS = ["type", "state", "label", "author", "assignee", "milestone", "sort"];
  const TITLE = { type: "Type", state: "State", label: "Label", author: "Author", assignee: "Assignee", milestone: "Milestone", sort: "Sort" };
  const OPS = {
    type: ["is"],
    state: ["is"],
    label: ["is", "is not", "is any of", "none"],
    author: ["is", "is not"],
    assignee: ["is", "is not", "none"],
    milestone: ["is", "is not", "none"],
    sort: ["is"],
  };
  const STATES = ["open", "closed"];
  const SORT_VALUES = ["created-desc", "created-asc", "updated-desc", "updated-asc", "comments-desc", "comments-asc"];
  const SORT_RE = /^([A-Za-z0-9+_-]+?)-(asc|desc)$/;

  const isSpace = (c) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";

  // --- values -------------------------------------------------------------------

  // A value is quoted when it holds whitespace, a comma, a parenthesis or a quote.
  const needsQuote = (v) => /[\s,()"]/.test(v) || v === "";
  const quote = (v) => (needsQuote(v) ? `"${String(v).replace(/"/g, "")}"` : String(v));

  // "a,b" or `"x y",z` → ["a", "b"] / ["x y", "z"]; null when a quote is not closed.
  function splitValues(raw) {
    const out = [];
    let cur = "";
    let inQ = false;
    let any = false;
    for (const c of raw) {
      if (c === '"') { inQ = !inQ; any = true; continue; }
      if (c === "," && !inQ) { out.push(cur); cur = ""; any = false; continue; }
      cur += c;
      any = true;
    }
    if (inQ) return null;
    if (cur !== "" || any) out.push(cur);
    return out;
  }

  // --- one condition --------------------------------------------------------------

  // `word` is one whitespace-free (quote-aware) piece of the query. Returns a token without positions, or null.
  function parseCondition(word) {
    let w = word;
    let neg = false;
    if (w.startsWith("-")) { neg = true; w = w.slice(1); }
    const i = w.indexOf(":");
    if (i <= 0) return null;
    const key = w.slice(0, i).toLowerCase();
    const rest = w.slice(i + 1);
    if (rest === "") return null;
    if (key === "no") {
      if (neg) return null;
      const f = rest.toLowerCase();
      if (f === "label" || f === "assignee" || f === "milestone") return { field: f, op: "none", values: [], form: "is" };
      return null;
    }
    if (key === "is" && !neg) {
      const v = rest.toLowerCase();
      if (v === "issue") return { field: "type", op: "is", values: ["issue"], form: "is" };
      if (STATES.includes(v)) return { field: "state", op: "is", values: [v], form: "is" };
      return null;
    }
    if (key === "state" && !neg) {
      const v = rest.toLowerCase();
      return STATES.includes(v) ? { field: "state", op: "is", values: [v], form: "state" } : null;
    }
    if (key === "sort" && !neg) {
      return SORT_RE.test(rest) ? { field: "sort", op: "is", values: [rest], form: "is" } : null;
    }
    if (key === "label" || key === "author" || key === "assignee" || key === "milestone") {
      const values = splitValues(rest);
      if (!values || values.length === 0 || values.some((v) => v === "")) return null;
      if (values.length > 1) {
        // Only label takes a list, and only un-negated ("-label:x,y" stays text).
        if (key !== "label" || neg) return null;
        return { field: key, op: "is any of", values, form: "is" };
      }
      return { field: key, op: neg ? "is not" : "is", values, form: "is" };
    }
    return null;
  }

  // --- the parser -------------------------------------------------------------------

  // Splits `text` into words and parentheses with their ranges; null when a quote or a parenthesis is unbalanced.
  function lex(text) {
    const lexemes = [];
    let depth = 0;
    let i = 0;
    while (i < text.length) {
      const c = text[i];
      if (isSpace(c)) { i += 1; continue; }
      if (c === "(") { depth += 1; lexemes.push({ t: "(", start: i, end: i + 1 }); i += 1; continue; }
      if (c === ")") {
        depth -= 1;
        if (depth < 0) return null;
        lexemes.push({ t: ")", start: i, end: i + 1 });
        i += 1;
        continue;
      }
      let j = i;
      let inQ = false;
      while (j < text.length) {
        const d = text[j];
        if (d === '"') inQ = !inQ;
        else if (!inQ && (isSpace(d) || d === "(" || d === ")")) break;
        j += 1;
      }
      if (inQ) return null;
      lexemes.push({ t: "w", start: i, end: j, raw: text.slice(i, j) });
      i = j;
    }
    return depth === 0 ? lexemes : null;
  }

  function mergeText(items) {
    const out = [];
    for (const it of items) {
      const last = out[out.length - 1];
      if (it.kind === "text" && last && last.kind === "text") {
        last.end = it.end;
      } else out.push({ ...it });
    }
    return out;
  }

  // parse(text) → { ok, items } where items are token / group / text segments in the order of the text, each with
  // its [start, end) range. An unparsable text (unbalanced quotes or parentheses) is one text segment.
  function parse(text) {
    const src = String(text ?? "");
    const whole = () => ({ ok: false, items: src.trim() === "" ? [] : [{ kind: "text", start: 0, end: src.length, raw: src }] });
    const lexemes = lex(src);
    if (!lexemes) return whole();
    const items = [];
    for (let k = 0; k < lexemes.length; k += 1) {
      const lx = lexemes[k];
      if (lx.t === ")") return whole();
      if (lx.t === "(") {
        // find the matching close
        let depth = 0;
        let m = k;
        for (; m < lexemes.length; m += 1) {
          if (lexemes[m].t === "(") depth += 1;
          else if (lexemes[m].t === ")") { depth -= 1; if (depth === 0) break; }
        }
        const inner = lexemes.slice(k + 1, m);
        const start = lx.start;
        const end = lexemes[m].end;
        const prev = items[items.length - 1];
        const negated = prev && prev.kind === "text" && prev.end === start && prev.raw === "-";
        const members = negated || inner.some((x) => x.t !== "w") ? null : groupMembers(inner);
        if (members) {
          items.push({ kind: "group", start, end, raw: src.slice(start, end), members });
        } else if (negated) {
          prev.end = end;
          prev.raw = src.slice(prev.start, end);
        } else {
          items.push({ kind: "text", start, end, raw: src.slice(start, end) });
        }
        k = m;
        continue;
      }
      const cond = parseCondition(lx.raw);
      if (cond) items.push({ kind: "token", ...cond, start: lx.start, end: lx.end, raw: lx.raw });
      else items.push({ kind: "text", start: lx.start, end: lx.end, raw: lx.raw });
    }
    // A bare OR or AND (outside parentheses) joins what is on both sides: those conditions are not independent, so
    // they stay text too (removing one would leave a dangling operator).
    items.forEach((it, i) => {
      if (it.kind === "text" && (it.raw === "OR" || it.raw === "AND")) {
        for (const j of [i - 1, i + 1]) {
          const n = items[j];
          if (n && n.kind !== "text") items[j] = { kind: "text", start: n.start, end: n.end, raw: n.raw };
        }
      }
    });
    // Plain pieces next to each other read as one run of text (with the spaces between them kept).
    const merged = mergeText(items).map((it) => (it.kind === "text" ? { ...it, raw: src.slice(it.start, it.end) } : it));
    return { ok: true, items: merged };
  }

  // [w OR w OR w] with every w a representable condition (not a sort), at least two members.
  function groupMembers(inner) {
    if (inner.length < 3 || inner.length % 2 === 0) return null;
    const members = [];
    for (let i = 0; i < inner.length; i += 1) {
      if (i % 2 === 1) {
        if (inner[i].raw !== "OR") return null;
        continue;
      }
      const cond = parseCondition(inner[i].raw);
      if (!cond || cond.field === "sort" || cond.field === "type") return null;
      members.push({ kind: "token", ...cond, start: inner[i].start, end: inner[i].end, raw: inner[i].raw });
    }
    return members;
  }

  // Every token, group members included, in the order of the text.
  function tokensOf(items) {
    const out = [];
    for (const it of items) {
      if (it.kind === "token") out.push(it);
      else if (it.kind === "group") out.push(...it.members);
    }
    return out;
  }

  // --- names ----------------------------------------------------------------------

  const fieldTitle = (field) => TITLE[field] || field;
  const operatorShown = (token) => (token.field === "sort" ? "" : token.op === "none" ? "is" : token.op);
  const valueShown = (token) => (token.op === "none" ? "none" : (token.values || []).join(", "));

  // "Label is not stale", "Assignee is none", "Label is any of bug, perf", "Sort updated-desc".
  function accessibleName(token) {
    const parts = [fieldTitle(token.field)];
    if (token.field !== "sort") parts.push(token.op === "none" ? "is none" : token.op);
    if (token.op !== "none") parts.push(valueShown(token));
    return parts.join(" ");
  }
  const removeName = (token) => `Remove ${accessibleName(token)}`;

  // --- fragments --------------------------------------------------------------------

  // The text of one condition. `form` only matters for State ("is:closed" or "state:closed").
  function fragment({ field, op, values = [], form = "is" }) {
    const v = values.map(quote);
    switch (field) {
      case "type":
        return "is:issue";
      case "state":
        return `${form === "is" ? "is" : "state"}:${values[0]}`;
      case "sort":
        return `sort:${values[0]}`;
      case "label":
      case "author":
      case "assignee":
      case "milestone":
        if (op === "none") return `no:${field}`;
        if (op === "is not") return `-${field}:${v[0]}`;
        if (op === "is any of") return `${field}:${v.join(",")}`;
        return `${field}:${v[0]}`;
      default:
        return "";
    }
  }

  // A draft { field, op, values } is complete when the fragment can be written.
  function isComplete(draft) {
    if (!draft || !FIELDS.includes(draft.field) || !OPS[draft.field].includes(draft.op)) return false;
    if (draft.op === "none") return true;
    const n = (draft.values || []).filter((v) => String(v).trim() !== "").length;
    return draft.op === "is any of" ? n >= 1 : n === 1;
  }

  // --- edits: only the range of the condition is rewritten --------------------------

  const replaceRange = (text, seg, replacement) => text.slice(0, seg.start) + replacement + text.slice(seg.end);

  // Drops the fragment and one adjoining space: the one before it when there is one, else the one after it.
  function dropRange(text, start, end) {
    if (start > 0 && isSpace(text[start - 1])) return text.slice(0, start - 1) + text.slice(end);
    if (end < text.length && isSpace(text[end])) return text.slice(0, start) + text.slice(end + 1);
    return text.slice(0, start) + text.slice(end);
  }

  // Removes a token, or a member of a group (with its adjoining OR); a group left with one member loses its
  // parentheses. `parsed` is parse(text).
  function removeSegment(text, parsed, target) {
    const group = parsed.items.find((it) => it.kind === "group" && it.members.some((m) => m.start === target.start));
    if (!group) return dropRange(text, target.start, target.end);
    const i = group.members.findIndex((m) => m.start === target.start);
    const rest = group.members.filter((_, k) => k !== i);
    if (rest.length === 0) return dropRange(text, group.start, group.end);
    if (rest.length === 1) return replaceRange(text, group, rest[0].raw);
    // member + " OR " after it, or " OR " + member before it when it is the last
    if (i < group.members.length - 1) return text.slice(0, target.start) + text.slice(group.members[i + 1].start);
    return text.slice(0, group.members[i - 1].end) + text.slice(target.end);
  }

  function appendFragment(text, frag) {
    const base = String(text ?? "").replace(/\s+$/, "");
    return base === "" ? frag : `${base} ${frag}`;
  }

  // The fragment a draft writes, keeping the author's spelling of a State when it replaces a State.
  function draftFragment(draft, seg) {
    const form = seg && seg.field === "state" ? seg.form : draft.form || "state";
    return fragment({ ...draft, form });
  }

  // applyDraft(text, seg|null, draft) → { text, said } ; seg null appends.
  function applyDraft(text, seg, draft) {
    const frag = draftFragment(draft, seg);
    const next = seg ? replaceRange(text, seg, frag) : appendFragment(text, frag);
    const name = accessibleName({ field: draft.field, op: draft.op, values: draft.values || [] });
    return { text: next, said: `${seg ? "Applied" : "Added"} ${name}` };
  }

  // What changing only the operator of a complete token does. → { draft, apply } | null (not allowed).
  function changeOperator(seg, op) {
    if (!OPS[seg.field].includes(op) || seg.field === "sort" || seg.field === "type" || seg.field === "state") return null;
    const values = seg.values || [];
    if (op === "none") return { draft: { field: seg.field, op, values: [] }, apply: true };
    if (seg.op === "none") return { draft: { field: seg.field, op, values: [] }, apply: false };
    if (op === "is any of") return { draft: { field: seg.field, op, values: values.slice(0, 1) }, apply: false, keepOpen: true };
    const draft = { field: seg.field, op, values: values.slice(0, 1) };
    // a list narrowed to one value does not "still fit": the user confirms it
    if (values.length > 1) return { draft, apply: false, keepOpen: true };
    return { draft, apply: isComplete(draft) };
  }

  // --- the list URL ------------------------------------------------------------------------

  // Same path and parameters; q is the new text without trailing whitespace; page dropped. An empty text drops q.
  function listUrl(href, text) {
    const u = new URL(href, "https://github.com");
    const q = String(text ?? "").replace(/\s+$/, "");
    if (q.trim() === "") u.searchParams.delete("q");
    else u.searchParams.set("q", q);
    u.searchParams.delete("page");
    return u.pathname + u.search + u.hash;
  }

  const resetUrl = (href) => {
    const u = new URL(href, "https://github.com");
    return u.pathname;
  };

  // "Reset to default view" shows while the address carries a non-empty query.
  const showReset = (search) => new URLSearchParams(String(search || "").replace(/^\?/, "")).get("q")?.trim().length > 0;

  // The Issues list of a repository: /<owner>/<repo>/issues exactly (a trailing slash allowed).
  function isListPath(pathname) {
    const parts = String(pathname || "").split("/").filter(Boolean);
    if (parts.length !== 3 || parts[2] !== "issues") return false;
    return !["orgs", "users", "settings", "search", "topics", "collections", "sponsors", "features", "marketplace", "notifications", "explore", "pulls", "issues", "codespaces", "account", "login", "join", "organizations", "apps"].includes(parts[0].toLowerCase());
  }

  // Suggestions for the value step. `page` holds what the page shows: { labels, logins, milestones }.
  function suggestions(field, { labels = [], logins = [], milestones = [], query = [] } = {}) {
    const uniq = (a) => [...new Set(a.filter(Boolean))];
    switch (field) {
      case "type": return ["issue"];
      case "state": return STATES.slice();
      case "sort": return SORT_VALUES.slice();
      case "label": return uniq([...labels, ...query]);
      case "author":
      case "assignee": return uniq([...logins, ...query]);
      case "milestone": return uniq([...milestones, ...query]);
      default: return [];
    }
  }

  globalThis.GHST_MODEL = {
    FIELDS, OPS, TITLE, STATES, SORT_VALUES,
    parse, parseCondition, tokensOf, splitValues, quote, fragment, isComplete, accessibleName, removeName, fieldTitle, operatorShown, valueShown,
    replaceRange, removeSegment, appendFragment, applyDraft, changeOperator, listUrl, resetUrl, showReset, isListPath, suggestions,
  };
})();
