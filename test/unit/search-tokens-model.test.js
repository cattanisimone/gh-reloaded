// Unit tests for features/search-tokens/model.js: the parser table of the plan (every representable form and every
// form kept as text), source ranges, the edit rules (replace keeps every other byte, remove with one space, group
// members), quoting, accessible names and the list URL.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadGlobals } from "../support/load-global.js";

const { GHST_MODEL: M } = loadGlobals(["features/search-tokens/model.js"]);
const plain = (o) => JSON.parse(JSON.stringify(o)); // the model lives in a vm context: compare by value

const kinds = (q) => M.parse(q).items.map((it) => `${it.kind}:${it.raw}`);
const names = (q) => plain(M.tokensOf(M.parse(q).items).map(M.accessibleName));

test("every representable form of the issue's table becomes a token with its name", () => {
  const rows = [
    ["is:issue", "Type is issue"],
    ["state:open", "State is open"],
    ["state:closed", "State is closed"],
    ["is:open", "State is open"],
    ["is:closed", "State is closed"],
    ["label:bug", "Label is bug"],
    ["-label:stale", "Label is not stale"],
    ["label:bug,perf", "Label is any of bug, perf"],
    ["no:label", "Label is none"],
    ["author:alice", "Author is alice"],
    ["-author:alice", "Author is not alice"],
    ["assignee:bob", "Assignee is bob"],
    ["-assignee:bob", "Assignee is not bob"],
    ["no:assignee", "Assignee is none"],
    ["milestone:v2", "Milestone is v2"],
    ["-milestone:v2", "Milestone is not v2"],
    ["no:milestone", "Milestone is none"],
    ["sort:updated-desc", "Sort updated-desc"],
    ['label:"good first issue"', "Label is good first issue"],
  ];
  for (const [q, name] of rows) assert.deepEqual(names(q), [name], q);
});

test("everything else stays plain text, exactly as written", () => {
  for (const q of ["project:foo", "reactions:>5", "comments:>3", "created:>2024-01-01", "status:active", "category:planned", "-no:assignee", "-label:a,b", "-is:issue", "-state:open", "no:author", "free words", "sort:updated", "label:", "author:a,b", "-author:a,b", "is:pr", "AND", "OR"]) {
    const items = M.parse(q).items;
    assert.ok(items.every((it) => it.kind === "text"), q);
    assert.equal(items.map((it) => it.raw).join(""), q.includes(" ") ? q : q, q);
  }
});

test("source ranges point at the fragment and the segments keep the order of the text", () => {
  const q = "is:issue  label:bug foo -label:stale";
  const items = M.parse(q).items;
  assert.deepEqual(plain(items.map((it) => [it.kind, it.start, it.end])), [["token", 0, 8], ["token", 10, 19], ["text", 20, 23], ["token", 24, 36]]);
  for (const it of items) assert.equal(q.slice(it.start, it.end), it.raw);
});

test("plain pieces next to each other read as one run, the spaces between them kept", () => {
  const items = M.parse("is:issue foo  bar:baz label:x").items;
  assert.deepEqual(plain(items.map((it) => it.raw)), ["is:issue", "foo  bar:baz", "label:x"]);
});

test("an OR group of representable members is one group; each member is its own token", () => {
  const q = "is:issue (label:bug OR label:enhancement) -label:stale";
  const items = M.parse(q).items;
  assert.deepEqual(plain(items.map((it) => it.kind)), ["token", "group", "token"]);
  const group = items[1];
  assert.equal(q.slice(group.start, group.end), "(label:bug OR label:enhancement)");
  assert.deepEqual(plain(group.members.map((m) => [m.raw, q.slice(m.start, m.end)])), [["label:bug", "label:bug"], ["label:enhancement", "label:enhancement"]]);
  assert.deepEqual(names(q), ["Type is issue", "Label is bug", "Label is enhancement", "Label is not stale"]);
});

test("a group with a non-representable member, nested parentheses, a negated group or a lone member stays text", () => {
  for (const q of ["(category:planned OR category:started)", "(label:bug OR project:x)", "(label:a OR (label:b OR label:c))", "-(label:a OR label:b)", "(label:a)", "(label:a AND label:b)", "(label:a OR label:b OR)"]) {
    const items = M.parse(q).items;
    assert.ok(items.every((it) => it.kind === "text"), q);
    assert.equal(items.map((it) => it.raw).join(" "), q, q);
  }
});

test("unbalanced quotes or parentheses make the whole query one plain text", () => {
  for (const q of ['label:"bug', "(label:a OR label:b", "label:a)", "is:issue (label:a"]) {
    const parsed = M.parse(q);
    assert.equal(parsed.ok, false, q);
    assert.deepEqual(plain(parsed.items), [{ kind: "text", start: 0, end: q.length, raw: q }], q);
  }
  assert.deepEqual(plain(M.parse("").items), []);
  assert.deepEqual(plain(M.parse("   ").items), []);
});

test("quoting: a value with whitespace, a comma, a parenthesis or a quote is quoted", () => {
  assert.equal(M.quote("bug"), "bug");
  assert.equal(M.quote("good first issue"), '"good first issue"');
  assert.equal(M.quote("a,b"), '"a,b"');
  assert.equal(M.quote("a(b)"), '"a(b)"');
  assert.deepEqual(plain(M.splitValues('"a b",c')), ["a b", "c"]);
  assert.equal(M.fragment({ field: "label", op: "is", values: ["good first issue"] }), 'label:"good first issue"');
  assert.equal(M.fragment({ field: "label", op: "is any of", values: ["a b", "c"] }), 'label:"a b",c');
});

test("fragments: one per field and operator, the author's State spelling is kept", () => {
  assert.equal(M.fragment({ field: "type", op: "is", values: ["issue"] }), "is:issue");
  assert.equal(M.fragment({ field: "state", op: "is", values: ["closed"], form: "is" }), "is:closed");
  assert.equal(M.fragment({ field: "state", op: "is", values: ["closed"], form: "state" }), "state:closed");
  assert.equal(M.fragment({ field: "label", op: "is not", values: ["stale"] }), "-label:stale");
  assert.equal(M.fragment({ field: "label", op: "none" }), "no:label");
  assert.equal(M.fragment({ field: "assignee", op: "none" }), "no:assignee");
  assert.equal(M.fragment({ field: "author", op: "is not", values: ["a"] }), "-author:a");
  assert.equal(M.fragment({ field: "sort", op: "is", values: ["updated-desc"] }), "sort:updated-desc");
});

test("replace keeps every other byte of the query; editing is:open keeps the is: form", () => {
  const q = "is:issue is:open   (label:a OR label:b)  -label:stale foo";
  const seg = M.parse(q).items[1];
  const out = M.applyDraft(q, seg, { field: "state", op: "is", values: ["closed"] });
  assert.equal(out.text, "is:issue is:closed   (label:a OR label:b)  -label:stale foo");
  const seg2 = M.parse("state:open x").items[0];
  assert.equal(M.applyDraft("state:open x", seg2, { field: "state", op: "is", values: ["closed"] }).text, "state:closed x");
  const label = M.parse(q).items.find((it) => it.raw === "-label:stale");
  assert.equal(M.applyDraft(q, label, { field: "label", op: "is", values: ["stale"] }).text, q.replace("-label:stale", "label:stale"));
});

test("remove drops the fragment and one adjoining space", () => {
  const rm = (q, raw) => {
    const parsed = M.parse(q);
    return M.removeSegment(q, parsed, M.tokensOf(parsed.items).find((t) => t.raw === raw));
  };
  assert.equal(rm("is:issue label:a state:open", "label:a"), "is:issue state:open");
  assert.equal(rm("is:issue label:a", "label:a"), "is:issue");
  assert.equal(rm("label:a is:issue", "label:a"), "is:issue");
  assert.equal(rm("label:a", "label:a"), "");
  assert.equal(rm("a  label:x  b", "label:x"), "a   b"); // one space goes, every other byte stays
  assert.equal(rm("is:issue state:open ", "state:open"), "is:issue ");
});

test("remove inside a group keeps the other members; one left loses the parentheses", () => {
  const rm = (q, raw) => {
    const parsed = M.parse(q);
    return M.removeSegment(q, parsed, M.tokensOf(parsed.items).find((t) => t.raw === raw));
  };
  const q = "x (label:a OR label:b OR label:c) y";
  assert.equal(rm(q, "label:a"), "x (label:b OR label:c) y");
  assert.equal(rm(q, "label:b"), "x (label:a OR label:c) y");
  assert.equal(rm(q, "label:c"), "x (label:a OR label:b) y");
  assert.equal(rm("x (label:a OR label:b) y", "label:a"), "x label:b y");
  assert.equal(rm("x (label:a OR label:b) y", "label:b"), "x label:a y");
});

test("add appends one space and the fragment, trailing whitespace trimmed", () => {
  assert.equal(M.appendFragment("is:issue state:open ", "label:x"), "is:issue state:open label:x");
  assert.equal(M.appendFragment("", "label:x"), "label:x");
  assert.equal(M.appendFragment("a   ", "b"), "a b");
  const out = M.applyDraft("a", null, { field: "label", op: "is not", values: ["needs-triage"] });
  assert.equal(out.text, "a -label:needs-triage");
  assert.equal(out.said, "Added Label is not needs-triage");
});

test("a lone operator change: is ↔ is not keeps the value, any → none writes no:, none → is waits", () => {
  const tok = (q) => M.parse(q).items[0];
  assert.deepEqual(plain(M.changeOperator(tok("label:x"), "is not")), { draft: { field: "label", op: "is not", values: ["x"] }, apply: true });
  assert.deepEqual(plain(M.changeOperator(tok("-label:x"), "none")), { draft: { field: "label", op: "none", values: [] }, apply: true });
  assert.deepEqual(plain(M.changeOperator(tok("no:label"), "is")), { draft: { field: "label", op: "is", values: [] }, apply: false });
  const any = M.changeOperator(tok("label:x"), "is any of");
  assert.equal(any.apply, false);
  assert.equal(any.keepOpen, true);
  assert.deepEqual(plain(any.draft.values), ["x"]);
  assert.equal(M.changeOperator(tok("author:a"), "none"), null);
  assert.equal(M.changeOperator(tok("state:open"), "is not"), null);
});

test("a draft is complete only with its operator and value", () => {
  assert.equal(M.isComplete({ field: "label", op: "is", values: ["a"] }), true);
  assert.equal(M.isComplete({ field: "label", op: "is", values: [] }), false);
  assert.equal(M.isComplete({ field: "label", op: "is", values: ["  "] }), false);
  assert.equal(M.isComplete({ field: "label", op: "none", values: [] }), true);
  assert.equal(M.isComplete({ field: "author", op: "none", values: [] }), false);
  assert.equal(M.isComplete({ field: "label", op: "is any of", values: ["a", "b"] }), true);
  assert.equal(M.isComplete({ field: "label", op: "is", values: ["a", "b"] }), false);
});

test("accessible names, remove names and the field table", () => {
  const t = M.parse("-label:stale").items[0];
  assert.equal(M.accessibleName(t), "Label is not stale");
  assert.equal(M.removeName(t), "Remove Label is not stale");
  assert.deepEqual(plain(M.FIELDS), ["type", "state", "label", "author", "assignee", "milestone", "sort"]);
  assert.deepEqual(plain(M.OPS.label), ["is", "is not", "is any of", "none"]);
  assert.deepEqual(plain(M.OPS.author), ["is", "is not"]);
});

test("list URL: same path and parameters, q trimmed, page dropped; empty text drops q", () => {
  assert.equal(M.listUrl("/acme/web/issues?q=is%3Aissue&page=3&x=1", "is:issue label:a "), "/acme/web/issues?q=is%3Aissue+label%3Aa&x=1");
  assert.equal(M.listUrl("/acme/web/issues?q=a&page=2", ""), "/acme/web/issues");
  assert.equal(M.resetUrl("/acme/web/issues?q=a"), "/acme/web/issues");
});

test("Reset shows only for a non-empty q; the list path is /<owner>/<repo>/issues exactly", () => {
  assert.equal(M.showReset(""), false);
  assert.equal(M.showReset("?q="), false);
  assert.equal(M.showReset("?q=%20"), false);
  assert.equal(M.showReset("?q=is%3Aissue"), true);
  assert.equal(M.showReset("?page=2"), false);
  assert.equal(M.isListPath("/acme/web/issues"), true);
  assert.equal(M.isListPath("/acme/web/issues/"), true);
  for (const p of ["/acme/web/issues/5", "/acme/web/issues/new", "/acme/web/pulls", "/issues", "/orgs/x/issues", "/acme/web", "/acme/web/issues/views/1"]) assert.equal(M.isListPath(p), false, p);
});

test("suggestions come from the page and the query only; fixed lists for state, type and sort", () => {
  assert.deepEqual(plain(M.suggestions("label", { labels: ["bug", "bug", "perf"], query: ["stale"] })), ["bug", "perf", "stale"]);
  assert.deepEqual(plain(M.suggestions("author", { logins: ["alice"] })), ["alice"]);
  assert.deepEqual(plain(M.suggestions("state")), ["open", "closed"]);
  assert.deepEqual(plain(M.suggestions("type")), ["issue"]);
  assert.ok(M.suggestions("sort").includes("updated-desc"));
});

test("a bare OR or AND joins what is on both sides: both stay text, so removing one never leaves a dangling operator", () => {
  for (const q of ["label:a OR label:b", "label:a AND label:b", "label:a OR label:b OR label:c"]) {
    const items = M.parse(q).items;
    assert.ok(items.every((it) => it.kind === "text"), q);
    assert.equal(items.length, 1, q);
  }
  // a token that is not next to the operator stays a token
  assert.deepEqual(plain(M.parse("is:issue label:a AND label:b").items.map((it) => it.kind)), ["token", "text"]);
  // the neighbours of an unrelated word stay tokens
  assert.deepEqual(plain(M.parse("is:issue ORDER label:a").items.map((it) => it.kind)), ["token", "text", "token"]);
});

test("narrowing a list to a single value is not applied at once: the user confirms it", () => {
  const r = M.changeOperator(M.parse("label:a,b,c").items[0], "is not");
  assert.equal(r.apply, false);
  assert.equal(r.keepOpen, true);
  assert.deepEqual(plain(r.draft), { field: "label", op: "is not", values: ["a"] });
  assert.equal(M.changeOperator(M.parse("label:a,b,c").items[0], "none").apply, true);
});
