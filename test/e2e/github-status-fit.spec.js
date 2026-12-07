// E2E: GitHub Status, the incident notice on the live signed-in header structure (#161). The fixture
// header-signed-in-contextregion.html copies the structure and the geometry measured live (contextRegion,
// a 38-character breadcrumb, the search group at the right, the row's 8px gap). It checks that the geometry is
// the live one, that the notice shows the first step of its row that fits at each width of the plan's table, that
// "Details ↗" moves only the first threshold, and that nothing a native control owns is ever touched.
// All names are invented.
import { test, expect, routeGithub, routeStatus, statusFeed, statusIncident } from "./support/extension.js";

const URL_ = "https://github.com/acme/web/actions";
const FIXTURE = "header-signed-in-contextregion.html";
const feed = statusFeed({
  status: { indicator: "minor", description: "Minor" },
  components: statusFeed().components.map((c) => (c.name === "Actions" ? { ...c, status: "degraded_performance" } : c)),
  incidents: [statusIncident()],
});

const STEPS = ["full", "nolink", "nodetail", "noname"]; // what shows: all, no "Details ↗", name only, icon + ✕
const CLASS_OF = { full: [], nolink: ["ghgs-nolink"], nodetail: ["ghgs-nolink", "ghgs-nodetail"], noname: ["ghgs-nolink", "ghgs-nodetail", "ghgs-noname"] };

async function open(context, page, { width, crumb = "long", transform } = {}) {
  await page.setViewportSize({ width, height: 800 });
  await routeStatus(context, { json: feed });
  await routeGithub(context, FIXTURE, { transform: (h) => (transform ? transform(h) : h).replace('data-crumb="long"', `data-crumb="${crumb}"`) });
  await page.goto(URL_);
  await expect(page.locator("#ghgs-dot")).toBeVisible();
  // The fit runs on the first scans: wait until the pill has been decided (shown at some step, or hidden).
  await expect.poll(() => page.evaluate(() => document.getElementById("ghgs-pill")?.dataset.fit || ""), { timeout: 8000 }).not.toBe("");
}

const rect = (page, sel) => page.locator(sel).first().evaluate((n) => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right }; });

// What the pill shows, how wide every step would be, and the room the row leaves, all measured on the page.
function measure(page) {
  return page.evaluate((CLASS_OF) => {
    const pill = document.getElementById("ghgs-pill");
    const header = document.querySelector("header");
    const search = document.querySelector("[class*='searchButtonGroup']");
    const nav = document.querySelector("nav[aria-label='Breadcrumb']");
    const ol = nav.querySelector("ol");
    const out = { vw: window.innerWidth };
    const hidden = !pill || pill.classList.contains("ghgs-hidden");
    out.hidden = hidden;
    const all = ["ghgs-nolink", "ghgs-nodetail", "ghgs-noname"];
    out.shown = hidden ? "none" : Object.keys(CLASS_OF).find((k) => CLASS_OF[k].length === all.filter((c) => pill.classList.contains(c)).length && CLASS_OF[k].every((c) => pill.classList.contains(c)));
    const rectOf = (n) => { const r = n.getBoundingClientRect(); return { x: r.x, w: r.width, h: r.height, right: r.right, y: r.y, bottom: r.bottom }; };
    out.header = rectOf(header);
    out.search = rectOf(search);
    // the breadcrumb as it is laid out with the pill, then with the pill out of the layout
    const crumbs = () => [...nav.querySelectorAll("li, a, span.contextCrumbLast__h4Zq, button")].map((n) => n.getBoundingClientRect().width);
    const keep = pill && pill.style.display;
    out.crumbsWith = crumbs();
    if (pill) pill.style.display = "none";
    out.crumbsWithout = crumbs();
    // the room: the row's width between the breadcrumb (its natural width and the nav's trailing space) and the search group, minus the two gaps
    const w = ol.style.width;
    ol.style.width = "max-content";
    const natural = ol.getBoundingClientRect().width;
    ol.style.width = w;
    const padRight = parseFloat(getComputedStyle(nav).paddingRight) || 0;
    out.room = search.getBoundingClientRect().left - nav.getBoundingClientRect().left - natural - padRight - 16;
    out.ol = natural;
    // every step's natural width
    out.natural = {};
    if (pill) {
      const was = [...pill.classList];
      pill.style.display = "";
      for (const k of Object.keys(CLASS_OF)) {
        pill.classList.remove("ghgs-hidden", ...all);
        pill.classList.add(...CLASS_OF[k], "ghgs-measure");
        out.natural[k] = pill.getBoundingClientRect().width;
      }
      pill.className = was.join(" ");
      pill.style.display = "none";
    }
    if (pill) pill.style.display = keep || "";
    // the layout facts the "must never happen" list is about
    if (!hidden) {
      const p = rectOf(pill);
      out.pill = p;
      out.gap = out.search.x - p.right;
      out.link = getComputedStyle(pill.querySelector(".ghgs-pill-link")).display !== "none";
      out.detail = getComputedStyle(pill.querySelector(".ghgs-pill-detail")).display !== "none";
      const name = pill.querySelector(".ghgs-pill-name");
      out.nameClipped = getComputedStyle(name).display !== "none" && (name.scrollWidth > name.clientWidth + 1 || name.clientWidth === 0);
      const logo = document.querySelector("header a[href='/']").getBoundingClientRect();
      out.overLogo = p.x < logo.right - 1 && p.right > logo.x + 1;
      const owner = nav.getBoundingClientRect();
      out.overNav = [...nav.querySelectorAll("li")].some((li) => { const r = li.getBoundingClientRect(); return r.right > p.x + 1 && r.x < p.right - 1 && r.bottom > p.y && r.y < p.bottom; });
      out.navRight = owner.right;
    }
    out.pageScroll = document.documentElement.scrollWidth > window.innerWidth;
    return out;
  }, CLASS_OF);
}

// The "Must never happen" list of the plan, for every case.
function never(m, label) {
  const info = `${label} ${JSON.stringify({ ...m, crumbsWith: undefined, crumbsWithout: undefined })}`;
  expect(m.header.h, info).toBe(52);
  expect(m.pageScroll, info).toBe(false);
  m.crumbsWith.forEach((w, i) => expect(Math.abs(w - m.crumbsWithout[i]), `${info} breadcrumb item ${i}: ${w} vs ${m.crumbsWithout[i]}`).toBeLessThanOrEqual(2));
  if (m.hidden) return;
  expect(Math.abs(m.gap - 8), info).toBeLessThanOrEqual(0.5);
  expect(m.pill.x >= 0 && m.pill.right <= m.vw, info).toBe(true);
  expect(m.overLogo, info).toBe(false);
  expect(m.overNav, info).toBe(false);
  expect(m.nameClipped, info).toBe(false);
  if (m.link) expect(m.detail, `"Details ↗" visible while the detail word is dropped: ${info}`).toBe(true);
}

test.describe("fixture sanity: the live geometry", () => {
  // Measured live at 850, 767 and 640px (see the fixture header), ±2px.
  const LIVE = {
    850: { centre: [100, 395], right: [495, 355], li: [91.3, 215.9], liX: [100, 100], crumbs: [91.3, 195.9], last: 165.9, button: 20, search: 62 },
    640: { centre: [100, 386], right: [486, 154], li: [91.3, 215.9], liX: [100, 100], crumbs: [91.3, 195.9], last: 165.9, button: 20, search: 62 },
    767: { centre: [100, 513], right: [613, 154], li: [117.5, 215.9], liX: [100, 217.5], crumbs: [102.5, 195.9], last: 165.9, button: 20, search: 62 },
  };
  for (const width of [850, 767, 640]) {
    test(`the header at ${width}px has the live regions, breadcrumb items and search group`, async ({ context, page }) => {
      await open(context, page, { width });
      const L = LIVE[width];
      const near = (got, want, what) => expect(Math.abs(got - want), `${what}: ${got} vs ${want}`).toBeLessThanOrEqual(2);
      const c = await rect(page, ".centre__h4Zq");
      const r = await rect(page, ".right__h4Zq");
      near(c.x, L.centre[0], "centre x"); near(c.w, L.centre[1], "centre w");
      near(r.x, L.right[0], "right x"); near(r.w, L.right[1], "right w");
      for (const i of [0, 1]) {
        const li = await rect(page, `ol > li:nth-child(${i + 1})`);
        near(li.w, L.li[i], `li ${i} w`); near(li.x, L.liX[i], `li ${i} x`);
        near((await rect(page, `ol > li:nth-child(${i + 1}) > a`)).w, L.crumbs[i], `crumb ${i}`);
      }
      near((await rect(page, ".contextCrumbLast__h4Zq")).w, L.last, "last span");
      const b = await rect(page, ".repoPickerDropdownButton__h4Zq");
      near(b.w, L.button, "picker button w");
      near((await rect(page, "[class*='searchButtonGroup']")).w, L.search, "search group");
      expect((await rect(page, "header")).h).toBe(52);
      // the stacked list puts owner over repository at the same left edge; in a row they sit side by side
      const [l1, l2] = [await rect(page, "ol > li:nth-child(1)"), await rect(page, "ol > li:nth-child(2)")];
      if (width === 767) expect(l2.x).toBeGreaterThan(l1.x + 100); else expect(l2.y).toBeGreaterThan(l1.y);
    });
  }
  test("the long breadcrumb is 38 characters", async ({ context, page }) => {
    await open(context, page, { width: 1500 });
    const text = () => page.locator("nav[aria-label='Breadcrumb'] ol").evaluate((o) => [...o.querySelectorAll(".owner-text, .contextCrumbLast__h4Zq")].map((n) => n.textContent).join(" / "));
    expect((await text()).length).toBe(38);
  });
});

test.describe("placement on the live naming and in the other live spelling (the old AppHeader header is covered in github-status.spec.js)", () => {
  const SPELLED = (h) => h.replace(/(\w+)__h4Zq/g, (m, n) => (["contextRegion", "appHeader"].includes(n) ? `styles-module_h4Zq_${n}` : n === "searchButtonGroup" ? `Search-module_h4Zq_${n}` : m));
  for (const [name, transform] of [["Name__hash", undefined], ["styles-module_<hash>_name", SPELLED]]) {
    test(`the notice sits right before the search group with the row's 8px gap (${name}), and not in another container`, async ({ context, page }) => {
      await open(context, page, { width: 1500, transform });
      const m = await measure(page);
      expect(m.shown, JSON.stringify(m.natural)).toBe("full");
      expect(await page.locator("#ghgs-pill").evaluate((p) => p.nextElementSibling.querySelector("qbsearch-input") !== null || p.nextElementSibling.matches("[class*='searchButtonGroup']"))).toBe(true);
      expect(await page.locator("#ghgs-pill").evaluate((p) => p.parentElement.matches("[class*='centre']"))).toBe(true);
      expect(Math.abs(m.gap - 8)).toBeLessThanOrEqual(0.5);
      never(m, name);
    });
  }
});

// The width table. Above 900px and for the short breadcrumb, the shown step is the first that fits the room the
// row leaves, measured on the page (font independent); the long breadcrumb below 900px also lands in the live bands.
const WIDTHS = [1500, 1400, 1350, 1300, 1250, 1200, 1150, 1100, 1000, 900, 850, 800, 768, 767, 700, 640, 600, 390];
const BAND = { 850: "noname", 767: "noname", 640: "noname", 800: "none", 768: "none", 700: "none", 600: "none" };
for (const crumb of ["long", "short"]) {
  for (const width of WIDTHS) {
    test(`width table: the notice shows the first step that fits at ${width}px, ${crumb} breadcrumb`, async ({ context, page }) => {
      await open(context, page, { width, crumb });
      const m = await measure(page);
      const label = `${crumb} ${width}`;
      never(m, label);
      const near = Object.values(m.natural).some((n) => Math.abs(n - m.room) <= 3);
      if (!near) {
        const first = STEPS.find((k) => m.natural[k] <= m.room) || "none";
        const fit = await page.evaluate(() => document.getElementById("ghgs-pill")?.dataset.fit);
        expect(m.shown, `${label} room ${m.room} natural ${JSON.stringify(m.natural)} ol ${m.ol} fit "${fit}"`).toBe(first);
      }
      if (crumb === "long") {
        // Font-independent anchors of the live table, and the bands below 900px: never more than icon + ✕ there.
        if (width === 1500) expect(m.shown).toBe("full");
        if (width === 900 || width === 390) expect(m.shown).toBe("none");
        if (width < 900) {
          expect(["noname", "none"], label).toContain(m.shown);
          if (BAND[width]) expect(m.shown, `${label} ${JSON.stringify({ room: m.room, natural: m.natural })}`).toBe(BAND[width]);
        }
      }
    });
  }
}

test("Details ↗ moves only the first threshold: the no-Details step is the full step minus that element, and no later step has it", async ({ context, page }) => {
  await open(context, page, { width: 1500 });
  const r = await page.evaluate(() => {
    const pill = document.getElementById("ghgs-pill");
    const link = pill.querySelector(".ghgs-pill-link");
    const gap = parseFloat(getComputedStyle(pill.querySelector(".ghgs-pill-main")).columnGap);
    const natural = (cls) => {
      pill.classList.remove("ghgs-nolink", "ghgs-nodetail", "ghgs-noname");
      pill.classList.add(...cls, "ghgs-measure");
      return pill.getBoundingClientRect().width;
    };
    const full = natural([]);
    const linkW = link.getBoundingClientRect().width;
    const nolink = natural(["ghgs-nolink"]);
    const nodetail = natural(["ghgs-nolink", "ghgs-nodetail"]);
    const noname = natural(["ghgs-nolink", "ghgs-nodetail", "ghgs-noname"]);
    const shows = (cls) => { pill.classList.remove("ghgs-nolink", "ghgs-nodetail", "ghgs-noname"); pill.classList.add(...cls); return getComputedStyle(link).display !== "none"; };
    return { full, nolink, nodetail, noname, linkW, gap, laterShow: [shows(["ghgs-nolink"]), shows(["ghgs-nolink", "ghgs-nodetail"]), shows(["ghgs-nolink", "ghgs-nodetail", "ghgs-noname"])] };
  });
  expect(Math.abs(r.full - r.nolink - (r.linkW + r.gap)), JSON.stringify(r)).toBeLessThanOrEqual(1);
  expect(r.laterShow).toEqual([false, false, false]);
  expect(r.noname).toBe(62);
  expect(r.nolink).toBeGreaterThan(r.nodetail);
  expect(r.nodetail).toBeGreaterThan(r.noname);
});
