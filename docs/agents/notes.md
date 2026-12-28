# Notes on the picture

A question to a colleague has a place on [the picture of a workflow](canvas.md): a note beside the step that it is about, or somewhere free on
the picture. Others answer it, and whoever has what they need closes it. Notes are for the people who build. **No agent, no Runtime and no
customer ever gets one.**

They need the switch `studio.gaps.flw`. Without it no page shows a note, and the files of a project that has some stay as they are.

## Write one

1. Press **Note** in the bar below the picture. Then press the step that it is about, or a free place. With the keyboard, choose the step in
   the list **Where it stands**. When a step is open, it is chosen already.
2. Write the text. It is Markdown: lists, links and words in bold. HTML is shown as text, never as a page.
3. Write `@` and a name to ask somebody. The person is told as soon as your changes are saved, by a message in Nexgile and by email if they
   want emails. Only people who can see the project can be named.
4. **Write the note**, or Ctrl+Enter. What you type stays in this browser when you close the page before, until you write it.

A note has one of five colours, which mean what your team wants them to mean. The colour is never the only sign: a note that is closed says
so in words.

A note never covers a step or another note. Several at one step stand beside it, the ones without room there farther to the right with a
dotted line to their step, and one at a free place moves aside when the picture grows. The file keeps the place that you chose. In the
[list of steps](canvas.md#the-list), which a phone shows, the notes stand below their step, and those at free places at the end.

| You want to | Do this |
| --- | --- |
| Move a note | Pull it with the mouse: dropped on a step, it belongs to that step. Or press Alt and an arrow key while it has the focus (with Shift farther), or choose the place in the note |
| Answer | Open the note and write below it. When two people answer at the same moment, both answers are kept |
| Write the text anew | **Change** in the note. Only who wrote it has this button |
| Close it | **Close the note**. It goes out of the picture and stays in the list, with who closed it and when. **Open it again** brings it back |
| See all of them | **Notes** above the picture lists them for all workflows, the open ones first, and finds words in them |
| Delete it | In the note, or with Delete while it has the focus. **Undo** brings it back while the page is open |

The button **Notes** and the list of projects say how many notes are open. A link to an open note leads to it (`?note=<id>`).

A note stays when its step is deleted: a question can be about just that. It is in the list with "Its step is gone", and can be pulled to
another one. On the picture it stands at the right, with a sign. A step that gets another name in the files takes its notes along. A step that is copied, also to another project, comes without
notes.

## Who may what

Whoever may see the project reads its notes. Whoever may change the project writes, answers, moves, closes and deletes them, also those of
others: a note is a file of the project, and its history says who changed what. It says who wrote it and when, by the name that this person had
on that day. In a project that comes from Git or from a file, such a name proves nothing, as in the text of a commit.

## Where they are

Each note is a file, `notes/<id>.yaml` ([its fields](package-format.md#notes)), and is saved, joined with the changes of others, taken back and
written into [Git](git.md) like every other file. Writing one makes a version of the project.

| Where | Has it notes? |
| --- | --- |
| Versions, [Git](git.md), a [file of the project](package-as-file.md), a copy of the project | Yes |
| The [comparison](versions-page.md#in-words) of two versions | In a line of their own: written, answered, closed. They are no change of what the agent does |
| A [release](release.md), its digest, its signature | No. A report about tests still counts after somebody wrote a note, and who only wrote notes may still approve the release |
| Tests, [tries](try-a-draft.md), the Runtime | No |
| The [assistant](assistant.md) and every other model | No. It gets neither the text nor the names of the files, and cannot delete one |
| The [app store](app-store.md) | No. A project is put there without them |

A project has at most 500 notes. A text has at most 4,000 characters, and a note 100 answers.

## What to write and what not

Do not write what nobody may keep, such as a password or the data of a customer. A note is looked through for keys and passwords like every
file: Git and a file of the project are refused while there is one in it. It stays in the older versions after somebody deletes it.
