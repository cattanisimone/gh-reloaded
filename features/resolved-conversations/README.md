# Resolved conversations

GitHub used to open or close every resolved conversation of a pull request at once with Option/Alt-click; that stopped working when review threads became their own collapsible element. This adds one visible, keyboard-reachable command on the Conversation tab.

- One compact bar sits directly above the first loaded resolved conversation, with the count on the left and **Expand all resolved** / **Collapse all resolved** on the right. It uses the thread rows' own look (muted background, 1px border, 6px radius) and a small secondary button, in light and dark, and stays on one row at 390px (only the count wraps).
- **Expand** opens the loaded resolved conversations one after another while GitHub loads each one; the button reads "Expanding…" (`aria-disabled`, focus kept) and the bar then says "N of N resolved conversations expanded". If some did not open (a load error, or a bounded wait of a few seconds per conversation) it says "K of N …" and offers Expand again. **Collapse** closes the resolved ones. Unresolved conversations and every other timeline item are never touched.
- When the page has GitHub's own "Load more…" blocks, the copy says "loaded" and "more may be hidden" and only the loaded conversations are touched: the extension never activates "Load more…" and makes no request of its own. After you load more, the count follows.
- The count is the button's description and a polite status message announces the result at the end. A pull request with no resolved conversation, a page other than the Conversation tab, or markup the extension cannot recognise shows nothing and no error.
- Needs no token and no permission: it only clicks each conversation's own chevron. On by default; switch it off under **Settings → Features**. The expanded state is never stored.

## Files changed

The same pair of actions is one button in the toolbar of a pull request's new Files changed tab.

- **Collapse all resolved** / **Expand all resolved** sits just before the "N / M viewed" counter. One click presses each resolved thread's own toggle, so GitHub remembers the state as if you had clicked each thread yourself. Unresolved threads, the Comments panel and the resolved state itself are never touched. The label shows Collapse while any resolved thread is open and Expand when all are closed, and follows a thread you open or close by hand without a reload.
- A press GitHub ignored is retried once, and only for a thread that never reached the wanted state, so a thread you reopened by hand meanwhile stays open. A polite status message announces the result ("3 resolved conversations collapsed", or "2 of 3 …" when some did not change). After Collapse the first visible diff line stays where it was.
- Threads of a file behind "Load diff", and threads that arrive after navigation, are picked up when they appear. A pull request with no resolved thread shows no button and leaves the toolbar untouched.
- The button is text only (a small default button, no icon next to its label). When the toolbar itself is narrower than 900 px (a narrow window, the Comments panel open, a phone) it is icon only, with the label as its accessible name and tooltip, and takes the same small button look as GitHub's own toolbar buttons in light and dark.
- It matches the visible English texts "Resolved", "Submit review" / "Review" and "files viewed", so a non-English interface shows no button and no error. The classic Files changed page, which signed-out readers get, is not covered.
- Needs no token and no permission, makes no request and stores nothing. The Collapse all resolved button shares the **Resolved conversations** switch under **Settings → Features** with the Conversation tab bar and with Resolve all (below).

<picture><source media="(prefers-color-scheme: dark)" srcset="../../screenshots/resolved-conversations-dark.png"><img src="../../screenshots/resolved-conversations-light.png" alt="Six resolved conversations with an Expand all resolved button"></picture>

_GH Reloaded v1.16.0 · Open all six resolved threads with one button._

## Resolve all (N)

A second small button in the same toolbar resolves the open conversations in one go, after you confirm.

- **Resolve all (N)** with a check icon sits immediately to the right of Collapse all resolved, just before the "N / M viewed" counter. N is the number of loaded open conversations that show you GitHub's own **Resolve comment** button, and it follows Load diff, a conversation you resolve by hand and one you reopen without a reload. The label is icon plus text when the toolbar is 900 px wide or more, and the icon alone below (the label stays its accessible name and tooltip).
- Nothing happens on the first press except a confirmation panel under the button: "Resolve N conversations?", with the number of threads that stay open and why ("because you can't resolve it"), and **Cancel** / **Resolve N conversations**. Cancel, Escape or a click outside closes it and changes nothing. The conversations are marked resolved for everyone on the pull request, and each one can be reopened.
- After you confirm, the extension presses GitHub's own **Resolve comment** buttons one at a time, in page order, and waits up to 10 seconds for each to show as resolved. The button reads "Resolving k of N…" and a polite status message announces it. It stops after 3 failures in a row.
- A result panel stays under the button until you press **Close**: "R resolved, F failed, E excluded" (plus ", A not attempted" when the run stopped early), then one line per conversation that did not resolve, as `path:line` with the reason, for example "failed: still open after the click" or GitHub's own error text. Keyboard focus stays on the button.
- Conversations in files that are not loaded (behind "Load diff") are never resolved. The panels say so: "Conversations in files that are not loaded are not included and will stay open."
- The button is disabled, never hidden, when nothing can be resolved: "No open conversations are loaded." or "You can't resolve conversations on this pull request." (for example without write access, or on a closed or merged pull request). Leaving the page or switching the feature off stops a run and closes the panels.
- It needs no token and no permission, makes no request of its own, sends nothing to the extension's background and stores nothing. It only presses the buttons GitHub shows you, so GitHub writes each change with your own signed-in session, exactly as if you had clicked each one. It shares the **Resolved conversations** switch under **Settings → Features**.
- It matches the English visible text of GitHub's buttons ("Resolve comment", "Unresolve…", "Resolved"), so a non-English interface shows no usable button and no error. The classic Files changed page, which signed-out readers get, is not covered.

![Illustration (design mockup, not a capture of the released extension): the button disabled with its reason, the confirmation panel, a run in progress, the result panel and the disabled button in dark, fictional repository acme/web.](../../screenshots/resolved-conversations-resolve-all.svg)

_Illustration with fictional data, not a capture of the released extension._
