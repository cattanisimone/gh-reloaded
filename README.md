<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="">
</p>

<h1 align="center">GH Reloaded</h1>

<p align="center">
  <a href="https://gh-reloaded.simone3-cattani.chatgpt.site/">Website</a> ·
  <a href="LICENSE">License</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="Manifest V3" src="https://img.shields.io/badge/manifest-v3-4285F4.svg">
  <img alt="Chrome Web Store version" src="https://img.shields.io/chrome-web-store/v/nflpdflhgpnhlahgajbgbpbblniggpba">
  <a href="CONTRIBUTING.md"><img alt="PRs Welcome" src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg"></a>
</p>

<p align="center">
A Chrome extension that injects small, focused UI enhancements into github.com, aimed at making GitHub itself more pleasant to use.
</p>

It's a collection of independent features, not a single-purpose tool: each one lives in its own folder under `features/` and can be added, removed, or shipped on its own. GitHub covers the fundamentals well; this is for the gaps that are easier to fill from the outside than to wait on.

## Install

Install **GH Reloaded** from the [Chrome Web Store](https://chromewebstore.google.com/detail/gh-reloaded/nflpdflhgpnhlahgajbgbpbblniggpba), then open **Settings**: click the extension's toolbar icon, or from `chrome://extensions` → the extension's card → **Details** → **Extension options**.

Most features work on public repositories without a token. A token adds private repositories, Projects v2 data and higher rate limits.

### Create a GitHub token

Pick one of two supported token types: **A** (recommended) for most setups, **B** when your Projects are owned by a personal account.

#### A. Fine-grained token (recommended)

Go to [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new) and set:

- **Resource owner** → the account or organization that owns the repositories (a token has exactly one resource owner).
- **Repository access** → *Only select repositories* → pick the repo(s) you want this on.
- **Permissions**, all **Read-only**, everything else stays at *No access*:

| Scope | Permission | Used for |
| --- | --- | --- |
| Repository | **Issues** | sub-issues, dependencies, org-level custom fields (Team / Business Value / Effort), My Issues, confirming a Quick assignment (read-only), Notification reason tags (mentions), Quick jump (lists the issues assigned to you) |
| Repository | **Pull requests** (and **Commit statuses** or **Checks** for the checks rollup) | PR triage, Linked PR status, Notification reason tags (review requests and mentions), Quick jump (lists the pull requests that ask for your review) |
| Repository | **Contents** | **HTML preview** and **Image gallery** of files in private repos (public repos work without a token) |
| Repository | **Actions** (optional) | **Open raw log** of the Actions log shortcuts; without it that button stays hidden and everything else works |
| Repository | **Metadata** | added by GitHub automatically; Quick jump (lists your most recently active repositories) |
| Organization | **Projects** | Projects v2 Status, Standup mode, My Issues project memberships |

Click **Generate token** and copy it immediately — GitHub shows it exactly once.

Already have a token? Quick jump needs no new permission: it reads with Issues, Pull requests and Metadata. A token limited to selected repositories shows only the assigned issues, review requests and repositories it can reach; the two "All … on GitHub" rows open GitHub's complete lists. **Notification reason tags** needs no new permission, but a token limited to selected repositories shows *Unverifiable* on inbox rows from other repositories. Open the tag's panel: it names the permission (Pull requests: Read or Issues: Read) and links to Settings → GitHub tokens, where **Check a specific repository** with one of those repositories shows whether the token can read it.

Two GitHub limitations to know about:

- **Organization** permissions only appear when the resource owner is an organization. A fine-grained token cannot read Projects owned by a personal account: for those, use a classic token (B). Without it the features that depend on them degrade (no Status, Standup signals or project memberships) while the rest keeps working.
- A fine-grained token has one resource owner, so work across several owners (organizations or personal accounts) needs one token per owner, see [Connect it](#connect-it).

If the organization requires approval for fine-grained tokens, the token you create may show as *pending* until an organization owner approves it, and requests to that organization's data can come back empty or `404` until then, since GitHub doesn't otherwise reveal that the resource exists. If the organization has disabled fine-grained personal access tokens altogether, it does not appear in the **Resource owner** list and you cannot create a token for it: ask an organization owner to allow fine-grained tokens, or use a classic token.

#### B. Classic token (Projects owned by a personal account)

Use this when the Projects you want to read belong to your personal account, which fine-grained tokens cannot read. Go to [github.com/settings/tokens/new?scopes=read:project,public_repo&description=GH%20Reloaded](https://github.com/settings/tokens/new?scopes=read:project,public_repo&description=GH%20Reloaded) and tick:

- `read:project` — read access to Projects v2.
- `public_repo` — GitHub's GraphQL API requires it for the issue and status data the Projects features read. The extension only reads, but the scope itself is broad: GitHub defines it as read and write access to code, commit statuses, repository projects, collaborators and deployments of every public repository your account can reach.
- `repo` — instead of `public_repo`, only if you also need private repositories (issues, sub-issues, dependencies, HTML preview). Tick it yourself on the same page: it is broad, it also grants write access to every repository your account can reach.

The extension only reads, but a leaked classic token could do more than a fine-grained one, so prefer A whenever it covers your setup, and leave `repo` off unless you need private data. One classic token covers every owner you can reach, so you do not need one per owner.

If an organization enforces SSO, open [github.com/settings/tokens](https://github.com/settings/tokens) and use **Configure SSO** next to the token to authorize it for that organization; otherwise GitHub answers with empty results or `404`.

#### Optional: the notifications permission (classic token)

Triage and Tags work on every notification GitHub shows on the page with no token at all (review requests and mentions need a token that can read the owner's pull requests and issues, see above). Counting **beyond the loaded page** ("Beyond this page", from 1.9.0) is optional and needs more: GitHub only lets a **classic default token with the `notifications` permission** (or `repo`, which already covers it) read your full notifications list. A fine-grained token cannot, and that is GitHub's rule, not a setting you missed: nobody is asked to switch, and everything on the loaded page keeps working.

To add it, open [Developer settings → Tokens (classic)](https://github.com/settings/tokens), choose the token you use as the default one here, tick `notifications` (do not tick `repo` for this: it gives far more than this needs, and if the token already has `repo`, change nothing), save, authorize it for SSO if your organization requires it, then press **Test** on the token's row. Settings → GitHub tokens has a **Notifications** block that shows the check ("Your full notifications list"), what each notifications feature needs and these steps; the Triage panel's **Coverage and permissions** section and one line in the inbox say, in plain words, which limit applies and what to do.

### Connect it

Back in the extension's Settings page, under **GitHub tokens**, the page is one bordered list (its rows stack into short lines when it is narrower than 560 px): a row per token with its name, what it is **Used for**, its state and the result of its last test. Press **Edit** on the default token (or **+ Add token**), paste the token (`github_pat_…` or `ghp_…`), **Save**, then press **Test** on its row.

**Test.** One press checks, one permission type at a time, what the token can read: repository contents, pull requests, issues, Projects and Actions logs (the last one is optional, no feature reads it today). It sends at most 7 read-only requests to `api.github.com` (identity, one listing of a private repository, one request per type; Projects is a single read-only GraphQL query chosen by token and owner) and uses only that row's own token, never another one. Repository types are proven on a **private** repository the token itself lists, because a public repository answers without any permission; with none, they are shown as *Not verified*, never as available. The result shows each type as *Available*, *Access denied* (only when GitHub's answer proves it), *Not verified* (empty or ambiguous answer, SSO, an organization's token policy: no permission is blamed), and a summary such as `4 of 5 OK`. Nothing runs on page load. On the **default** token, **Test** adds one more read-only request, to your notifications list (`GET /notifications?per_page=1`), for the optional notifications permission above: at most 8 requests in all, and an owner token still sends at most 7. A fine-grained default token is not asked (it is shown as *Not verified*: only a classic token can read that list), and the check counts in the `4 of 5 OK` summary only when it is proven (*Available* or *Access denied*).

The row then shows a state: **Works** (every type a feature you turned on needs is not denied and at least one is proven), **Missing permissions** (a type a feature you turned on needs is denied), **Not working** (GitHub rejects the token), **Can't verify** (nothing could be proven, for example SSO or no private repository), **Not tested** or **Not set**. A permission only an optional type needs never makes a token *Missing permissions*; the optional notifications permission makes the default token *Missing permissions* only when GitHub proves it is absent while Triage or Tags is on, and the warning then says it is available from release 1.9.0 and that everything else keeps working. The outcome is kept as codes in `chrome.storage.session` only (no answer text, no token, no repository name) and is cleared when the browser closes or the token is replaced.

**Missing-permission warning.** When a feature you turned on needs a type that a token's last test shows as denied, a warning above the list names the feature and the tokens and says, for example, "GH Reloaded {installed version} uses Pull requests (Read-only) for Linked PR status: …", with the version of the extension you have installed. It offers **How to add it** (shows the steps to fix it under the buttons), **Test again** and **Later** (hides it until you reload the page).

**Edit panel.** **Edit** and **+ Add token** open a 420 px side panel beside the list (a full-page sheet below 1024 px that keeps the keyboard inside it and closes with **✕** or `Esc`) with the name, the owner, the token, a **Which token is used** box and **Test**, **Discard changes** and **Save** in one row for the values in the panel: a replaced token, a changed owner or a new token is tested from memory and nothing is written until **Save**. A saved token is never shown again: the panel shows *Saved* and **Replace token**.

**Check a specific repository.** For a repository the automatic test cannot reach, **Check a specific repository** (in a result and in the panel) opens a form where you name a repository (required) and optionally an issue, a Projects v2 URL and a private file, then **Run checks** sends at most five read-only requests (authentication, the repository's issues, the repository's pull requests, and the optional project and file) with that token (a token typed in the panel is used as typed). Results are reported as *Available*, *Access denied*, *Not verified*, *Not checked* or *Temporary error* and are never stored. A Projects URL under `/users/<login>/projects/<n>` is owned by a personal account: a fine-grained token cannot read it, so any result other than *Available* points to a classic token with the `read:project` scope. See the screenshots for [light](screenshots/token-settings/light.svg) and [dark](screenshots/token-settings/dark.svg).

Working across several repository owners — organizations or personal accounts — that need their own token? **+ Add token** for each, with that owner's login (e.g. `acme`; a pasted `https://github.com/acme` works too). A request always uses the token of the repository's owner, falling back to the default token — never by trying every saved token in turn; with no default set, owners without a token of their own are read anonymously. A saved token is never shown again, not even in part.

### Install unpacked (development and manual testing)

To run the code from this repository instead of the Store version:

1. Clone this repo.
2. Open `chrome://extensions`, enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** → select the repo folder.
4. Open **Settings** as above and connect a token.


## Features

_Screenshots below are mockups illustrating each feature's layout and colors (matched to the extension's actual dark-theme CSS) — not literal captures of a live GitHub page._

### Dependency graph — [features/dependency-graph](features/dependency-graph)

On a GitHub issue page (or a Projects board's issue-preview side panel) that has sub-issues, injects a left-to-right dependency graph below the sub-issues list.

![Dependency graph mockup: a left-to-right graph of sub-issue cards below a "Sub-issues" heading, with the longest chain highlighted in orange as the critical path and dimmed dashed cards for dependencies outside the sub-issue set, and a header with alignment/external dropdowns plus refresh and full-screen buttons](screenshots/dependency-graph.svg)

- Fetches the issue's direct sub-issues, their "blocked by" / "blocking" relationships, Projects v2 Status, and the org-level Team / Business Value / Effort custom fields (when available).
- Lays the graph out left → right with the cards ordered to minimise crossings, long edges routed between the cards instead of through them, a straight critical path and stable positions across refreshes (a cycle in the data is drawn as a dotted back edge), colored by each card's real board status, with dependencies outside the sub-issue set shown as dimmed, dashed "external" nodes on a plain surface (their Status shows in the border and dot, not as a tinted fill).
- Highlights the critical path (longest chain by total Effort — unestimated stories are assumed to cost the median of whatever else in the feature is sized, so a couple of missing estimates don't distort it) and lets you toggle how much of that external context to show, how columns are aligned, and whether to hide transitive dependencies (edges already implied by a longer chain, at any depth — hidden by default, uncheck to see every explicit dependency). Click a card (or focus it with Tab and press Enter or Space) to fade everything except its upstream and downstream (click it again, click the background or press Escape to clear).
- A full-screen control opens the same graph viewport-sized, with larger cards (showing Status and Team as well as the color fill), a header with the graphed issue's title and metadata (Status, Business Value, Effort, Team), and more room for long chains; close it with its button or Escape, without reloading the page or losing the current view.
- A refresh control rebuilds the graph in the background — and does so periodically on its own (about once a minute), so adding a sub-issue or a dependency shows up without reloading the page; returning to a tab refreshes it right away. The current graph stays visible until the new one is ready, a failed refresh keeps the last graph with a retry button, and automatic refreshing pauses while the tab is hidden and backs off when a refresh fails (hardest when GitHub signals a rate limit) so steady-state polling stays within GitHub's API quota.

### Quick-create button — [features/quick-create](features/quick-create)

A small floating button (or stack of buttons) on a GitHub Projects board view, each linking straight to "new issue" for a repo you configure in Settings — handy when the repo you actually file work into isn't the one the board itself lives in. Fully user-defined (label, URL, color, and an optional "only on this board" project match); nothing is preset.

![Quick-create button mockup: a project's top bar with two colored "+ New Bug" and "+ New Request" buttons inserted between the native Insights/Workflows icons and the project details button](screenshots/quick-create.svg)

### Board dependency arrows — [features/board-dependencies](features/board-dependencies)

On a GitHub Projects **Board** (kanban) view, draws an arrow directly between any two currently-visible cards where one blocks the other — red if the blocker is behind the card it blocks, gray otherwise — no need to open either issue to see the dependency. Arrows run in the gutters beside the cards and pass behind the cards they cross instead of through their text, a link between two closed (or merged) items is not drawn, and hovering or focusing a card highlights its arrows and fades the rest. Off by default; an icon button in the filter row, just left of GitHub's **View** button (shown only while a Board view is selected), turns it on, and the choice is remembered (also switchable from Settings).

![Board dependency arrows mockup: a four-column kanban board with a red arrow from a Backlog card to an In Review card (blocker behind) and a gray arrow from a Done card to an In Progress card (blocker resolved)](screenshots/board-dependencies.svg)

### Full-width board — [features/full-width-board](features/full-width-board)

On a GitHub Projects **Board** (kanban) view, uses the full window width and makes every column flexible: columns grow into spare space, then shrink as needed (down to 150px each) so more of the board stays visible before horizontal scrolling is necessary. Boards with too many columns to fit at that minimum still scroll. On narrow windows column titles stay on one line with a tooltip (the count badge gives way first), cards keep their content inside the border, swimlane headers end with the last column, and the board lines up with the filter bar. On by default; switchable from Settings.

![Full-width board mockup: a kanban board using spare window space when available and shrinking columns when space is tight, delaying horizontal scrolling until the 150px-per-column minimum is reached](screenshots/full-width-board.svg)

### Collapse empty board columns — [features/collapse-empty-columns](features/collapse-empty-columns)

On a GitHub Projects **Board** (kanban) view, shrinks every column that has no items to a 40px strip — status dot, the count `0`, the title written vertically and a chevron — so the columns that hold the work sit next to each other instead of across a row of empty space. Columns with items are not changed, and nothing is hidden: a strip is a button (`aria-expanded="false"`, named "<title>, 0 items. Expand column") that opens its column on click, Enter or Space and keeps it open until the next board load. A strip never changes width while a card is being dragged. A column whose last card has just left becomes a strip once the drag is over and the pointer is outside it, and a strip that gets an item by another path (another user, the side panel) opens at once. If every column is empty nothing collapses, and a column whose count cannot be read (a view that shows only a field sum, for instance) is treated as not empty, so the setting then looks inert. On a board grouped by a field a column collapses only if it is empty in every lane. There the strip's header cell shows the dot and the count, and the vertical title and chevron sit in its cell of each group lane, so the shared header row is never taller than with the setting off. Works with Full-width board and Standup mode. Off by default; switch it on in Settings → Features. It reads only what the page already shows: no request, no write to GitHub, no token and no permission.

![Collapse empty board columns mockup: a six-column board with the setting off, and the same board with the three empty columns as narrow vertical strips](screenshots/collapse-empty-columns.svg)

### Standup mode — [features/standup-mode](features/standup-mode)

On a GitHub Projects **Board** (kanban) view, adds a **Standup** button to the filter row, left of the dependency-arrows button and GitHub's **View** button, that turns the board into a compact presentation of the whole board. It reclaims the space GitHub's chrome uses (a slim bar is the only header: GitHub's title row, the view tabs, the filter bar and the View and other editing controls are hidden, the active filter is shown in the bar as read-only text, each column header shrinks to one row with a single metric pill, the columns fit the window width, and on a board grouped by a field the lane bands stay pinned right under the compact column headers instead of floating over the cards) and points at what needs attention, with a one-line summary at the top (for example "2 stale in review · 1 orphan block") whose entries jump to the cards:

- **Stale in review** — a card sitting in a review/QA/deploy-like column for longer than a threshold (default 3 days; the column is matched by its visible name, default keywords `review`, `qa`, `test`, `deploy`, `release`).
- **Orphan block** — a card marked blocked (a `blocked` label or a column named Blocked) that has no open blocker left and no comment explaining it.
- **Critical path at risk** — a card on the board's effort-weighted critical path that is past its target date or is held by an open blocker that has been sitting longer than the threshold.
- **Bottleneck** — a column holding a disproportionate share of the open cards, or whose oldest card is far older than the rest, is outlined.
- **Priority and age** — each card shows its Priority as a chip (high and critical priorities tint the card) and how long it has been in its current column (read from whichever Project field the board uses for its columns, not only Status).

The stale threshold and the review-like keywords are set in Settings → Advanced → Standup mode. The signals read Projects v2 data through the GitHub API, so they need a token with the read access listed under [Install](#install); without one (or without Projects access) the board still gets the space reclaim, a priority chip and a "Blocked" label read from the card, and the API-backed badges are simply absent. The bar says which of these happened: only a refusal from GitHub (HTTP 401/403, or a "Resource not accessible" error) is reported as a token that may lack Projects access; any other failure shows "Board signals could not be loaded" with the detail in the tooltip and the browser console, and a board that is still rendering shows the loading note. When GitHub returns an error for only some of the cards (an archived or inaccessible repository, say), the rest of the board still gets its signals and the bar says some cards could not be read. Draft items have no issue to look up, so they only get those card-read signals and count toward the column shares. The signals are re-read about every 75 seconds while the tab is visible, so edits made in place show up; if some cards cannot be read (for example a token without access to one owner, or a project whose fields that token cannot see), or some dependencies cannot be verified, the bar says so and the bottleneck and critical-path signals (or just the critical path, for dependencies) are turned off rather than computed from partial data. When a project and an issue belong to different owners, each is read with its own owner's token. On a board that uses Group by, columns are positioned by their heading across all horizontal sections. Exit with the **Exit** button or `Esc`. It's read-only and local to the tab — it never mutates issues, Project fields, or card order, and doesn't survive a reload. On by default; switchable from Settings.

![Standup mode mockup: a kanban board under a slim bar with summary chips for stale reviews, orphan blocks, critical path at risk and bottlenecks, with flagged cards tinted and carrying badges and an outlined bottleneck column](screenshots/standup-mode.svg)

### HTML preview — [features/html-preview](features/html-preview)

Renders `.html`/`.htm` files instead of leaving them as plain source.

- On a pull request's **Files changed** tab, adds a globe button next to each HTML file's "..." menu that opens the rendered file in a new tab.
- On a file's own page, adds a **Preview** tab next to Code/Blame that renders it inline — the same way GitHub already does for Markdown. The Preview tab also stays on the Blame page (as a link back to the preview), so the three options are always there.
- While Preview is active, an **expand** icon button in the file header's right-hand actions, next to Raw / Copy raw file / Download raw file (named "Expand preview to fill the window") turns the preview into a focus mode that covers the browser tab, over GitHub's page, under an **Exit** bar with the file's path, a "Press Esc to exit" hint (hidden below 480 px) and an Exit button. The previewed document is not reloaded and keeps its scroll; GitHub's page underneath cannot scroll, be tabbed into or act on its single-key shortcuts while it is open. **Exit** or `Esc` closes it and puts the page scroll and keyboard focus back; `Esc` pressed inside the previewed document stays with that document (use Exit, or Shift+Tab from its first focusable element). Navigating away, switching to Code or Blame, switching the feature off or reloading closes it too. Below 360 px of window width the header has no room, so the button sits in the preview's top-right corner instead. It is not browser fullscreen, is never remembered, and adds no permission or request.
- The controls show up without reloading the page: after a full load, after GitHub's in-page navigation from any other page, and while a diff is still rendering progressively. If GitHub re-renders the page and drops them, they are put back.

![HTML preview mockup: a blob page's tab row with an injected "Preview" tab selected next to native Code and Blame tabs, and the rendered file content below — a heading, badges, and a small flow diagram](screenshots/html-preview.svg)

Fetches the file's content through the GitHub API at the exact commit/branch shown (working out the right split itself even when a branch name contains a slash, e.g. `feature/x`), then renders it through two nested, sandboxed layers: an extension page with its own CSP, itself embedding a manifest-declared *sandbox page* whose separate, permissive-by-default CSP is where the previewed file's HTML actually lands. That inner page can run scripts and load resources the way a normal webpage would (inline `<script>`, CDN'd libraries, fonts, images) while still having no access to your GitHub session, cookies, or any extension API — that isolation, not CSP strictness, is what keeps it safe. Works without a token for public repos; a token with **Contents: Read-only** is needed for private ones. On by default.

How the preview is isolated: the file is rendered in a sandboxed extension page that has no access to the extension or to your GitHub cookies and session. The previewed HTML can still run its own scripts and load from or send data to external hosts, as it would if you opened the file in your browser.

### My Issues by project — [features/my-issues](features/my-issues)

On GitHub's own **My Issues** dashboard (`github.com/issues`), adds a `List | Group by project` switch next to the native flat list. Switched on, it reorganizes the same issues as a responsive grid of **Project tiles** (one to three columns, a column being added only while every issue title keeps room to read), each listing its issues by that Project's real Status — so work spread across several Projects is readable at a glance; switched off, GitHub's own list is restored untouched. On by default (the switch appears, the native list stays selected until you pick the grouped view). Settings → Advanced lets you set a minimum and a maximum tile width (280–2000 px; the default minimum is 630 px, no maximum), with a **Reset to defaults** button.

![My Issues by project mockup: the My Issues dashboard with a collapsed icon sidebar, a one-line toolbar (summary, Expand all / Collapse all, List / Group by project switch) and a grid of Project tiles, each with a Status distribution bar, a legend and Status groups with issue rows, plus an explicit "No Project" tile](screenshots/my-issues.svg)

- Runs the dashboard's **current search** through the API and groups the **complete, paginated** result set — not just the rows the dashboard happens to have rendered. It follows both the search box (and any filter or saved view) and the dashboard's own **Assigned / Created / Mentioned** tab, so the groups always match whatever the native page is showing. Changing any of them updates the groups to match.
- Each **tile** is collapsible and shows the Project name (a link), an issue count, an "Open project ↗" link and a **distribution bar** with a text legend (`20 Open · 3 In Progress`) colored with the Project's own Status colors. A collapsed tile keeps its header, bar and legend, so **Collapse all** doubles as an overview.
- Inside a tile, issues are listed per Status in the Project's **real option order** — no invented global columns, no special handling of any Status name. The first **5** issues of each Status are shown, then a **Show N more** button expands the rest in place. A row is `state icon · title · issue type · #number · time since update`, most recently updated first. The number sits in a small gray chip whose tooltip carries the full `owner/repo#number`; the repo name joins the chip (`repo#number`) only when two issues of the same tile share a number from different repos. The **issue type** (an organization feature) shows as a chip tinted with the type's own color, collapsing to a colored dot in a narrow tile, and is simply absent for issues without a type or when GitHub does not offer the field.
- An issue in several Projects shows in each tile with the status it has **in that Project**, and is counted once in the toolbar summary (`34 issues in 3 projects`). One assigned to none falls into an explicit **No Project** tile, and one in a Project with no status into **No Status**.
- A **collapsible sidebar**: the dashboard's left sidebar (Assigned to me, Created by me, Mentioning me, Recently updated, Views) collapses to a 48px icon rail (centered icons, a highlighted active item, the toggle at its top), collapsed by default, in List and grouped view alike; the choice is remembered. It is found by the visible text of its navigation items; if they can't be found, no toggle is added and the page is left untouched.
- Read-only: it only links out to issues, and never changes an issue or a Project item. Needs a token with the read access listed under [Install](#install) to see project memberships; without it, issues still list under "No Project". Loading, empty, missing-token, and API-error states are shown explicitly, and a result set larger than the fetch cap is labelled "Showing the first N of M issues" rather than presented as complete.

### PR triage — [features/pr-triage](features/pr-triage)

On a repository's own **Pull requests** page (`github.com/<owner>/<repo>/pulls`), a compact **My PR triage** panel sits above the search box and groups the open PRs on the current page into **Needs my action** and **Waiting on others**. Each entry links to the PR and shows its number and the specific reason ("Review requested", "Changes requested by sam", "Waiting on author"). The header counts both groups, plus team requests and PRs that could not be read; five entries per group are shown, with **Show more / Show fewer** for the rest of the loaded rows. **Collapse panel** keeps the header and counts visible. The one-label-per-row context stays in the native list below. Search, filters, sorting, pagination, order and actions are untouched. On by default; **Hide triage** on the page, or the switch in Settings → Features, removes panel and labels through the existing saved preference. Collapse and expanded groups are temporary: they survive filter and page changes in the same repository and reset in another repository or after a reload.

![PR triage: two compact groups, Needs my action and Waiting on others, above the search box and the unchanged native Pull requests list. Counts refer only to the current page; each entry links to its PR and gives the personal next-action reason.](screenshots/pr-triage.svg)

- A PR gets at most one placement, the **author role first**. As author: `Your turn` when a reviewer's latest review requests changes and they were not asked again, when the checks fail, or when the branch conflicts; `Waiting on review` (naming reviewers and teams) or `Waiting on checks` otherwise. As reviewer: `Your turn · Review requested` when you are asked (also after your own earlier "changes requested"); `Waiting on author` after you requested changes, with a note when there are new commits since (commits alone never make it your turn). A team request alone shows a neutral `Team review requested` (membership is not checked and it is counted in neither group). Approved, green, or a draft with no blocker: no placement. There is no "ready to merge" and no unread status, ever.
- Review facts come from one batched GraphQL query per page of visible PR numbers (25 per query, two in flight, cached for 60 seconds), with the token mapped to the repository owner or the default one. The native list never waits for it: the panel says `Loading review data…` first. Without a token, with a refusal or a rate limit, the panel says what is missing and the rows get no guessed label; a single PR that cannot be read says `Triage unavailable`. Needs a token with **Pull requests: Read** (and read access to commit statuses or checks for the checks rollup).
- Only open and draft rows of the repository's list are triaged; the closed and merged tabs and the global `github.com/pulls` page are left alone. Rows are found through `data-testid` hooks and ARIA labels, never CSS-module classes; if an anchor (the page's `Pull requests` search landmark for the panel) is missing, nothing is rendered until the next scan.

### Quick assignment (experimental) — [features/quick-assign](features/quick-assign)

On a repository **issue** page, and in the **issue side panel** of a Projects table or board (user and organization Projects), under GitHub's own Assignees list, **Assign me** adds you without removing anyone, or **Unassign me** removes only you; each assignee row also gets a small **✕** (*Remove @user from assignees*) at its right end, visible on hover and keyboard focus, while the name and avatar still open the profile. The native gear picker stays as it is. **Off by default**: switch it on in Settings → Features (it is marked *Experimental*); switching it off removes everything it added.

![Quick assignment: Assign me / Unassign me under the native Assignees list, a ✕ per assignee row, and the Saving, confirmed and failure states.](screenshots/quick-assign/quick-assign.svg)

- It writes nothing through GitHub's API. Each action drives GitHub's **own Assignees picker** in your session (opens it, filters by the exact login, toggles that one option, closes it so GitHub saves) and then makes one **read-only** request for the issue to confirm GitHub's stored assignees. The line under the button reads `Saving…`, then `✓ Assigned` / `✓ Unassigned` / `✓ Removed @user` only after that read agrees and nobody else was removed; a failure says so (`✕ Couldn't assign you`), and when the read cannot run it says `Sent, not confirmed` with the reason (the token for the owner needs **Issues: Read**, a rate limit with its reset time, or a private repository without a token) instead of showing green.
- No controls when you cannot edit assignees (signed out, no write access, locked or archived issue: GitHub's own edit button is absent), on pull requests and draft items, when the panel's issue cannot be identified (the URL and the panel's own title link must name the same issue) or when an anchor is missing; on an empty issue GitHub's own **Assign yourself** stays the only action. App and bot assignees get no ✕. If you open the native picker yourself the controls are disabled until you close it.
- Not included: "Replace with me", pull requests, other Projects surfaces (roadmap cards, hovercards), bulk changes. Needs no new token permission: without a token, public repositories still work, the action just stays "not confirmed".
- It depends on GitHub's picker markup (roles, ARIA labels, visible logins). If GitHub changes it, an action stops with a failure message and the picker is closed untouched; the native picker keeps working.

### Linked PR status — [features/linked-pr-status](features/linked-pr-status)

On a Projects **Board** view, an issue card with at least one pull request explicitly linked to it (the issue's Development links, whether added by hand or by a closing keyword) gets a one-line muted band at the bottom of the card, under its fields and a thin divider, inside the card's outline, that starts with the label `Linked PRs:` (`PRs:` on narrow cards) followed by `PR #317` and one text signal. The signal is the first that applies of `Changes requested`, `Checks failed`, `Review pending`, `Checks pending`, `Approved`; draft, merged and closed PRs are neutral, and a PR whose data cannot be read says `Status unavailable`, never green. Several linked PRs show the count on the left (`2 linked PRs`, `2 PRs` on narrow cards) and, on the right, an attention chip when some need it (`1 needs attention`); PRs whose status cannot be read are counted too, in a neutral chip with a `?` (`1 status unavailable`, `1 unavailable` on narrow cards). A caption at the end of the same line says why (`Review feedback blocks progress`, `Checks are failing`); it is cut with an ellipsis when the card is narrow, with the full text in its tooltip and in the modal. When the token can list the links but not read a PR's status, the card says so, a dismissible hint names the missing permission (Pull requests: Read, plus Commit statuses or Checks) and links to Settings, and the modal repeats it. Click, Enter or Space on the row opens a modal (Esc closes it) with an attention banner (a status summary, not a merge verdict), the issue title in its subtitle and one section per PR: checks and review as separate pills, the names of the failing checks, a plain next step and an Open PR button. Cards without a linked PR, PR items and draft items are untouched. On by default; the switch is in Settings → Features.

![Linked PR status: a Projects board with a status row on cards that have linked pull requests, and the details dialog for two PRs, fictional repository acme/web.](screenshots/linked-pr-status.svg)

- Only explicit links count: nothing is inferred from titles, numbers or mentions. `Approved` describes the review only: there is no "ready to merge" anywhere, because branch rules may still block. State is always text plus a glyph, never colour alone.
- Cards are found through the un-hashed `.board-view-column-card` and the `Fields` list's ARIA label, never CSS-module classes; if an anchor or the issue link is missing nothing is added until the next scan. When a card already shows GitHub's own *Linked pull requests* field, the row keeps the signal and drops the PR number. Click and key events stop at the row, pointer events do not, so a card can still be dragged from it.
- Data comes from one aliased GraphQL query per 20 issues (two in flight), only for cards near the viewport, with the token mapped to the issue's owner or the default one, cached for 60 seconds in the service worker and 2 minutes on the page. Without a token, or with a token that is refused (it needs **Pull requests: Read**), nothing is shown and a small dismissible hint at the bottom left of the board says why and links to Settings (the dismissal of the token hints is remembered; a rate-limit hint is not and clears when the data loads). An open PR with no review or checks signal shows only its `PR #N` link, no chip. A PR in a repository the token cannot read is not returned by GitHub and cannot be shown. Needs **Pull requests: Read** (and read access to commit statuses or checks for the checks rollup). Nothing is ever written to Projects or PRs.

### GitHub Status — [features/github-status](features/github-status)

A small status badge on the corner of the GitHub logo on every github.com page, like a presence dot on an avatar, ringed in the header's own colour: green when [githubstatus.com](https://www.githubstatus.com/) reports no incident, amber for a minor incident or a maintenance in progress, red for a major or critical one (the dot follows the worst of the page indicator, the open incidents and the components, so it is never calmer than the pill), and a gray dot when the status is unknown or older than 15 minutes. Click it (or press Enter or Space) for a panel with the overall status, only the affected components, the open incidents with their latest update, "Checked N min ago", the attribution "GitHub Status · via GH Reloaded" and a link to githubstatus.com. When an open incident concerns the page you are on (an Actions incident on Actions pages, a Pull Requests one on pull requests, and so on) or has wide impact, a pill with the component and its state appears in the header bar, before the search box, spaced from it by the header's own 8px gap. The pill is a link: click it (or press Enter) to open that incident's page on githubstatus.com in a new tab (middle click and Ctrl/Cmd+click work too); its name and tooltip say so, and it falls back to githubstatus.com when the incident has no page address. It does not open the panel, which stays one click away on the dot. **✕** dismisses it until that incident gets a new update, and the panel still lists it. Other incidents only tint the dot. "No incident reported" is never a guarantee that everything works. On by default; the switch is in Settings → Features and **Show incident notice** in Settings → Advanced → GitHub Status.

![GitHub Status: an amber badge on the logo's corner, an incident pill in the header on an Actions page, and the details panel opened from the dot, fictional repository acme/web.](screenshots/github-status.svg)

- Data comes only from the official Status API: one anonymous `summary.json` request, made by the extension's service worker and shared by all tabs (cached in memory for 5 minutes, one request at a time, 10 second timeout, backoff after a failure). Nothing about you, the page or your repositories is sent, and no token is used. An unreachable or unexpected response shows the gray "Unverified" state, never a stale green. No new permission: the Status API allows cross-origin reads.
- The badge is overlaid on the logo link's bottom-right corner with CSS anchor positioning (Chrome 125 and later; older versions keep a plain dot beside the logo) and takes no room in the header, and the pill right before the header's search control, found by their accessible names and icons, never CSS-module classes; if an anchor is missing nothing is inserted until the next scan.

### Notifications settings panel — [features/notifications](features/notifications)

A **Triage ▾** button on the inbox at `github.com/notifications`, right after GitHub's own **Group by** control and styled like it (it joins the filter row from 1012px wide and becomes a full-width row below, as GitHub's own controls do). It opens a compact panel anchored to the button (Esc, a click outside or the button close it) with **Show native inbox**, one switch each for **Triage**, **Tags** and **"Why is this here?"**, a choice of one **Triage layout** as three equal cards with a thumbnail and a one-line description (Integrated navigation, in the sidebar, by default; Quick bar; Grouped sections), which stack as rows below 440px wide, a **Coverage and permissions** section while the engine runs (one status per feature, *Full*, *Limited*, *Not in use* or *Off*, then the notes that apply and one action line: no default token, an owner nobody has a token for, a classic token without the optional notifications permission, a list GitHub did not let your token read, a rate limit; with the engine off it only links to Settings → GitHub tokens), and **Restore defaults**. **Show native inbox** pauses every GH Reloaded enrichment at once without touching the saved switches or layout. Modules that are not available in this version, and the layout until Triage is, are shown disabled with the reason, never as selectable. The button is shown on every inbox route whenever the Group by control is found, even when no module runs, so the native inbox is always one click away. On lists without Group by (Saved, Done, Read, reason-filtered) it goes after Sort by instead; if neither control is found nothing is inserted until the next scan.

![The Triage button after Group by on the inbox and its settings panel with Show native inbox, the module switches, the three layouts, the Coverage and permissions section (a status per feature, notes and one action line) and Restore defaults, fictional data.](screenshots/notifications-config-panel.svg)

- The panel only saves preferences in this browser (`ghntModules`, `ghntNativeInbox`, `ghntLayout`, each control writing only its own value); the notifications engine decides what runs. It reads nothing from GitHub and needs no new token permission. Restore defaults removes only those three keys.
- The links in **Coverage and permissions** open Settings → GitHub tokens on its **Notifications** block, and an owner line (**Add token for acme ›**) names the owner there. Everything on this panel is worded by one model that the inbox line shares, so the two cannot contradict each other. No new token permission: the optional classic `notifications` permission is only explained, from release 1.9.0.

### Notifications triage view — [features/notifications](features/notifications)

On the inbox at `github.com/notifications`, the loaded notifications are sorted into four categories: **Needs attention**, **Waiting**, **Informational** and **Unverifiable** (the same classification as the engine, never "Needs attention" without evidence). The category counts are shown in the layout you pick in the **Triage ▾** panel, one at a time, and GitHub's native inbox stays one click away. On by default.

- **Integrated navigation** (default) adds a **Triage** group as the first item of GitHub's own sidebar, separated from Inbox by the same divider GitHub draws between its groups, with the selected category in the accent tint; below 768px, where GitHub hides its sidebar, it becomes one horizontally scrollable row above the list. **Quick bar** shows four pills under the filter row, lined up with GitHub's own filter controls at every width. Both only hide rows: pick a category to see its rows, **Clear triage** (or the same click) shows them all again. **Grouped sections** re-orders the rows into four collapsible sections inside GitHub's own list (rows are never moved into a new list, so the unread background, select-all and GitHub's own row actions and keys keep working); which sections are collapsed is remembered, and leaving the layout puts every row back in its original place. A row that changes category is highlighted for a moment.
- Counts cover this page and, when you pick a category (or press **Check notifications outside this page** in Grouped sections), the notifications the extension reads further through the Notifications API with your default token, a few pages at a time and only when you ask: at most 4 REST pages, 12 GraphQL batches and 8 seconds per check, 20 pages per query per tab, with **Stop** and **Load more**, and paused while the tab is hidden. A count reads **N+** while more could still be checked or are not verified yet, **N** only when everything the API holds for the current filters was checked (99+ above 99), and every line says how many notifications were checked. Matches that are not on the page go into a separate read-only **Outside this page (k)** list below GitHub's own list and above its pagination (inert sub-lists inside each section in Grouped sections); their titles link to the thread on github.com. Nothing is ever worded "all clear": an empty result says "No match on this page or in the 25 notifications checked."
- Only pull requests and issues are listed outside. Review requests and mentions outside the page need a lookup to be classified, so Informational and Unverifiable (which never look anything up) count them as "{k} not verified yet" (pick Needs attention or Waiting to look them up), and notifications that cannot be matched to a row (Discussions, CI activity, commits, releases, alerts) are counted the same way and can only be opened from GitHub's list.
- When this cannot work the view says why and falls back to GitHub's own paging: no token, a fine-grained token or a classic token without the `notifications` scope (the default token must be a classic token with that scope; Needs attention and Waiting then offer **Review requests ›** and **Mentions ›**, which extend the current query), a native filter that cannot be rebuilt (`is:saved`, `is:done`, `author:`, free text), a rate limit (results kept, **Load more** waits for the reset time shown), or an error. **Next page ›** to GitHub's own next page follows in every case. Notifications from organizations your token can't read may be missing, and the page says so. No new token permission: the read uses the notifications the extension already reads. The cache lives in the tab's memory only (items 120 s, lookups 60 s) and is dropped on a reload, a changed filter or a Done, Save or Unsubscribe. At most one more line, **"15 from acme are Unverifiable: no token can read acme. How to fix this ›"**, sits last in that block when Unverifiable rows come from an owner whose notifications no token can read (it opens the panel at **Coverage and permissions**; it is never shown for the list alone, and not while the "no token" coverage line already says so). The line sits in one block right under the filter row, together with the status and the quick-bar pills. An empty category with only this page counted reads "No match among the loaded notifications", never "all clear"; in Grouped sections an empty expanded section says "None among the loaded notifications." (or "None on this page or in the 40 checked." after a check), and Unverifiable always explains that it holds notifications whose data or token permissions are not enough to tell. Rows still being classified are counted nowhere and shown as "Classifying N…", and a category that is 0 meanwhile shows "…" in every layout. Grouped sections are built once, when the rows are classified (two seconds at most), and the page never scrolls by itself.
- **Show native inbox** or switching Triage off removes everything and restores the original list and order. The view anchors on ARIA landmarks (`nav[aria-label="Notifications"]`, the filter row) and does nothing, retrying on the next scan, when an anchor is missing.

![Triage beyond the current page: a category selected with a partial check, the Outside this page list below GitHub's list, and the 390 px dark check in progress with a full-width Stop, fictional data.](screenshots/notifications-outside.svg)

![The Triage view in its three layouts: Integrated navigation in GitHub's sidebar, the Quick bar and Grouped sections, with the narrow, empty and loading states, fictional data.](screenshots/notifications-triage.svg)

- No new token permission and nothing is written to GitHub. The only value stored is which Grouped sections are collapsed, in this browser (`ghntTriageCollapsed`); the selected category is kept in memory only. **Restore defaults** in the panel keeps removing exactly its three keys.
### Notification reason tags — [features/notifications](features/notifications)

On the inbox (`github.com/notifications`), every row gets a small tag on its own line under the title, starting at the title text's left edge (past the row's status icon), that says why it is there: **Direct review request**, **Team review request**, **Re-review requested**, **Mention**, **Subscribed**, **CI** or **Unverifiable**. Each tag has a color, a text, an icon and an accessible label, and the order of the rows is never changed. Other native reasons (commented, assigned, author, state change…) get no tag.

![Notification reason tags: inbox rows with a tag under each title and the "Why is this here?" panel open on a team review request, fictional repositories.](screenshots/notification-reason-tags.svg)

- Click a tag, or Tab to it and press Enter, Space or `?`, to open **Why is this here?** in a panel under the row, its card lined up with the tag and filling the row to its right edge: GitHub's own reason, the evidence, when the data was read (and that it may be stale) and the rule applied. Esc closes it and returns focus to the tag. Clicks and keys on a tag never reach GitHub's own row handlers: the thread does not open, is not marked as read and GitHub's shortcuts dialog does not appear.
- Direct, team and re-review are shown only when they can be proved from the pull request (its reviewer list, request events and your reviews). A team request never claims the review is yours to give. Anything that cannot be proved, because there is no token for the owner, the token was refused or belongs to another account, the data is incomplete or you were requested and then removed, is **Unverifiable**, and the panel says what is missing with a link to Settings → GitHub tokens.
- Mention, Subscribed and CI come from GitHub's own label and need no token; the Mention panel adds the matched mention and a link to it when it could be read.
- If a thread's reason changes while the page is open the tag updates in place and the row is highlighted for 3 seconds. Colors come from GitHub's own theme variables, so dark and high-contrast themes follow GitHub.
- On by default; switch it off under **Settings → Features**, or turn on **Native inbox**, and the page is exactly GitHub's own. It reads review requests and mentions across every repository in your inbox (read-only, cached for 60 seconds, nothing is written to GitHub), with the **Pull requests: Read** and **Issues: Read** permissions already listed under [Install](#install).

More features will land as their own entries here, each in its own folder under `features/` (and `background/` for anything they need server-side). See [Contributing](#contributing) for the shape a new one takes.

### Actions log shortcuts — [features/actions-log-shortcuts](features/actions-log-shortcuts)

Shortcuts to the logs of a GitHub Actions run or job, above the page's content, and a jump to the failed steps of a job. The extension never reads log content, and it does not replace GitHub's log viewer.

- **Copy gh command** (run and job pages) copies a ready command such as `gh run view --log-failed --job 132076068976 --repo OWNER/REPO` and announces "Copied" (or "Copy failed", leaving the command visible and selectable). It uses `--log-failed` only when the page shows its own run or job as failed, and `--log` otherwise (a successful, cancelled or timed-out run or job, or a job that did not fail inside a failed run); a job of an older attempt adds `--attempt <n>`. It is hidden while the run or job is in progress. It makes no request and never contains a token.
- **Open raw log** (job pages only) opens the page's own "View raw logs" link in a new tab. It is shown only for a concluded job, when the page carries that link and your token can read that repository's Actions logs. The extension checks that with one read-only request per repository and token per minute (`GET /repos/OWNER/REPO/actions/jobs/ID/logs`, the redirect not followed and no log content read), and sends one more when you click.
- **Go to failed step** / **Failed steps: N** (job pages only) brings a failed step's title into view, just below GitHub's sticky bars, and focuses it without expanding or collapsing anything. One failed step: **Go to failed step**. Several: **Failed steps: N** opens a list of their names in execution order, and choosing one jumps there. It counts the steps the page shows as failed (a step that continues on error included; on a run in progress only those already shown), never names a cause, makes no request, needs no token and stores nothing. It sits in GitHub's sticky job header (on the name line, else the subtitle line, with a shorter label such as **Go to failure** / **Failed: N** if needed) only where GitHub's own header text and height stay unchanged, and otherwise fixed at the bottom right edge of the window, so it is in reach at every scroll position and window width. If the sticky header cannot be found it starts the shortcut row instead.
- Needs the optional **Actions: Read-only** permission on a fine-grained token (plus access to the repository); a classic token with `repo` usually already has it. Without it only **Open raw log** stays hidden (**Copy gh command** and **Go to failed step** keep working). No message appears on Actions pages in any state; when the last check for an owner could not read Actions logs, **Settings → Features** and the token card used for that owner show a warning with the time of the check.
- Switch it off under **Settings → Features**; the stored last outcome per owner is cleared then, and whenever you save or remove a token.

![Actions log shortcuts mockup: a job page with Copy gh command and Open raw log above the job, fictional repository acme/web.](screenshots/actions-log-shortcuts.svg)

### Resolved conversations — [features/resolved-conversations](features/resolved-conversations)

GitHub used to open or close every resolved conversation of a pull request at once with Option/Alt-click; that stopped working when review threads became their own collapsible element. This adds one visible, keyboard-reachable command on the Conversation tab.

- One compact bar sits directly above the first loaded resolved conversation, with the count on the left and **Expand all resolved** / **Collapse all resolved** on the right. It uses the thread rows' own look (muted background, 1px border, 6px radius) and a small secondary button, in light and dark, and stays on one row at 390px (only the count wraps).
- **Expand** opens the loaded resolved conversations one after another while GitHub loads each one; the button reads "Expanding…" (`aria-disabled`, focus kept) and the bar then says "N of N resolved conversations expanded". If some did not open (a load error, or a bounded wait of a few seconds per conversation) it says "K of N …" and offers Expand again. **Collapse** closes the resolved ones. Unresolved conversations and every other timeline item are never touched.
- When the page has GitHub's own "Load more…" blocks, the copy says "loaded" and "more may be hidden" and only the loaded conversations are touched: the extension never activates "Load more…" and makes no request of its own. After you load more, the count follows.
- The count is the button's description and a polite status message announces the result at the end. A pull request with no resolved conversation, a page other than the Conversation tab, or markup the extension cannot recognise shows nothing and no error.
- Needs no token and no permission: it only clicks each conversation's own chevron. On by default; switch it off under **Settings → Features**. The expanded state is never stored.

![Resolved conversations mockup: the bar above the first resolved conversation on a pull request's Conversation tab, collapsed and expanded, fictional repository acme/web.](screenshots/resolved-conversations.svg)

### Split diff: one column — [features/split-one-column](features/split-one-column)

In GitHub's **Split** diff, a file whose changes are all on one side (only added lines, or only deleted lines) still gets a four-column table: half of it is empty, context lines appear twice and long lines wrap early. This shows such a file in one column, like Unified does, for that file only.

- It acts on a pull request's **Files changed**, a single **commit** and a **compare** page, only in Split, and only on the shape GitHub rendered: a four-column table whose changed lines are all on one side. **Additions-only** keeps both line-number columns (old and new) and shows each context line once; **deletions-only** keeps the old numbers. Files with changes on both sides, tables GitHub already shows in one column (new and deleted files on Files changed) and everything in Unified are never touched and get no button.
- It only hides cells, never moves, removes or re-creates a node: review threads keep their place, full width, with Reply and Resolve, and GitHub's own comment buttons keep working on every visible line. A file with a thread, a comment form or anything else on the side that would be hidden stays in GitHub's Split.
- Every file it changed gets a small **Side by side** button in its header, immediately left of **Viewed** (Files changed) or of the file's **…** menu (commit and compare). It restores GitHub's Split for that file only and then reads **One column**. It is keyboard reachable and looks like GitHub's own small button, in light and dark; below 768px it shows the icon only, like Viewed. The choice is kept in memory only: a reload is automatic again.
- Diffs that appear later ("Load diff", lazy loading, switching Split and Unified, moving between pull request tabs) are evaluated when they appear, and a thread that shows up later on the hidden side returns that file to Split. A file whose markup the extension cannot recognise, or whose header has none of the anchors for the button, is left as GitHub rendered it, with no message and no error.
- Needs no token and no permission: it reads only the diff already in the page and changes only its presentation (no request, nothing stored but the on/off switch). On by default; switch it off under **Settings → Features**.

![Split diff: one column mockup: an additions-only file shown in one column with old and new line numbers and a Side by side button left of Viewed, next to the same file in GitHub's Split, fictional repository acme/web.](screenshots/split-one-column.svg)

### Viewed per folder — [features/viewed-folders](features/viewed-folders) — _Experimental_

On the new **Files changed** page of a pull request, the file tree does not say which folders are finished. This adds one small, read-only indicator at the right edge of every folder row: how many of the changed files below that folder you marked **Viewed** with GitHub's own checkbox. File rows show nothing, and marking stays where it is: the extension never clicks a native control and writes nothing to GitHub.

- A folder counts every changed file below it, at any depth, whether it is open or closed and whatever the native file filters show. A file that was viewed and then changed by a later commit counts as not viewed, as GitHub's own checkbox shows it.
- States: a green check when every file is viewed (`All 4 files viewed`), a partial ring with `3/7`, an empty ring with `0/3`, a static grey pill while the state is being read, and a dashed ring with a lower bound (`2+/108`, `?/108`) when the state of some files cannot be read. A folder with an unknown file is never shown as all viewed or none viewed, and no folder counts only the files it can see. The same text is the hover bubble and the folder row's accessible description (the row's name stays the folder name).
- Ticking or unticking GitHub's own "Viewed" button updates every containing folder in the same frame. Collapsing, expanding and filtering change nothing.
- Where the state comes from: GitHub's own "Viewed" buttons of the diffs that are rendered (on a large pull request only a few are at load), and, when a token is already configured for the repository owner, one read-only GraphQL read of the pull request's files and their viewed state (`PullRequest.files { path viewerViewedState }`, paginated, read at each visit, kept in memory only). That read uses the **Pull requests: Read** permission already listed under [Install](#install); no new permission, no write access, no "Verify access" check. Without a token, or when the read fails, the page alone is used and the folders it cannot prove show the dashed ring instead of a guess. Exact counts on large pull requests therefore need that token.
- Only the new Files changed page of a pull request is touched: the classic page, a commit range or a single commit, and every other page are left alone. When GitHub's markup is not recognised the indicators are simply absent, with no error.
- Marked *Experimental*: the read of the viewed state has not been verified with every kind of token, and the indicator anchors on GitHub's own (undocumented, redesign-prone) file tree markup. On by default; switch it off under **Settings → Features**.

![Viewed per folder mockup: the file tree of a pull request with a check, a 4/108 partial ring, 3/4, 0/3 and, in dark mode, the loading pill and dashed rings, fictional repository acme/web.](screenshots/viewed-folders.svg)

### Remembered list order — [features/sort-order](features/sort-order)

GitHub opens a repository's **Pull requests** and **Issues** lists in its default order (created, newest first) and remembers no other; its own Sort control sits inside the "…" menu and nothing says which order is showing. This remembers **the order only** (the `sort:` qualifier inside the search) and applies it when you open the list.

- **On arrival** at `/<owner>/<repo>/pulls` or `/issues` (a full load, or a client-side arrival from another page, another repository, Back or Forward), the page is replaced once with your order added to the search (`is:pr state:open sort:updated-desc`), one history entry, every other parameter and the rest of the search kept byte for byte. GitHub's default order may show briefly first. It never navigates twice for one arrival, and never when the link already has a `sort:` (an order in the URL always wins), on page 2 or later, on saved views (`/issues/views…`), on a pull request or an issue, on the global dashboards, or when the page is not recognised (no search landmark or no list: then nothing is added at all). No link on the page is rewritten.
- **The strip** is one line between the search box and the list header, with the search box's left edge and width, in GitHub's own colours (light and dark). It says which order is showing and offers **Change order ▾**, **Reset to Newest**, **Use …**, **Make … my order** or **Remember for … in <repo>**, depending on the state (actions that store something or open the menu are small default buttons, actions that only navigate are link-coloured): *Applied*, *Not applied* (page 2, a native pick of Newest), *Offer* (a `sort:` in the link and nothing stored), *Differs*, *Default kept* and *Cleared*. The first order is chosen with GitHub's own Sort menu; the strip then offers to remember it.
- **Orders**: Created on / Last updated / Total comments, each Oldest or Newest (six combinations); Best match and reactions are left alone. **Use for all repositories** fills the repositories that have no order of their own; **Reset to Newest** keeps GitHub's default in one repository even when an order for all repositories is set.
- Stored in `chrome.storage.local` only (key `ghsoOrders`, per list and repository, lower-cased), never synced. **No token, no request, no new permission.** Switch it off under **Settings → Features → Remembered list order** (your orders are kept).
- The **Change order ▾** menu mirrors GitHub's own Sort menu: a title ("Order for pull requests in web"), **Sort by** and **Order** groups with a check on the chosen item, a **Use for all repositories** checkbox with its help text, and **Reset to Newest**. It follows the keyboard menu-button pattern (Enter or Space opens, arrows move, Escape closes and returns focus); the strip is a region named "List order".

![Remembered list order mockup: the Pull requests list with the one-line strip under the search box saying "Your order for pull requests in web is applied: Last updated, newest first" with Change order and Reset to Newest, the opened Change order menu, and a narrow dark strip, fictional repository acme/web.](screenshots/sort-order.svg)

### Image gallery — [features/image-gallery](features/image-gallery)

On a repository image file page (PNG, JPEG, WebP, GIF, and SVG in its Preview view), browse the other images of the same folder in a lightbox, without going back to the folder listing.

- A small neutral **Gallery** button is the first control of the file header's action group. It opens the images directly in the current folder, on the same repository and ref, in the order GitHub lists them, starting from the file you are on. When the header has no room for it (for example when GitHub folds its file actions into a menu on a phone), **Gallery** moves to its own band under the header row and the file content moves down.
- **Open automatically** (Settings → Advanced → Image gallery, on by default) opens the gallery as soon as you open an image file page. The button stays either way; switching the feature off removes both.
- The lightbox shows the image scaled down to fit (never enlarged), its name, a counter such as `3 of 8`, previous and next, close, and **Open file on GitHub**. Arrow keys change image, Esc closes, navigation is circular, and GitHub's single-key shortcuts do not reach the page while it is open. Browsing never changes the URL or the history; closing restores the page, scroll position and focus. On a phone the lightbox fills the screen, with previous, **Open file on GitHub** and next in its bottom row.
- **Open file on GitHub** is a normal same-tab navigation to the selected file. The gallery does not reopen for that one navigation; the exception is kept in the extension's memory only and nothing is saved for it.
- The folder list comes from the page's own data when it is valid for the URL, otherwise from the GitHub API through the shared client. When it cannot be read, the native preview is untouched, **Gallery** is inactive and a notice in the header says why (rate limit, a private repository with no token that applies, an unreadable list, a file that is not in the list, or a very large folder whose list may be incomplete). It never says the folder is empty and never claims a permission it cannot prove.
- Images are shown through GitHub's own image URL in your browser, with no token attached. If one cannot be shown, a neutral message appears; a specific one ("no longer available", "may be damaged") only when that is proven.

![Image gallery mockup: a file header with a neutral Gallery button before the download button, and the lightbox over it showing 2 of 5 with previous and next, a hint and Open file on GitHub, fictional repository acme/web.](screenshots/image-gallery.svg)

Needs no new permission: public repositories work without a token, and a private repository uses the token already documented for HTML preview (**Contents: Read-only**, or `repo` for a classic token).

### Quick jump (experimental) — [features/quick-jump](features/quick-jump)

One shortcut opens a personal jump view from any github.com page, outside text fields: the work that is waiting for you, the things you opened lately and the repositories you are active in, without opening a dashboard first. **Off by default**: switch it on in Settings → Features (it is marked *Experimental*); nothing is registered or injected until you do, and switching it off removes everything it added, the shortcut listener and the panel included.

Marked experimental: it can take over the page's keyboard shortcut (when you choose ⌘K / Ctrl+K) and its panel anchors on GitHub's own header and search markup, so expect it to need upkeep as GitHub's UI changes.

![Quick jump mockup: the panel over a repository page, scoped to This repository, with Your work (an assigned issue, a review request and the two All … on GitHub rows), Recent and the footer with the shortcut, fictional repository acme/web.](screenshots/quick-jump.svg)

- **Your work** lists the open issues assigned to you and the pull requests waiting for your review, each with its repository, state and age, and ends with two fixed rows, **All assigned issues on GitHub** and **All review requests on GitHub**, that open GitHub's complete lists. **Recent** lists the issues, pull requests and repositories you opened on GitHub, newest first. **Active repositories** lists the repositories you pushed to lately.
- A **scope** control narrows the view to **This repository**, **This owner** or **Everywhere**; **Tab** switches it. On a page that belongs to a repository or an owner it starts there, elsewhere (the dashboard, notifications, search) it is Everywhere.
- Typing filters what is already loaded and stored, locally, with the match highlighted; the last row hands your text to GitHub's search. **Enter** opens the selected row in the same tab, **Ctrl/⌘+Enter** in a new tab, **Esc** closes.
- **Shortcut.** The default is **Alt+Shift+K** on Windows and Linux and **⌃⇧K** (Control+Shift+K) on Mac, a browser shortcut that you can change at `chrome://extensions/shortcuts` or with **Change** in the panel's footer. **Settings → Features → Quick jump → Shortcut** can switch it to **⌘K / Ctrl+K** instead, by explicit choice: it then replaces GitHub's command palette shortcut outside text fields only, the palette still opens with **⌘⌥K / Ctrl+Alt+K**, inside comment boxes and editors **⌘K** stays GitHub's, and the browser shortcut keeps working. Chrome consumes a browser shortcut's keystroke before the page sees it, so with the browser shortcut GitHub never receives those keys; **⌘K / Ctrl+K** is only taken over when you choose it.
- Needs a GitHub token saved under **GitHub tokens**: without one the feature does nothing and no request is made. Each list is read with the token mapped to the page's owner, else the default token; **Everywhere** uses the default token only, and no other saved token is ever tried in turn. When a list cannot be read the panel says so and the fixed row opens GitHub's own page instead; it never claims a permission is missing.
- Reads only three read-only requests to `api.github.com`: your assigned issues, the pull requests that ask for your review and your recently pushed repositories. They are cached in `chrome.storage.session` (memory only) and nothing is ever written to GitHub.
- **Recent** is kept in `chrome.storage.local` of this browser profile only, never synced and never sent anywhere: up to 50 items for at most 30 days, each with its URL, kind, repository, number, title and visit time. It is recorded only while Quick jump is on and a token is saved, and deleted by **Clear recent items** (Settings → Features → Quick jump), when you switch the feature off and when you remove the last token.
- Off by default; the switch is in **Settings → Features**, and it works only once a token is saved.

## Known limitations

- **GitHub's markup changes.** The extension injects into github.com's own pages and anchors on visible text, roles and ARIA attributes rather than class names, but a GitHub redesign can still hide a control until the extension is updated. When an anchor is not found, the feature shows nothing instead of a broken layout.
- **Personal-account Projects need a classic token.** Fine-grained tokens cannot read Projects v2 owned by a personal account; see [Create a GitHub token](#create-a-github-token).
- **One fine-grained token per owner.** Work across several organizations or accounts needs one token per resource owner.
- **Organizations may restrict tokens.** Approval requirements, SSO authorization or disabled fine-grained tokens make requests come back empty or `404`; **Test** in Settings tells which permission type is affected.
- **Rate limits.** Without a token, GitHub's anonymous rate limit applies and data may show a temporary error.
- **Quick jump is experimental** and off by default: it can take over a keyboard shortcut and its panel anchors on GitHub's own markup, so expect upkeep.
- **HTML preview runs the file's own scripts** in a sandboxed extension page with no access to the extension or to your GitHub session; the file can still load from or send data to external hosts, as it would if you opened it in your browser.
- **Chrome only.** It is a Manifest V3 extension for Chrome and Chromium browsers; the page may need a reload after installing or updating the extension.

## Troubleshooting

- **A feature does not appear.** Check it is switched on under **Settings → Features**, then reload the GitHub tab. After an extension update, reload open GitHub tabs too.
- **"Missing token" or empty data.** Add a token under **GitHub tokens** and press **Test**; private repositories and Projects need one.
- **"Unverifiable" on notifications.** Open the inbox's **Triage ▾** panel, **Coverage and permissions**: it says whether a token is missing, an owner cannot be read, or the optional notifications permission is absent. Counting beyond the loaded page needs a classic default token with the `notifications` permission (optional, from release 1.9.0); see [Optional: the notifications permission](#optional-the-notifications-permission-classic-token).
- **Quick jump shows only some of my work.** A token limited to selected repositories lists only the assigned issues, review requests and repositories it can reach (and a private repository needs the matching Issues or Pull requests permission): the two "All … on GitHub" rows open GitHub's complete lists. Add an owner token for that owner or widen the token's repositories, then press **Test** on its row. With no token saved the feature does nothing.
- **Data for one organization is missing.** Add an owner token for that owner, authorize it for SSO if required, then press **Test** on its row.
- **No Status, Standup signals or project memberships.** The token lacks Projects access: use the organization **Projects** permission, or a classic token with `read:project` for personal-account Projects.
- **Open raw log is missing.** It needs a concluded job, GitHub's own "View raw logs" link on the page (signed in) and a token that can read the repository's Actions logs: for a fine-grained token add **Actions: Read-only** and the repository, then save it (saving clears the old warning) and reload the job page. **Copy gh command** does not depend on any token. A job whose logs GitHub removed can still show the button; the click then says "Could not open log".
- **A page GitHub redesigned.** The feature stays hidden rather than breaking the page; please open an issue with the page URL.

## Project layout

```
manifest.json                       MV3 manifest — wires content scripts and the background service worker
background.js                       Service worker entry point: opens Settings, routes messages to feature modules
lib/github-api.js                   Shared GitHub REST/GraphQL client (auth, caching) used by every feature
background/<feature>.js             One feature's server-side logic (GitHub calls, computation) + its MESSAGE_TYPE
features/<feature>/                 One feature's content-script side: DOM injection, rendering, styling
options/                             Settings page (feature toggles, GitHub tokens, quick-create shortcuts, advanced tuning)
icons/                               Toolbar/extensions-page icons
```

## Releasing

Versioning and releases are automated with [Release Please](https://github.com/googleapis/release-please), driven by [`.github/workflows/release.yml`](.github/workflows/release.yml). Regular pull requests never touch `manifest.json`'s `"version"`; a bot owns the version number, which is a release decision rather than something each change picks.

The flow:

1. PR titles are [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, …), enforced on every PR by [`.github/workflows/pr-title.yml`](.github/workflows/pr-title.yml). PRs are squash-merged with the commit messages as the body (a single-commit PR takes its commit subject as the title, so keep it equal to the PR title), so each PR becomes one conventional commit on `main`.
2. On each push to `main`, Release Please reads those commits and keeps a single **release PR** open that bumps `manifest.json` and `.release-please-manifest.json` and updates `CHANGELOG.md`. A `feat` bumps the minor version, a `fix` or `perf` the patch version, and a breaking change (`!`) the major version, or the minor while below 1.0. Other types (`refactor`, `test`, `docs`, `ci`, `chore`, `build`, `style`, `revert`) make no release on their own. See [Picking the PR type](AGENTS.md#picking-the-pr-type).
3. Merging that release PR creates the `vX.Y.Z` tag and the GitHub Release, then the publish job packages the extension, uploads it to the Chrome Web Store (if the store secrets below are configured), and attaches `gh-reloaded-<version>.zip` to the release.

The zip bundles `manifest.json`, `background.js`, `background/`, `features/`, `icons/`, `lib/`, and `options/` — the same explicit path list as before, so the test harness and `docs/` do not ship.

### Requesting a milestone version

To jump to a specific version (for example the first stable `1.0.0`), end the last commit message of a pull request with a `Release-As: 1.0.0` footer and keep that line when squash-merging. Release Please reads footers only from the last block of the message, and GitHub appends `---------` and `Co-authored-by:` lines after the commit messages: delete them in the merge dialog so `Release-As: 1.0.0` is the last line. Release Please then rewrites its open release PR to that version. The footer only counts for the commits since the last release, so nothing has to be removed afterwards and normal SemVer resumes. Never fake a `feat!:` to force a major version. The human release announcement for a milestone lives in [`docs/releases/`](docs/releases), ready to paste above the generated notes; `CHANGELOG.md` stays generated. The checks made on the 1.0.0 candidate and what stayed open are recorded in [`docs/releases/1.0.0-verification.md`](docs/releases/1.0.0-verification.md).

### Repository settings (one-time, admin)

Release Please needs two repo settings that a workflow file can't set itself:

- **Settings → General → Pull Requests**: allow only **squash merging**, with the default commit message set to **Default to pull request title and commit details**, so the commit messages (and a `Release-As:` footer) reach `main`.
- **Settings → Actions → General → Workflow permissions**: enable **Allow GitHub Actions to create and approve pull requests** — without it the bot can't open the release PR.
- **Settings → Branches → branch protection for `main`**: if a `Require Version Bump / check-version` required status check was added under the old manual-bump flow, remove it. This PR deletes that workflow, so the check can never report again and would otherwise block every PR — including the bot's release PR — forever.

The release PR is opened by `github-actions[bot]` with the built-in `GITHUB_TOKEN`. By GitHub's design, PRs and tags created with that token don't trigger other workflows, so CI doesn't run on the release PR; that's fine while no checks are required on `main`. If required checks are added later, switch Release Please to a repository-owned GitHub App token (see the issue's "Later ideas").

### One-time store setup

The API can only update an *existing* Chrome Web Store listing — the first submission has to happen by hand:

1. Pay the one-time $5 registration fee and create a [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) account.
2. Package the extension (`zip -r extension.zip manifest.json background.js background features icons lib options`), upload it as a new item, fill in the store listing (description, screenshots, privacy practices, single purpose, permission justifications), and submit it for review.
3. Once it's accepted, note the **Extension ID** (from the dashboard item URL) and your **Publisher ID** (Dashboard → account settings → *Publisher (developer) account*).
4. In Google Cloud Console, create an OAuth client (APIs & Services → Credentials → *OAuth client ID*; the refresh-token helper redirects to a random local port, so a "Web application" client needs that `http://127.0.0.1:<port>` redirect URI added first, while a "Desktop app" client accepts it as is) and enable the **Chrome Web Store API** on that project.
5. Generate a refresh token for that client, authorized for the `https://www.googleapis.com/auth/chromewebstore` scope against your Web Store account — e.g. via [`chrome-webstore-upload-cli`](https://github.com/fregante/chrome-webstore-upload-cli)'s docs, or any OAuth 2.0 installed-app flow.
6. Create an environment named `chrome-web-store` (repo Settings → Environments), restrict its deployment branches to `main`, and add these as **environment secrets** — not repository secrets, so that a workflow run from any other branch cannot read them:

   | Secret | Value |
   |---|---|
   | `CHROME_EXTENSION_ID` | Extension ID from step 3 |
   | `CHROME_PUBLISHER_ID` | Publisher ID from step 3 |
   | `CHROME_CLIENT_ID` | OAuth client ID from step 4 |
   | `CHROME_CLIENT_SECRET` | OAuth client secret from step 4 |
   | `CHROME_REFRESH_TOKEN` | Refresh token from step 5 |

The refresh token expires after 7 days while the Google OAuth app is in "Testing" status: publish the app (Google Auth Platform → Audience → *Publish app*) so it does not. To recover a failed publish, run the **Release** workflow manually with the tag to publish (e.g. `v0.7.0`).

Until all five secrets are set, the workflow still cuts a GitHub Release on every version bump; it just skips the store upload step (with a warning in the run log) rather than failing the run.

Google's own review queue still sits on top of this either way — a workflow run "publishing" a release means it was *submitted*, not that it's instantly live on the store.

## Contributing

Start with [CONTRIBUTING.md](CONTRIBUTING.md). The full conventions — the shape of a feature, the design rules, how docs stay in sync, the definition of done, and the git/PR workflow — live in [AGENTS.md](AGENTS.md), which both people and coding assistants read. Issues and PRs welcome.

## Privacy

See [PRIVACY.md](PRIVACY.md) — short version: nothing is collected, sold, or sent anywhere except directly to `api.github.com` with your own token.

## License

[MIT](LICENSE)
