# Versions

How a spec document's history is kept: which versions exist, who appears on them, names, comparing and restoring
versions, and how long versions are kept, for support and for the web app's help link. The service and its API are the
"Versions" section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#versions) (SPC-06).

## What a version is

A version is the whole text of one document at one moment, with who changed the document since the version before it.
Versions are made on their own; nobody has to save:

| Kind | Made when |
|---|---|
| Automatic (`auto`) | 2 minutes after people stop changing an open document, at least every 30 minutes while they keep changing it, when the last person closes it, and right before **Accept all** if no version holds the text yet |
| Named (`named`) | a person chooses **Name current version** |
| Approval (`approval`) | a phase of the spec is approved (SPC-07) |
| Import, Export (`import`, `export`) | the document is imported from or exported to a repository (SPC-13) |
| Restore (`restore`) | a person restores an older version: the text it produced |
| Baseline (`baseline`) | the project is frozen as a [release](releases.md) and the text is newer than the document's last version (SCP-4) |

Each version shows the people whose changes are in it (not in the previous version) and a badge for each kind of
program that changed it (the spec agent, an automation, an MCP client, an API token, an import, a restore), and
**suggestions** when somebody suggested something in the document or decided a suggestion since the version before it. Who changed what is kept even after the editor has folded old changes together. A version that took in
suggestions your own [Ask the agent](ask-the-agent.md) chat made shows **Open the chat** (or **Chat 1**, **Chat 2**,
… for several), which opens that chat; a chat is its person's alone, so nobody else sees it named, and a deleted chat
is named to nobody (AGT-2.4).

## Where to find it

- **The History tab** of a document's side panel: **Current** on top, then the document's versions newest first,
  grouped by day, each with its time, kind, name, the people whose changes it holds and the program badges. **Named
  only** keeps the versions with a name. The list is read again when the document changes.
- **Choosing a version** shows it read-only in place of the editor, under a banner with **Back to current**, **Compare
  with current**, **Restore** (Admins and Owners) and **Download this version**. The editor stays connected underneath,
  so going back is instant.
- **Copy link** in a version's row copies its address (`…/<document>?docVersion=<id>`): whoever can read the document
  opens that version from it, and nobody else learns that it exists. The address bar drops it again once you look at
  something else.
- **The project's page What happened** (under **All tools**, `/o/<organisation>/specs/<KEY>/history`) has two lists, the newest first and by day:
  - **Everything**, with which it begins: what people, agents and automations did in the project, one line each. A line says who did it (a person,
    "Mia's agent", the automation by its name, a person through an MCP client or the API), what they did, what changed ("Status: Ready → Done",
    "Changed: the owner, the due date"), and leads to what it is about: a document, a spec, a work item, a test case or run, a release, a file or
    folder of Knowledge, a question set, an automation, a setting. The name is the one it has now. What was deleted has the name that it had at
    the end, and no link; a file of Knowledge has it until it is deleted for good, 30 days later. A name that you may not read, such as a restricted file's or somebody's own view, is left out for you.
    Lines that say the same one after the other are one line with their number. **Filters** narrows it to one person (yourself first in the list),
    to what an agent or an automation did, to days, and with **About** to one place of the menu: "who changed the settings?" is **About**: Settings.
    A person's own acts are those without what an agent did for them. What was said or changed in a text stands where its document does: a comment
    on a design under Designs, one on a skill under Agents (`apps/platform-api/src/specs/activity-areas.ts`).
    What happens while you read moves none of the lines: **3 new** beside the first day says that there is more, and a press brings it.
  - **Document versions**: the versions of every document of the project the person can read, narrowed by spec, document, person, kind
    and dates. **Open** shows that version on its document. **Project history** in the tab History of a document opens it narrowed to that
    document. Versions that somebody saves while you read are counted beside the first day here as well.

  What narrows them is behind the button **Filters**, and the address keeps what was chosen, so a reload, a link and Back show the same list.
- When someone restores a document, the others who have it open see "<name> restored the version of <time>".
- **Before Nexgile**, under the versions of a document's History tab, has the versions and approvals it had in another
  system before it came here, taken over with their proof ([history from before Nexgile](past-versions.md), JSY-5). They
  are records, not versions: they cannot be compared or restored.

## Name a version

- Editors, Admins and Owners can name the document's current state (**Name current version**) or give an automatic or
  named version a name, change it, or remove it (**Name**, **Rename**). The other kinds say themselves why they were
  made and are kept without a name. Commenters and Viewers can read the history but not name.
- A name has 1 to 100 characters and is unique among the versions of its document. Choose a name that says why the
  version matters, such as "Shared with the client".
- One person can name or rename 30 versions a minute.

## Download

**Download this version** saves the version's Markdown as a file named after its document, its own name and the time it was made (UTC),
such as `saved-basket-requirements-shared-with-the-client-2026-12-02-1405.md`. A version without a name has `auto` there. Anyone who can read the document can download its versions.

## Compare

**Compare** shows two versions of a document, or a version and the current text, in two views of the same changes:
**As the document** (removed blocks struck through, added blocks marked; of a list or a table only the lines that differ) and **Line by line** (removed lines on the
left, added lines on the right, with their line numbers). Only the parts that changed are shown; **Previous change**
and **Next change** move between them. Changes are marked with `-` and `+` and read out as "Removed" and "Added", not
by colour alone. In a paragraph or line that was changed, the words that the other text does not have are marked and underlined
as well, so that one other word in ten lines is found; a text that has less than half of its words in common with the other
one counts as new. Above it, the number of lines added, removed and changed. From the newest version, when nobody has
changed the document since, Compare shows what that version changed. Anyone who can read the document can compare its versions (60 compares a minute per
person).

The agent compares the same way with `get_document_changes` (SYNC-3, [mcp.md](mcp.md#get_document_changes)): the text
now against a version it names, or against the newest version whose text differs (by the revision each version holds,
then by when it was written), so it sees the latest round of edits as regions with their lines and a diff.

## Restore

Admins and Owners can **Restore** an older version of a document. The document's text becomes that version's text for
everyone, at once: people who have it open stay connected and see the change, and their cursor stays where it was when
the text around it did not change.

- Before the restore, the current text is kept as a version named "Before restore", with what others typed up to that
  moment. To undo a restore, restore that version.
- Others may go on typing during the restore: what they type after it stays, in the restored text.
- The restore itself is listed as a `restore` version. Its row says **From** and the name of the version it came from
  (its kind and time when it has no name); pressing that shows the version.
- An approved document cannot be restored: reopen it first. If someone changed the document since you opened the
  restore dialog, you are asked to look again ("The document changed").
- Suggestions on text the restore replaced are marked outdated, and comments on removed text are kept in the
  comments panel without their place in the text.
- Someone editing offline during the restore keeps their edits: they are added to the restored text when they come
  back online. Words typed in a paragraph that the restore took away have no place there: the editor says so and
  offers to copy them ([working offline](editing.md#working-offline)).

**Restore spec to a point in time** (on the spec's History tab) gives every document of the spec the text it had at the
time you choose: that of its last version whose text was written by then, also when the version itself was saved a few minutes
later. The time is a minute and counts to its end, so 12:37 takes a version the history shows at 12:37. The dialog lists what
changes; documents whose text is already the same are left as they are. If any document is approved, or changed since the list was shown, nothing is restored. The spec's
phase and approvals do not change.

Open the version that you want to go back to first: the dialog then begins with the moment of that version, to the second, also when
another version came in the same minute. Change the time and it counts by the minute again.

**Somebody accepted everything, and the team wants the text from before.** Whoever accepted it takes it back with **Undo** for a day
([suggestions](suggestions.md#undo-a-decision)). After that, an Admin or Owner looks up the time under **What happened** and restores
each spec to the minute before; or opens the version before the accepted text in one of the documents, and restores the spec from
there. What a colleague typed just before **Accept all** is not lost with it: that text is a version of its own.

One person can restore 10 times a minute.

## How long versions are kept

- Every version is kept for 30 days.
- After 30 days, of the automatic versions that have no name, the last one of each hour is kept; after 90 days, the last
  one of each day.
- A version with a name, a named, approval, import, export or restore version, a version that was restored, and the
  newest version of a document are always kept.
- A version a frozen [release](releases.md) holds is always kept, also after its document is deleted and purged. Once the
  release is deleted it is ordinary history again: the versions the freeze made become automatic ones.
- A document keeps at most 5,000 versions: past that, the oldest automatic versions without a name go first.
- The editor's internal state of an automatic version without a name is dropped after 30 days; its text stays, and it
  can still be compared and restored.

Versions are deleted with their document (30 days after it was deleted), and when the project is purged. Give a version a
name to keep it.
