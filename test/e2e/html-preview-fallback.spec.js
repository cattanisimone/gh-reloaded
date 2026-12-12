// E2E: HTML Preview falls back to GitHub's own Code + Blame view when rendering fails (#177).
// F1: the file cannot be read. F2: the preview frame leaves the rendered document. Either way the Preview
// tab, its panel and the expand buttons are removed, Code is selected and nothing is added. Runs on
// blob-html.html (a live-shaped blob page). Every document is served by the mocked Contents API, and
// raw.githubusercontent.com (the <base> of the previewed page) answers 404 + x-frame-options: deny, as live,
// so a link inside the preview ends on the browser's error page.
import { test, expect, routeGithub, seedStorage } from "./support/extension.js";

// The extension's worker can take a long time to answer its first request (18 to 60 s on a loaded machine),
// and every test here waits for a fallback or for a render: give them room.
test.describe.configure({ timeout: 120_000 });

const BLOB = "/acme/web/blob/main/docs/index.html";
const URL_HTML = `https://github.com${BLOB}`;

const page_ = (head, body = "<h1 id=\"top\">Harbor Cafe</h1>") =>
  `<!doctype html><html><head><title>Harbor Cafe</title>${head}</head><body style="margin:0;font:16px sans-serif">${body}</body></html>`;
const SIMPLE = page_("");
const REWRITTEN = "<h1 id=\\\"top\\\">Rewritten</h1><a id=\\\"go\\\" href=\\\"about.html\\\">go</a>";
const REWRITE_ON_LOAD = `<script>addEventListener("load", () => { document.open(); document.write("${REWRITTEN}"); document.close(); });</script>`;
const REWRITE_LATER = `<script>setTimeout(() => { document.open(); document.write("${REWRITTEN}"); document.close(); }, 1200);</script>`;
const WRITE_LATER = `<script>setTimeout(() => { document.write("${REWRITTEN}"); }, 1200);</script>`;

// The Contents API boundary. `state.status`/`state.html` can change between loads; `hold` delays the reply;
// `state.abort` is a network error; `state.headers` are extra response headers (rate limit).
async function routeContents(context, state = {}) {
  state.status ??= 200;
  state.html ??= SIMPLE;
  state.hits = 0;
  await context.route("https://api.github.com/**", async (route) => {
    if (!/\/repos\/acme\/web\/contents\//.test(new URL(route.request().url()).pathname)) {
      return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    }
    state.hits++;
    const status = state.statusFor?.(new URL(route.request().url()).pathname) ?? state.status;
    if (state.hold) await state.hold;
    if (state.abort) return route.abort();
    const ok = status === 200;
    return route.fulfill({
      status,
      contentType: "application/json",
      headers: state.headers || {},
      body: JSON.stringify(
        ok ? { content: Buffer.from(state.html, "utf-8").toString("base64"), encoding: "base64", sha: "abc" } : { message: "Not Found" }
      ),
    });
  });
  // The previewed document's <base>: a relative link lands here and is refused to be framed, as live.
  await context.route("https://raw.githubusercontent.com/**", (route) =>
    route.fulfill({ status: 404, headers: { "x-frame-options": "deny" }, contentType: "text/plain", body: "Not Found" })
  );
  await context.route("https://elsewhere.example/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Elsewhere</title><p>Another site</p>" })
  );
  return state;
}

// Remembers (in the page's main world) that the Preview panel was added, so a fallback that happens at once
// is told apart from "Preview never appeared".
const WATCH = () => {
  window.__ghhpSeen = false;
  new MutationObserver(() => {
    if (document.getElementById("ghhp-blob-panel")) window.__ghhpSeen = true;
  }).observe(document, { childList: true, subtree: true });
};

async function open(context, page, state = {}, { width = 1280, url = URL_HTML, fixture = "blob-html.html" } = {}) {
  await page.setViewportSize({ width, height: 800 });
  await routeContents(context, state);
  await routeGithub(context, fixture);
  await page.addInitScript(WATCH);
  await page.goto(url);
  return state;
}

const sandboxFrame = (page) => page.frames().find((f) => f.url().includes("/sandbox.html"));
async function rendered(page) {
  await expect
    .poll(() => sandboxFrame(page)?.evaluate(() => !!document.getElementById("top")).catch(() => false), { timeout: 30_000 })
    .toBe(true);
}

const ADDED = ".ghhp-tab-list, #ghhp-blob-tab, #ghhp-blob-panel, .ghhp-expand, .ghhp-placeholder, .ghhp-expand-bar, .ghhp-guard";
const codeButton = (page) => page.locator('ul[aria-label="File view"] button').first();
const blameButton = (page) => page.locator('ul[aria-label="File view"] button').nth(1);

// The state GitHub shows without the extension (see the plan's "Native" definition).
async function expectNative(page, { selected = "Code" } = {}) {
  await expect.poll(() => page.evaluate(() => window.__ghhpSeen), { timeout: 30_000 }).toBe(true);
  await expect(page.locator(ADDED)).toHaveCount(0, { timeout: 30_000 });
  const pressed = selected === "Code" ? codeButton(page) : blameButton(page);
  const other = selected === "Code" ? blameButton(page) : codeButton(page);
  await expect(pressed).toHaveAttribute("aria-pressed", "true");
  await expect(pressed.locator("xpath=ancestor::li")).toHaveAttribute("data-selected", "");
  await expect(other).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('section[class*="blobContentSection"]')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.classList.contains("ghhp-scroll-lock"))).toBe(false);
  expect(page.frames().filter((f) => f.url().startsWith("chrome-error://") || f.url().includes("sandbox.html"))).toHaveLength(0);
  // Still true after a few ticks of the 800 ms poller: nothing rebuilds it.
  await page.waitForTimeout(2000);
  await expect(page.locator(ADDED)).toHaveCount(0);
  await expect(pressed).toHaveAttribute("aria-pressed", "true");
}

const previewShown = async (page) => {
  await expect(page.locator("#ghhp-blob-panel")).toBeVisible();
  await expect(page.locator("#ghhp-blob-tab")).toHaveAttribute("aria-pressed", "true");
};

const navigate = (page, path) =>
  page.evaluate((p) => {
    history.pushState({}, "", p);
    document.dispatchEvent(new Event("turbo:load"));
  }, path);

test.describe("F1: the file cannot be read", () => {
  const cases = [
    ["404 without a token", { status: 404 }],
    ["401", { status: 401 }],
    ["403", { status: 403 }],
    ["rate limit (403, none remaining)", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "9999999999" } }],
    ["500", { status: 500 }],
    ["an aborted request", { abort: true }],
  ];
  for (const [name, state] of cases) {
    test(`F1: ${name} gives the native view`, async ({ context, page }) => {
      await open(context, page, { ...state });
      await expectNative(page);
      // No text, banner or toast was added.
      await expect(page.getByText("Could not load the file")).toHaveCount(0);
    });
  }
});

test.describe("F2: the preview frame leaves the rendered document", () => {
  const link = (id, extra) => `<h1 id="top">Harbor Cafe</h1><p><a id="${id}" ${extra}>go</a></p>`;
  const cases = [
    ["a script redirect during parse", page_('<script>location.href = "about.html";</script>'), null],
    ["a meta refresh", page_('<meta http-equiv="refresh" content="0;url=about.html">'), null],
    ["a relative link clicked", page_("", link("go", 'href="about.html"')), "#go"],
    ["a fragment link clicked", page_("", link("go", 'href="#toc"')), "#go"],
    ["a form submitted", page_("", '<h1 id="top">Harbor Cafe</h1><form action="sent.html"><button id="go">send</button></form>'), "#go"],
    ["an absolute link to a page that loads", page_("", link("go", 'href="https://elsewhere.example/page"')), "#go"],
    // The previewed page's own document.open() erases the window's listeners: leaving afterwards is still seen.
    ["a link clicked after the page rewrote itself on load", page_(REWRITE_ON_LOAD), "#go"],
    ["a link clicked after the page rewrote itself later", page_(REWRITE_LATER), "#go"],
    ["a link clicked after the page called document.write later", page_(WRITE_LATER), "#go"],
  ];
  for (const [name, html, click] of cases) {
    test(`F2: ${name} gives the native view`, async ({ context, page }) => {
      await open(context, page, { html });
      if (click) {
        await rendered(page);
        await sandboxFrame(page).locator(click).click();
      }
      await expectNative(page);
    });
  }

  test("F2: a redirect after the page was rendered (heading visible first) gives the native view", async ({ context, page }) => {
    await open(context, page, { html: page_('<script>setTimeout(() => (location.href = "gone.html"), 2500);</script>') });
    await rendered(page);
    await previewShown(page);
    await expectNative(page);
  });
});

test.describe("nothing added, nothing left behind", () => {
  for (const width of [1440, 390]) {
    test(`native view equals the extension-off baseline at ${width}`, async ({ context, page }) => {
      const measure = () =>
        page.evaluate(() => {
          const R = (el) => {
            const r = el.getBoundingClientRect();
            return { x: r.x, y: r.y, w: r.width, h: r.height };
          };
          const list = document.querySelector('ul[aria-label="File view"]');
          const left = list.parentElement;
          return {
            listHtml: list.outerHTML,
            leftChildren: [...left.children].map((c) => c.tagName + "." + c.className),
            list: R(list),
            buttons: [...list.querySelectorAll("button")].map(R),
            section: R(document.querySelector('section[class*="blobContentSection"]')),
            raw: R(document.querySelector('a[href*="/raw/"]')),
            sectionHidden: document.querySelector('section[class*="blobContentSection"]').hidden,
          };
        });
      await seedStorage(context, { ghhpEnabled: false });
      await open(context, page, { status: 404 }, { width });
      await expect(codeButton(page)).toBeVisible();
      await page.waitForTimeout(1500);
      const baseline = await measure();

      await seedStorage(context, { ghhpEnabled: true });
      await page.goto(URL_HTML);
      await expectNative(page);
      const after = await measure();

      expect(after.listHtml).toBe(baseline.listHtml);
      expect(after.leftChildren).toEqual(baseline.leftChildren);
      expect(after.sectionHidden).toBe(false);
      const near = (a, b) => {
        for (const k of ["x", "y", "w", "h"]) expect(Math.abs(a[k] - b[k]), k).toBeLessThanOrEqual(1);
      };
      near(after.list, baseline.list);
      after.buttons.forEach((b, i) => near(b, baseline.buttons[i]));
      near(after.section, baseline.section);
      near(after.raw, baseline.raw);
    });
  }
});

test.describe("a visit", () => {
  test("retry: a reload with the read now succeeding shows Preview again", async ({ context, page }) => {
    const state = await open(context, page, { status: 404 });
    await expectNative(page);
    state.status = 200;
    await page.reload();
    await rendered(page);
    await previewShown(page);
  });

  test("retry: leaving to another file and coming back by client navigation tries again", async ({ context, page }) => {
    const state = await open(context, page, { status: 404 });
    await expectNative(page);
    state.status = 200;
    const hits = state.hits;
    await navigate(page, "/acme/web/blob/main/README.md");
    await expect(page.locator(ADDED)).toHaveCount(0);
    await navigate(page, BLOB);
    await rendered(page);
    await previewShown(page);
    expect(state.hits).toBeGreaterThan(hits);
  });

  test("retry: arriving on the failed file again with Back tries again", async ({ context, page }) => {
    const state = await open(context, page, { status: 404 });
    await expectNative(page);
    state.status = 200;
    const hits = state.hits;
    await navigate(page, "/acme/web/blob/main/README.md");
    await page.waitForTimeout(1500); // the other page was seen: the visit ended
    await page.goBack();
    await expect.poll(() => page.evaluate(() => location.pathname)).toBe(BLOB);
    await rendered(page);
    await previewShown(page);
    expect(state.hits).toBeGreaterThan(hits);
  });

  test("a failure of the file the reader just left does not take Preview from the file shown now", async ({ context, page }) => {
    let release;
    const hold = new Promise((r) => (release = r));
    const state = await open(context, page, { hold, statusFor: (p) => (p.endsWith("/index.html") ? 404 : 200) });
    await expect(page.locator("#ghhp-blob-panel")).toBeVisible();
    await expect.poll(() => state.hits, { timeout: 60_000 }).toBeGreaterThan(0); // the first file's read is in flight
    // Soft navigation to another HTML file; the first file's read answers 404 right after.
    await navigate(page, "/acme/web/blob/main/docs/other.html");
    release();
    await rendered(page);
    await previewShown(page);
    await page.waitForTimeout(2000);
    await previewShown(page);
  });

  test("visit: after a fallback, Blame and back to Code show no Preview and the poller does not rebuild it", async ({ context, page }) => {
    await open(context, page, { status: 404 });
    await expectNative(page);
    await navigate(page, "/acme/web/blame/main/docs/index.html");
    await page.waitForTimeout(2000);
    await expect(page.locator(ADDED)).toHaveCount(0);
    await navigate(page, BLOB);
    await page.waitForTimeout(2000);
    await expect(page.locator(ADDED)).toHaveCount(0);
    await expect(page.locator('section[class*="blobContentSection"]')).toBeVisible();
  });

  test("visit: Blame before any failure keeps its Preview link", async ({ context, page }) => {
    await open(context, page, {}, { url: "https://github.com/acme/web/blame/main/docs/index.html" });
    await expect(page.locator("#ghhp-blob-tab")).toBeVisible();
    await expect(page.locator("#ghhp-blob-panel")).toHaveCount(0);
  });

  for (const selected of ["Code", "Blame"]) {
    test(`late failure while ${selected} is selected keeps ${selected} and only removes Preview`, async ({ context, page }) => {
      let release;
      const hold = new Promise((r) => (release = r));
      await open(context, page, { status: 404, hold });
      await expect(page.locator("#ghhp-blob-panel")).toBeVisible();
      await (selected === "Code" ? codeButton(page) : blameButton(page)).click();
      release();
      await expectNative(page, { selected });
    });
  }

  test("late redirect while Code is selected keeps Code and removes Preview", async ({ context, page }) => {
    await open(context, page, { html: page_('<script>setTimeout(() => (location.href = "gone.html"), 3000);</script>') });
    await rendered(page);
    await codeButton(page).click();
    await expectNative(page);
  });
});

test.describe("focus mode", () => {
  test("a failed read while expanded returns to the normal blob layout with the native view", async ({ context, page }) => {
    let release;
    const hold = new Promise((r) => (release = r));
    await open(context, page, { status: 404, hold });
    await page.locator("button.ghhp-expand").locator("visible=true").click();
    await expect(page.locator("#ghhp-blob-panel")).toHaveClass(/ghhp-expanded/);
    release();
    await expectNative(page);
  });

  test("a redirect while expanded returns to the normal blob layout with the native view", async ({ context, page }) => {
    await open(context, page, { html: page_('<script>setTimeout(() => (location.href = "gone.html"), 3000);</script>') });
    await rendered(page);
    await page.locator("button.ghhp-expand").locator("visible=true").click();
    await expect(page.locator("#ghhp-blob-panel")).toHaveClass(/ghhp-expanded/);
    await expectNative(page);
  });
});

test.describe("the outcome decides, nothing else", () => {
  test("a page that mentions location.href and meta refresh without navigating keeps Preview", async ({ context, page }) => {
    const html = page_(
      "",
      '<h1 id="top">Harbor Cafe</h1><pre>location.href = "about.html"; &lt;meta http-equiv="refresh" content="0;url=about.html"&gt;</pre>'
    );
    await open(context, page, { html });
    await rendered(page);
    await page.waitForTimeout(3000);
    await previewShown(page);
  });

  test("a read that takes 5 seconds keeps Preview selected", async ({ context, page }) => {
    const hold = new Promise((r) => setTimeout(r, 5000));
    await open(context, page, { hold });
    await page.waitForTimeout(3500);
    await previewShown(page);
    await rendered(page);
    await previewShown(page);
  });

  const stays = [
    ["renders but looks wrong (missing assets, script errors, storage throws, blank body)", page_(
      '<link rel="stylesheet" href="missing.css"><script src="missing.js"></script><script>localStorage.x; throw new Error("boom");</script>',
      '<h1 id="top">Harbor Cafe</h1>'
    )],
    ["rewrites itself with document.open/write/close", page_(
      '<script>addEventListener("load", () => { document.open(); document.write("<h1 id=\\"top\\">Rewritten</h1>"); document.close(); });</script>'
    )],
    ["rewrites itself with document.open/write/close well after it loaded", page_(
      '<script>setTimeout(() => { document.open(); document.write("<h1 id=\\"top\\">Rewritten later</h1>"); document.close(); }, 1500);</script>'
    )],
    ["changes location.hash", page_('<script>location.hash = "x";</script>')],
    ["follows a mailto: link", page_("", '<h1 id="top">Harbor Cafe</h1><a id="go" href="mailto:hello@example.test">mail</a>'), "#go"],
    ["embeds a nested iframe", page_("", '<h1 id="top">Harbor Cafe</h1><iframe src="https://elsewhere.example/page"></iframe>')],
    ["opens a link in a new tab (target=_blank)", page_("", '<h1 id="top">Harbor Cafe</h1><a id="go" target="_blank" href="https://elsewhere.example/page">go</a>'), "#go"],
  ];
  for (const [name, html, click] of stays) {
    test(`no fallback: a page that ${name}`, async ({ context, page }) => {
      await open(context, page, { html });
      await rendered(page);
      if (click) await sandboxFrame(page).locator(click).click();
      await page.waitForTimeout(3000);
      await previewShown(page);
      await expect(page.locator("button.ghhp-expand").locator("visible=true")).toHaveCount(1);
    });
  }

  test("no fallback: the previewed page's scripts still run when they reuse the sandbox's own names", async ({ context, page }) => {
    await open(context, page, {
      html: page_("", '<h1 id="top">Harbor Cafe</h1><script>const left = 1; let arm = 2; document.getElementById("top").textContent = "ran " + (left + arm);</script>'),
    });
    await expect
      .poll(() => sandboxFrame(page)?.evaluate(() => document.getElementById("top")?.textContent).catch(() => null), { timeout: 30_000 })
      .toBe("ran 3");
    await previewShown(page);
  });

  test("no fallback: a page entering the back/forward cache (pagehide, persisted) is not a leave, and a later leave is still seen", async ({ context, page }) => {
    await open(context, page, { html: page_("", '<h1 id="top">Harbor Cafe</h1><a id="go" href="about.html">go</a>') });
    await rendered(page);
    await sandboxFrame(page).evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
    await page.waitForTimeout(2000);
    await previewShown(page);
    await sandboxFrame(page).locator("#go").click();
    await expectNative(page);
  });

  test("no fallback: a simple page keeps Preview and an opaque sandbox origin", async ({ context, page }) => {
    await open(context, page);
    await rendered(page);
    await previewShown(page);
    const sandbox = await sandboxFrame(page).evaluate(() => ({ origin: window.origin, chrome: typeof chrome?.runtime?.id }));
    expect(sandbox).toEqual({ origin: "null", chrome: "undefined" });
    // The sandbox is a separate page of the extension: the iframe element does not allow the same origin.
    expect((await page.locator("#ghhp-blob-panel iframe").getAttribute("sandbox")) ?? "").not.toMatch(/allow-same-origin/);
  });
});

test.describe("guards", () => {
  test("a failure message posted by the page's main world or by the previewed document does not remove Preview", async ({ context, page }) => {
    await open(context, page);
    await rendered(page);
    await page.evaluate(() => window.postMessage({ ghhpPreview: "failed", reason: "read" }, "*"));
    await sandboxFrame(page).evaluate(() => top.postMessage({ ghhpPreview: "failed", reason: "read" }, "*"));
    await page.waitForTimeout(1500);
    await previewShown(page);
  });

  test("a left-the-document message posted to the preview page by github.com's main world is ignored", async ({ context, page }) => {
    await open(context, page);
    await rendered(page);
    await page.evaluate(() => document.querySelector("#ghhp-blob-panel iframe").contentWindow.postMessage({ ghhpLeft: true }, "*"));
    await page.waitForTimeout(1500);
    await previewShown(page);
  });

  test("disabled: nothing is injected and a failing file shows the plain native view", async ({ context, page }) => {
    await seedStorage(context, { ghhpEnabled: false });
    await open(context, page, { status: 404 });
    await page.waitForTimeout(2000);
    await expect(page.locator(ADDED)).toHaveCount(0);
    await expect(codeButton(page)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('section[class*="blobContentSection"]')).toBeVisible();
  });

  test("the fallback restores the primary anchor on the old and the new class naming", async ({ context, page }) => {
    await open(context, page, { status: 404 }, { url: `${URL_HTML}?legacy` });
    await expectNative(page);
    await expect(page.locator('section[class*="blobContentSection"]')).toBeVisible();
  });
});
