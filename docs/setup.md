# Token and setup guide

Install **GH Reloaded** from the [Chrome Web Store](https://chromewebstore.google.com/detail/gh-reloaded/nflpdflhgpnhlahgajbgbpbblniggpba), then open **Settings**: click the extension's toolbar icon, or from `chrome://extensions` → the extension's card → **Details** → **Extension options**.

Most features work on public repositories without a token. A token adds private repositories, Projects v2 data and higher rate limits.

Settings has two pages under an orange header. **Features** lists every feature once, in three groups (*Spot what needs attention*, *Act in fewer steps*, *See content better*), each with one **On** or **Off** switch; a feature that has settings also has an **Options** button that opens them in a panel on the right (press `Esc` or **✕** to close it). **GitHub tokens** is a guide in three steps, described under [Connect it](#connect-it). Old links to the former Advanced and Quick-create pages open the matching Options panel.

<picture><source media="(prefers-color-scheme: dark)" srcset="../screenshots/settings-features-dark.png"><img src="../screenshots/settings-features-light.png" alt="Features in Settings with individual switches and Options buttons"></picture>

_GH Reloaded v1.18.0 · Open Settings in a fresh profile to see the default switches in the first group._

## Create a GitHub token

Pick one of two supported token types: **A** (recommended) for most setups, **B** when your Projects are owned by a personal account.

### A. Fine-grained token (recommended)

Go to [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new) and set:

- **Resource owner** → the account or organization that owns the repositories (a token has exactly one resource owner).
- **Repository access** → *Only select repositories* → pick the repo(s) you want this on.
- **Permissions**, all **Read-only**, everything else stays at *No access*:

| Scope | Permission | Used for |
| --- | --- | --- |
| Repository | **Issues** | sub-issues, dependencies, org-level custom fields (Team / Business Value / Effort), My Issues, confirming a Quick assignment (read-only), Notification reason tags (mentions), Quick jump (lists the issues assigned to you), PR dependencies (optional: private targets and the issues a pull request closes) |
| Repository | **Pull requests** (and **Commit statuses** or **Checks** for the checks rollup) | PR triage, Linked PR status, Notification reason tags (review requests and mentions), Quick jump (lists the pull requests that ask for your review), PR dependencies (optional: private pull requests) |
| Repository | **Contents** | **HTML preview** and **Image gallery** of files in private repos (public repos work without a token) |
| Repository | **Actions** (optional) | **Open raw log** of the Actions log shortcuts; without it that button stays hidden and everything else works |
| Repository | **Metadata** | added by GitHub automatically; Quick jump (lists your most recently active repositories) |
| Organization | **Projects** | Projects v2 Status, Standup mode, My Issues project memberships |

Click **Generate token** and copy it immediately — GitHub shows it exactly once.

Already have a token? Quick jump needs no new permission: it reads with Issues, Pull requests and Metadata. A token limited to selected repositories shows only the assigned issues, review requests and repositories it can reach; the two "All … on GitHub" rows open GitHub's complete lists. **Notification reason tags** needs no new permission, but a token limited to selected repositories shows *Unverifiable* on inbox rows from other repositories. Open the tag's panel: it names the permission (Pull requests: Read or Issues: Read) and links to Settings → GitHub tokens, where **Check a specific repository** with one of those repositories shows whether the token can read it.

Two GitHub limitations to know about:

- **Organization** permissions only appear when the resource owner is an organization. A fine-grained token cannot read Projects owned by a personal account: for those, use a classic token (B). Without it the features that depend on them degrade (no Status, Standup signals or project memberships) while the rest keeps working.
- A fine-grained token has one resource owner, so work across several owners (organizations or personal accounts) needs one token per owner, see [Connect it](#connect-it).

If the organization requires approval for fine-grained tokens, the token you create may show as *pending* until an organization owner approves it, and requests to that organization's data can come back empty or `404` until then, since GitHub doesn't otherwise reveal that the resource exists. If the organization has disabled fine-grained personal access tokens altogether, it does not appear in the **Resource owner** list and you cannot create a token for it: ask an organization owner to allow fine-grained tokens, or use a classic token.

### B. Classic token (Projects owned by a personal account)

Use this when the Projects you want to read belong to your personal account, which fine-grained tokens cannot read. Go to [github.com/settings/tokens/new?scopes=read:project,public_repo&description=GH%20Reloaded](https://github.com/settings/tokens/new?scopes=read:project,public_repo&description=GH%20Reloaded) and tick:

- `read:project` — read access to Projects v2.
- `public_repo` — GitHub's GraphQL API requires it for the issue and status data the Projects features read. The extension only reads, but the scope itself is broad: GitHub defines it as read and write access to code, commit statuses, repository projects, collaborators and deployments of every public repository your account can reach.
- `repo` — instead of `public_repo`, only if you also need private repositories (issues, sub-issues, dependencies, HTML preview). Tick it yourself on the same page: it is broad, it also grants write access to every repository your account can reach.

The extension only reads, but a leaked classic token could do more than a fine-grained one, so prefer A whenever it covers your setup, and leave `repo` off unless you need private data. One classic token covers every owner you can reach, so you do not need one per owner.

If an organization enforces SSO, open [github.com/settings/tokens](https://github.com/settings/tokens) and use **Configure SSO** next to the token to authorize it for that organization; otherwise GitHub answers with empty results or `404`.

### Optional: the notifications permission (classic token)

Triage and Tags work on every notification GitHub shows on the page with no token at all (review requests and mentions need a token that can read the owner's pull requests and issues, see above). Counting **beyond the loaded page** ("Beyond this page", from 1.9.0) is optional and needs more: GitHub only lets a **classic default token with the `notifications` permission** (or `repo`, which already covers it) read your full notifications list. A fine-grained token cannot, and that is GitHub's rule, not a setting you missed: nobody is asked to switch, and everything on the loaded page keeps working.

To add it, open [Developer settings → Tokens (classic)](https://github.com/settings/tokens), choose the token you use as the default one here, tick `notifications` (do not tick `repo` for this: it gives far more than this needs, and if the token already has `repo`, change nothing), save, authorize it for SSO if your organization requires it, then press **Test** on the token's row. Settings → GitHub tokens has a **Notifications** block that shows the check ("Your full notifications list"), what each notifications feature needs and these steps; the Triage panel's **Coverage and permissions** section and one line in the inbox say, in plain words, which limit applies and what to do.

## Connect it

Back in the extension's Settings page, open **GitHub tokens**. It is a guide with three steps for the default token: **1 Create a token on GitHub** lists the five permissions, all Read-only, and for each one the features that use it (the list is generated from the extension's own feature table, so a new feature appears there by itself; a feature that only uses a permission optionally says so), **2 Paste it here** adds or edits the default token (paste the `github_pat_…` or `ghp_…` token, **Save**), and **3 Check what works** presses **Test**. Under the steps, **Your tokens** lists the default token with its state, and a collapsed **More** holds the tokens for other owners (**+ Add token for another owner**), the **Notifications** block, the classic tokens and the full permission list, and the SSO note. Under **What works without a token**, the step says what each feature does with no token.

<picture><source media="(prefers-color-scheme: dark)" srcset="../screenshots/token-settings-dark.png"><img src="../screenshots/token-settings-light.png" alt="The three steps in GitHub tokens before adding a token"></picture>

_GH Reloaded v1.18.0 · The GitHub tokens page lists the permissions each feature uses before you connect an account._

When the default token is tested and works, the steps fold into **Your token works** with the time of the last test and `n of n OK`; **What each permission is for** lists each permission with its status. The guide describes the default token only: a token saved for another owner never changes it. The state of an owner token only appears on its own row, in its own banner (**Edit token**) and, as a count, in the title of **More**.

**Test.** One press checks, one permission type at a time, what the token can read: repository contents, pull requests, issues, Projects and Actions logs (the last one is optional, no feature reads it today). It sends at most 7 read-only requests to `api.github.com` (identity, one listing of a private repository, one request per type; Projects is a single read-only GraphQL query chosen by token and owner) and uses only that row's own token, never another one. Repository types are proven on a **private** repository the token itself lists, because a public repository answers without any permission; with none, they are shown as *Not verified*, never as available. The result shows each type as *Available*, *Access denied* (only when GitHub's answer proves it), *Not verified* (empty or ambiguous answer, SSO, an organization's token policy: no permission is blamed), and a summary such as `4 of 5 OK`. Nothing runs on page load. On the **default** token, **Test** adds one more read-only request, to your notifications list (`GET /notifications?per_page=1`), for the optional notifications permission above: at most 8 requests in all, and an owner token still sends at most 7. A fine-grained default token is not asked (it is shown as *Not verified*: only a classic token can read that list), and the check counts in the `4 of 5 OK` summary only when it is proven (*Available* or *Access denied*).

The row then shows a state: **Works** (every type a feature you turned on needs is not denied and at least one is proven), **Missing permissions** (a type a feature you turned on needs is denied), **Not working** (GitHub rejects the token), **Can't verify** (nothing could be proven, for example SSO or no private repository), **Not tested** or **Not set**. A permission only an optional type needs never makes a token *Missing permissions*; the optional notifications permission makes the default token *Missing permissions* only when GitHub proves it is absent while Triage or Tags is on, and the warning then says it is available from release 1.9.0 and that everything else keeps working. The outcome is kept as codes in `chrome.storage.session` only (no answer text, no token, no repository name) and is cleared when the browser closes or the token is replaced.

**Missing-permission warning.** When a feature you turned on needs a type that the default token's last test shows as denied, a banner at the top names the features that are on (three at most, then "and N more") and the permission, for example "Dependency graph, Standup mode and My Issues by project need Projects: Read-only", marks that permission *Missing* in step 1 and offers **Fix it in step 1**, **Test again** and **Later** (hides it until you reload the page). A token that was last tested before a feature you use checked a permission shows the same banner as *may need*, marks nothing missing and only offers **Test again**: press it to find out. "GH Reloaded {installed version} uses Pull requests (Read-only) for Linked PR status: …" is in **Show which permissions are missing and why**. A banner for a token of another owner names the token and offers **Edit token**; one that only concerns the optional notifications permission keeps **How to add it**.

**Edit panel.** **Edit** (on a row, or in step 2) and **Add token** open a 420 px side panel beside the list (a full-page sheet below 1024 px that keeps the keyboard inside it and closes with **✕** or `Esc`) with the name, the owner, the token, a **Which token is used** box and **Test**, **Discard changes** and **Save** in one row for the values in the panel: a replaced token, a changed owner or a new token is tested from memory and nothing is written until **Save**. A saved token is never shown again: the panel shows *Saved* and **Replace token**.

**Check a specific repository.** For a repository the automatic test cannot reach, **Check a specific repository** (in a result and in the panel) opens a form where you name a repository (required) and optionally an issue, a Projects v2 URL and a private file, then **Run checks** sends at most five read-only requests (authentication, the repository's issues, the repository's pull requests, and the optional project and file) with that token (a token typed in the panel is used as typed). Results are reported as *Available*, *Access denied*, *Not verified*, *Not checked* or *Temporary error* and are never stored. A Projects URL under `/users/<login>/projects/<n>` is owned by a personal account: a fine-grained token cannot read it, so any result other than *Available* points to a classic token with the `read:project` scope.

Working across several repository owners — organizations or personal accounts — that need their own token? **+ Add token** for each, with that owner's login (e.g. `acme`; a pasted `https://github.com/acme` works too). A request always uses the token of the repository's owner, falling back to the default token — never by trying every saved token in turn; with no default set, owners without a token of their own are read anonymously. A saved token is never shown again, not even in part.

## Install unpacked (development and manual testing)

To run the code from this repository instead of the Store version:

1. Clone this repo.
2. Open `chrome://extensions`, enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** → select the repo folder.
4. Open **Settings** as above and connect a token.
