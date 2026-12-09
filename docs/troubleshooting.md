# Known limitations and troubleshooting

## Known limitations

- **GitHub's markup changes.** The extension injects into github.com's own pages and anchors on visible text, roles and ARIA attributes rather than class names, but a GitHub redesign can still hide a control until the extension is updated. When an anchor is not found, the feature shows nothing instead of a broken layout.
- **Personal-account Projects need a classic token.** Fine-grained tokens cannot read Projects v2 owned by a personal account; see [Create a GitHub token](setup.md#create-a-github-token).
- **One fine-grained token per owner.** Work across several organizations or accounts needs one token per resource owner.
- **Organizations may restrict tokens.** Approval requirements, SSO authorization or disabled fine-grained tokens make requests come back empty or `404`; **Test** in Settings tells which permission type is affected.
- **Rate limits.** Without a token, GitHub's anonymous rate limit applies and data may show a temporary error.
- **Quick jump is experimental** and off by default: it can take over a keyboard shortcut and its panel anchors on GitHub's own markup, so expect upkeep.
- **HTML preview runs the file's own scripts** in a sandboxed extension page with no access to the extension or to your GitHub session; the file can still load from or send data to external hosts, as it would if you opened it in your browser.
- **Chrome only.** It is a Manifest V3 extension for Chrome and Chromium browsers; the page may need a reload after installing or updating the extension.

## Troubleshooting

- **A feature does not appear.** Check it is switched on under **Settings → Features**, then reload the GitHub tab. After an extension update, reload open GitHub tabs too.
- **"Missing token" or empty data.** Add a token under **GitHub tokens** and press **Test**; private repositories and Projects need one.
- **"Unverifiable" on notifications.** Open the inbox's **Triage ▾** panel, **Coverage and permissions**: it says whether a token is missing, an owner cannot be read, or the optional notifications permission is absent. Counting beyond the loaded page needs a classic default token with the `notifications` permission (optional, from release 1.9.0); see [Optional: the notifications permission](setup.md#optional-the-notifications-permission-classic-token).
- **Quick jump shows only some of my work.** A token limited to selected repositories lists only the assigned issues, review requests and repositories it can reach (and a private repository needs the matching Issues or Pull requests permission): the two "All … on GitHub" rows open GitHub's complete lists. Add an owner token for that owner or widen the token's repositories, then press **Test** on its row. With no token saved the feature does nothing.
- **Data for one organization is missing.** Add an owner token for that owner, authorize it for SSO if required, then press **Test** on its row.
- **No Status, Standup signals or project memberships.** The token lacks Projects access: use the organization **Projects** permission, or a classic token with `read:project` for personal-account Projects.
- **Open raw log is missing.** It needs a concluded job, GitHub's own "View raw logs" link on the page (signed in) and a token that can read the repository's Actions logs: for a fine-grained token add **Actions: Read-only** and the repository, then save it (saving clears the old warning) and reload the job page. **Copy gh command** does not depend on any token. A job whose logs GitHub removed can still show the button; the click then says "Could not open log".
- **A page GitHub redesigned.** The feature stays hidden rather than breaking the page; please open an issue with the page URL.
