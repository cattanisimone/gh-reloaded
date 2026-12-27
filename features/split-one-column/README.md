# Split diff: one column

In GitHub's **Split** diff, a file whose changes are all on one side (only added lines, or only deleted lines) still gets a four-column table: half of it is empty, context lines appear twice and long lines wrap early. This shows such a file in one column, like Unified does, for that file only.

- It acts on a pull request's **Files changed**, a single **commit** and a **compare** page, only in Split, and only on the shape GitHub rendered: a four-column table whose changed lines are all on one side. **Additions-only** keeps both line-number columns (old and new) and shows each context line once; **deletions-only** keeps the old numbers. Files with changes on both sides, tables GitHub already shows in one column (new and deleted files on Files changed) and everything in Unified are never touched and get no button.
- It only hides cells, never moves, removes or re-creates a node: review threads keep their place, full width, with Reply and Resolve, and GitHub's own comment buttons keep working on every visible line. A file with a thread, a comment form or anything else on the side that would be hidden stays in GitHub's Split.
- Every file it changed gets a small **Side by side** button in its header, immediately left of **Viewed** (Files changed) or of the file's **…** menu (commit and compare). It restores GitHub's Split for that file only and then reads **One column**. It is keyboard reachable and looks like GitHub's own small button, in light and dark; below 768px it shows the icon only, like Viewed. The choice is kept in memory only: a reload is automatic again.
- Diffs that appear later ("Load diff", lazy loading, switching Split and Unified, moving between pull request tabs) are evaluated when they appear, and a thread that shows up later on the hidden side returns that file to Split. A file whose markup the extension cannot recognise, or whose header has none of the anchors for the button, is left as GitHub rendered it, with no message and no error.
- Needs no token and no permission: it reads only the diff already in the page and changes only its presentation (no request, nothing stored but the on/off switch). On by default; switch it off under **Settings → Features**.

<picture><source media="(prefers-color-scheme: dark)" srcset="../../screenshots/split-one-column-dark.png"><img src="../../screenshots/split-one-column-light.png" alt="Side by side control next to Viewed in a file header"></picture>

_GH Reloaded v1.16.0 · The file header lets you switch back to a side-by-side diff._
