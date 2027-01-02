# PR dependencies

A read-only **Dependencies** card on the Conversation tab of an open pull request, directly above GitHub's merge box. It lists the pull requests and issues this pull request waits for, with their live state. See [What users see](#what-users-see) below.

## What users see

GitHub supports "blocked by" only between issues, and native stacked pull requests cover only a stack created as one. A pull request that depends on another one by convention, by branch or through an issue shows nothing. This adds one card above the merge box on the Conversation tab of an open or draft pull request. It only shows: it never creates a native GitHub block, never disables or delays the merge button or the merge queue, and never writes to GitHub.

- Three read-only signals, each target listed once (by `owner/repo#N`, after a transferred issue's redirect is followed):
  - **(a) Base branch.** The pull request's base branch is the head branch of another open pull request of the same repository (stacked by hand). Not used when the page shows GitHub's own stack badge: native stacks are GitHub's.
  - **(b) The description.** A line `Depends-On: <ref>`, or the phrase `depends on` or `blocked by` immediately followed by a reference (`#N`, `owner/repo#N` or a github.com pull request or issue URL). Code spans, fenced code and HTML comments are not read; comments are out of scope.
  - **(c) The issues it closes.** The "blocked by" issues of the issues the pull request closes (the Development field, or a token's GraphQL read when the field cannot be read).
- Each row: GitHub's state icon, the title, `#N` (or `owner/repo#N`), a state pill (icon and text, never colour alone), and a muted line saying where the dependency was found. A pull request closed without merge, an issue closed as not planned or as a duplicate, one whose reason cannot be read, and a reference that does not exist add an amber triangle and a warning (`Closed without merging: check it is still needed`): a warning, never a block.
- Order: open and draft, then check needed, then not checked, then resolved (merged pull requests and issues closed as completed, dimmed). The header counts every row (`2 open · 1 closed without merge · 1 merged`), is amber while anything is unresolved, needs a check or was not checked, and carries the note `GH Reloaded · shows, does not block the merge` (hidden below 544 px of viewport width). With more than five rows the resolved ones fold under `N resolved`, then the extra unresolved ones under `Show N more`. When everything is resolved the card is one collapsed grey line, `All N dependencies resolved`.
- **Not checked, never "none".** A dependency that could not be read is shown as such, with the reason of its cause and what to do: a repository your access cannot read, the request limit (60 an hour without a token, with the time it resets), a read that did not answer within 10 seconds, a GitHub error, a list longer than could be read. No failed read ever becomes "no dependency", "no stack" or "no closing issue".
- Nothing found renders nothing and sends no further request: no card, no empty state, no space above the merge box. Merged and closed pull requests, the Commits, Checks and Files changed tabs and the new Overview layout (which has no stable mount point) get no card and no request.
- Navigation: at most one card, always for the pull request in the address bar; moving to another pull request or tab removes it and the signals are read again. The answer is reused for the same pull request in the same tab for five minutes (kept in memory only).
- Reads: read-only REST `GET` requests and, with a token already configured for the repository owner, GraphQL queries (never a mutation). Signed out, a pull request with one reference and no closing issue uses at most four requests, and a pull request with nothing to check uses one. No new permission: a token only widens what can be read (private repositories, the Development field when the page does not show it, the stack check). Turn the feature off under **Settings → Features**.

<picture><source media="(prefers-color-scheme: dark)" srcset="../../screenshots/pr-dependencies-dark.png"><img src="../../screenshots/pr-dependencies-light.png" alt="Three open shipping tasks and two completed tasks in the Dependencies card"></picture>

_GH Reloaded v1.18.0 · The card separates open dependencies from completed work above the merge box._

To try it, open a pull request in a test repository and add one `Depends-On: #123` line per issue to the description, using your own issue numbers. Close two issues as completed and reload the Conversation tab.

## How it is built

- `model.js` — pure rules, no DOM (`globalThis.GHPD_MODEL`): the route, the groups, order, counts, folding and tone, the candidate rule of a failed first read, and the copy of every state and every not-checked row. Unit-tested in `test/unit/pr-dependencies-model.test.js`.
- `page.js` — one function per page anchor (`globalThis.GHPD_PAGE`): the merge box (found from its visible name "Merge info", a visually hidden heading that live is a sibling of the bordered box inside an unbordered wrapper, or an `aria-label` on the box: the first bordered element that follows the name or contains it, measured; it is not inside `.discussion-timeline-actions`, which holds only the deployments box) and the insertion point (the merge box's wrapper: it climbs while the parent is a row or has nothing before it in the flow, so the signed-in icon gutter stays beside the merge box), the header state label, the base branch of the header sentence, the stack badge, the Development field and the description. A missing anchor answers `null`/`"unknown"`: no card and no error, the next scan retries, and there is no fallback container.
- `content.js` — scans on Turbo events and a path poll, asks the background once per pull request, drops late answers for another pull request, renders the card and keeps it aligned to the merge box's measured edges.
- `content.css` — the look, in Primer variables, and the wrapping rules of the plan's behaviour table.
- `../../background/pr-dependencies.js` — the reads (`PR_DEPENDENCIES_FETCH`): the pull request, the open pull requests with that head, each reference, the closing issues and their `blocked_by` lists (every page, at most ten), with the token mapped to the repository owner. A failure is data with its cause (`classifyFailure`), never an empty list.

## Contract with the merge-blockers panel

Another GH Reloaded panel about GitHub's own merge blockers (reviews, checks, conflicts, the merge queue) is planned and does not exist yet. So that the two never fight over the top of the merge area, this is the contract both sides follow:

- The card's root element carries `data-ghr-pr-dependencies`.
- The merge-blockers panel marks its root `data-ghr-merge-blockers` and inserts it as a sibling immediately before the wrapper of GitHub's merge box (the element the card would sit before: the "Merge info" section, or the wrapper around it and the signed-in icon gutter). If the Dependencies card is present, it inserts itself immediately after it.
- The card inserts immediately before the first `data-ghr-merge-blockers` sibling in front of that wrapper. When there is none it goes immediately before the wrapper. On every scan, if the panel took the top (it rendered later), the card moves back to just before it; nothing moves when the order is right. The order from the top is: Dependencies card, merge-blockers panel, GitHub's merge box.
- Content: the card never lists reviews, checks, conflicts or the merge queue, and the panel never lists dependencies.

`test/e2e/pr-dependencies-layout.spec.js` holds a stub that follows this contract.

Never writes: no mutation, no click on a native control.
