# 0035. A specification is a tree of folders over the specs, and its index is worked out

- Status: Proposed
- Date: 2026-12-27
- Decision: D35
- Decided by: AD asked for it on 2026-12-27 (a specification in parts, in folders, with an index of all of it, for new and for existing products); the form it takes, in DOC-7, waits for AD's yes
- Decision record: this page, until it is accepted

## Context

A project lists its specs by their last change. With ten that is enough. With two hundred nobody can say what the specification of the product
consists of, in which order it is read, what is missing, or where a new spec belongs. A customer who asks for "the specification" gets
a list.

What exists: a spec is a change with documents, phases and work items (`apps/platform-api/src/specs/specs.ts`); the product, steering and system design
documents belong to the project; the feature tree (DOC-2, `apps/platform-api/src/specs/feature-tree.ts`) orders the feature documents, which say
what the product does today. Numbers of requirements (RUL-1) are stable and stored. A repository holds `.nexgile/specs/<slug>/`, one folder for each spec, and coding agents look there.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. A parent on each spec (specs in specs) | A column | Little new to learn | A spec has phases, approvals and work items; one that is only a heading has none of them, and every list and report would have to know |
| B. The feature tree orders the specs too | Nothing new in the database | One tree | A spec can change several features and a new product has none yet; steering and design documents have no place |
| C. Labels, and views saved by label | Little | Many groupings at once | No order, no levels, no numbers: it is no table of contents |
| D. Folders of their own, over specs and project documents, with an index worked out from the text | Two tables, seven routes, a page | Order, levels, numbers and one index; nothing about a spec changes | One more thing to keep in order, unless the agent helps |

## Recommendation

D. It is the only one that gives an order, levels, numbers and an index and leaves every spec as it is.

## Decision

- **A folder is a place and nothing else.** No right, no approval, no status and no setting hangs on it. Who may read a spec is decided by the project,
  its parts and guests (ADR 0027, 0028), so moving something can never show it to somebody or hide it.
- **One place for each thing.** A spec or a document is in one folder or in none. A second place would give it two numbers.
- **Folders, specs and documents share one order** under a parent, by the fractional keys the feature tree uses. Moving one writes one row.
- **Numbers and the index are never stored.** They follow from the order and the text. A requirement's own number (RUL-1) stays what it is.
- **The rules are one package.** `@nexgile/spec-model/spec-contents` says what a move changes and what is refused. The server decides by it and the browser
  shows the result at once by the same code.
- **The repository keeps its flat folders.** `.nexgile/specs/<slug>/` stays, because coding agents, links and open pull requests name those
  paths. The structure goes beside them, in files of its own (`contents.md` and `contents.json`). An import of them only adds.
- **Deleting a folder deletes nothing in it.** What it holds moves up.
- **A structure is applied whole or not at all** (`arrange`), and twice gives the same result. The agent, the starting structures and an import all go
  through it, so there is one place that checks limits and names.
- **No folders is a full answer.** A project without them looks and works as before.

## Consequences

- A new kind of project document that belongs in the index is added to `CONTENTS_DOCUMENT_KINDS` and to the check in `0407_spec_folders.sql` by a migration.
- Somebody with a part of the project gets the folders on the way to what is theirs (`area_folders()`), and no numbers: a gap in them would tell
  how much is hidden.
- Everything that lists specs can group by folder later, without a change of the tables.
- Reading a project's contents reads all its specs once. With 500 specs and 300 folders the tree takes 28 ms.

## Issues this unblocks

DOC-7: the Specs tab as a table of contents, the page with the full index, downloads in the order of the folders, and the agent that proposes a structure.

## Until accepted

It is built this way and can be switched off (`specs.folders`); nothing about a spec depends on it.

## How to revisit

If teams ask for the same spec in two places, look at saved views before a second place. If the export into a repository should follow the folders, decide it
with the people whose coding agents read those paths.
