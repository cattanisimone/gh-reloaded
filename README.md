<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="">
</p>

<h1 align="center">GH Reloaded</h1>

<p align="center">
A Chrome extension that injects small, focused UI enhancements into github.com, aimed at making GitHub itself more pleasant to use.
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/gh-reloaded/nflpdflhgpnhlahgajbgbpbblniggpba">Chrome Web Store</a> ·
  <a href="https://gh-reloaded.simone3-cattani.chatgpt.site/">Website</a> ·
  <a href="https://gh-reloaded.simone3-cattani.chatgpt.site/features">All features</a>
</p>

<p align="center">
  <img alt="Chrome Web Store version" src="https://img.shields.io/chrome-web-store/v/nflpdflhgpnhlahgajbgbpbblniggpba">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
</p>

A collection of independent features: each one lives in its own folder under `features/`.

## Install

Install **GH Reloaded** from the [Chrome Web Store](https://chromewebstore.google.com/detail/gh-reloaded/nflpdflhgpnhlahgajbgbpbblniggpba), then open **Settings**: click the extension's toolbar icon.

Most features work on public repositories without a token. A token adds private repositories, Projects v2 data and higher rate limits: see the [token and setup guide](docs/setup.md), also for installing from source.

## Highlights

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="features/dependency-graph"><img src="screenshots/dependency-graph.svg" alt="Dependency graph mockup: a Graph | Gantt switch above a left-to-right graph of sub-issue cards with the critical path highlighted"></a><br>
      <b><a href="features/dependency-graph">Dependency graph</a></b><br>
      A left-to-right graph of an issue's sub-issues and their "blocked by" links, with the critical path highlighted, or the same issues as a Gantt timeline of their Effort.
    </td>
    <td width="50%" valign="top">
      <a href="features/standup-mode"><img src="screenshots/standup-mode.svg" alt="Standup mode mockup: a kanban board under a slim bar with summary chips"></a><br>
      <b><a href="features/standup-mode">Standup mode</a></b><br>
      A compact presentation of a Projects board that points at stale reviews, orphan blocks, critical path at risk and bottlenecks.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="features/pr-triage"><img src="screenshots/pr-triage.svg" alt="PR triage mockup: two compact groups, Needs my action and Waiting on others, above the native Pull requests list"></a><br>
      <b><a href="features/pr-triage">PR triage</a></b><br>
      A compact panel on the Pull requests page that groups open PRs into Needs my action and Waiting on others.
    </td>
    <td width="50%" valign="top">
      <a href="features/notifications"><img src="screenshots/notifications-triage.svg" alt="Notifications triage mockup: the Triage view in its three layouts"></a><br>
      <b><a href="features/notifications">Notifications triage</a></b><br>
      Sorts the inbox into Needs attention, Waiting, Informational and Unverifiable, in the layout you pick.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="features/html-preview"><img src="screenshots/html-preview.svg" alt="HTML preview mockup: a Preview tab next to Code and Blame, with the rendered file below"></a><br>
      <b><a href="features/html-preview">HTML preview</a></b><br>
      Renders <code>.html</code> files: a Preview tab on file pages and a globe button on pull request diffs.
    </td>
    <td width="50%" valign="top">
      <a href="features/actions-log-shortcuts"><img src="screenshots/actions-log-shortcuts.svg" alt="Actions log shortcuts mockup: a job page with Copy gh command and Open raw log above the job"></a><br>
      <b><a href="features/actions-log-shortcuts">Actions log shortcuts</a></b><br>
      Copy gh command, Open raw log and Go to failed step on Actions run and job pages.
    </td>
  </tr>
</table>

_Screenshots are mockups with fictional data, not captures of a live GitHub page._

## All features

Each entry links to its own page with the details, settings and permissions.

### Projects

- [Dependency graph](features/dependency-graph): a left-to-right graph of an issue's sub-issues and their "blocked by" links, with the critical path highlighted, an optional Milestone boxes view, and a Graph | Gantt switch for a timeline of their Effort.
- [Standup mode](features/standup-mode): a compact board presentation pointing at stale reviews, orphan blocks, critical path at risk and bottlenecks.
- [My Issues by project](features/my-issues): adds a List | Group by project switch to the My Issues dashboard, one tile per Project.
- [Board dependency arrows](features/board-dependencies) (experimental): draws an arrow between visible board cards where one blocks the other; off by default.
- [Collapse empty board columns](features/collapse-empty-columns): shrinks columns with no items to narrow strips that open on click; off by default.
- [Full-width board](features/full-width-board): uses the full window width with flexible columns, so more of the board stays visible.
- [Quick-create button](features/quick-create): floating buttons on a Projects board linking to "new issue" for repositories you configure.
- [Quick assignment](features/quick-assign) (experimental): Assign me / Unassign me under the Assignees list, plus a ✕ per assignee; off by default.

### Pull requests and inbox

- [Split diff: one column](features/split-one-column): shows a Split-diff file whose changes are all on one side in one column, for that file only.
- [Viewed per folder](features/viewed-folders) (experimental): a read-only indicator on each folder of a pull request's file tree, counting Viewed files.
- [Quick jump](features/quick-jump) (experimental): one shortcut opens a jump view of your assigned and created issues, review requests and recent items; off by default.
- [PR dependencies](features/pr-dependencies): a read-only card above the merge box listing the pull requests and issues an open pull request waits for.
- [PR triage](features/pr-triage): a panel on the Pull requests page grouping open PRs into Needs my action and Waiting on others.
- [Linked PR status](features/linked-pr-status): a band on Projects board cards with the review and checks status of the linked pull requests.
- [Resolved conversations](features/resolved-conversations): one bar on a pull request's Conversation tab, and one Collapse all resolved / Expand all resolved button and one Resolve all (N) button in the Files changed toolbar (needs GitHub's interface in English), to open or close all resolved conversations at once, or to resolve every loaded open conversation you are allowed to resolve after one confirmation. Needs no token.
- [Notifications triage view](features/notifications): sorts the inbox into Needs attention, Waiting, Informational and Unverifiable, in three layouts.
- [Notification reason tags](features/notifications): a tag under each inbox row saying why it is there, with a "Why is this here?" panel.
- [Notifications settings panel](features/notifications): a Triage ▾ button on the inbox opens switches, layouts and a coverage and permissions check.

### Repositories

- [Image gallery](features/image-gallery): browse the other images of the same folder in a lightbox from any image file page.
- [HTML preview](features/html-preview): renders `.html` files, with a Preview tab on file pages and a globe button on pull request diffs.
- [Remembered list order](features/sort-order): remembers your order for a repository's Pull requests and Issues lists and applies it when you open the list.
- [Issue search tokens](features/search-tokens) (experimental): shows each condition of an Issues list search as an editable token in the search field; off by default.

### GitHub

- [Actions log shortcuts](features/actions-log-shortcuts): Copy gh command, Open raw log and Go to failed step on Actions run and job pages.
- [GitHub Status](features/github-status): a status badge on the GitHub logo that follows githubstatus.com, with a panel for the open incidents and 30-day incidents per service.

## Help

[Known limitations and troubleshooting](docs/troubleshooting.md) · [Token and setup guide](docs/setup.md)

[Contributing](CONTRIBUTING.md) · [Privacy](PRIVACY.md) · [License](LICENSE)
