# Specs in a repository

How a project's specs go to a connected Git repository as a pull request, and how they come back by import, for support and for
the web app's help link. The service and its API are the "Repository sync" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#repository-sync) (SPC-13).

The repository layout is the exchange format of the desktop app, the agents and the Conductor: they read specs from
the repository, and the browser edits them in the database. Export sends the browser's text to the repository as a
pull request the team reviews; downloads give the same files without a repository.

## The layout

The roots are the connected repository's **Specs folder** and **Steering folder** (SPC-01; `.nexgile/specs` and
`.nexgile/steering` unless changed when the repository was connected, under **Folders for this project's own specs**). Neither can be `.github` or `.gitlab` or a folder in them,
where an export writes nothing, and the steering folder cannot be the specs folder or lie in it, where its files would be read as specs.

| Document | File |
|---|---|
| A feature spec's requirements, design and tasks | `<specs folder>/<slug>/requirements.md`, `design.md`, `tasks.md` |
| A bugfix spec's bugfix, design and tasks | `<specs folder>/<slug>/bugfix.md`, `design.md`, `tasks.md` |
| A spec's API contracts ([API contracts](api-contracts.md)) | `<specs folder>/<slug>/api/<file name>`, byte for byte (YAML or JSON, up to 2 MB) |
| The spec's phases and approvals | `<specs folder>/<slug>/workflow.json`, as the desktop app writes it (two-space JSON and a newline), without the desktop's session id |
| Product and steering documents | `<steering folder>/<name>.md`, front matter included |
| The project's agreed terms ([terms](terms.md)) | `<steering folder>/glossary.md`, unless a project document has that path |
| System design documents | the document's export path: `<steering folder>/design-<name>.md` unless set otherwise when it was made ([design documents](design-documents.md)) |
| Project skills | `.nexgile/skills/<name>/SKILL.md`, whatever the two folders are: where the desktop app reads a repository's skills; the front matter's `name` line is set to the skill's name ([skills](skills.md)) |
| Feature documents | `.nexgile/features/<name>.md`, whatever the two folders are ([features](features.md)) |
| The pages of Knowledge that everybody in the project may read, when the export has them | `.nexgile/knowledge/<folders>/<name>.md`, a page with others below it as the `index.md` of its folder, whatever the two folders are ([knowledge](knowledge.md#knowledge-in-an-export)) |
| Where the spec's requirements come from | `<specs folder>/<slug>/sources.json`, only for a spec with [sources](sources.md) ([below](#sources)) |
| Who signed the spec's approvals | `<specs folder>/<slug>/signatures.md`, only for a spec with [signatures](signatures.md), with the SHA-256 of each text that was signed. An import leaves it alone: a signature is given in Nexgile and nowhere else |
| The project's folders ([spec folders](spec-folders.md)) | `<specs folder>/contents.md`, the index with links, and `<specs folder>/contents.json`, the same for programs; only for a project with folders ([below](#folders)) |
| The images of a spec's documents | `<specs folder>/<slug>/assets/<attachment id>-<name>` ([attachments.md](attachments.md)) |

Each Markdown file is the document's text byte for byte, without pending suggestions: a suggestion becomes part of the
file once someone accepts it. The spec's folder name is its slug, which never changes. The one change: an image of a
spec's document, which the platform stores as `![…](/api/v1/orgs/<organisation>/attachments/<id>)`, is written as
`![…](assets/<id>-<name>)` and its file is committed at that path beside the document, so the picture shows on GitHub
and stays with the text. `<name>` is the file's name with every character outside `A-Z a-z 0-9 . _ -` turned into
`-` (at most 80 characters), so `../../.github/workflows/x.yml.png` is written as
`assets/<id>-github-workflows-x.yml.png` inside the spec's folder. An image of another organisation or another project,
or one whose file is gone, keeps its address. Product, steering and system design documents keep their addresses too.
An export adds and updates files and never deletes one: an image taken out of a document stays in the spec's
`assets/` folder until someone removes it in the repository. An import reads only the images a document links to, so
such a file is never brought back.

An export writes nothing else. A file under `.github/`, a path with `..` or a `.git` folder, a symlink, an `assets/`
file whose name is not `<attachment id>-<safe name>`, or anything outside the two folders (other than a system design
document's own export path, a `.md` file outside the specs folder, a skill's `.nexgile/skills/<name>/SKILL.md`, a
feature's `.nexgile/features/<name>.md` and what lies in `.nexgile/knowledge/`) is refused (`path_not_allowed`) before anything
reaches the repository, whatever the folders were set to. An export to a repository writes the system design documents
of that repository and those that belong to none.

### Folders

Spec folders stay where they are, one for each spec right under the specs folder, whatever folder of the
[specification](spec-folders.md) a spec is in: branches, links and coding agents name those paths. The structure is written beside them:

- **`contents.md`** is the index for people: the folders with their numbers and lines, and in them every spec and document as a
  link that works on the Git server. What this export does not take and the repository does not have yet is named without a link.
- **`contents.json`** is the same for programs. A spec is named by its folder, a document by its path in the repository:

```json
{
  "version": 1,
  "contains": [
    {
      "folder": "Shop",
      "about": "What a buyer sees.",
      "contains": [{ "spec": "cart" }, { "folder": "Money", "contains": [{ "spec": "payments" }] }]
    }
  ]
}
```

An export with the project documents, and the download of the whole project, write both; an export of chosen specs without them does
not. The folders are changed in Nexgile: the next export writes the two files again. A `contents.md` or `contents.json` that an
export did not write is never written over without asking (`repository_changed`).

### Sources

`sources.json` holds the [sources](sources.md) of a spec's documents that count, so the link between a requirement and
the file it rests on is reviewed and kept with the requirement:

```json
{
  "version": 1,
  "documents": {
    "requirements": [
      {
        "id": "0198…",
        "anchor": "1.2",
        "anchorText": "WHEN a buyer asks within 14 days THE SYSTEM SHALL refund the whole price",
        "kind": "knowledge",
        "file": { "id": "0197…", "version": 3, "sha256": "9f2c…", "name": "refund-policy.docx" },
        "headings": ["Refunds"],
        "quote": "Buyers may ask for a refund within 14 days of the purchase.",
        "quoteSha256": "41ab…"
      }
    ]
  }
}
```

- `kind` is `knowledge`, `attachment`, `web`, `work_item`, `comment`, `statement`, `ticket`, `code`, `frame`, `shared` or `conclusion`.
  `anchorText` finds the place again when the text was renumbered.
- **Lines of code** ([rule-evidence.md](rule-evidence.md)) are written as `"code": { "repository": "acme/shop", "path":
  "src/billing/refund.ts", "lines": { "from": 41, "to": 43 }, "commit": "c0ff…" }`, with `routine` and `part` when they
  were given, and never the code itself: it is in the repository already.
- **A frame in Figma** ([figma-frames.md](figma-frames.md)) is written as its `url` with the frame's name as `label`, and
  never what it showed.
- **A ticket in Jira, or a comment of it** ([jira.md](jira.md#comments-and-attached-files)) is written as its `url`, with the key
  and the number of the comment as `label` (`SHOP-14 #3`) and the `quote`. Who wrote it is not written.
- **A requirement that another project shares** ([shared-requirements.md](shared-requirements.md)) is written as `"shared": {
  "project": { "key": "SEC", "name": "Security programme" }, "requirement": "REQ-SEC-003", "title": "Session timeout",
  "version": 2 }`. An import names it and does not follow it: later versions of that project do not ask here.
- **The features** have one file, `.nexgile/features/sources.json`, written only when one of them has a source. In place of
  `documents` it has `features`: the entries by the feature's file name. A line of code and a conclusion of a feature have
  `wording`, a hash of the words they were named for, and `confirmed` lists by feature the rules a person confirmed, each
  with a seal ([rule-evidence.md](rule-evidence.md#in-a-repository)).
- **A file that not everyone who reads the project may read** is written as `"restricted": true`, with its id, version
  and hash and without its name, headings and quote; so is a file attached to somebody's chat. No person is named.
- Sources that wait with a suggestion are not written, as the suggestion's text is not.
- A reason that was kept from **Why?** beside a rule ([rule-evidence.md](rule-evidence.md)) is not written: it has the words of
  commits, pull requests and tickets, and others may read the repository. Nor is a value of a configuration table
  ([config-tables.md](config-tables.md)).
- Only specs have this file: product, steering and system design documents are exported without their sources.

Edit it by hand only to take an entry out before an import. An import adds and never takes away, so an entry removed
from the file stays a source here.

### The language of a document

A requirements document or a bug report in German or French says so in its front matter (LNG-3), which is part of the
file like the rest of its text:

```markdown
---
language: de
---

# Anforderungsdokument: Kasse
```

A project whose documents are in English writes none, so its files are as they always were. The export writes the line,
an import reads it back byte for byte, also into a project of another language, and the desktop app and a coding agent
read the document's language from it ([Languages](checks.md#languages)). Design documents and task lists have no such
line: they follow their spec's requirements. A file whose `language` is none of the three is imported as it is, and the
checks say so (`SPEC_LANGUAGE_UNKNOWN`).

## Export

**Export to repository** on a project (Editors, Admins and Owners) picks the connected repository, the specs (all of
them; on a spec's page that spec or all), whether to include the product, steering and design documents, the skills and the
features, whether to include the pages of [Knowledge](knowledge.md#knowledge-in-an-export) (not unless somebody says so), the base
branch (the repository's default branch unless changed) and the pull request's title.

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
   pull request. It does the same when the base branch changed one of the files since that branch began, because the
   older pull request could no longer be merged: that is so after an import that took in a change of the base branch.
   The host is asked each time whether the older one is still open, so a merge that Nexgile has not heard of yet
   counts. An older pull request that stays open is named in the new one's description, for a person to close.
5. When nothing changed since then, no commit is added. When the base branch has every file already as it is here, no
   pull request opens, and the export says so (`already_in_repository`).
6. When the repository's host does what it is asked and its answer is lost, the next try looks for it: the commit that
   stands on the branch with this export's own text is the one it goes on with, and no second branch or pull request is made.

The pull request's description lists each file with the document revision it holds, the phases approved and who
approved them (display names, never email addresses), the number of work items and their keys, the spec grammar's
findings (they do not stop the export) and a link back to the project. It never holds comments. The files come last,
because Azure DevOps takes 4,000 characters of a description and the skills of a project alone can fill them.

**What an export publishes.** The documents' text, the workflow (phases and approval state), approvers' display names
and work item keys go into the customer's repository on GitHub, GitLab, Azure DevOps or Bitbucket, where everyone with access to that repository can
read them, and stay in its history after the pull request is closed.

### Limits

- 10 exports an hour per project (`rate_limited`, with the time to wait). One that is refused at once does not count.
- One export at a time per project and repository: a second person pressing **Export** meanwhile is told who is
  exporting (`export_running`); while an import from that repository is applied, an export waits for it too. An export that has not moved for 15 minutes (its server stopped) is marked failed
  (`abandoned`) by the next export or within the hour, which frees the repository again.
- 200 specs and 5,000 files per export or archive (images included); the images of one export or archive add up to
  100 MB at most (`limit_reached`); archives up to 50 MB.
- Every limit is in [docs/cloud/limits.md](../cloud/limits.md).

### When GitHub says no

| Answer | What happened | What to do |
|---|---|---|
| `conflict`, `installation_suspended` or `installation_removed` | The organisation's GitHub App installation is suspended or was removed | An organisation admin reconnects GitHub (Settings, Git) |
| `conflict`, `repository_removed` | The repository was removed from the installation | Add it back to the installation, or connect another repository |
| `conflict`, `repository_archived` | The repository is archived on its Git host, so nobody can write to it. The page says so beside it and offers no **Export**; **Import** reads it as before | Take it out of the archive on the host, or connect another repository |
| `not_found`, `base_branch_not_found` | The base branch does not exist | Pick another base branch |
| `conflict`, `repository_not_there` | The host no longer has the repository, or the connection may not read it | An owner or admin looks at the connection in the Git settings |
| `unavailable`, `github_rate_limited` or `github_unavailable` | GitHub is limiting calls or failing | Try again later; a short limit is waited out within the export |
| `conflict`, `github_refused` | GitHub refused a call (for example branch protection) | The export's details name the call and GitHub's status |

For a GitLab repository the export and the import answer `gitlab_refused`, `gitlab_unavailable`, `gitlab_rate_limited` and
`gitlab_access_unavailable` ([Git hosts](../cloud/git-hosts.md#spec-export-as-a-merge-request)). For one on Azure DevOps they are
`azure_devops_refused`, `azure_devops_unavailable`, `azure_devops_rate_limited` and `azure_devops_access_unavailable`
([Git hosts](../cloud/git-hosts.md#files-exports-and-drift-checks)), and on Bitbucket the same with `bitbucket_`, with
`bitbucket_scope_missing` for a token that may not write ([Git hosts](../cloud/git-hosts.md#bitbucket)).

An expired GitHub token is renewed once during the export without anyone noticing. A deploy during an export does not
lose it: it carries on from the last step it finished, and opens exactly one pull request.

## Import

**Import from repository** on a project (Admins and Owners) picks the connected repository and a branch or
commit (the default branch unless changed), and optionally some folders or files, one on a line. Nothing changes until the preview
is applied.

**The preview** reads the repository's tree once and lists every file of the spec folders and the steering folder,
the features, the skills and the [system design documents](design-documents.md#where-it-is-exported) with what applying would do:

| Result | Meaning |
|---|---|
| `new` | A spec or steering document the project does not have yet: applying makes it with the repository's text. The spec is named as the title of its requirements or bug report says when its folder was named after that, else as its folder |
| `unchanged` | The same text on both sides, or only the browser changed it since the last sync |
| `fast_forward` | Only the repository changed it since the last sync: its text replaces the document's |
| `tasks_status_only` | `tasks.md` whose repository side changed only check marks (and `_Branch:_` lines): each changed task's state is written over the browser's text, so a title edited in the browser meanwhile stays, and the task's work item follows (a ticked task becomes Done) |
| `merged` | Both sides changed different parts: the two are merged line by line |
| `conflict` | Both sides changed the same part differently, or the document was never synced with this repository and the texts differ: each conflicting region shows both sides |
| `refused` | Not imported, with the reason below |

"The last sync" is the text both sides last agreed on: what an export's pull request committed once it is merged
(GitHub tells the service when a pull request of an export branch is merged), or what the last import read.

A file is refused, and the rest imported, when it is larger than 512 KB (`too_large`; its bytes are never read), a
folder or file name the layout does not allow (`invalid_name`: spec folders are lowercase words with hyphens), a
symlink or submodule (`not_a_file`), another file inside a spec folder (`unknown_file`), not UTF-8 text
(`invalid_text`), a `workflow.json` that does not parse (`invalid_workflow`), a spec folder whose type differs from the
spec here (`type_changed`), or a document approved here that the import would change (`document_locked`: reopen its
phase first), or a `sources.json` that is not a list of sources (`invalid_sources`) or is larger than 8 MB, or a `contents.json` that does not hold
folders as an export writes them, or more or deeper ones than a project can have (`invalid_contents`). A file of the steering folder is matched with the document last synced from that path first, then with
the system design document exported to it (or the older `design-<name>.md` of the system design document `<name>`),
then with the product or steering document of its name. A new file whose front matter says `kind: system-design`
becomes a system design document (its scope from `scope:`, overview when there is none; the category that `category:` names is made when the
project has none of that name) exported to that path; any
other new file becomes a steering document. A new document is titled by its first `# ` heading (its file's name when it has none).
A file over 256 KB is `too_large`; a new one whose name or path a document deleted here in the last 30 days still holds is
`name_reserved` (restore the document, or wait), and one whose place another document has `name_taken`. The desktop's steering editor writes front matter with only its four
keys, so a design file edited there loses `kind`: the sync match keeps it a system design document, and the preview
says "kind taken from the earlier export".

**System design documents elsewhere.** A system design document can be exported to any folder
([where it is exported](design-documents.md#where-it-is-exported)). The import reads those of the project wherever they are. A new one is found
by its front matter (`kind: system-design`) anywhere below the steering folder, and in any other folder that is named under
**Only these folders**, such as `docs/architecture`: the import does not search the whole repository for them. Up to 200
Markdown files are looked at in this way, and those that say nothing of the kind are left out. A second file of the same name
(`docs/ledger.md` beside `.nexgile/steering/design/ledger.md`) becomes the document `ledger-2`.

**Skills.** Each `.nexgile/skills/<name>/SKILL.md` goes to the skill last synced from that path, else to the skill of
that name, else becomes a new skill titled by its first heading. The folder's other files are left alone. A folder name
the name rule refuses is `invalid_name`, a file over 256 KB `too_large`, and a new skill whose name a skill deleted in
the last 30 days still holds `name_reserved` ([skills](skills.md#in-a-repository)).

**Features.** Each `.nexgile/features/<name>.md` goes to the feature last synced from that path, else to the feature
of that name, else becomes a new feature titled by its first `# ` heading (its name when it has none). Files in a
folder under `.nexgile/features/` and files that are not `.md` are left alone. A file name the name rule refuses is
`invalid_name`, a file over 256 KB `too_large`, and a new feature whose name a feature deleted in the last 30 days still
holds `name_reserved` ([features](features.md#in-a-repository)).

**Images.** A spec folder's `assets/` files are never refused for being there; they are read only when a document the
import changes links to one. A link `assets/<id>-<name>` to an image of a document of the project reads back as that
image's address, so importing an export's commit gives the stored text byte for byte. Any other linked file of the
folder is an image added in the repository: it is listed in the preview as `new`, or refused with its reason, after the
same checks as an upload in the editor: PNG, JPEG, GIF or WebP by its name and its bytes (`asset_type_not_allowed`), at
most 10 MB (`asset_too_large`, never read), 20,000 pixels a side and 100 million pixels (`image_too_large`), 200 images
on its document, 200 images or 100 MB of images per import (`asset_limit_reached`). Applying stores each image as an
attachment of the first document that shows it, counted toward the organisation's storage (past the quota it is left
out with `quota_exceeded`, and the rest of the import is applied), and points the link at it. The next import knows it
again by its bytes: it is `unchanged`, and so is a document that only links to it, however often the import is repeated;
another picture under the same name is a new image. A refused image's link, and a link to a file the folder does not
have, stays as written: the editor shows its alt text.

**Sources.** A spec folder's `sources.json` is read after the spec's documents. The preview says how many sources it
would add; the sources that are here stay as they are, and importing the same file twice adds nothing, also when a
person took the source away meanwhile.

- The file of an entry is looked for by its id and version, then by its SHA-256, among the files that the importing
  person may read here. One that is not here stays a source named "File not in this project", and finds its file when
  the spec is imported again after somebody added the file.
- A quote is looked for in the file's text, where that version's text is here. Words that are not in it are left out.
- An entry whose place is not in the document is left out.
- Entries for an approved document are not added: the file is refused with `document_locked`.
- Lines of code come in as not checked yet and are compared with the repository soon after.
- `.nexgile/features/sources.json` is read after the features, in the same way.
- While `specs.requirement_sources` is off, an export writes no `sources.json` and an import leaves the file alone.

**Folders.** `contents.json` is read last, when everything it names is here. It only adds: a folder that is not here is made, one with
the same name in the same place is used, and a spec or document that is in no folder here goes into the one the file names. What
has a place here keeps it, no folder is deleted, and importing the same file twice changes nothing. The preview says how many
folders, specs and documents would get a place. Entries that are not here are passed over. `contents.md` is made for each
export and never read. While `specs.folders` is off, an import leaves both alone.

**Applying.** Every conflict needs a resolution: "Keep ours" or "Take theirs" for the whole file, a side for each
region, or the file's text edited by hand (without conflict markers). Each document changed gets an **Import** version
before and after the change (see [versions](versions.md)); the change goes through the live document, so people
editing it see it arrive and keep their own edits. Phases that `workflow.json` approved and that are not approved here
become approvals of the person who imports, marked "imported from the repository", which lock their documents as any
approval does. One that is older than the last time the phase was reopened or sent back here does not come back: it is
the approval that was withdrawn, still in the file of the last export. A phase is approved only where the spec's
approval settings here ask for one approval and that person may give it. A phase that waits for other people, several
approvals, named steps or a signature stays open, and so do the phases after it: the preview says which. If a file
cannot be applied (a document was approved or deleted meanwhile), the files before it stay
applied, the import is marked failed with the reason, and applying again carries on from that file.
When somebody changed a document here that the preview showed as a conflict, the dialog offers **Preview again** in place of
**Apply**: it reads both sides as they are now, and keeps the choices for the files where nothing changed.

An import reads the repository with read-only access (contents and metadata); it never writes to it.

### Limits

- 10 import previews an hour per project (`rate_limited`).
- 5,000 files, 200 specs and 50 MB of text per import (`import_too_large`: choose folders).
- One apply at a time per project and repository, and none while an export of that project to that repository runs
  (`export_running`).

## Downloads

Anyone who can read a spec can download it, also while exports are turned off:

- **Download** on a document: its Markdown as `<slug>-<kind>.md`, such as `saved-basket-requirements.md` (`<name>.md` for a product or
  steering document). When approvals of it are
  signed, a section with the [signatures](signatures.md) follows the text, here and in one file of many documents.
- **Download spec**: a zip of the spec's files at their repository paths, `workflow.json` included (`<slug>.zip`).
- **Download project**: a zip of every spec and the product, steering and system design documents
  (`<project key>.zip`). **Download specs and pages (.zip)** on the start page of [Knowledge](knowledge.md#knowledge-in-an-export) has its
  pages too (`?knowledge=true`).

A spec whose name has letters of another script, such as 登录, has a folder called `spec` or `spec-2`, because a path in a repository
has Latin letters only. The files you download are called after the name itself: `登录-requirements.md`, `登录.zip`.

A zip holds exactly the paths and bytes an export would commit, the specs' `assets/` images included, with the
folders of the project's first connected repository (or the defaults). The credential check applies as for an export.
Each download is recorded in the project's activity and the audit log, with the number of files and bytes.

The folder `.nexgile` begins with a dot, and macOS and Linux hide such a folder: the zip looks empty there. Whoever
saves one on such a computer is told how to see it (⌘ Shift `.` in the Finder, Ctrl+H on Linux).

### Download as one file

To share documents outside the tool (a review with a customer, an audit), **Download as one file** saves a page's
documents as one Markdown file (EDT-6):

| Page | Button | The file (`<project key>-<module>.md`) |
|---|---|---|
| Specs | **Complete specification** | The product, steering and system design documents and each spec's documents, in the order of [the folders](spec-folders.md); without folders the documents come first. The file is `<project key>-specification.md`, and of one folder `<project key>-specification-2-1-checkout.md`. The file of the whole project ends with **Features**: each feature document, what the product does today, in the order of the feature tree |
| Specs | **Requirements** | Each spec's requirements (or bugfix) document, under the spec's name, and at the end the project's **Features** in the same way: of a system that was read from its code they hold all its rules |
| Specs | **All spec documents** | Each spec's requirements or bugfix, design and tasks documents, under the spec's name |
| Product | **Download as one file** | The product documents, then the steering documents, each by name |
| Design | **Download as one file** | The system design documents: overview, service, module, those of a category, the designs of features, then decisions, each by name |

The file starts with a title (the project's name and the page), the date and how many documents it holds, then
**Contents**: a list linking each document's heading (and each spec's). Each document follows with its headings moved
one level down (two inside a spec), so its `#` title becomes `##`; a document without a `#` title gets one, its name.
The links are the anchors GitHub, VS Code and most Markdown readers give headings, unique in the file. Front matter
is left out, and so is every pending suggestion: the file holds the accepted text, as an export does. A picture, a file
and a link to another document have their whole address in the web app, which asks whoever opens it to sign in; for pictures
inside the file, take **Download as Word or PDF**.

In a project with [folders](spec-folders.md), the files of the Specs page follow the index: each folder is a heading with its
number and the line that says what belongs in it, the specs in it stand one level deeper, and what is in no folder comes last. A folder with
nothing of the file in it is left out. Markdown has six levels of heading: what would be deeper stands on the sixth. The menu (⋯) of
a folder, and **Download** on the page of its index, make the file of that folder alone, with the numbers it has in the whole.

On the Specs page, while a type or phase filter is on, the buttons say "Download the 3 specs shown as one file" and
the file holds only those specs, and **Complete specification** is not offered; they are off while the filter shows none.
Without folders specs come most recently changed first, as the list shows them. The Features page has no file of its own: its documents
stand at the end of **Requirements** and **Complete specification**, and in **Download project**. A file of chosen specs or of one folder has none of them.

Anyone who can read the project can download it (every role), also while exports are turned off; an archived
project or one of another organisation answers 404. One file holds at most 200 specs, 2,000 documents and 50 MB
("Filter the list first"), and a person may download 60 such files an hour. Each download is recorded in the project's
activity and the audit log (`specs.repo.combined_downloaded`: the page, how many documents and the file's size, never
the text). **Download as Word or PDF** beside it makes a
[Word file or a PDF](word-and-pdf.md) of the same documents. In a project with [variants](variants.md#as-a-file) each of these
files can be for one country, customer or edition.

## In the web app

**On a spec's page**, in the tab **History** of the panel, the **Repository** line shows each connected repository with where the spec stands:

| Status | Meaning |
|---|---|
| "Not synced yet" | No export of this spec was merged and nothing was imported from this repository |
| "In sync with main at abc1234" | Every document equals the text both sides last agreed on, at that commit of that branch |
| "2 documents changed here since the sync at abc1234" | Edited in the browser since; the next export sends them |
| "2 documents are not in the repository yet" | No export or import ever had them, such as the design of a spec that was imported with its requirements only; the next export sends them |
| "Export PR #12 open" | The last export opened or updated that pull request (with a link), which is not merged yet |
| "Exporting…" or "Last export failed: <reason>" | An export runs, or the last one stopped (a changed repository is shown as the next line instead) |
| "Repository changed 3 files since last sync: Import" | Someone changed these files on the repository's default branch: said a few seconds after Nexgile hears of the push. An import preview or a refused export finds them too, on any branch; **Import** opens a preview that waits. Also after an import that left out a document of the spec, for example an approved one: the file is counted here until an import takes it or an export writes over it. And after a merge: a file that a reviewer changed on the pull request's branch is counted a few seconds later, until an import takes it |
| "Removed from GitHub", "Removed from the GitLab connection" | The repository is no longer reachable through the organisation's installation or connection |

Beside it, **Export** (Editors, Admins and Owners) and **Import** (Admins and Owners) open the dialogs for this spec,
and **Download spec** saves the zip. A document's menu has **Download as Markdown**. A viewer sees the status and the
downloads only. **On the page Requirements**, behind its three dots, **Export to repository**, **Import from repository** and **Download
project** do the same for the whole project, and **Download as one file** (below the list, and on the Product
and Design pages) saves the page's documents as one Markdown file.

### Repositories inside a repository

A repository can hold others as submodules. Their code is read when the project is connected to them as well: connect each one
here as you connect any repository (RPO-11). The Design page's **Code coverage** and the **Code index** dialog name each one that is
not read and why, and an Admin gets **Connect** there, which leads to this setting. A submodule on another Git host, or one whose
address is not a repository, cannot be read. How links and figures count: [design documents](design-documents.md#links-into-submodules).

### Forks of a product

Repositories that are copies of another one of the project, each for one customer, are named on **Features**, **Forks**
([product-forks.md](product-forks.md)). Their code is then compared with the product and does not count as code of its own.

### Folders that are not counted

Copied libraries and generated files someone committed (`vendor`, `third_party`, `dist`, `*.pb.go` …) are not the
project's own code, so the code coverage, the code index and the drift lists leave them out by
[fixed rules](../cloud/code-index.md#which-files-are-the-repositorys-own-code) (CIX-5). **Folders that are not
counted**, on the **Repositories** tab of the project's settings (Admins and Owners), lists for each connected
repository the folders left out on its default branch, each with the reason and its number of files, at most 200.

- **Count this folder** takes a folder in, whatever the rules say of it. **Leave this folder out** leaves one out;
  under the list, a folder is named by its path. The deepest folder with a choice decides, so one folder inside
  `vendor` can count while the rest does not. **Use the rules again** takes a choice back.
- The coverage has a choice at its next read, the drift lists at the next check, and the code index of the project's
  agent workspace within a minute or two while it runs, else at its next start.
- `node_modules` and the like are never read, and what the repository's `.nexgileignore` leaves out stays out: the list
  has them without a button, and a choice for one is refused with the reason.
- At most 100 choices for a repository. They belong to the project: another project with the same repository has its
  own. Disconnecting the repository deletes them.
- A repository that cannot be read (paused sync, its Git host not answering, a repository on a host that is not read, such as a generic Git server) shows the project's
  choices alone, and a choice is made by the folder's path.

The API: `GET` and `PUT …/spec-projects/:projectId/repositories/:repositoryId/code-rules`
([README](../../apps/platform-api/README.md)). A change is in the audit log as `specs.repository.code_rules_changed`,
with the kind of the choice and never the folder's name. The switch `specs.code_rules` turns the rules and the choices
off ([kill switches](../runbooks/kill-switches.md#specscode_rules)).

### Folders to index first

The [code index](../cloud/code-index.md#large-repositories) of a workspace has room for at least 20,000 files of a
repository, and for more by the workspace's memory: some 40,000 to 50,000 on the smallest. Of a repository with more
files (RPO-6), **Folders to index first**, on the **Repositories** tab of the project's settings (Admins and Owners),
says how much is indexed ("42,000 of 90,000 files are indexed, chosen by area.") and which folders come first:

- **The list** has each folder with its files and how many of them are indexed. The one at the top comes first; the
  arrows move one, the cross takes it off. A folder inside one above it adds nothing. When the folders alone have more
  files than there is room for, the page says so.
- **Proposed** are folders the project's documents link to, those with the most links first, then folders whose files
  changed most in the last year (a workspace counts that once it has indexed the repository). **Add** and **Add all**
  put them at the end of the list; any other folder is added by its path.
- Nothing is saved before **Save folders**. When somebody saved another list meanwhile nothing is overwritten: the page
  names their folders, and the person saves theirs again or discards it.
- The agent workspace of the project follows within a minute or two while it runs, else at its next start, without
  reading unchanged files again. Everything outside the list stays readable for the agent by its path; the search does
  not find it.
- At most 50 folders a repository. They belong to the project, and disconnecting the repository deletes them. A folder
  that is not on the default branch, or that is never read (`node_modules`), is refused with its name.
- A repository whose files all have room says so, and needs no list.

The Design page's **Code coverage** and the workspace's **Code index** dialog name the same numbers and folders. The
coverage always counts all files of the repository.

The API: `GET` and `PUT …/spec-projects/:projectId/repositories/:repositoryId/code-areas`
([README](../../apps/platform-api/README.md)). A change is in the audit log as `specs.repository.code_areas_changed`,
with the number of folders and never their names. The switch `specs.code_areas` turns the list off
([kill switches](../runbooks/kill-switches.md#specscode_areas)).

### Mainframe files

The code index works out the character set of a file from its bytes: UTF-8, UTF-16, Windows-1252, ISO 8859-1, Shift JIS and GB18030 (GBK, GB2312) need no
setting ([character sets](../cloud/code-index.md#character-sets)). Source files copied from a mainframe without conversion
are in EBCDIC, which has a code page for each country, and the bytes do not say which one. **Mainframe files**, on the
**Repositories** tab of the project's settings (Admins and Owners), has a list for each connected repository: **None**, or
one of nineteen pages, such as IBM-1141 for Germany and Austria with the euro sign (CIX-9).

- Nothing is saved before **Save**. The agent workspace of the project reads the repository's files again within a minute or two
  while it runs, else at its next start; the links into the repository are checked again.
- A file that is in UTF-8 or that has a byte order mark is read as before, so a repository may have both. A file that makes no
  text with the page stays left out as binary.
- The page belongs to the project, and disconnecting the repository deletes it. An imported database has none: its files
  are in UTF-8. Uploaded code can have one, like a connected repository.

The API: `PUT …/spec-projects/:projectId/repositories/:repositoryId/code-page` with `{ codePage }`, null for none; the list of
the project's repositories has it as `codePage`. A change is in the audit log as `specs.repository.code_page_changed`, with
the page. The switch `specs.code_files` turns it off ([kill switches](../runbooks/kill-switches.md#specscode_files)).

### Databases

The definitions of a database can be imported as a repository of the project that nobody pushes to: **Database definitions**
on the same tab. It has its own guide, [Exporting the definitions of a database](../cloud/database-export.md#import-it).

### Code that is on no Git host

Code from Subversion, Team Foundation Server or Perforce, or a delivery of another company, can be uploaded as an archive:
**Upload code** on the same tab. The platform makes a repository of it that nobody pushes to, one commit for each upload. The
guide has the export commands: [Uploading code that is in no Git repository](../cloud/code-upload.md).

**The export dialog** picks the repository, this spec or all the project's specs, whether to include the product and
steering documents, the base branch and the pull request's title, and follows the export until it opens or updates
the pull request ("Pull request #12 is open", with its link). When the repository changed since the last sync, it
names the files (the first 20) and offers **Import first**, which opens the import dialog on the same repository and
spec, or **Export and overwrite them**.

**The import dialog** takes a branch or a full commit id, shows the preview as a list with each file's result (the
refused ones with their reason) and the conflicts first. For each conflict, the conflict view puts both sides next to
each other, "In Nexgile Specs" and "In the repository", one table per conflicting region, with **Keep ours**, **Take
theirs** or **Edit** for the whole file, or a side per region. **Apply** names the conflicts still unresolved, and
**Discard** drops the preview.

## Agents and the Conductor

The desktop app, its agents and the Conductor work on a clone of the repository, so what they may change is what an
import takes back:

- **Ticking tasks** in `tasks.md` (and `_Branch:_` lines) comes back as `tasks_status_only`: only the task states are
  written, over whatever the browser changed meanwhile, and their work items follow.
- **Editing a document** comes back as `fast_forward` when nobody edited it in the browser since the last sync, as
  `merged` when the two sides changed different parts, and as a `conflict` someone resolves otherwise. A document
  approved here is never changed by an import (`document_locked`): reopen its phase first.
- **Approving a phase** in `workflow.json` comes back as an approval of the person who imports, marked "imported from
  the repository".
- **A new spec folder** comes back as a new spec, and a new steering file as a new steering document.
- **Editing a system design document** comes back from wherever it is exported to.
- Anything else they write (other files in a spec folder, files outside the two folders) is not imported, and an
  export never touches it.

Agents push to their own branches; an import reads the branch or commit it is given, so import from the branch the
agent pushed, or from the base branch after its pull request is merged.

## Turning it off

The kill switch `specs.repo_sync` ([kill switches](../runbooks/kill-switches.md#specsrepo_sync)) stops new
exports, import previews and applies (403 `feature_disabled`) and fails queued exports before they reach GitHub.
Downloads, and reading an import's preview, keep working.
