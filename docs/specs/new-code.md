# New code without a document

Documents fall behind quietly: a module is merged, and nobody writes a line about it. After each push, Nexgile looks at
the files that came to the default branch and lists the folders that no document of the project links (RPO-8). You can
have the agent write the document, link the folder to one that exists, or say that it needs none.

This page is for people who use the app, for project Admins and Owners, and for developers
(`apps/platform-api/src/specs/new-code/`). It stops no merge.

## The list

**New code** is on the project's [Design page](design-documents.md), under the documents. Everyone who can see the
project reads it. For each folder it says how many new files it has, when it was first seen, and the commit the branch
was at then, with a link to it on its Git host. **Show files** names the first 50.

A folder is on the list within a minute of the push. It works the same for GitHub and for GitLab, and each repository
that is connected to the project counts, at its default branch. A database whose definitions were uploaded
([database-export.md](../cloud/database-export.md)) has no pushes and is not looked at.

- **Which folder.** New files are listed under the topmost folder that came with them: eight files below `src/refunds`
  are one line. A new file in a folder that was there before is listed under that folder, and one at the root of the
  repository under "Files at the root". A new module that comes below such a folder later has a line of its own.
- **What counts as new.** Files that were not on the branch at the last look. A file that moved is not new, however many
  moved at once. What a repository held before the list started is not new either.
- **What needs no document** is never listed: tests, settings, build files, texts and pictures, files that are copied or
  generated ([which files are the repository's own](../cloud/code-index.md#which-files-are-the-repositorys-own-code)),
  folders the project does not count ([Folders that are not counted](repository.md#folders-that-are-not-counted)), and
  the project's own documents.
- **What a document links** is not listed: a [code link](design-documents.md#links) to the file or to a folder above
  it is enough, in any document of the project.

**A folder leaves the list by itself** when a document links it or all its files, and when its files are gone from the
branch. A link that waits as a suggestion does not count until somebody accepts it.

**Before the first code link** there is no list, because everything would be new. The page says how to start instead:
once a document links the code it describes, the pushes after that are looked at.

## What to do with a folder

- **Write its document** opens the agent with the [Reverse engineering](reverse-engineering.md) skill and a request for
  this folder alone. You read the request, add to it if you like, and send it. The agent proposes the document, and
  nothing is made until you accept it. For Editors and above, while the agent, its writes and its skills are on.
- **Link to a document** writes a link to the folder at the end of a system design document that you pick. If you may only
  suggest changes, or the document is approved, the link waits there as a suggestion and the folder stays on the list
  until somebody accepts it. The same link waits only once: an Editor who links the folder accepts the one that waits. For Commenters and
  above.
- **Leave out** takes the folder off the list for good, with a reason that everyone can read. Files added to it later do
  not bring it back. **Show folders left out** lists them, each with who left it out and why, and **Put back** brings
  one back. For Editors and above.

Leaving a folder out here does not change the [code coverage](design-documents.md#code-coverage). To keep a folder out
of both, choose that for the repository in the project's settings.

## Notices

In the project's settings, under **Drift checks**, **Notices about new code** has two notices. Both go to the project's
Owners and Admins, who can change them; everyone else reads what is set. Each person can also turn them off for
themselves in their notification settings.

- **Send a summary once a week** is on at first. It comes on Monday morning (UTC), and only when new files came since the
  last one that no document links.
- **Tell us when a folder waits long for a document** is off at first. It names how many folders have more than so many
  new files and have waited so many days; the form suggests 10 files and 14 days. Each folder is told about once.

A project whose documents link no code gets neither.

## For the agent

- The MCP tool [`get_code_coverage`](mcp.md#get_code_coverage) has the list as `newCode`.
- The Recommended automation [Document new code](automations.md#document-new-code-rpo-8) writes documents for up to three
  folders a week. Each one waits for a person's approval.

## How it works

- A push to the default branch queues one look for each project the repository is connected to
  (`specs.new_code.look`). The look starts from the commit of the last one, so pushes that arrive twice, in another
  order or never are all told right. It asks the host for the comparison, and compares the two lists of files when that
  is cut or after a forced push.
- A forced push that takes files away takes them off the list. When the host no longer has the earlier commit, the look
  lists nothing and the next one starts there. The same holds for a GitLab repository with more than 5,000 entries of
  which no earlier list was kept, when GitLab cuts the comparison.
- The rows are in `uncovered_code` ([database.md](../cloud/database.md)). What documents link meanwhile is taken away when
  the list is read, so an accepted link counts at once after the document's check.
- The kill switch `specs.new_code` turns all of it off, and `specs.repo_sync` pauses the looks
  ([kill-switches.md](../runbooks/kill-switches.md)). When it is back on, the next push brings in what came meanwhile.

## Limits

- 200 folders on the list, those that wait longest, and 200 left-out ones; 500 folders kept for each repository, those
  with the most files.
- 50 file names for a folder; 1,000 kept, the others are counted.
- 500 characters for a reason.
- Files at the root are linked one by one, at most 50 at once.
- The second notice: from 0 to 1,000 files and 1 to 365 days.
