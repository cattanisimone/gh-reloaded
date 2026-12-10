// E2E: the Gantt's layout on the real renderer — behaviour by width (1280,
// 800, 390, full screen; light and dark), the switch's look and states, the
// one-line / bounded-geometry rules, the arrow routes and the Team colours.
// The card width is pinned to what github.com gives it at each viewport (the
// fixture page is wider): 888 at 1280, 464 at 800, 334 at 390.
import { test, expect, routeGithub, routeApi, seedStorage } from "./support/extension.js";
import { ganttApi, MAIN, CYCLE, GANTT_URL } from "./support/gantt.js";

const CARD = { 1280: 888, 800: 464, 390: 334 };

async function open(context, page, { subs = MAIN, theme = "light", storage = { ghdgDefaultView: "gantt" }, width = 1280, opts } = {}) {
  await seedStorage(context, storage);
  await routeApi(context, ganttApi(subs, opts));
  await routeGithub(context, "issue.html", { transform: (html) => html.replace('data-color-mode="light"', `data-color-mode="${theme}"`) });
  await page.setViewportSize({ width, height: 900 });
  await page.goto(GANTT_URL);
  await pin(page, width);
  return page.locator("#ghdg-root");
}

async function pin(page, width) {
  await page.evaluate(([w]) => {
    let st = document.getElementById("ghdg-pin");
    if (!st) {
      st = document.createElement("style");
      st.id = "ghdg-pin";
      document.head.appendChild(st);
    }
    st.textContent = `#ghdg-root { box-sizing: border-box; width: ${w}px; }`;
  }, [CARD[width]]);
}

const box = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; });
const overlaps = (a, b) => a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b;

// ---- widths ----------------------------------------------------------------

for (const theme of ["light", "dark"]) {
  test(`behaviour by width at 1280, 800 and 390 (${theme}): sideways scroll only inside the Gantt, the switch first and never clipped`, async ({ context, page }) => {
    const root = await open(context, page, { theme, width: 1280 });
    await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
    for (const width of [1280, 800, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await pin(page, width);
      const scroller = root.locator(".ghdg-gantt-scroll");
      const inner = CARD[width] - 2;
      const expectedW = Math.max(640, inner);
      await expect.poll(() => root.locator(".ghdg-gantt-inner").evaluate((e) => Math.round(e.getBoundingClientRect().width))).toBe(expectedW);
      // The card follows the window one frame later (the Gantt re-lays itself out when
      // its width changes), so the sideways overflow is polled, and a miss prints every
      // value it compares: the overflow, the scroller, the card and the window.
      const read = () => root.evaluate((r) => {
        const sc = r.querySelector(".ghdg-gantt-scroll");
        return { overflow: sc.scrollWidth - sc.clientWidth, sw: sc.scrollWidth, cw: sc.clientWidth, card: Math.round(r.getBoundingClientRect().width), inner: Math.round(r.querySelector(".ghdg-gantt-inner").getBoundingClientRect().width), vw: window.innerWidth, doc: document.documentElement.scrollWidth };
      });
      await expect.poll(read, { message: `sideways scroll at ${width}` }).toMatchObject({ overflow: width === 1280 ? 0 : width === 800 ? 178 : 308 });
      const m = await read();
      expect(m.doc, "the page itself never scrolls sideways").toBeLessThanOrEqual(m.vw);

      // Plot = Gantt width − 320 (±1), from tick 0 to the end marker.
      const plot = await root.evaluate((r) => {
        const zero = [...r.querySelectorAll(".ghdg-gantt-tick")].find((t) => t.dataset.tick === "0");
        const end = r.querySelector(".ghdg-gantt-end-marker");
        return Number(end.getAttribute("x1")) - Number(zero.getAttribute("x"));
      });
      expect(Math.abs(plot - (expectedW - 320))).toBeLessThanOrEqual(1);
      // The chart fills the rest of the card column.
      expect(plot / (expectedW - 296)).toBeGreaterThanOrEqual(0.95 * (expectedW - 320) / (expectedW - 296));

      // Toolbar: the switch is first, does not overlap the title, nothing is cut off.
      const header = await box(root.locator(".ghdg-header"));
      const title = await box(root.locator(".ghdg-header-title"));
      const sw = await box(root.locator(".ghdg-view-switch"));
      expect(await root.locator(".ghdg-header-controls > :first-child").evaluate((e) => e.classList.contains("ghdg-view-switch"))).toBe(true);
      expect(overlaps(sw, title)).toBe(false);
      for (const c of await root.locator(".ghdg-header-controls > *:visible").all()) {
        const b = await box(c);
        expect(b.x).toBeGreaterThanOrEqual(header.x - 0.5);
        expect(b.r).toBeLessThanOrEqual(header.r + 0.5);
        expect(b.y).toBeGreaterThanOrEqual(header.y - 0.5);
        expect(b.b).toBeLessThanOrEqual(header.b + 0.5);
      }
      expect(sw.w).toBeGreaterThan(40);
    }
  });

  test(`the Graph view's toolbar at 1280, 800 and 390 (${theme}): the switch first, no overlap, nothing cut off`, async ({ context, page }) => {
    const root = await open(context, page, { theme, storage: {}, width: 1280 });
    await expect(root.locator(".ghdg-node")).toHaveCount(8);
    for (const width of [1280, 800, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await pin(page, width);
      const header = await box(root.locator(".ghdg-header"));
      const title = await box(root.locator(".ghdg-header-title"));
      const sw = await box(root.locator(".ghdg-view-switch"));
      expect(await root.locator(".ghdg-header-controls > :first-child").evaluate((e) => e.classList.contains("ghdg-view-switch"))).toBe(true);
      expect(overlaps(sw, title)).toBe(false);
      for (const c of await root.locator(".ghdg-header-controls > *:visible").all()) {
        const b = await box(c);
        expect(b.r).toBeLessThanOrEqual(header.r + 0.5);
        expect(b.b).toBeLessThanOrEqual(header.b + 0.5);
        expect(b.x).toBeGreaterThanOrEqual(header.x - 0.5);
      }
      // The select's native height follows the platform's font: 62 on macOS, 61 on Linux.
      if (width === 1280) expect(Math.abs(header.h - 62)).toBeLessThanOrEqual(1);
    }
  });
}

test("full screen: at 1280 the plot is the Gantt width − 408 and nothing scrolls sideways; at 390 the 728px minimum scrolls inside the body", async ({ context, page }) => {
  const root = await open(context, page, { width: 1280 });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  await root.locator(".ghdg-fs-btn").click();
  const fs = page.locator("#ghdg-fs");
  await expect(fs.locator(".ghdg-gantt-bar")).toHaveCount(7);
  const read = () => fs.evaluate((r) => {
    const sc = r.querySelector(".ghdg-gantt-scroll");
    const inner = r.querySelector(".ghdg-gantt-inner");
    const zero = [...r.querySelectorAll(".ghdg-gantt-tick")].find((t) => t.dataset.tick === "0");
    const end = r.querySelector(".ghdg-gantt-end-marker");
    const pane = r.querySelector(".ghdg-gantt");
    return { gutter: pane.offsetWidth - pane.clientWidth, w: Math.round(inner.getBoundingClientRect().width), plot: Number(end.getAttribute("x1")) - Number(zero.getAttribute("x")), sw: sc.scrollWidth, cw: sc.clientWidth, label: r.querySelector(".ghdg-gantt-col-issue").getBoundingClientRect().width, effort: r.querySelector(".ghdg-gantt-col-effort").getBoundingClientRect().width };
  });
  let m = await read();
  // 1224 is the window less 56px of margins; a classic scrollbar (15px on Linux, none on macOS) is reserved out of it.
  expect(m.w + m.gutter).toBe(1224);
  expect(Math.abs(m.plot - (m.w - 408))).toBeLessThanOrEqual(1);
  expect(m.sw).toBe(m.cw);
  expect([Math.round(m.label), Math.round(m.effort)]).toEqual([320, 64]);

  await page.setViewportSize({ width: 390, height: 900 });
  await expect.poll(async () => (await read()).w).toBe(728);
  m = await read();
  expect(Math.abs(m.plot - 320)).toBeLessThanOrEqual(1);
  expect(m.sw).toBeGreaterThan(m.cw);
  const sw = await box(fs.locator(".ghdg-view-switch"));
  const hdr = await box(fs.locator(".ghdg-fs-header"));
  expect(sw.x).toBeGreaterThanOrEqual(hdr.x);
  expect(sw.r).toBeLessThanOrEqual(hdr.r);
});

test("Projects side panel: the Gantt takes max(640, the panel's inner width)", async ({ context, page }) => {
  await seedStorage(context, { ghdgDefaultView: "gantt" });
  await routeApi(context, ganttApi(MAIN));
  await routeGithub(context, "project-issue-panel.html", { transform: (h) => h.replace("</body>", '<div role="dialog" aria-label="Side panel"><section><h3>Sub-issues</h3></section></div></body>') });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("https://github.com/orgs/acme/projects/1/views/1?pane=issue&issue=acme%7Cweb%7C1");
  const root = page.locator("#ghdg-root");
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  const m = await root.evaluate((r) => ({ inner: Math.round(r.querySelector(".ghdg-gantt-inner").getBoundingClientRect().width), card: r.getBoundingClientRect().width }));
  expect(m.inner).toBe(Math.max(640, Math.round(m.card) - 2));
});

// ---- switch look -----------------------------------------------------------

const RGB = {
  light: { rest: "rgb(246, 248, 250)", hover: "rgb(238, 241, 244)", active: "rgb(230, 234, 239)", text: "rgb(31, 35, 40)", bg: "rgb(255, 255, 255)" },
  dark: { rest: "rgb(22, 27, 34)", hover: "rgb(28, 35, 43)", active: "rgb(38, 44, 54)", text: "rgb(230, 237, 243)", bg: "rgb(13, 17, 23)" },
};
const lum = (rgb) => {
  const [r, g, b] = rgb.match(/\d+/g).map((v) => Number(v) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

for (const theme of ["light", "dark"]) {
  test(`Switch look (${theme}): size, radius, gaps, hover, pressed and keyboard focus states`, async ({ context, page }) => {
    const root = await open(context, page, { theme, storage: {}, width: 1280 });
    await expect(root.locator(".ghdg-node")).toHaveCount(8);
    const t = RGB[theme];
    const graph = root.locator('.ghdg-view-btn[data-view="graph"]');
    const gantt = root.locator('.ghdg-view-btn[data-view="gantt"]');
    const bg = (l) => l.evaluate((e) => getComputedStyle(e).backgroundColor);

    // Size, radius, gap (the row's 6px gap, no margin) in the Graph view…
    const sw = await box(root.locator(".ghdg-view-switch"));
    const refresh = await box(root.locator(".ghdg-refresh-btn"));
    const align = await box(root.locator(".ghdg-align-select"));
    expect(sw.h).toBe(refresh.h);
    expect(await root.locator(".ghdg-view-switch").evaluate((e) => [getComputedStyle(e).borderTopLeftRadius, getComputedStyle(e).marginLeft, getComputedStyle(e).marginRight])).toEqual(["5px", "0px", "0px"]);
    expect(Math.abs(align.x - sw.r - 6)).toBeLessThanOrEqual(1);
    expect(Math.abs(sw.y + sw.h / 2 - (refresh.y + refresh.h / 2))).toBeLessThanOrEqual(1); // centred on the refresh button's row

    // …and in Gantt (before the refresh button).
    await gantt.click();
    await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
    const sw2 = await box(root.locator(".ghdg-view-switch"));
    const refresh2 = await box(root.locator(".ghdg-refresh-btn"));
    expect(sw2.h).toBe(refresh2.h);
    expect(Math.abs(refresh2.x - sw2.r - 6)).toBeLessThanOrEqual(1);
    await graph.click();
    await expect(root.locator(".ghdg-node")).toHaveCount(8);

    // States of the inactive option (Gantt, while Graph is shown).
    expect(await bg(gantt)).toBe(t.rest);
    await gantt.hover();
    expect(await bg(gantt)).toBe(t.hover);
    await page.mouse.down();
    expect(await bg(gantt)).toBe(t.active);
    expect(await bg(gantt)).not.toBe(t.hover);
    // "Pressed" is one step further from the rest fill than hover.
    expect(Math.abs(lum(t.active) - lum(t.rest))).toBeGreaterThan(Math.abs(lum(t.hover) - lum(t.rest)));
    await page.mouse.move(0, 0); // leave before releasing: no click
    await page.mouse.up();
    expect(await bg(gantt)).toBe(t.rest);
    await expect(root.locator(".ghdg-node")).toHaveCount(8);

    // The active option: filled with the text colour, unchanged on hover and press.
    const active = await graph.evaluate((e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.color, c.fontWeight]; });
    expect(active).toEqual([t.text, t.bg, "600"]);
    await graph.hover();
    await page.mouse.down();
    expect(await bg(graph)).toBe(t.text);
    await page.mouse.up();

    // Keyboard focus: a 2px #0969da outline at −2px on each option; Tab reaches each, Enter and Space activate.
    await page.mouse.move(0, 0);
    await graph.focus();
    await page.keyboard.press("Tab");
    await expect(gantt).toBeFocused();
    const ring = await gantt.evaluate((e) => { e.focus({ focusVisible: true }); const c = getComputedStyle(e); return [c.outlineStyle, c.outlineWidth, c.outlineOffset, c.outlineColor]; });
    expect(ring).toEqual(["solid", "2px", "-2px", "rgb(9, 105, 218)"]);
    await page.keyboard.press("Enter");
    await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
    await page.keyboard.press("Shift+Tab");
    await expect(graph).toBeFocused();
    const ring2 = await graph.evaluate((e) => { const c = getComputedStyle(e); return [c.outlineStyle, c.outlineWidth, c.outlineOffset]; });
    expect(ring2).toEqual(["solid", "2px", "-2px"]);
    await page.keyboard.press("Space");
    await expect(root.locator(".ghdg-node")).toHaveCount(8);
  });
}

// ---- layout rules -----------------------------------------------------------

// 196-pt schedule (a 100 → 96 chain), a 90-character title, 2-pt bars (one of them
// estimated: median 2), and a closed row waiting on five open issues.
const LONG = "An unreasonably long issue title that goes on and on until it cannot possibly fit one line of the label";
const RULES = [
  { n: 1001, title: "Long chain start", effort: 100 },
  { n: 1002, title: "Long chain end", effort: 96, deps: [1001] },
  { n: 1003, title: LONG, effort: 2 },
  { n: 1004, title: "Two points", effort: 2 },
  { n: 1005, title: "Estimated two", effort: null },
  ...[1011, 1012, 1013, 1014, 1015].map((n) => ({ n, title: `Waiting ${n}`, effort: 2 })),
  { n: 1020, title: "Closed but still waiting", state: "closed", effort: 2, deps: [1011, 1012, 1013, 1014, 1015] },
];
const rulesSubs = RULES.map((s) => (s.effort === null ? { ...s, effort: undefined } : s));

test("layout rules at the 640px minimum (390 viewport): one-line labels, bounded bars, legible ticks, closed note", async ({ context, page }) => {
  const root = await open(context, page, { subs: rulesSubs, width: 390 });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(10);
  const m = await root.evaluate((r) => {
    const num = (e, a) => Number(e.getAttribute(a));
    const ticks = [...r.querySelectorAll(".ghdg-gantt-tick")].map((t) => { const b = t.getBoundingClientRect(); return [b.left, b.right, t.dataset.tick]; });
    const endLabel = r.querySelector(".ghdg-gantt-end-label").getBoundingClientRect();
    const zero = [...r.querySelectorAll(".ghdg-gantt-tick")].find((t) => t.dataset.tick === "0");
    const x0 = num(zero, "x");
    const endX = num(r.querySelector(".ghdg-gantt-end-marker"), "x1");
    const bars = [...r.querySelectorAll(".ghdg-gantt-bar")].map((g) => {
      const box = g.querySelector("rect[data-box]");
      const est = g.querySelector(".ghdg-gantt-est-text");
      return { id: g.dataset.id, x: num(box, "x"), w: num(box, "width"), est: est ? est.getBoundingClientRect().width : null, estEl: !!est, title: g.querySelector("title").textContent, estimated: g.classList.contains("is-estimated") };
    });
    const labels = [...r.querySelectorAll(".ghdg-gantt-label")].map((l) => { const b = l.getBoundingClientRect(); const t = l.querySelector(".ghdg-gantt-title"); return { id: l.dataset.id, h: b.height, title: l.title, clipped: t.scrollWidth > t.clientWidth, num: l.querySelector(".ghdg-gantt-num").getBoundingClientRect().width }; });
    const note = r.querySelector(".ghdg-gantt-note");
    const nb = note.getBoundingClientRect();
    const scroll = r.querySelector(".ghdg-gantt-inner").getBoundingClientRect();
    return { ticks, endLabel: [endLabel.left, endLabel.right], x0, endX, bars, labels, note: { text: note.textContent, title: note.title, h: nb.height, lh: parseFloat(getComputedStyle(note).lineHeight), right: nb.right - scroll.left }, step: ticks.map((t) => t[2]), unitW: scroll.width };
  });

  // 196 pts on a 320px plot: step 50 (80px), labelled 0, 50, 100, 150.
  expect(m.step).toEqual(["0", "50", "100", "150"]);
  for (let i = 1; i < m.ticks.length; i++) expect(m.ticks[i][0] - m.ticks[i - 1][1]).toBeGreaterThanOrEqual(4);
  expect(m.ticks.at(-1)[1] + 8).toBeLessThanOrEqual(m.endLabel[0] + 0.5); // no tick label crowds the end label

  for (const b of m.bars) {
    expect(b.x, `bar ${b.id} left of tick 0`).toBeGreaterThanOrEqual(m.x0 - 1);
    expect(b.x + b.w, `bar ${b.id} right of the end marker`).toBeLessThanOrEqual(m.endX + 1);
  }
  const est = m.bars.find((b) => b.id === "1005");
  expect(est.estimated).toBe(true);
  expect(est.w).toBeLessThan(8); // 2 pts on 1.6px/pt: 3.2px
  expect(est.estEl, '"estimated" is left out of a bar too short for it').toBe(false);
  expect(est.title).toMatch(/estimated: median Effort 2 pts/);

  for (const l of m.labels) expect(l.h, `row ${l.id} label height`).toBe(26);
  const long = m.labels.find((l) => l.id === "1003");
  expect(long.clipped).toBe(true);
  expect(long.title).toBe(`#1003 ${LONG}`);
  expect(m.labels.every((l) => l.num > 20)).toBe(true); // "#N" is never truncated

  expect(m.note.text).toBe("closed: not scheduled; still waiting on #1011, #1012, #1013 and 2 more");
  expect(m.note.title).toBe("closed: not scheduled; still waiting on #1011, #1012, #1013, #1014, #1015");
  expect(m.note.h).toBe(26); // one line
  expect(m.note.right).toBeLessThanOrEqual(m.endX + 24); // ends at the plot edge (inside the 16px right inset)
});

test("a 6-point schedule keeps one-point ticks legible at the 320px plot", async ({ context, page }) => {
  const subs = [{ n: 1, effort: 2 }, { n: 2, effort: 3, deps: [1] }, { n: 3, effort: 1, deps: [2] }];
  const root = await open(context, page, { subs, width: 390 });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(3);
  const ticks = await root.locator(".ghdg-gantt-tick").evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return [e.dataset.tick, b.left, b.right]; }));
  expect(ticks.map((t) => t[0])).toEqual(["0", "1", "2", "3", "4", "5"]); // 6 is the end label
  for (let i = 1; i < ticks.length; i++) expect(ticks[i][1] - ticks[i - 1][2]).toBeGreaterThanOrEqual(4);
  await expect(root.locator(".ghdg-gantt-end-label")).toHaveText("6 pts");
});

test("notices wrap at the card's width, not at the Gantt's 640px", async ({ context, page }) => {
  const root = await open(context, page, { subs: CYCLE, width: 390 });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(5);
  const card = await box(root.locator(".ghdg-body"));
  const notices = root.locator(".ghdg-gantt-notice");
  await expect(notices).toHaveCount(1);
  const n = await box(notices.first());
  expect(n.r).toBeLessThanOrEqual(card.r + 0.5);
  expect(n.h).toBeGreaterThan(20); // wrapped onto more than one line at 332px
});

// ---- arrows ------------------------------------------------------------------

async function arrowGeometry(root) {
  return root.evaluate((r) => {
    const bars = new Map([...r.querySelectorAll(".ghdg-gantt-bar")].map((g) => {
      const b = g.querySelector("rect[data-box]");
      return [g.dataset.id, { x: Number(b.getAttribute("x")), w: Number(b.getAttribute("width")), y: Number(b.getAttribute("y")), h: Number(b.getAttribute("height")) }];
    }));
    return [...r.querySelectorAll("path.ghdg-gantt-arrow[data-from]")].map((p) => {
      const d = p.getAttribute("d");
      const segs = d.match(/[MHV][-\d.,]+/g);
      const pts = []; let x = 0, y = 0;
      for (const s of segs) {
        const v = s.slice(1);
        if (s[0] === "M") [x, y] = v.split(",").map(Number); else if (s[0] === "H") x = Number(v); else y = Number(v);
        pts.push([x, y]);
      }
      const from = bars.get(p.dataset.from), to = bars.get(p.dataset.to);
      const last = pts.at(-1), prev = pts.at(-2);
      return {
        key: `${p.dataset.from}>${p.dataset.to}`,
        cls: p.getAttribute("class"),
        dash: p.getAttribute("stroke-dasharray"),
        segs: segs.length,
        start: [pts[0][0] - (from.x + from.w), pts[0][1] - (from.y + from.h / 2)],
        end: [last[0] - to.x, last[1] - (to.y + to.h / 2)],
        lastRun: last[0] - prev[0],
        lastHorizontal: last[1] === prev[1],
      };
    });
  });
}

test("every arrow runs from the blocker bar's end to the left edge of the blocked bar (main fixture: both routes)", async ({ context, page }) => {
  const root = await open(context, page, { width: 1280 });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(7);
  const arrows = await arrowGeometry(root);
  expect(arrows.map((a) => a.key).sort()).toEqual(["119>120", "119>121", "120>122", "121>123", "122>124", "123>124", "124>126"]);
  for (const a of arrows) {
    expect(Math.abs(a.start[0]) <= 1 && Math.abs(a.start[1]) <= 1, `${a.key} start ${a.start}`).toBe(true);
    expect(Math.abs(a.end[0]) <= 1 && Math.abs(a.end[1]) <= 1, `${a.key} end ${a.end}`).toBe(true);
    expect(a.lastHorizontal).toBe(true);
    expect(a.lastRun).toBeGreaterThanOrEqual(8);
  }
  expect(arrows.filter((a) => a.segs === 4).map((a) => a.key)).toEqual(["123>124"]); // room: the elbow
  expect(arrows.filter((a) => a.segs === 6)).toHaveLength(6); // start == end: the S route
  expect(arrows.filter((a) => /is-critical/.test(a.cls)).map((a) => a.key).sort()).toEqual(["119>120", "120>122", "122>124", "124>126"]);
});

test("the dotted cycle arrow (blocked bar starts before its blocker ends) also ends on the left edge", async ({ context, page }) => {
  const root = await open(context, page, { subs: CYCLE, width: 1280 });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(5);
  const arrows = await arrowGeometry(root);
  const dotted = arrows.filter((a) => /is-cycle/.test(a.cls));
  expect(dotted.map((a) => a.key)).toEqual(["224>222"]);
  expect(dotted[0].dash).toBe("2 3");
  for (const a of arrows) {
    expect(Math.abs(a.end[0]) <= 1 && Math.abs(a.end[1]) <= 1, `${a.key} end`).toBe(true);
    expect(Math.abs(a.start[0]) <= 1 && Math.abs(a.start[1]) <= 1, `${a.key} start`).toBe(true);
    expect(a.lastHorizontal && a.lastRun >= 8).toBe(true);
  }
  // The schedule ignores the back edge: #222 runs 2–5 and #224 runs 7–8.
  const x = (id) => root.locator(`.ghdg-gantt-bar[data-id="${id}"] rect[data-box]`).evaluate((e) => [Number(e.getAttribute("x")), Number(e.getAttribute("width"))]);
  const [x222] = await x(222);
  const [x224, w224] = await x(224);
  expect(x224 + w224).toBeGreaterThan(x222); // the blocker ends after the blocked bar starts
});

// ---- Team colours --------------------------------------------------------------

// Data and Web share BLUE, Ops has no colour, Infra is ORANGE and on the critical
// path, and one issue has no Team. Infra → Data is the critical path.
const TEAMS = [
  { n: 501, title: "Infra work", effort: 5, team: "Infra", color: "ORANGE" },
  { n: 502, title: "Data work", effort: 3, team: "Data", color: "BLUE", deps: [501] },
  { n: 503, title: "Web work", effort: 2, team: "Web", color: "BLUE" },
  { n: 504, title: "Ops work", effort: 2, team: "Ops" },
  { n: 505, title: "No team work", effort: 1 },
  { n: 506, title: "More web", effort: 2, team: "Web", color: "BLUE", deps: [503] },
];
const FILLS = {
  light: { Data: "#1f6feb", Infra: "#e16f24", Ops: "#8250df", Web: "#2da44e", "No team": "#6e7781" },
  dark: { Data: "#4493f8", Infra: "#e0823d", Ops: "#a371f7", Web: "#57ab5a", "No team": "#9198a1" },
};

for (const theme of ["light", "dark"]) {
  test(`Team colours (${theme}): one fill per Team in the legend, the bars and the histogram; shared and missing colours get distinct fallbacks`, async ({ context, page }) => {
    const root = await open(context, page, { subs: TEAMS, theme, width: 1280 });
    await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(6);
    const m = await root.evaluate((r) => {
      const swatch = Object.fromEntries([...r.querySelectorAll('[data-legend="team"]')].map((i) => [i.textContent.trim(), i.querySelector("rect").getAttribute("fill")]));
      const barOf = (g) => ({ title: g.querySelector("title").textContent, series: g.dataset.series, fill: [...g.querySelectorAll(".ghdg-gantt-fill")].map((f) => f.getAttribute("fill")), critical: g.classList.contains("is-critical") });
      const bars = [...r.querySelectorAll(".ghdg-gantt-bar")].map(barOf);
      const segs = [...r.querySelectorAll(".ghdg-gantt-seg")].map((g) => { const f = g.querySelector(".ghdg-gantt-fill"); return { title: g.querySelector("title").textContent, series: g.dataset.series, fill: f.getAttribute("fill"), x: Number(f.getAttribute("x")), w: Number(f.getAttribute("width")), y: Number(f.getAttribute("y")), h: Number(f.getAttribute("height")) }; });
      const edge = getComputedStyle(r.querySelector(".ghdg-gantt-fill ~ .ghdg-gantt-mark-edge, .ghdg-gantt-mark-edge")).stroke;
      const infra = r.querySelector('.ghdg-gantt-bar[data-id="501"]');
      const rect = (el) => ({ x: Number(el.getAttribute("x")), y: Number(el.getAttribute("y")), w: Number(el.getAttribute("width")), h: Number(el.getAttribute("height")) });
      const cs = (el, p) => getComputedStyle(el)[p];
      return {
        swatch, bars, segs, edge,
        ring: { base: rect(infra.querySelector(".ghdg-gantt-base")), baseFill: cs(infra.querySelector(".ghdg-gantt-base"), "fill"), ringStroke: cs(infra.querySelector(".ghdg-gantt-ring"), "stroke"), ringRect: rect(infra.querySelector(".ghdg-gantt-ring")), fill: rect(infra.querySelector(".ghdg-gantt-fill")) },
        legendOrder: [...r.querySelectorAll(".ghdg-gantt-legend-item")].map((i) => i.dataset.legend + ":" + i.textContent.trim()),
      };
    });
    const want = FILLS[theme];
    expect(Object.keys(m.swatch).sort()).toEqual(["Data", "Infra", "No team", "Ops", "Web"]);
    expect(m.swatch).toEqual(want);
    expect(new Set(Object.values(m.swatch)).size).toBe(5); // pairwise different
    const nameOf = { "team:Data": "Data", "team:Infra": "Infra", "team:Ops": "Ops", "team:Web": "Web", none: "No team" };
    for (const b of m.bars) {
      const team = nameOf[b.series];
      expect(b.fill, `bar ${b.title}`).toContain(want[team]);
      expect(b.title.endsWith(` · ${team}`), b.title).toBe(true);
    }
    for (const s of m.segs) {
      expect(s.fill).toBe(want[nameOf[s.series]]);
      expect(s.title.startsWith(`${nameOf[s.series]}:`), s.title).toBe(true);
    }
    // Stacked segments do not touch: the upper ends at least 1px above the lower one's top.
    const byX = new Map();
    for (const s of m.segs) byX.set(s.x, [...(byX.get(s.x) || []), s]);
    let stacked = 0;
    for (const col of byX.values()) {
      col.sort((a, b) => a.y - b.y);
      for (let i = 0; i + 1 < col.length; i++) { stacked++; expect(col[i + 1].y - (col[i].y + col[i].h)).toBeGreaterThanOrEqual(1 - 0.01); }
    }
    expect(stacked).toBeGreaterThan(0);
    // Edge: a 1px rgba(31,35,40,.3) line in light, none in dark.
    expect(m.edge).toBe(theme === "light" ? "rgba(31, 35, 40, 0.3)" : "rgba(0, 0, 0, 0)");
    // Infra is ORANGE and critical: a card-coloured base, the 2px ring, a 1px gap, the fill inset 3px.
    const r = m.ring;
    expect(r.baseFill).toBe(RGB[theme].bg);
    expect(r.ringStroke).toBe(theme === "light" ? "rgb(188, 76, 0)" : "rgb(219, 109, 40)");
    expect([r.ringRect.x - r.base.x, r.ringRect.y - r.base.y]).toEqual([1, 1]);
    expect([r.fill.x - r.base.x, r.fill.y - r.base.y, r.base.w - r.fill.w, r.base.h - r.fill.h]).toEqual([3, 3, 6, 6]);
    expect(m.legendOrder.slice(-3)).toEqual(["critical:Critical path", "estimated:Estimated (median Effort)", "dependency:Dependency"]);
  });
}

// ---- legend -----------------------------------------------------------------------

for (const theme of ["light", "dark"]) {
  test(`legend (${theme}): texts in order; Cycle, ignored only with a cycle (dashed swatch like the dotted arrow); absent without a Gantt`, async ({ context, page }) => {
    const main = await open(context, page, { theme, width: 1280 });
    await expect(main.locator(".ghdg-gantt-bar")).toHaveCount(7);
    const texts = await main.locator(".ghdg-gantt-legend-item").allTextContents();
    expect(texts.map((t) => t.trim())).toEqual(["Data", "Web", "No team", "Critical path", "Estimated (median Effort)", "Dependency"]);
    await expect(main.locator('[data-legend="cycle"]')).toHaveCount(0);
    // Team swatches are the fills of the histogram segments and bars of that Team.
    const same = await main.evaluate((r) => {
      const fillOf = (sel) => new Set([...r.querySelectorAll(sel)].map((e) => e.querySelector(".ghdg-gantt-fill").getAttribute("fill")));
      const sw = (label) => [...r.querySelectorAll('[data-legend="team"]')].find((i) => i.textContent.trim() === label).querySelector("rect").getAttribute("fill");
      return { data: [sw("Data"), [...fillOf('.ghdg-gantt-seg[data-series="team:Data"]')]], web: [sw("Web"), [...fillOf('.ghdg-gantt-seg[data-series="team:Web"]')]] };
    });
    expect(same.data[1]).toEqual([same.data[0]]);
    expect(same.web[1]).toEqual([same.web[0]]);
  });
}

test("legend on the cycle fixture ends with a dashed 'Cycle, ignored' swatch that matches the dotted arrow", async ({ context, page }) => {
  const root = await open(context, page, { subs: CYCLE, width: 1280 });
  await expect(root.locator(".ghdg-gantt-bar")).toHaveCount(5);
  const items = root.locator(".ghdg-gantt-legend-item");
  expect((await items.allTextContents()).map((t) => t.trim()).at(-1)).toBe("Cycle, ignored");
  const dash = await root.locator('[data-legend="cycle"] path').getAttribute("stroke-dasharray");
  expect(dash).toBe(await root.locator(".ghdg-gantt-chart path.ghdg-gantt-arrow.is-cycle").getAttribute("stroke-dasharray"));
});
