# Issue search tokens (experimental)

On a repository's **Issues** list (`/<owner>/<repo>/issues`), GitHub holds the whole query as text in one search field. This shows each condition of that text as a token inside the field, so it can be read, changed or removed on its own. Off by default: turn it on under **Settings → Features → Issue search tokens**.

<picture><source media="(prefers-color-scheme: dark)" srcset="../../screenshots/search-tokens-dark.png"><img src="../../screenshots/search-tokens-light.png" alt="Editable Type, State and Sort chips followed by Add condition"></picture>

_GH Reloaded v1.16.0 · The query selects open issues and sorts them by the latest update._

- **Tokens at rest.** Type (`is:issue`), State (`state:` or `is:` open or closed), Label (`label:x`, `-label:x`, `label:x,y`, `no:label`), Author, Assignee, Milestone and Sort (`sort:updated-desc`) each read "field · operator · value", in the order of the text. One level of `(a OR b)` is an outlined group with each member as its own token. Everything else (other qualifiers, `status:`, free words, nested parentheses, a query that cannot be parsed) stays as plain text in its place, with a dotted underline.
- **Typing keeps the native field.** A click on plain text or empty space, Tab into the field, typing or `/` hides the tokens and the field is GitHub's own, with its caret, highlighting and suggestions. The tokens come back when the field loses focus.
- **Edit, add, remove.** A click or Enter on a token opens an editor (Field, Operator, Value; no Apply button): the change is applied when it is complete, by picking a suggested value or pressing Enter on a typed one. **+ Add condition** appends a condition. **×** removes one. Each change rewrites only that condition's text and follows a link to the list with the new `q=` (one history entry, Back works). **Reset to default view** appears under the field when the address carries a query.
- **Keyboard.** Tab reaches the field, then the tokens as one stop (Left and Right between tokens, Enter or Space opens the editor, Delete or Backspace removes, Esc returns to the text), then + Add condition, the native clear and search buttons and Reset. Every applied change is announced in a polite live region.
- **Native controls stay.** The native input is never replaced; the layer only covers its text while you are not typing. If the field or its highlighting layer is not found, nothing is drawn and the page is exactly GitHub's.
- **Privacy and permissions.** It reads and rewrites only the page's own query. No request, no token, no new permission; the on/off choice (`ghstEnabled`) is the only thing stored, never a query.
