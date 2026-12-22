# Sources of a requirement

Where a requirement comes from: the file, the version of the file and the sentence it rests on (TRC-1). A source is
attached to a place of a spec document and kept with it, so "Which version of the policy led to this requirement?" has
an answer in the document, not only in the note of an old suggestion.

## What a source is

- **Its place** (`anchor`): an acceptance criterion or a requirement by its ID as the document writes it (`1.2`, `3`,
  `REQ-CHK-003`, `AC-CHK-003.1`, `E2` in a bug report), or any other heading of any spec document by its slug after a
  `#` (`#payment-rules`).
- **What it names:** a knowledge file of the project or of the organisation, a file attached to a chat, a web page, a
  work item, a comment, or what a person said ("Decided by the head of support on 3 March 2026").
- **The words it rests on**, for a file: at most 1,000 characters, found by the server in the text of the file's version
  (`packages/spec-model/src/quote-find.ts`). Spaces, line breaks, hyphens, soft hyphens, Markdown's marks, a table's
  bars and capitals do not count; every other sign does, so `5-10 days` is not found in `510 days`, nor `10 days` in
  `5-10 days`. The source keeps the file's own words, the version and the headings above them. Words that are not in
  the file never become a source. A web page is not read: its quote is what the person or the agent says.
- A source never changes the document or its Markdown, and is never edited: another sentence is another source.

## Who may do what

| | Needs |
| --- | --- |
| See the sources of a document or of a version | `document.read` |
| Add or take away a source | `document.edit` (nobody on an approved document: reopen it first) |
| Add one to a suggestion of one's own that is waiting | `document.suggest` |

What a source says is shown only to people who may open what it names, checked at every read, so losing access later
counts. Anyone else gets its place, its kind and its date, and nothing more:

- a knowledge file: `knowledge.read` where the file is now (a role on its project; every member for an organisation's
  file). A deleted file keeps its name, version and words for the people of the document's project;
- a work item or a comment: a role on the project (a comment on the same document: everyone who reads the document).
  The text of a comment is read when the source is shown, so a deleted comment leaves none;
- a file attached to a chat: the person whose chat it is;
- a web page or a statement: everyone who reads the document.

## When the text changes

Each time the document's Markdown is stored, its sources follow their places in the same transaction
(`followRememberedAnchors` in `packages/spec-model/src/source-anchors.ts`): a criterion that gets another number, moves
under another requirement or is reworded keeps its sources. A deleted criterion keeps them out of sight and gets them
back when its words come back (an undo, a cut and paste); its neighbour never takes them over with its number.

A version ([versions.md](versions.md)) lists the sources that counted when it was written, each at the place it had
then, also ones that were taken away since. Versions written before this release have none.

## API

| Route | |
| --- | --- |
| `GET /api/v1/orgs/:orgId/documents/:documentId/sources` | `anchor`, `state` (`active` by default, `proposed`, `all`), `limit` up to 500, `cursor` |
| `POST /api/v1/orgs/:orgId/documents/:documentId/sources` | `{ anchor, target, suggestionId? }`; `Idempotency-Key`. A source that cannot be attached is 422 `source_refused` with `details.problem` |
| `DELETE /api/v1/orgs/:orgId/documents/:documentId/sources/:sourceId` | 204, also for one already taken away |
| `GET /api/v1/orgs/:orgId/document-versions/:versionId/sources` | the sources of a version |

A document holds 2,000 sources, one place 50 (422 `limit_reached`, `requirement_sources`). Adding and removing are in
the activity and the audit log as `specs.source.added` and `specs.source.removed`: ids and the kind, never a name, a
quote or an address. The kill switch is `specs.requirement_sources`
([kill-switches.md](../runbooks/kill-switches.md#specsrequirement_sources)).
