# Editing specs

This page is for Nexgile Specs. It says how several people write one document together: the bar and its menu, Editing,
Suggesting and Viewing, suggestions, comments, and going back to an earlier version.

**Screens on this page:** a document with the bar over its text, **More actions**, and the four tabs beside it:
**Agent**, **Comments**, **Connections** and **History**.

## Writing together

Everyone who has a document open sees each other's typing within a moment, and each other's cursors with their names.
Nobody has to save: the page says **Saving…** and then **Saved**.

Every kind of document has the same places. At the left stands the tree of everything written in the project, with a
search. A pencil with a number beside a name says how many suggestions wait in that document to be accepted or
rejected. Over the text stands one bar: the name, the state, **Connection map**, **Share**, and the three dots,
**More actions**, with everything else. A spec has its steps below the bar: **Requirements**, **Design**, **Tasks** and
**Build**.

## Modes

**More actions** > **Work on it** has the three modes.

| Mode | What typing does | Who gets it |
|---|---|---|
| **Editing** | Changes the document for everyone | Editors, Admins and Owners, on a document that is not approved |
| **Suggesting** | Proposes a change that others accept or reject | Commenters and above, also on an approved document |
| **Viewing** | Nothing: read only | Everyone |

- You start in the highest mode that your role allows. The browser remembers what you chose on each document.
- Shortcuts: Ctrl+Alt+E, Ctrl+Alt+S and Ctrl+Alt+V (Cmd+Option on a Mac) for Editing, Suggesting and Viewing.
- An approved document can be changed again after somebody reopens it ([Approvals](./specs-approvals.md)).
- When your role changes while the document is open, the page follows within a few seconds and says why.

## Adding to the text

Type `/` at the start of a line or after a space, and choose: a requirement, a criterion, a table, a picture, a drawing, a link to
the code or to a design. The same list stands in **More actions** > **Add to the text**. Markdown works as you type:
`## ` for a heading, `- ` for a list, `**bold**`.

- **A picture:** paste it, drop it, or choose **Insert image**. **Insert prototype or video** takes an HTML page or a film.
- **A source:** put the cursor into the requirement, choose **Add source** and say on which file, page or decision it rests.
- **A design in Figma:** in Figma, select the frame and copy the link to it. Then put the cursor into the requirement, choose
  **Add source** > **A frame in Figma** and paste the link. The picture of the frame stands beside the requirement, under
  **Connections**. The file has to be in the project's **Settings** > **Figma** first.
- A paste adds at most 256 KB, and a document holds at most 512 KB of text.

In a plan (**Tasks**) each line has a box: not started, in progress, done. Click it, or press Ctrl+Enter (Cmd+Enter on a
Mac) on the line. Enter at the end of a task begins the next one, Tab makes it a sub-task. A line that has a work item
shows it ([Work items](./specs-work-items.md)).

## Suggestions

Choose **Suggesting** and type, delete or type over a selection. New text is underlined and deleted text struck
through, in your colour. Formatting and moving a block cannot be suggested: say it in a comment.

**Where they are:** in the text, with **Accept this change** and **Reject this change** beside each, and in the tab
**Comments**, below the comments. When a document has changes that wait, a bar below the text leads through them, also from one document
to the next. Each says who made it: a person, the **Spec agent**, an automation, a coding agent over MCP or a program.

- **Accept** makes the change part of the document, **Reject** removes it. Editors, Admins and Owners decide. In an approved
  document only who may reopen it decides.
- **All at once:** **Accept all** and **Reject all** in the bar below the text, for this document. In the tab **Comments** you can
  first choose one **Author** or one **Source**. For everything that one chat with the agent suggested, in all documents,
  use the box **Agent changes** in that chat, with **Undo** afterwards.
- Ctrl+Z (Cmd+Z on a Mac) takes back what you did last: words that you typed, or a change that you just accepted or
  rejected.
- A suggestion that somebody typed into after it was made is left out of "all": read it and decide it alone.
- **Take back** withdraws a suggestion of your own while nobody decided it.
- **Outdated** means that somebody else rewrote the text that it would change.
- A suggestion that waits is not part of the text: files, agents and search read the document without it.

**What waits for you in the whole project:** the project's **Home**, under **Waits for you**.

## Comments

Select a word, a line or a paragraph and choose **Comment** in the small bar, or press Ctrl+Alt+M (Cmd+Option+M on a
Mac). With nothing selected, the comment is on the whole document. Commenters, Editors, Admins and Owners comment, also
on an approved document. A Viewer reads comments but cannot write them: ask an Owner or Admin for the role Commenter.

- A comment stands beside its line, and in the tab **Comments**, which has the filters **Open**, **Resolved**, **Mine**
  and **Mentions me**.
- Type `@` and a name to mention somebody of the project. They are told.
- **Edit** your comment for 7 days, **Delete** it any time. **Resolve** closes a thread, **Reopen** opens it again: whoever
  began it, and Editors, Admins and Owners.
- When a guest from outside can open the document, the page says so before you write. **Members only** keeps a thread from
  guests.
- A comment that holds a password, a key or a token is refused.

## Versions, and going back

Versions are made by themselves: shortly after people stop typing, at each approval, and before each restore.

1. Open the document, then the tab **History**. The versions stand below the steps, the newest first, with who changed
   something. **Named only** shows those with a name.
2. **Show** opens a version to read. **Compare** shows what is different, in the text or line by line.
3. **Restore** makes the old text the text of the document, for everyone (Owners and Admins). The text before it is kept
   as a version named "Before restore": restore that one to undo. An approved document has to be reopened first.

- **Name current version** keeps a moment under a name, such as "Shared with the client". Editors and above.
- **Restore the spec to a point in time**, at the end of the tab, puts all documents of a spec back at once.
- **What changed in the whole project, for example since last week:** **All tools** > **What happened** has everything that people and agents did, by
  day, each line with what it is about, also by the name of what was deleted, and with what changed, such as "Status: Ready → Done", with **Filters** for a person, for days and for one place (**About**: Settings says who changed the settings), and the list **Document versions**.
- **What changed in this document since the last version:** **More actions** > **Compare with the last version**.
- Every version is kept for 30 days. After that, versions without a name are thinned out. Named versions and
  those of an approval stay.

## Working offline

When the connection drops, keep typing. Your words stay in the browser and are sent when you are back, together with
what others typed. Words that waited more than 14 days are sent only if you say so. The copy in the browser is deleted
when you sign out. On a shared computer, sign out when you are done.

## When something goes wrong

| The page says | What to do |
|---|---|
| **Offline. Your changes are kept on this device and sent when you are back.** | Nothing: they are sent when the connection is back. |
| **You were signed out. Sign in again to send your changes.** | Select **Sign in again**; you come back to the document and your words are sent. |
| **Read only**, with a reason | Your role lets you read only, it changed, or the document is approved. Ask an Admin of the project, or suggest instead. |
| "Some of your changes could not be saved" | The document turned read only while you were writing. **Copy my unsent text** keeps your words. |
| **This document reached its size limit (512 KB)** | Delete something, or split the document. |
| **This document was changed by a newer version of the app. Reload to keep editing.** | Reload the page. |
| "This document could not be opened" | Use the link to download its text, and report the problem. |
| A suggestion or comment with **Retry** | It was not saved. Select **Retry**; your text is kept. |

If it keeps happening, use **Help > Report a problem** ([Get help](./cloud-help.md)).
