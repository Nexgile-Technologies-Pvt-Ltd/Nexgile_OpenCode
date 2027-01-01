# Files that must be deleted

An original is deleted because it had to go: an employee's file, an old contract, a report that names a patient. Then the
copy of it in the knowledge files has to go too, with every version, every text and every sentence that was quoted from it
(SRC-19). This page says how that is done, what stays, and how to see where the words of such a file still stand.

## Three ways a file goes

| | What it is for | What goes |
| --- | --- | --- |
| **Delete** on the file's row | A file that is no longer needed. | The file, its versions and what search has of it. A requirement that quotes it [keeps the words](sources.md#who-may-do-what). A connected source brings it back while its original is there. |
| [The rule of a source](#files-that-are-gone-at-their-source) | Files somebody deleted in SharePoint or Confluence. | The file and [everything that was made of it](#what-goes), also the words that were quoted. |
| [**Delete for legal reasons**](#delete-for-legal-reasons) | One file that has to go now, and must not come back. | The same at once, with every other copy of the same original. |

## Files that are gone at their source

A file whose original is not there any more is marked **No longer at the source**, and its copy stays. For each connected
source, the people who [connect and decide](knowledge.md#files-a-source-keeps) (Owners and Admins of the project, or of the
organisation for its own files) can choose something else at **Files that are gone there**:

- **Keep the copies.** This is how every source starts.
- **Delete the copies with the next sync**: the sync that does not find the original deletes the copy right after it.
- **Delete the copies after 7, 30, 60 or 90 days**: that many days after the first sync that did not find it.

A rule that deletes is asked about once more, with the number of files that are gone there already. Those whose days are over
are deleted right away.

- **The recycle bin.** An original that is restored within the days is found by the next sync. Its copy stays the same file,
  with its versions, and what quotes it still does. After that it is a new file. Choose at least as many days as your
  system's own recycle bin keeps a file, when people there restore files often.
- **While a source is paused, or its system does not answer,** a copy that waits its days stays: nobody can tell then whether
  the original is back. The first sync after that decides.
- **The day** a copy goes stands on the file's row: "This copy is deleted on 22 Jan 2027, 14:05, unless the original is back
  by then."
- **Many files gone at once.** When a fifth of a source's files are not there any more, and at least 50, nothing is marked and
  nothing is deleted before an Owner or Admin has answered
  ([knowledge.md](knowledge.md#files-a-source-keeps)). The question says what the rule will do. The days count from the sync
  that did not find them. **No, keep them as they are** keeps the copies for good.
- **Files that are left out from now on** count as gone too: when you
  [change what is copied](knowledge.md#choose-what-is-copied-from-sharepoint), the count says how many, and what the rule does with
  them.
- **A file that was attached** to a deleted email goes with it. What is attached to a page of Confluence has an original of its
  own, and goes when that is gone. (A legal deletion of the page takes it too.)
- Copies that a removed connection left behind, and the files of [a script](knowledge-sources.md), have no such rule. A script
  deletes a file itself (`DELETE …/files?externalId=`).
- A file that proves something in [a document's history](past-versions.md#the-proof-stays) goes as well. The entry stays, says
  "The passage was removed on" and the day, and keeps its own day and its names.

## Delete for legal reasons

For the organisation's **Owners and Admins**, in the browser only: no API token can do it. Press **Delete** at the file, then
**Delete for legal reasons…**. The dialog says what goes with the file: its versions and their size, the files attached to
it, other copies of the same original and the quotes of it. **Delete for good** does it at once, for everyone. It cannot be
undone.

- **The original never comes back.** No sync and no script copies it again, in no place of the organisation, also when it
  changes, moves or gets another name there. What is remembered is a checksum of its id at the source, not its name.
  - The original itself stays where it is. **Delete it at the source too**: Nexgile only reads there.
  - A copy that somebody made of it at the source has another id, and is another file.
- **Other copies of the same original go too**, when it was copied into several places, also into projects you cannot open.
  The dialog says only how many.
- **A file somebody uploaded by hand** has no original that could be recognised. It is deleted as completely, but somebody
  who still has the file can upload it again.
- **A sync that is copying the file at that moment** does not keep what it read.
- **A note that was written in the editor** is a document of its own and is not deleted this way: open it and delete it there.

A script that pushes such a document gets 409 with `deleted_for_legal_reasons`
([knowledge-sources.md](knowledge-sources.md#what-each-answer-means)).

## What goes

With the rule and with a legal deletion the same goes, in the database and in the store:

- every version with its bytes, and the pictures and previews made of them. The stored bytes are deleted within minutes;
- the text of every version, the passages and numbers that search uses, scanned pages with their corrections, descriptions of
  pictures and what was found of personal data. Search, agents and other programs find nothing of it from the first moment;
- the name of the file, its folder, its address and the names of its people;
- **the words that were quoted from it**, with the headings above them: in the sources of requirements, in the two sides of an
  open point and in the history entries of documents. The source, the point and the entry stay and say "The passage was
  removed on" and the day, so everybody sees that a requirement once rested on a file. Older versions of a document show it so too;
- its sentences in the [company map](../cloud/company-map-drafts.md#documents), in the history of the map and in the drafts of its agent. The entry stays and says that its document is gone;
- what a [long recovery run](recovery-runs.md#what-a-run-reads) found only in this file and in no code, and that the run read it.

## What stays, and how to find it

What people and agents wrote themselves stays, also where they copied a sentence: a requirement, a comment, a conversation.
Nexgile never changes somebody's text on its own. Instead it looks for the words before they are gone and lists the places.

**Removed files**, under **Settings, Knowledge**, is for the organisation's Owners and Admins. Each file that was removed in one of
the two ways has an entry:

- why it went, when, who deleted it, its project and source, how many versions and how much was stored, and how many quotes were
  taken out. **It has no name**: a list of the names of deleted files would keep what had to go.
- **Its words still stand in 3 places**, with **Show them**: each document, suggestion, comment, conversation, ticket, work item,
  [clickable design or slide](clickable-designs.md), test case, change request, finding, decision between code and handbook, version of a [shared requirement](shared-requirements.md), [project in Studio](../agents/projects.md) with its business map or other text that has at least 40 characters of the file in a row. Spaces, line breaks, capitals, dashes
  and formatting do not count. Each entry says how many characters, whether only an earlier version has them, and whether the
  text was deleted since. A press on the name opens it, so that you can change it.
- **Another file with the same words** is another knowledge file, of any project or of the organisation, that has at least 40
  characters of the file in a row, however different the rest of it is. Its earlier versions are read too, as long as their text
  is kept. Its name is shown to those who may read it; the others see only that there is one.
- Of a conversation with the agent you see whose it is, and never its title or its words.
- **What nobody can edit** is named too. The words of a frozen version stay until it is deleted, and those of a decided
  [change request](change-requests.md) until its project is deleted. An impact report of a spec has the wording of its rules
  as it was: look at the impact again and the new report takes its place. A report that an approval was given with is kept with it.

Not looked through, because Nexgile cannot open them or keeps them only for a short time:

- files that people attached to a document, a chat or a ticket, and what a knowledge file holds that Nexgile could not read;
- code in connected repositories, frames in Figma, and documents that were exported or downloaded;
- files that people imported as tables of their own: [configuration tables](config-tables.md), [measurements](measurements.md)
  and [test sets](ai-features.md#test-sets) for features that use AI;
- emails in people's mailboxes, and messages in other systems;
- what is kept for a time and then goes by itself: notifications and runs of automations (90 days), emails that were sent (30
  days), messages from and to other systems (14 days), exports of the organisation (7 days), the note of an approval that
  somebody is about to sign (1 day), answers kept so that a repeated request is not done twice (1 day), the text around a suggestion
  that somebody just decided, so that they can undo it (1 day), test messages of a feedback button (1 day), and what a relay just read for us, encrypted (15 minutes). They can hold the file's name, or a sentence of it.

And one thing is looked through and not told: what somebody keeps [for themselves](private-area.md) under **Only you**. Nobody else learns
that such a page or file is there, so the list does not say that the words stand in one, and its number leaves them out. A private copy that
somebody made of the file is theirs, too, and stays. When a file has to go for legal reasons, ask the people who read it to look in their own pages.

A text of fewer than 40 characters, such as a name or a number, is not found. Search for it yourself.

If the look for these places fails four times, the text is deleted all the same, and the entry says that the places are not known.

## Backups

A backup holds what was deleted for up to **35 days** more, under a lock that nobody can lift
([backups.md](../cloud/backups.md)). If the database is ever restored from one, a file that was deleted meanwhile
is back until its deletion is done again: [the runbook](../runbooks/backups.md#a-restore-brings-deleted-files-back) says how. After 35 days no copy
of it is left with us.

## Who sees it, and what is recorded

| | Needs |
| --- | --- |
| Read the rule of a source and the day a copy goes | to read the files |
| Set the rule of a source | Owner or Admin of the project; of the organisation for its own files |
| Delete for legal reasons, read **Removed files** | Owner or Admin of the organisation, signed in |

The audit log has each file as `specs.knowledge.file_removed` with who asked and when (the service itself for a source's
rule), the reason, and the numbers. The change of a rule is `specs.knowledge.source_deletion_set`. Neither has a name of a file or a
source ([audit-log.md](../cloud/audit-log.md)).

## API

For a browser session, below `/api/v1/orgs/:orgId`:

| Route | |
| --- | --- |
| `PATCH /knowledge-sources/:sourceId` | `{ deleteAfterDays }`: 0 to 90, or null to keep the copies. 409 `source_not_synced` for a source that no connection keeps |
| `GET /knowledge/:fileId/legal-deletion` | what goes: `versions`, `bytes`, `attached`, `copies`, `quotes`, `hasOriginal` |
| `POST /knowledge/:fileId/legal-deletion` | deletes it: 201 with `removals`, one for each file that went; `Idempotency-Key`. 409 `note_is_document` for a note written in the editor |
| `GET /knowledge-removals` | the removed files, the newest first; `limit`, `cursor` |
| `GET /knowledge-removals/:removalId` | one of them with its `places` |

A file of a source has `source.deletesAt` once it is gone there and the source has a rule. A source of a requirement, a side of
an open point and an entry of a history have `passageRemovedAt` or `proofRemovedAt` once their words went.

The kill switch is `specs.knowledge_removals` ([kill-switches.md](../runbooks/kill-switches.md#specsknowledge_removals)). The code is
`apps/platform-api/src/knowledge/removal/`; `removal-tables.integration.ts` there names every table of the database and
what becomes of a file's words in it, and fails for a table it does not know.
