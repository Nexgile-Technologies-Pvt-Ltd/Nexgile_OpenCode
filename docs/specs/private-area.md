# Only you: a private area in a project

Everybody with a role on a project has a place in it that only they see (KNW-3). They keep notes, files and recordings there until these are
ready for the others. Why it is built this way: [ADR 0036](../adr/0036-private-areas.md).

## Whose it is

- There is one area for each person and project. It is made when the person first keeps something there.
- Every role on the project has one, a Viewer's too: what is in it is their own. Somebody with the view-only role of the organisation, a guest,
  somebody with a role on a part of the project only, and a service token have none.
- Nobody else sees that it is there: not an Owner or Admin of the organisation, not an Owner of the project, not support. Its addresses
  answer 404 to them, as something that does not exist does.
- When the project is read only, so is the area. What becomes of it when its person or the project goes: [below](#when-somebody-leaves).

## What works in it

Its id takes the place of the project's id in these routes of [knowledge](knowledge.md): the list of files, an upload, a new note, the
folders. A note opens in the same editor, with comments, versions and a restore. Files are read, searched and shown as anywhere else.

It has documents only. It has no specs, work items, tests, members or activity page, and no list, count or search of projects shows it.

## In the app

On the [new screens](screen-pieces.md#the-switch) the tree of **Knowledge** ends with the group **Only you** as soon as somebody keeps something there.

- **+** has a line of its own for a new page and for files that only you see. While something private is open, dropped files stay private too,
  and the words over the page say so. What is open there has a lock and the words **Only you** in its bar; so has every hit of the search, and
  every source of an answer that the agent took from there. **Deleted** shows what somebody deleted of their own apart from the rest.
- **Publish** in the bar or in the menu of a row asks for the place, among the files or among the requirements, and for another name where one is taken.
  What is below a page stays private: each page is published on its own.
- **Keep private** stands in the bar of a file that nobody else has opened yet, for the person who added it. After that the menu has **Make a private copy**.
- Nothing is dragged between the project and what only you see. The window for publishing says who can read the page from then on.
- A link to a private page opens it for its person. Everybody else reads there what an address says that never had a page: the file was deleted, or they
  may not see it. In a comment on a private page nobody else can be mentioned, and nobody else can be named as the one who keeps it.
- Who takes somebody out of a project or of the organisation, and who leaves it, reads [what becomes of private pages](#when-somebody-leaves). It is said of
  everybody, so it tells nothing about whether there are any.

## Publishing

Its person makes something normal in the project: `POST /knowledge/:fileId/publish`. They need the right to add files to the project's knowledge, so a
Viewer keeps notes and cannot publish them.

| What | Where it goes | What goes along |
|---|---|---|
| A page | The project's knowledge, in a folder if they choose one | Its text at that moment, as version 1 of a new document. Nothing that was written and taken out again, no comment, no earlier version |
| A page | The project's requirements, under another one if they choose one | The same, as a feature document of its own. Its rules get ids that are free in the project, and the private page is deleted |
| A file | The project's knowledge | Its current version. Older versions are deleted with their stored bytes |
| An email | The project's knowledge | The same, with the files that were attached to it. An attachment does not go alone |

- The file keeps its id, so a link that its person saved opens it still. It counts as added at that moment.
- Personal data in a page is asked about again, whatever was decided while it was private: more people read it now.
- Marks of restricted sources go along ([restricted sources](restricted-sources.md)).
- The old document of a page is deleted with its comments and versions, and removed for good after 30 days. Nobody else can open it.
- A page that becomes a requirement gets its name as the title. A first heading that says something else stays in the text, below it.
- It is one step: when anything of it fails, all of it is still private.
- It does not go back. What others could read stays readable to them.

These wait (409 `conflict`, with the reason): a file that is still being read, that could not be read, or that waits for a decision about personal data
(`not_ready`), and a page with suggestions nobody decided yet (`open_suggestions`).

## Keeping something private

Somebody who added a file or a page to the project in the app can take it back for themselves: `POST /knowledge/:fileId/keep-private`. This works until
somebody else opened it, or something in the project uses it. A recording that is still being written down can be kept, too.

"Opened" is noted on the file (`knowledge_files.only_opened_by`, which is emptied then), wherever rights are checked: its page, its text, its bytes, the
editor, a tool of an agent, and the search when it shows words of it. Its name in a list opens nothing. What a script added with a token was never one
person's own, so it cannot be kept.

The page's document in the project is deleted at once and for good, so nothing of it waits there for 30 days. What an agent found that
a meeting decided goes too, unless something was made of it already, which is a use. An agent can look for it again once the meeting is published. The activity page of the project keeps its line
that a file was added: who, when and the size, without a name.

## A private copy

Everybody who reads a file can make a copy for themselves: `POST /spec-projects/:projectId/private-area/copies`. It is the current version without its history,
and it does not follow the original. A file that a source limits to some people cannot be copied (`limited`), because who may read it is decided there each day.
The same holds for what only some people of the project may open, and for what is below such a page: a copy could be published.

Publishing, keeping and copying are decisions of a person: they take a session, not a token.

A copy is a file of its own. When the original is [deleted for legal reasons](removed-files.md#delete-for-legal-reasons), the copy stays, and who deletes it is not told that
there is one: they ask the people who read the file.

## Search and agents

The search of a project's knowledge finds what its reader keeps there for themselves too, in one list by rank with the rest, with `private: true` at each
such hit. `limit` counts both together, and what does not count any more comes last over both. For everybody else the same question has the same answer as before the page
was there.

An agent reads the area of the person it works for in two cases, because that person alone reads the answer:

- the person's own question in **Ask the agent**, also when they go on with the chat of an automation;
- a program that the person connected with their own access (MCP), or with a personal token.

It reads nobody's area in the run of an automation, in a job (a draft, a review, a check), in a test run, in a session through a program without source, in Studio, in
the answer that ends a chat which broke off, and for a service token. Such an area is then not there: the search finds nothing in it, and an id from it answers as an unknown one.

| What an agent does with a private page | What happens |
|---|---|
| It reads one | The text begins with a line that only the person who asks sees the page, and the result has `private: true` |
| It answers in the chat | The answer has its source with the sign **Only you** (`private` at the citation) and says how many such pages it read (`privateFiles`) |
| It writes into the project (a suggestion, a comment, a work item, a note) | The text waits for its person as one from a [restricted file](restricted-sources.md) does: Send anyway, Leave out or Cancel |
| It writes into a private page | It is there at once. Marks of restricted files it read stay with the page and go along when it is published |

Somebody who shares such a chat is asked first, as for a restricted file: the people it is shared with can read what the answers say, and not the page.

## When somebody leaves

An area closes at the moment its person has no role on the project any more, whether they left the project or the organisation, or became a guest of
it. Less of a role than before is still one.

| What happens | What becomes of the area |
|---|---|
| They have a role again within 30 days | Everything is as it was, at the same addresses |
| 30 days go by | It is deleted for good: pages, versions, comments, files and their stored bytes |
| Their account is deleted | The same, on the day after the account's 7 days |
| A colleague needs something of it | Support gives them the area, on the written request of an owner of the organisation, within those 30 days |
| The project is deleted | It waits with the project and comes back with it, or goes with it for good. The 30 days count on meanwhile |

The daily job `specs.purge` looks at every area (`spec_projects.private_left_at` says since when its person is gone) and logs how many it closed and
deleted. An area that cannot be deleted keeps no other from it, and is tried again. The same job deletes the stored bytes of every knowledge file
that no version names any more, so also those of a deleted project.

Support does not read an area. What is given to a colleague becomes a project of its own, **Private pages from** and the name of the project, which only
they see until they let others in. The organisation's audit log says who got it from whom (`specs.private_area.handed_over`). The steps are in
[the runbook](../runbooks/privacy-requests.md#hand-over-of-private-pages). It is refused while the person still has a role: they can publish it themselves.

## Exports

- A person's own export (**Download my data** on the Privacy tab of their account) has `private-area.json` and the folder `private-area/` with the text of each page and the current version of each
  file, from every organisation they belong to, [in the folders of their tree](knowledge.md#knowledge-in-an-export). What looks like a credential in a page is `[REDACTED]`, as in every export. An area in a project where they have no role any
  more is closed to them, so the export only says that there is one.
- The export of an organisation has nothing of any area, that of the person who asks for it neither: no file, no name, no size, and not that it is there. Only the
  organisation's audit log is in it as it is ([what the numbers say](#what-the-numbers-say)).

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
