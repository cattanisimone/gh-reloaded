# Linked PR status

On a GitHub Projects **Board** view, an issue card with explicitly linked pull requests gets a one-line muted band at the bottom of the card, under a thin divider and inside its outline, `Linked PRs:` followed by `PR #N` plus one text signal, or a neutral aggregate for several. A modal gives the details per PR.

<picture><source media="(prefers-color-scheme: dark)" srcset="../../screenshots/linked-pr-status-dark.png"><img src="../../screenshots/linked-pr-status-light.png" alt="API for cart board card with a linked pull request and a red Checks failed label"></picture>

_GH Reloaded v1.16.0 · The status row explains why the pull request needs attention._

## What users see

On a Projects **Board** view, an issue card with at least one pull request explicitly linked to it (the issue's Development links, whether added by hand or by a closing keyword) gets a one-line muted band at the bottom of the card, under its fields and a thin divider, inside the card's outline, that starts with the label `Linked PRs:` (`PRs:` on narrow cards) followed by `PR #317` and one text signal. The signal is the first that applies of `Changes requested`, `Checks failed`, `Review pending`, `Checks pending`, `Approved`; draft, merged and closed PRs are neutral, and a PR whose data cannot be read says `Status unavailable`, never green. Several linked PRs show the count on the left (`2 linked PRs`, `2 PRs` on narrow cards) and, on the right, an attention chip when some need it (`1 needs attention`); PRs whose status cannot be read are counted too, in a neutral chip with a `?` (`1 status unavailable`, `1 unavailable` on narrow cards). A caption at the end of the same line says why (`Review feedback blocks progress`, `Checks are failing`); it is cut with an ellipsis when the card is narrow, with the full text in its tooltip and in the modal. When the token can list the links but not read a PR's status, the card says so, a dismissible hint names the missing permission (Pull requests: Read, plus Commit statuses or Checks) and links to Settings, and the modal repeats it. Click, Enter or Space on the row opens a modal (Esc closes it) with an attention banner (a status summary, not a merge verdict), the issue title in its subtitle and one section per PR: checks and review as separate pills, the names of the failing checks, a plain next step and an Open PR button. Cards without a linked PR, PR items and draft items are untouched. On by default; the switch is in Settings → Features.

- Only explicit links count: nothing is inferred from titles, numbers or mentions. `Approved` describes the review only: there is no "ready to merge" anywhere, because branch rules may still block. State is always text plus a glyph, never colour alone.
- Cards are found through the un-hashed `.board-view-column-card` and the `Fields` list's ARIA label, never CSS-module classes; if an anchor or the issue link is missing nothing is added until the next scan. When a card already shows GitHub's own *Linked pull requests* field, the row keeps the signal and drops the PR number. Click and key events stop at the row, pointer events do not, so a card can still be dragged from it.
- Data comes from one aliased GraphQL query per 20 issues (two in flight), only for cards near the viewport, with the token mapped to the issue's owner or the default one, cached for 60 seconds in the service worker and 2 minutes on the page. Without a token, or with a token that is refused (it needs **Pull requests: Read**), nothing is shown and a small dismissible hint at the bottom left of the board says why and links to Settings (the dismissal of the token hints is remembered; a rate-limit hint is not and clears when the data loads). An open PR with no review or checks signal shows only its `PR #N` link, no chip. A PR in a repository the token cannot read is not returned by GitHub and cannot be shown. Needs **Pull requests: Read** (and read access to commit statuses or checks for the checks rollup). Nothing is ever written to Projects or PRs.

## What it does

- Reads each visible issue's Development links (`closedByPullRequestsReferences`) through one aliased GraphQL query per 20 issues, only for cards near the viewport.
- Signal for an open PR: `Changes requested` > `Checks failed` > `Review pending` > `Checks pending` > `Approved`. Draft, merged and closed are neutral; unreadable data is `Status unavailable`. An open PR with no review or checks signal shows only the PR link, no chip. No "ready to merge" is ever shown.
- Row click, Enter or Space opens a `<dialog>`; the row never starts a card click, and a drag from the row still drags the card.
- With no token, a refused token or a rate limit, a dismissible hint (`role=status`) names the cause (Pull requests: Read) and opens Settings; the token hints are remembered once dismissed (`ghlpsHintDismissed`).
- Files: `signal.js` (pure rules, unit-tested), `content.js` / `content.css` (cards, row, dialog), `background/linked-pr-status.js` (GraphQL).

## Known limitations

- A pull request the token cannot read is not returned by GitHub, so it cannot be shown.
- The markup of GitHub's native *Linked pull requests* field on a card is detected by its label or a pull request link in the `Fields` list; it has not been verified on a signed-in board.
