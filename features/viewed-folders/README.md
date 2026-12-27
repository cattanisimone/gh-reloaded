# Viewed per folder

A read-only indicator at the right edge of every folder row of the file tree on the new **Files changed** page of a pull request: how many of the changed files below the folder you marked **Viewed** with GitHub's own checkbox. See [What users see](#what-users-see) below.

## What users see

On the new **Files changed** page of a pull request, the file tree does not say which folders are finished. This adds one small, read-only indicator at the right edge of every folder row: how many of the changed files below that folder you marked **Viewed** with GitHub's own checkbox. File rows show nothing, and marking stays where it is: the extension never clicks a native control and writes nothing to GitHub.

- A folder counts every changed file below it, at any depth, whether it is open or closed and whatever the native file filters show. A file that was viewed and then changed by a later commit counts as not viewed, as GitHub's own checkbox shows it.
- States: a green check when every file is viewed (`All 4 files viewed`), a partial ring with `3/7`, an empty ring with `0/3`, a static grey pill while the state is being read, and a dashed ring with a lower bound (`2+/108`, `?/108`) when the state of some files cannot be read. A folder with an unknown file is never shown as all viewed or none viewed, and no folder counts only the files it can see. The same text is the hover bubble and the folder row's accessible description (the row's name stays the folder name).
- Ticking or unticking GitHub's own "Viewed" button updates every containing folder in the same frame. Collapsing, expanding and filtering change nothing.
- Where the state comes from: GitHub's own "Viewed" buttons of the diffs that are rendered (on a large pull request only a few are at load), and, when a token is already configured for the repository owner, one read-only GraphQL read of the pull request's files and their viewed state (`PullRequest.files { path viewerViewedState }`, paginated, read at each visit, kept in memory only). That read uses the **Pull requests: Read** permission already listed under [Install](../../docs/setup.md#create-a-github-token); no new permission, no write access, no "Verify access" check. Without a token, or when the read fails, the page alone is used and the folders it cannot prove show the dashed ring instead of a guess. Exact counts on large pull requests therefore need that token.
- Only the new Files changed page of a pull request is touched: the classic page, a commit range or a single commit, and every other page are left alone. When GitHub's markup is not recognised the indicators are simply absent, with no error.
- Marked *Experimental*: the read of the viewed state has not been verified with every kind of token, and the indicator anchors on GitHub's own (undocumented, redesign-prone) file tree markup. On by default; switch it off under **Settings → Features**.

<picture><source media="(prefers-color-scheme: dark)" srcset="../../screenshots/viewed-folders-dark.png"><img src="../../screenshots/viewed-folders-light.png" alt="Viewed counts on three nested folders, with 3 of 35 files viewed under src"></picture>

_GH Reloaded v1.16.0 · Each folder count includes the files in its subfolders._

## How it is built

- `model.js` — pure rules, no DOM (`globalThis.GHVF_MODEL`): the route, counting by path prefix, the merge of the two sources of a file's state, the folder states and the exact copy of every variant. Unit-tested in `test/unit/viewed-folders-model.test.js`.
- `content.js` — finds the file tree (`role="tree"` named "File Tree"), remembers every file path it has shown (collapsing a folder unmounts its rows), reads GitHub's own "Viewed" buttons (`aria-pressed`) and the toolbar's "N of M files viewed", asks the background for the read, and renders. The indicator is the last child of the row's content element (the element the folder's `aria-labelledby` names); the class part `TreeViewItemContent` is the second choice only when that attribute gives no element, and no element means no indicator. Its text is the row's accessible description (our hidden node is added to GitHub's own `aria-describedby`), and a `MutationObserver` puts it back when React rewrites the attribute.
- `content.css` — the look, in Primer variables.
- `../../background/viewed-folders.js` — the read (`GHVF_FETCH`): the pull request's files with `viewerViewedState`, paginated, with the token mapped to the repository owner. No token, no request; any failure answers `{ files: null }` and the page falls back to the buttons.

Where a file's state comes from, newest wins: a button that changed after the read started beats the read, a button that was already there before it does not. A file neither source covers is unknown, and a folder with an unknown file never claims "all viewed" or "none viewed". The list of changed files is proven complete by the read, or by the tree's size matching the toolbar's total; otherwise every folder shows the dashed ring.

The extension never clicks a native control and never calls a write (`markFileAsViewed`) API.
