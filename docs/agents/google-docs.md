# Google Docs and Google Tasks

This page says what the actions of agents and workflows do in the documents of Google Docs, and with the lists of Google Tasks. [Google Workspace](google-workspace.md) says how an administrator connects them. Facts checked on 31 December 2026.

| What an action needs | Where it stands |
| --- | --- |
| The right for documents, `documents.readonly` or `documents` | Enough for everything in the text and beside it. It opens no other file |
| The right `drive.file` | To make a document, and for pictures. It sees only the files that this connection has made |
| The right `drive.readonly` or `drive` | To save a document as a file (`save-as`) and for the start **A document was changed**, or to copy one (`copy-document`) |
| The right `tasks.readonly` or `tasks` | For Google Tasks |
| The APIs of Docs and Tasks | Switched on in the project of the Google Cloud console, beside that of Drive |
| Its name in `actions` | These actions are open only when the settings of the connection name them |

`document` is the number of a document or its address. Hold agents to some documents with `only`. Each action is held by itself, those that read too:

```yaml
actions: [read-document, find-in-document, replace-text, write-comment, propose-change]
only:
  read-document: { document: [1AbC…, 1DeF…] }
  replace-text: { document: [1AbC…] }
```

## Read a document

**`read-document`** gives the text as Markdown: headings, lists, tables, links, bold, italic, struck and code. In front of each block stands its mark:

```text
[b1-x7k2qw3a1] # Contract
[b2-p0f4z1m8c] Price for 200 pieces: **9,400 EUR**
[b3-9d1kfe52u] [[table: 2 columns, 3 rows]]
[b3r1-51mx0aq7p] | Item | Price |
```

An action that changes something takes this mark. The number says where the block stood, and the letters say what stood there. So a mark names a paragraph, and not a place.

- A long document comes in parts. `next` is the mark from which to read on.
- `tab` reads one tab. Without it, all of them come, one after the other.
- `comments: all` also gives the comments that are settled. Without it, the open ones come, with the proposals of people.
- What people have only suggested is not part of the text. It stands in `proposals`.
- Google does not tell a program which boxes of a list are ticked. The answer says so.

**`find-in-document`** gives the blocks in which some words stand, also in tables, headers, footers and notes.

## Somebody else is writing too

People type while an agent works. The Runtime never writes into another paragraph than the one that was meant:

- When the block stands elsewhere now, it is found by its words, and changed there. The answer says so in `moved`. Who has changed the document last, and when, stands in `changedBy` and `changedAt` when the connection may read files of Drive too, because the area allows such an action.
- When its words are others now, nothing is written. The step gets `version_changed`, and the agent reads once more.
- When several blocks have the same words, the ones beside it say which one is meant. When that is not enough either, nothing is written.
- All changes of one step go to Google at once. All of them are done, or none.
- When people type so fast that it was another document each of three times, the step stops, and nothing in the document is different.

Before each change the Runtime also [reads again what the agent has read](observations.md), and a document in which somebody types is another one each time. Say in the package that this decides nothing. The action itself looks whether its paragraph is still the same:

```yaml
# ontology/actions/new-price.yaml
object: document            # its key is the field "document"
depends_on: [document]
```

Without `depends_on`, one more word anywhere in the document is a reason to read all of it again and to decide again.

## Change a document

| Action | What it does | Taken back by |
| --- | --- | --- |
| `replace-text` | Replaces words everywhere, in one block or in a tab, or the text of a whole block. `changes` does up to 100 at once | `put-text-back` |
| `insert-text` | Puts Markdown in, below or above a block, at the start or at the end. The new text looks like the document | `put-text-back` |
| `delete-block` | Deletes paragraphs or a table. A person is asked first | `put-text-back` |
| `change-look` | Makes words bold, italic, struck, code or a link, or a block a heading, a list or a text to the right | `put-text-back` |
| `add-table`, `add-table-row`, `add-table-column` | Adds a table, rows or a column. They look like what stands beside them | `put-text-back` |
| `change-table-cell` | Writes into cells. A column is named by its head or its letter | `put-text-back` |
| `delete-table-row`, `delete-table-column` | Deletes rows or a column. A person is asked first | `put-text-back` |
| `insert-picture` | Puts a picture of the case in: PNG, JPEG or GIF. `width` is in millimetres | `put-text-back` |
| `replace-picture` | Puts another picture in the place of one, as large as the old one. The old one becomes a file of the case | `put-picture-back` |
| `add-page-break` | Starts a new page | `put-text-back` |
| `write-header`, `write-footer`, `add-footnote` | Writes above, below or at the foot of the pages | `put-text-back` |
| `name-a-place`, `fill-named-place` | Gives words a name that nobody sees, and fills this place as often as you want | `put-text-back` |

**What is not named stays as it is**, letter by letter and look by look. In a replaced sentence only the words that are different change, so a comment beside the others stays where it is.

**Before a yes.** When a person is asked, the page shows each place as it is now and as it will be then. A place in a table has the row and the column above it, such as "Nut, Price". When the document would become another one by the time of the yes, the person is asked again.

**Taking it back.** `put-text-back` puts back what stood there, with its looks. When somebody has changed the same words since, it puts nothing back. A picture, a chip or a chart that was deleted cannot come back, because Google takes them from nobody. The answer says so in `lost`. Text that was put between a list and a table leaves an empty line there when it is taken back: Google cannot delete that line without changing the list. The answer counts it in `emptyLines`.

**A picture on its way.** Google takes a picture only from an address that everybody can open, and a file of a case has none. So it goes to Drive in a small document, from which Google itself takes it. This document is deleted at once.

## Beside people

Let an agent propose where a person decides.

| Action | What it does | Taken back by |
| --- | --- | --- |
| `write-comment` | Writes a comment at some words or a whole block. `for` makes it a task for somebody | `take-comment-back`, until somebody has answered |
| `answer-comment` | Answers a comment or a proposal | `take-answer-back` |
| `settle-comment`, `open-comment-again` | Settles a comment, and opens it again | Each other |
| `propose-change` | Suggests other words, as people do with "Suggesting". A person takes them over | `take-proposal-back` |

In the editor, somebody who may only comment on a document can do all of these. Google does not say whether a program can do it with such an account, and it was not tried yet. When Google refuses, the account needs to be an editor of the document.

**A comment is a text from outside.** Everybody who can open the document can write one. The Runtime marks what it reads there like a mail from a stranger, so it can never say yes to anything ([content checks](content-checks.md#marks-for-hidden-orders)).

## Whole documents

- **`make-document`** makes one out of Markdown. When a document with this name lies in the folder already, it refuses. `sameName: keep_both` puts it beside the other one.
- **`copy-document`** makes a copy. Comments do not come along.
- **`save-as`** makes a file of the case: PDF, Word, OpenDocument, Rich Text, text, Markdown or EPUB. Google makes at most 10 MB of it.
- For a letter that is always the same, `fill-template` is better: it copies a document and fills places such as `{{customer}}`.

## Google Tasks

| Action | What it does | Taken back by |
| --- | --- | --- |
| `list-task-lists`, `find-tasks` | Lists the lists, and finds tasks by words, by day and by what is done | |
| `make-task` | Makes a task with a title, a note and a day, below or behind another one | `delete-task` |
| `change-task` | Changes title, note or day | `put-task-back` |
| `finish-task`, `open-task-again` | Ticks a task off, and opens it again | Each other |
| `move-task` | Puts it below or behind another one, or into another list | `move-task-back` |
| `delete-task` | Deletes a task. A person is asked first | `bring-task-back` |
| `make-task-list`, `delete-task-list` | Makes a list, and deletes an empty one. Nothing brings a list with tasks back | `delete-task-list` |

The lists belong to one person, and Google shares them with nobody. A task has a day and [no time of the day](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks): Google forgets it. For work of a whole team, use a system such as [Asana or Jira](ready-connections.md).

## What starts a run

- **A document was changed** (`document-changed`): one document, or all that lie in a folder. It starts when nobody has changed the document for two minutes, once for everything until then. `quiet` makes it up to five minutes. What the account of the connection has changed itself does not count, or a workflow would start itself. `own: true` counts it too.
- **A task is due today** (`task-due`): once for each open task when its day begins in `zone`, or at `from`, such as `08:00`. When somebody gives a task this day later, it starts then.

## The limits of Google

Google takes [300 reads and 60 changes a minute](https://developers.google.com/workspace/docs/api/limits) from each person in Docs. A change of a document is one read and one change, however much is in it. So change several places with one `replace-text`, and not one after the other.

## What it does not do

- It does not run a script of Google, and changes no drawing and no chart.
- It does not take a proposal over. A person does that.
- It does not change the margins, the columns or the size of the pages.
- It does not change the text of a presentation. `fill-template` makes a new one.
