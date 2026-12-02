# Versions

How a spec document's history is kept: which versions exist, who appears on them, names, and how long versions are
kept, for support and for the web app's help link. The service and its API are the "Versions" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#versions) (SPC-06).

## What a version is

A version is the whole text of one document at one moment, with who changed the document since the version before it.
Versions are made on their own; nobody has to save:

| Kind | Made when |
|---|---|
| Automatic (`auto`) | 2 minutes after people stop changing an open document, at least every 30 minutes while they keep changing it, and when the last person closes it |
| Named (`named`) | a person chooses **Name current version** |
| Approval (`approval`) | a phase of the spec is approved (SPC-07) |
| Import, Export (`import`, `export`) | the document is imported from or exported to a repository (SPC-13) |
| Restore (`restore`) | a person restores an older version: the text it produced |

Each version shows the people whose changes are in it (not in the previous version) and a badge for each kind of
program that changed it (the spec agent, an automation, an MCP client, an API token, an import, a restore, an accepted
suggestion). Who changed what is kept even after the editor has folded old changes together.

## Names

- Editors, Admins and Owners can name the document's current state (**Name current version**) or give an existing
  version a name, change it, or remove it. Commenters and Viewers can read the history but not name.
- A name has 1 to 100 characters and is unique among the versions of its document. Choose a name that says why the
  version matters, such as "Shared with the client".
- One person can name or rename 30 versions a minute.

## Download

**Download this version** saves the version's Markdown as a file named after its kind and time (UTC), such as
`named-2026-12-02-1405.md`. Anyone who can read the document can download its versions.

## How long versions are kept

- Every version is kept for 30 days.
- After 30 days, of the automatic versions that have no name, the last one of each hour is kept; after 90 days, the last
  one of each day.
- A version with a name, a named, approval, import, export or restore version, a version that was restored, and the
  newest version of a document are always kept.
- A document keeps at most 5,000 versions: past that, the oldest automatic versions without a name go first.
- The editor's internal state of an automatic version without a name is dropped after 30 days; its text stays, and it
  can still be compared and restored.

Versions are deleted with their document, and when the project is purged. Give a version a name to keep it.
