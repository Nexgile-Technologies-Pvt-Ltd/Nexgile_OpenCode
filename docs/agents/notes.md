# Notes on the picture

A question to a colleague has a place on [the picture of a workflow](canvas.md): a note beside the step that it is about, or somewhere free on
the picture. Others answer it, and whoever has what they need closes it. Notes are for the people who build. **No agent, no Runtime and no
customer ever gets one.**

> The format and the server know notes. The pages that this guide describes are being built (FLW-8, #2069).

They need the switch `studio.gaps.flw`. Without it no page shows a note, and the files of a project that has some stay as they are.

## Write one

1. Press **Note** in the bar below the picture. Then press the step that it is about, or a free place. With the keyboard, open the step
   first: its panel has **Write a note** too.
2. Write the text. It is Markdown: lists, links and words in bold. HTML is shown as text, never as a page.
3. Write `@` and a name to ask somebody. The person is told as soon as your changes are saved, by a message in Nexgile and by email if they
   want emails. Only people who can see the project can be named.

A note has one of five colours, which mean what your team wants them to mean. The colour is never the only sign: a note that is closed says
so in words.

| You want to | Do this |
| --- | --- |
| Move a note | Pull it, or press the arrow keys while it has the focus. Dropped on a step, it belongs to that step |
| Answer | Open the note and write below it |
| Close it | **Close the note**. It goes out of the picture and stays in the list, with who closed it and when. **Open again** brings it back |
| See all of them | **Notes** above the picture lists them for all workflows, the open ones first, and finds words in them |
| Delete it | In the note, or with **Undo** while the page is open |

The page of the project and the list of projects say how many notes are open.

A note stays when its step is deleted: a question can be about just that. It is in the list with "The step is gone", and can be pulled to
another one. A step that gets another name in the files takes its notes along. A step that is copied, also to another project, comes without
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
| The [comparison](compare-versions.md) of two versions | In a line of their own: written, answered, closed. They are no change of what the agent does |
| A [release](release.md), its digest, its signature | No. A report about tests still counts after somebody wrote a note, and who only wrote notes may still approve the release |
| Tests, [tries](try-a-draft.md), the Runtime | No |
| The [assistant](assistant.md) and every other model | No. It gets neither the text nor the names of the files, and cannot delete one |
| The [app store](app-store.md) | No. A project is put there without them |

A project has at most 500 notes. A text has at most 4,000 characters, and a note 100 answers.

## What to write and what not

Do not write what nobody may keep, such as a password or the data of a customer. A note is looked through for keys and passwords like every
file: Git and a file of the project are refused while there is one in it. It stays in the older versions after somebody deletes it.
