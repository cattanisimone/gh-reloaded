# Image gallery

Browse the images of the current folder in a lightbox from a repository image file page. The user-facing description lives in [What users see](#what-users-see) below.

## What users see

On a repository image file page (PNG, JPEG, WebP, GIF, and SVG in its Preview view), browse the other images of the same folder in a lightbox, without going back to the folder listing.

- A small neutral **Gallery** button is the first control of the file header's action group. It opens the images directly in the current folder, on the same repository and ref, in the order GitHub lists them, starting from the file you are on. When the header has no room for it (for example when GitHub folds its file actions into a menu on a phone), **Gallery** moves to its own band under the header row and the file content moves down.
- **Open automatically** (Settings → Features → Image gallery → Options, on by default) opens the gallery as soon as you open an image file page. The button stays either way; switching the feature off removes both.
- The lightbox shows the image scaled down to fit (never enlarged), its name, a counter such as `3 of 8`, previous and next, close, and **Open file on GitHub**. Arrow keys change image, Esc closes, navigation is circular, and GitHub's single-key shortcuts do not reach the page while it is open. Browsing never changes the URL or the history; closing restores the page, scroll position and focus. On a phone the lightbox fills the screen, with previous, **Open file on GitHub** and next in its bottom row.
- **Open file on GitHub** is a normal same-tab navigation to the selected file. The gallery does not reopen for that one navigation; the exception is kept in the extension's memory only and nothing is saved for it.
- The folder list comes from the page's own data when it is valid for the URL, otherwise from the GitHub API through the shared client. When it cannot be read, the native preview is untouched, **Gallery** is inactive and a notice in the header says why (rate limit, a private repository with no token that applies, an unreadable list, a file that is not in the list, or a very large folder whose list may be incomplete). It never says the folder is empty and never claims a permission it cannot prove.
- Images are shown through GitHub's own image URL in your browser, with no token attached. If one cannot be shown, a neutral message appears; a specific one ("no longer available", "may be damaged") only when that is proven.

<picture><source media="(prefers-color-scheme: dark)" srcset="../../screenshots/image-gallery-dark.png"><img src="../../screenshots/image-gallery-light.png" alt="Lake Loop, the second of three trail maps, with previous and next arrows"></picture>

_GH Reloaded v1.18.0 · The counter shows the current position in the folder._

Open the middle image in a folder with three SVG files in Preview mode. Use the left and right arrow keys to browse the folder and Esc to exit.

Needs no new permission: public repositories work without a token, and a private repository uses the token already documented for HTML preview (**Contents: Read-only**, or `repo` for a classic token).

## How it is built

- `model.js` — pure rules (routes, supported extensions, the folder set, listing-state precedence, wording, href encoding), shared with the unit tests.
- `content.js` — the Gallery button and its notice in the file header, the lightbox, keyboard handling, SPA navigation and cleanup.
- `content.css` — Primer-native button and a light/dark lightbox, a full-screen sheet at 767px and below.
- `../../background/image-gallery.js` — the `GHIG_LIST`, `GHIG_PROBE`, `GHIG_SUPPRESS` and `GHIG_CONSUME` messages (Contents API through the shared client, and the memory-only one-navigation suppression).

Settings keys: `ghigEnabled` and `ghigAutoOpen`, both on by default. Tests: `test/unit/image-gallery-*.test.js`, `test/e2e/image-gallery*.spec.js`.
