# Specs in a repository

How a project's specs go to a connected Git repository as a pull request, and how they come back, for support and for
the web app's help link. The service and its API are the "Repository sync" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#repository-sync) (SPC-13).

The repository layout is the exchange format of the desktop app, the agents and the Conductor: they read specs from
the repository, and the browser edits them in the database. Export sends the browser's text to the repository as a
pull request the team reviews; downloads give the same files without a repository.

## The layout

The roots are the connected repository's **Specs folder** and **Steering folder** (SPC-01; `.nexgile/specs` and
`.nexgile/steering` unless changed when the repository was connected).

| Document | File |
|---|---|
| A feature spec's requirements, design and tasks | `<specs folder>/<slug>/requirements.md`, `design.md`, `tasks.md` |
| A bugfix spec's bugfix, design and tasks | `<specs folder>/<slug>/bugfix.md`, `design.md`, `tasks.md` |
| The spec's phases and approvals | `<specs folder>/<slug>/workflow.json`, as the desktop app writes it (two-space JSON and a newline), without the desktop's session id |
| Product and steering documents | `<steering folder>/<name>.md`, front matter included |
| System design documents | `<steering folder>/design-<name>.md` |

Each Markdown file is the document's text byte for byte, without pending suggestions: a suggestion becomes part of the
file once someone accepts it. The spec's folder name is its slug, which never changes.

An export writes nothing else. A file under `.github/`, a path with `..` or a `.git` folder, a symlink, or anything
outside the two folders is refused (`path_not_allowed`) before anything reaches the repository, whatever the folders
were set to.

## Export

**Export to repository** on a project (Editors, Admins and Owners) picks the connected repository, the specs (all of
them when none is picked), whether to include the product and steering documents, the base branch (the repository's
default branch unless changed) and the pull request's title.

1. Before anything is written to the repository, the export checks the files: a file that looks like it holds a
   password, key or token stops it (`secret_in_export`, naming the file and line, never the value); a file someone
   changed in the repository since the last sync stops it too (`repository_changed`, naming the files), unless the
   person chooses to overwrite them. "Changed" means the repository's file is neither what the export writes, nor
   the text both sides last agreed on, nor a file an earlier export committed.
2. Each document gets an **Export** version (see [versions](versions.md)), so the history shows what was sent.
3. The files go in one commit, `Specs: update <specs> from Nexgile Specs (export <id>)`, on a new branch
   `nexgile/specs/<project key>-<yyyymmdd-hhmm>` (UTC), and a pull request opens against the base branch.
4. While the project's last export pull request for that base branch is still open and nobody pushed to its branch,
   the next export adds its commit to that branch and updates the pull request's description instead of opening
   another. If someone pushed to the branch, the export never writes over their commit: it opens a new branch and
   pull request.

The pull request's description lists each file with the document revision it holds, the phases approved and who
approved them (display names, never email addresses), the number of work items and their keys, the spec grammar's
findings (they do not stop the export) and a link back to the project. It never holds comments.

**What an export publishes.** The documents' text, the workflow (phases and approval state), approvers' display names
and work item keys go into the customer's repository on GitHub, where everyone with access to that repository can
read them, and stay in its history after the pull request is closed.

### Limits

- 10 exports an hour per project (`rate_limited`, with the time to wait).
- One export at a time per project and repository: a second person pressing **Export** meanwhile is told who is
  exporting (`export_running`). An export that has not moved for 15 minutes (its server stopped) is marked failed
  (`abandoned`) by the next export or within the hour, which frees the repository again.
- 200 specs and 2,000 files per export or archive; archives up to 50 MB.
- Every limit is in [docs/cloud/limits.md](../cloud/limits.md).

### When GitHub says no

| Answer | What happened | What to do |
|---|---|---|
| `conflict`, `installation_suspended` or `installation_removed` | The organisation's GitHub App installation is suspended or was removed | An organisation admin reconnects GitHub (Settings, Git) |
| `conflict`, `repository_removed` | The repository was removed from the installation | Add it back to the installation, or connect another repository |
| `not_found`, `base_branch_not_found` | The base branch does not exist | Pick another base branch |
| `unavailable`, `github_rate_limited` or `github_unavailable` | GitHub is limiting calls or failing | Try again later; a short limit is waited out within the export |
| `conflict`, `github_refused` | GitHub refused a call (for example branch protection) | The export's details name the call and GitHub's status |

An expired GitHub token is renewed once during the export without anyone noticing. A deploy during an export does not
lose it: it carries on from the last step it finished, and opens exactly one pull request.

## Downloads

Anyone who can read a spec can download it, also while exports are turned off:

- **Download** on a document: its Markdown as `<kind>.md` (`<name>.md` for a product or steering document).
- **Download spec**: a zip of the spec's files at their repository paths, `workflow.json` included (`<slug>.zip`).
- **Download project**: a zip of every spec and the product, steering and system design documents
  (`<project key>.zip`).

A zip holds exactly the paths and bytes an export would commit, with the folders of the project's first connected
repository (or the defaults). The credential check applies as for an export. Each download is recorded in the
project's activity and the audit log, with the number of files and bytes.

## Turning it off

The kill switch `specs.repo_sync` ([kill switches](../runbooks/kill-switches.md#specspr_sync-specsrepo_sync)) stops new
exports (403 `feature_disabled`) and fails queued ones before they reach GitHub. Downloads keep working.
