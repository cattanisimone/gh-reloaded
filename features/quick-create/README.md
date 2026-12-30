# Quick-create button

A button (or stack of buttons) on every GitHub Projects page, sitting in the project's own top bar between its last two button groups (Insights/Workflows, and Project details/"..."), each linking straight to "new issue" for a repo you've configured — handy when the repo you actually file work into isn't the one the board itself lives in (e.g. a triage board that spans several repos, or a board where requests go to a different tracker entirely). Falls back to a floating button if that top bar can't be found.

<picture><source media="(prefers-color-scheme: dark)" srcset="../../screenshots/quick-create-dark.png"><img src="../../screenshots/quick-create-light.png" alt="Green New issue shortcut beside Workflows in a project header"></picture>

_GH Reloaded v1.16.0 · A configured shortcut appears in the project toolbar._

## What users see

A small floating button (or stack of buttons) on a GitHub Projects board view, each linking straight to "new issue" for a repo you configure in Settings — handy when the repo you actually file work into isn't the one the board itself lives in. Fully user-defined (label, URL, color, and an optional "only on this board" project match); nothing is preset.

## Configuring it

Settings → Features → Quick-create button → **Options** (a panel on the right with the list of shortcuts, **+ Add shortcut** and **Save shortcuts**; closing it with unsaved changes asks whether to save or discard them). Each shortcut is:

- **Label** — the button text (e.g. "New Request")
- **URL** — where it opens, in a new tab (e.g. `https://github.com/owner/repo/issues/new/choose`, or a specific issue template's URL)
- **Project** — optional. Leave blank to show the shortcut on every Projects board; set it to show it only on one — either `owner/number` directly, or just paste the board's own URL (`.../orgs/<owner>/projects/<number>/...`), either works.
- **Icon** — pick from a small fixed set (plus, issue, check, search, link), shown to the left of the label.
- **Color** — pick from a small fixed palette, not a full color spectrum, so shortcuts stay visually consistent with each other.

Nothing is preset — this feature doesn't know or assume anything about any specific repo, org, or project. Add as many shortcuts as you want; any that match the current board (unscoped, or scoped to it specifically) show up stacked.

## Known limitations

- Project scoping is a single `owner/number` match, not a list — a shortcut meant for several (but not all) boards needs one entry per board today.
- Anchors on the top bar's `topBarActions__`/`ButtonGroup__` CSS-module classes (the previous `index-module__` naming still works), and on the visible "Insights" button when the groups aren't recognisable. If GitHub renames the top bar outright, the buttons fall back to floating.
