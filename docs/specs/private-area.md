# Only you: a private area in a project

Everybody with a role on a project has a place in it that only they see (KNW-3). They keep notes, files and recordings there until these are
ready for the others. Why it is built this way: [ADR 0036](../adr/0036-private-areas.md).

## Whose it is

- There is one area for each person and project. It is made when the person first keeps something there.
- Every role on the project has one, a Viewer's too: what is in it is their own. Somebody with the view-only role of the organisation, a guest,
  somebody with a role on a part of the project only, and a service token have none.
- Nobody else sees that it is there: not an Owner or Admin of the organisation, not an Owner of the project, not support. Its addresses
  answer 404 to them, as something that does not exist does.
- When the project is read only, so is the area. When the project is deleted, so is the area.

## What works in it

Its id takes the place of the project's id in these routes of [knowledge](knowledge.md): the list of files, an upload, a new note, the
folders. A note opens in the same editor, with comments, versions and a restore. Files are read, searched and shown as anywhere else.

It has documents only. It has no specs, work items, tests, members or activity page, and no list, count or search of projects shows it.

## The rule in the database

A private area is a project that nobody sees: a row of `spec_projects` with the kind `private`, whose `private_of` is the project it belongs to and
whose `private_to` is its person. Its pages and files name it as their project, so whatever reads the project leaves them out.

The setting `app.private_reader` of a transaction says whose area it shows, and the restrictive policy `private_area` asks it on every
table that can hold something of one:

| Who reads | What `app.private_reader` is |
|---|---|
| A person in the app, or a program with the person's own access | their id: they see their own area |
| An Owner of the organisation | their id: they see their own area, and no other |
| A guest, a service token | nothing: no area |
| A model, for an answer that others can read, an automation or a run | nothing: no area |
| A transaction without a person | nothing: no area |
| Work of the platform on the pages themselves: co-editing, reading an upload, deleting | `platform`: every area |

The last row is a list of files with a reason for each, in `scripts/__tests__/private-area-readers.test.ts`. A release that does not know the
setting sees no area at all.

## What the numbers say

What is in an area uses the space and the numbers of files of the organisation, so its limits count it: as a sum, which does not say whose it
is.

The audit log of the organisation has a line for what the person does there, as it has for their private chats: who, what kind of action, when, ids
and sizes, and never a name, a title or a word of it. It is the organisation's record of what happened, so nothing is left out of it.
