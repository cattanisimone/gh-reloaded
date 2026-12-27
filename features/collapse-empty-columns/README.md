# Collapse empty board columns

On a GitHub Projects **Board** (kanban) view, shrinks every empty column to a 40px strip that reopens on click, Enter or Space. Off by default; switched from Settings → Features. No request, no write to GitHub, no token and no new permission.

<picture><source media="(prefers-color-scheme: dark)" srcset="../../screenshots/collapse-empty-columns-dark.png"><img src="../../screenshots/collapse-empty-columns-light.png" alt="A wide Todo column with two draft cards beside narrow vertical In Progress and Done strips"></picture>

_GH Reloaded v1.16.0 · Empty columns collapse to strips. Select a strip to expand it._

## What users see

On a GitHub Projects **Board** (kanban) view, shrinks every column that has no items to a 40px strip — status dot, the count `0`, the title written vertically and a chevron — so the columns that hold the work sit next to each other instead of across a row of empty space. Columns with items are not changed, and nothing is hidden: a strip is a button (`aria-expanded="false"`, named "<title>, 0 items. Expand column") that opens its column on click, Enter or Space and keeps it open until the next board load. A strip never changes width while a card is being dragged. A column whose last card has just left becomes a strip once the drag is over and the pointer is outside it, and a strip that gets an item by another path (another user, the side panel) opens at once. If every column is empty nothing collapses, and a column whose count cannot be read (a view that shows only a field sum, for instance) is treated as not empty, so the setting then looks inert. On a board grouped by a field a column collapses only if it is empty in every lane. There the strip's header cell shows the dot and the count, and the vertical title and chevron sit in its cell of each group lane, so the shared header row is never taller than with the setting off. Works with Full-width board and Standup mode. Off by default; switch it on in Settings → Features. It reads only what the page already shows: no request, no write to GitHub, no token and no permission.

## What it does

- A column is **empty** when its header count reads `0` (also `0 / 5` with a column limit) and no card is rendered in it. On a grouped board (Group by) it must be empty in every lane. A count that cannot be read (missing, a field sum such as `Effort: 3`, `1k`) means not empty. If every rendered column is empty, nothing collapses. If a grouped board's lanes are there but no header count can be read, nothing collapses on that board.
- An empty column becomes a strip: GitHub's own column frame narrowed to 40px (so its border, fill, radius and the 8px gap stay GitHub's), with the status dot and count pill cloned from the header, the title written bottom to top (ending in "…" when it is too tall; the full title is the tooltip and in the accessible name) and a chevron. The strip is one button, in the header row only, so a keyboard user gets one tab stop per column. Everything GitHub draws in the column stays in the DOM, hidden, and returns unchanged when the column opens.
- On a board grouped by a field, every column header shares one row, so a strip's header cell must stay as short as the other headers: the strip frame is size-contained (`contain: size`), so nothing GitHub renders inside it, such as the column description, can make the row taller than with the setting off. The header cell then holds the dot and the count only; the vertical title and the chevron sit in the strip's cell of each group lane (not a second tab stop; a click on it opens the column, and it takes no pointer events while a card is dragged).
- Click, Enter or Space opens the column; it stays open until the next board load (a reload, or any change of the project or view path).
- Dragging: GitHub's drag and drop (dnd-kit) marks the card being moved `aria-pressed="true"`. While a card is held, no strip changes width, and the extension sends no `resize` event (dnd-kit cancels a drag on one); one follows when the drag ends. To drop a card into an empty column, open its strip first. (The planned "open on hover" and "open every strip when a drag starts" were both tried on the live board and did not give GitHub's drop the right target; see the pull request.)
- A column that has just lost its last card stays open during the drag and while the pointer is inside it, and becomes a strip a moment after the drag ends, or about 600ms after the pointer has left it. A strip whose count becomes 1 or more by any other path opens at once.
- Width changes take 150ms (a registered `--ghce-w` length moves between the column's width and 40px); with `prefers-reduced-motion: reduce` they are instant.
- Works with Full-width board (the strip stays 40px) and with Standup mode. Only the columns GitHub renders are touched; hidden columns stay hidden. Table and Roadmap layouts, repository boards and every other page are untouched.
- Turning the setting off restores every column at once.

## Known limitations

- A view that hides the column count, or shows only a field sum next to it, never collapses (the safe reading of an unreadable count).
- Repository boards (public preview) and classic projects are not covered.
- A strip is not a column drag handle: open it to reorder the column.
