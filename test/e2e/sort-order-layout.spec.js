// E2E: the geometry of the "List order" strip. It sits between the search box and the list header, has the search box's
// left edge and width, follows one wrap rule at every width (actions at the right end of the sentence's line when they fit,
// otherwise left-aligned on their own line) and never clips, overlaps or scrolls. The per-case lines and heights come from
// the plan's table, measured on a prototype of this CSS on the live pages; fixtures mirror the probed layout and the face is
// pinned to DejaVu Sans so the wrapping is the same on every machine.
import { test, expect } from "./support/extension.js";
import { open, strip, useTestFont, PULLS, ISSUES } from "./support/sort-order.js";
import { seedStorage } from "./support/extension.js";

const REPO = "platform-web-console";
const WIDTHS = [1500, 1100, 800, 390];
const KEY = `acme/${REPO}`;

// state -> how to reach it: stored orders, the query string, and a click that ends in it.
const STATES = {
  Applied: { repo: "updated-desc" },
  "Not applied": { repo: "updated-asc", search: "?page=2" },
  Offer: { search: "?q=is%3Apr+is%3Aopen+sort%3Aupdated-asc" },
  Differs: { repo: "comments-desc", search: "?q=is%3Apr+is%3Aopen+sort%3Aupdated-asc" },
  "Default kept": { repo: "newest" },
  Cleared: { repo: "updated-desc", click: "Reset to Newest" },
  "Cleared + global": { global: "updated-desc", click: "Reset to Newest" },
};

// "lines placement height" per viewport 1500 / 1100 / 800 / 390. → on the sentence's line, ↓ one row below, ↓↓ two rows
// below, * the button's own label wraps.
const T = (s) => s.split(" ").map((c) => { const m = /^(\d)(→|↓↓|↓\*?|↓)(\d+)$/.exec(c); return { lines: +m[1], place: m[2], height: +m[3] }; });
const TABLE = {
  "pulls signed": {
    Applied: T("1→38 1↓60 2↓78 2↓78"), "Not applied": T("1→38 1↓60 2↓78 3↓96"), Offer: T("1→38 1→38 1↓60 1↓60"), Differs: T("1→38 1↓60 2↓78 3↓↓128"),
    "Default kept": T("1→38 1→38 2↓78 2↓78"), Cleared: T("1→38 1→38 2↓78 2↓78"), "Cleared + global": T("1→38 2↓78 3↓96 4↓114"),
  },
  "pulls anonymous": {
    Applied: T("1→38 1→38 1↓60 2↓78"), "Not applied": T("1→38 1↓60 2↓78 3↓96"), Offer: T("1→38 1→38 1→38 1↓60"), Differs: T("1→38 1↓60 1↓60 3↓↓128"),
    "Default kept": T("1→38 1→38 1→38 2↓78"), Cleared: T("1→38 1→38 1→38 2↓78"), "Cleared + global": T("1→38 1↓60 2↓78 4↓114"),
  },
  "issues signed": {
    Applied: T("1→38 1↓60 2↓78 3↓96"), "Not applied": T("1→38 1↓60 2↓78 3↓↓128"), Offer: T("1→38 1→38 1↓60 2↓*96"), Differs: T("1→38 1↓60 2↓78 3↓↓128"),
    "Default kept": T("1→38 1→38 2↓78 2↓78"), Cleared: T("1→38 1→38 2↓78 2↓78"), "Cleared + global": T("1→38 2↓78 3↓96 4↓114"),
  },
  "issues anonymous": {
    Applied: T("1→38 1↓60 2↓78 2↓78"), "Not applied": T("1→38 1↓60 2↓78 3↓96"), Offer: T("1→38 1→38 1↓60 1↓60"), Differs: T("1→38 1↓60 2↓78 3↓↓128"),
    "Default kept": T("1→38 1→38 1↓60 2↓78"), Cleared: T("1→38 1→38 1↓60 2↓78"), "Cleared + global": T("1→38 2↓78 3↓96 4↓114"),
  },
};

const VARIANTS = {
  "pulls signed": { list: "pulls", variant: { signed: true }, gap: 8, trailing: 0 },
  "pulls anonymous": { list: "pulls", variant: {}, gap: 8, trailing: 0 },
  "issues signed": { list: "issues", variant: { saveview: true }, gap: 12, trailing: 40 },
  "issues anonymous": { list: "issues", variant: {}, gap: 12, trailing: 0 },
};

async function measure(page) {
  return page.evaluate(() => {
    const r = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; };
    const st = document.getElementById("ghso-strip");
    const search = [...document.querySelectorAll('[role="search"]')].find((e) => /^(pull requests|issues)$/i.test(e.getAttribute("aria-label")));
    const header = document.querySelector('[data-testid="list-header"]');
    const list = document.querySelector('ul[role="list"]');
    const text = st.querySelector(".ghso-text");
    const btns = [...st.querySelectorAll(".ghso-actions button")];
    const tops = [...new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top)))];
    const lh = parseFloat(getComputedStyle(text).lineHeight);
    const tr = r(text);
    const ar = r(st.querySelector(".ghso-actions"));
    return {
      strip: r(st), search: r(search), header: r(header), list: r(list), text: tr, actions: ar,
      lines: Math.round(tr.height / lh), rows: tops.length,
      below: ar.top >= tr.bottom - 1,
      firstButton: r(btns[0]), lastButton: r(btns[btns.length - 1]),
      wrapped: btns.some((b) => b.getBoundingClientRect().height > 30),
      docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      btnOverflow: btns.some((b) => b.scrollWidth > b.clientWidth + 1),
      textOverflow: text.scrollWidth - text.clientWidth,
      stripOverflow: st.scrollWidth - st.clientWidth,
    };
  });
}

async function reach(context, page, state, v) {
  const s = STATES[state];
  const key = KEY;
  const stored = { [v.list]: { global: s.global || null, repos: s.repo ? { [key]: s.repo } : {} } };
  await page.setViewportSize({ width: 1500, height: 900 });
  await open(context, page, `https://github.com/acme/${REPO}/${v.list}${s.search || ""}`, { stored, storage: { ghsoEnabled: true, ghprtEnabled: false }, variant: v.variant, list: v.list });
  await expect(strip(page)).toBeVisible();
  if (s.click) {
    await strip(page).getByRole("button", { name: s.click }).click();
    await expect(strip(page).locator(".ghso-text")).toContainText("Back to GitHub's default order");
  }
  await useTestFont(page);
}

// What the page looks like with the feature off, per width: the search box and the list header to compare with.
async function baseline(context, page, v) {
  await context.unrouteAll();
  const out = {};
  await page.setViewportSize({ width: 1500, height: 900 });
  await open(context, page, `https://github.com/acme/${REPO}/${v.list}`, { storage: { ghsoEnabled: false, ghprtEnabled: false }, variant: v.variant, list: v.list });
  await useTestFont(page);
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    out[w] = await page.evaluate(() => {
      const r = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height }; };
      const search = [...document.querySelectorAll('[role="search"]')].find((e) => /^(pull requests|issues)$/i.test(e.getAttribute("aria-label")));
      return { search: r(search), header: r(document.querySelector('[data-testid="list-header"]')) };
    });
  }
  await context.unrouteAll();
  return out;
}

for (const [name, v] of Object.entries(VARIANTS)) {
  test(`layout: ${name}, every state at 1500 / 1100 / 800 / 390`, async ({ context, page }) => {
    test.setTimeout(240_000);
    const base = await baseline(context, page, v);
    for (const state of Object.keys(STATES)) {
      await reach(context, page, state, v);
      for (const [i, w] of WIDTHS.entries()) {
        await page.setViewportSize({ width: w, height: 900 });
        await page.waitForTimeout(60);
        const m = await measure(page);
        const exp = TABLE[name][state][i];
        const at = `${name} / ${state} / ${w}px: ${JSON.stringify({ lines: m.lines, rows: m.rows, below: m.below, h: m.strip.height, w: m.strip.width, search: m.search.width })}`;
        // Anchor and width: the search box's border box.
        expect(Math.abs(m.strip.left - m.search.left), at).toBeLessThanOrEqual(1);
        expect(Math.abs(m.strip.width - m.search.width), at).toBeLessThanOrEqual(1);
        if (v.trailing) expect(Math.abs(m.list.right - v.trailing - m.strip.right), at).toBeLessThanOrEqual(1.5);
        // The search box and the list keep their place; the strip only pushes the list down by its height and a gap.
        expect(Math.abs(m.search.left - base[w].search.left), at).toBeLessThanOrEqual(1);
        expect(Math.abs(m.search.width - base[w].search.width), at).toBeLessThanOrEqual(1);
        expect(Math.abs(m.search.height - base[w].search.height), at).toBeLessThanOrEqual(1);
        expect(Math.abs(m.header.top - base[w].header.top - (m.strip.height + v.gap)), at).toBeLessThanOrEqual(1.5);
        expect(Math.abs(m.strip.top - m.search.bottom - v.gap) <= 1.5 || m.strip.top > m.search.bottom, at).toBe(true);
        expect(m.strip.top, at).toBeGreaterThanOrEqual(m.search.bottom);
        expect(m.strip.bottom, at).toBeLessThanOrEqual(m.header.top + 1);
        // One wrap rule.
        if (m.below) expect(Math.abs(m.firstButton.left - (m.strip.left + 13)), at).toBeLessThanOrEqual(1.5);
        else expect(Math.abs(m.strip.right - 9 - m.lastButton.right), at).toBeLessThanOrEqual(1.5);
        expect(Math.abs(m.text.left - (m.strip.left + 13)), at).toBeLessThanOrEqual(1.5);
        // Height formula from what was measured: 10 + sentence lines + (below: 4 + button rows).
        const rowH = m.wrapped ? m.actions.height : 28 * m.rows + 4 * (m.rows - 1);
        const formula = m.below ? 10 + 18 * m.lines + 4 + rowH : 10 + Math.max(18 * m.lines, rowH);
        expect(Math.abs(m.strip.height - formula), at).toBeLessThanOrEqual(2);
        // Never clipped, never scrolled.
        expect(m.docOverflow, at).toBeLessThanOrEqual(0);
        expect(m.textOverflow, at).toBeLessThanOrEqual(1);
        expect(m.stripOverflow, at).toBeLessThanOrEqual(1);
        expect(m.btnOverflow, at).toBe(false);
        // The plan's table: lines within one, and where the table's lines hold, the placement and height too.
        expect(Math.abs(m.lines - exp.lines), at).toBeLessThanOrEqual(1);
        if (m.lines === exp.lines) {
          expect(m.below, at).toBe(exp.place !== "→");
          expect(Math.abs(m.strip.height - exp.height), at).toBeLessThanOrEqual(2);
        }
      }
    }
  });
}

test("both class namings: the previous prefixed names and the Name__hash ones give the same strip", async ({ context, page }) => {
  const stored = { pulls: { repos: { "acme/web": "updated-desc" } }, issues: { repos: { "acme/web": "updated-desc" } } };
  const rects = [];
  for (const legacy of [false, true]) {
    for (const [list, variant] of [["pulls", { signed: true, legacy }], ["issues", { saveview: true, legacy }]]) {
      await context.unrouteAll();
      await open(context, page, `https://github.com/acme/web/${list}`, { stored, variant, list });
      await expect(strip(page)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.outerHTML.includes("module__") || document.documentElement.outerHTML.includes("-module__"))).toBe(legacy);
      const m = await measure(page);
      rects.push({ legacy, list, left: Math.round(m.strip.left), width: Math.round(m.strip.width), search: Math.round(m.search.width), h: Math.round(m.strip.height) });
    }
  }
  expect(rects[2]).toMatchObject({ left: rects[0].left, width: rects[0].width, h: rects[0].h });
  expect(rects[3]).toMatchObject({ left: rects[1].left, width: rects[1].width, h: rects[1].h });
  for (const r of rects) expect(r.width).toBe(r.search);
});

test("the strip follows the search box when the window is resized", async ({ context, page }) => {
  await open(context, page, ISSUES, { stored: { issues: { repos: { "acme/web": "updated-desc" } } }, variant: { saveview: true } });
  await expect(strip(page)).toBeVisible();
  for (const w of [1500, 800, 1100]) {
    await page.setViewportSize({ width: w, height: 900 });
    await expect.poll(async () => { const m = await measure(page); return Math.round(m.strip.width - m.search.width); }).toBe(0);
  }
});

test("it uses the primary anchor: the strip is after the search box on /pulls and after the row that holds it on /issues", async ({ context, page }) => {
  await open(context, page, PULLS, { stored: { pulls: { repos: { "acme/web": "updated-desc" } } }, variant: { signed: true } });
  await expect(strip(page)).toBeVisible();
  expect(await page.evaluate(() => document.getElementById("ghso-strip").previousElementSibling.getAttribute("role"))).toBe("search");
  await context.unrouteAll();
  await open(context, page, ISSUES, { stored: { issues: { repos: { "acme/web": "updated-desc" } } }, variant: { saveview: true } });
  await expect(strip(page)).toBeVisible();
  const where = await page.evaluate(() => {
    const s = document.getElementById("ghso-strip");
    const prev = s.previousElementSibling;
    return { prevIsRow: prev.contains(document.querySelector('[role="search"][aria-label="Issues"]')), parentIsRow: getComputedStyle(s.parentElement).flexDirection, rowHasStrip: !!prev.querySelector("#ghso-strip") };
  });
  expect(where).toEqual({ prevIsRow: true, parentIsRow: "column", rowHasStrip: false });
});

test("My PR triage above the search box and the strip below it, together", async ({ context, page }) => {
  await seedStorage(context, { githubTokens: [{ id: "t", name: "d", token: "x", owner: "" }], defaultTokenId: "t" });
  await open(context, page, PULLS, { stored: { pulls: { repos: { "acme/web": "updated-desc" } } }, variant: { signed: true } });
  await expect(strip(page)).toBeVisible();
  await expect(page.locator("#ghprt-bar")).toBeVisible();
  const r = await page.evaluate(() => {
    const bar = document.getElementById("ghprt-bar"), s = document.getElementById("ghso-strip");
    const search = [...document.querySelectorAll('[role="search"]')].find((e) => e.getAttribute("aria-label") === "Pull requests");
    const b = (e) => e.getBoundingClientRect();
    return { barBeforeSearch: bar.nextElementSibling === search, stripAfterSearch: s.previousElementSibling === search, barBottom: b(bar).bottom, searchTop: b(search).top, searchBottom: b(search).bottom, stripTop: b(s).top, barLeft: b(bar).left, stripLeft: b(s).left };
  });
  expect(r.barBeforeSearch).toBe(true);
  expect(r.stripAfterSearch).toBe(true);
  expect(r.barBottom).toBeLessThanOrEqual(r.searchTop + 1);
  expect(r.stripTop).toBeGreaterThanOrEqual(r.searchBottom);
});
