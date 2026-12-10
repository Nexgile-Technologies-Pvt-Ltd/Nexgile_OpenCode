# Editing specs

This page is for Nexgile Specs. It says how several people write one spec document together: the Editing, Suggesting
and Viewing modes, suggestions, comments, and the document's versions.

**Screens on this page:** a spec document's editor with its mode picker and status line, and the side panel's
**Suggestions**, **Comments** and **History** tabs; the project's **History** tab.

## Writing together

Everyone who has a document open sees each other's typing within a moment, and each other's cursors with their names.
The avatars above the document show who has it open. Nobody has to save: the status line says **Saving…** and then
**Saved**.

## Modes

| Mode | What typing does | Who gets it |
|---|---|---|
| **Editing** | Changes the document for everyone | Editors, Admins and Owners, on a document that is not approved |
| **Suggesting** | Proposes a change that others accept or reject | Commenters and above, also on an approved document |
| **Viewing** | Nothing: read only | Everyone |

- You start in the highest mode your role allows. The browser remembers the mode you last chose on each document.
- Shortcuts: Ctrl+Alt+E, Ctrl+Alt+S and Ctrl+Alt+V (Cmd+Option on a Mac) switch to Editing, Suggesting and Viewing.
- An approved document says "Approved on <date>. Changes are suggestions until someone reopens it." and offers
  Suggesting and Viewing only ([Approvals](./specs-approvals.md)).
- When your role changes while the document is open, the editor follows within a few seconds; the page says why it is
  read only.

### Task lists

In `tasks.md` each task line has a box: Not started, In progress, Done. Click it, or press Ctrl+Enter (Cmd+Enter on a
Mac) on the line, to move it on. Type `- [ ]` and a space at the start of a line to start a task; Enter at the end of a
task starts the next one with the next free number, and Tab makes it a sub-task. If two people make the same number
at once, the second one shows **Use next free id**. A chip on each task line shows its work item
([Work items](./specs-work-items.md)).

### Pasting and images

A paste adds at most 256 KB, and a document holds at most 512 KB of Markdown. Pasted and dropped images are uploaded
and shown where you put them; other files are left out. Links other than `http`, `https` and `mailto` are removed.
Markdown the editor cannot show as formatted text is kept exactly as written, in a grey box.

## Suggestions

Choose **Suggesting** and type, delete or type over a selection. New text is underlined and deleted text struck
through, in your colour, with a marker in the margin. Keystrokes in one place within 30 seconds are one suggestion.
Formatting, moving blocks and code blocks cannot be suggested: switch to Editing, or replace the text.

The **Suggestions** tab lists the pending suggestions in document order, with who made each one and a badge for its
source:

| Badge | Made by |
|---|---|
| **Person** | a person in Suggesting mode |
| **Spec agent** | the project's agent, for the person who asked it ([The spec agent](./specs-agents.md)) |
| **Automation "name"** | an automation |
| **MCP "client"** | a coding agent connected over MCP ([Coding agents](./specs-mcp.md)) |
| **API "token"** | a program using an API token |

- **Accept** makes the change part of the document; **Reject** removes it. Editors and above decide.
- Filter by **Author** and **Source**, then **Accept all from…** or **Reject all from…** decides every suggestion the
  filters show (at most 500), after you confirm. A bulk accept leaves out a program's suggestion that someone typed
  into after it was made ("Changed after it was proposed"): read it and accept it on its own.
- A suggestion is **Outdated** when someone else rewrote the text it changed. **Decided** lists the latest decisions.
- A pending suggestion is not part of the text yet: exports, agents and search read the document as if it were
  rejected.
- You are told when someone decides your suggestion.

## Comments

Select text and choose **Comment**, or press Ctrl+Alt+M (Cmd+Option+M on a Mac); with nothing selected you comment on
the whole document. Commenters and above comment, in any mode, also on an approved document. Comments never change the
document's text.

- Commented text has a light background, a line under it and a marker in the margin; Tab reaches the marker and
  Enter opens its thread.
- The **Comments** tab lists the threads in document order, with **Open**, **Resolved**, **Mine** and **Mentions me**.
  A dot marks a thread with something new for you.
- Type `@` and a name to mention a project member (at most 10 a comment); they are told.
- **Edit** your comment for 7 days; **Delete** it any time. **Resolve** and **Reopen** are for the person who started
  the thread and the project's Admins and Owners. **Copy link** copies the document's address with the thread open.
- When the commented words are deleted, the thread says "The text this comment was on was removed" and stays.
- A comment that looks like it holds a password, key or token is refused, and nothing of it is kept.

## Versions

Versions are made by themselves: 2 minutes after people stop typing, at least every 30 minutes while they keep
typing, and when the last person closes the document. Approvals, exports, imports and restores make versions too.

- The **History** tab beside the document lists them, newest first, with the people whose changes each one holds and
  a badge for each program. **Named only** keeps the ones with a name.
- **Name current version** (Editors and above) keeps the moment under a name, such as "Shared with the client". Named
  versions are kept for good.
- Choosing a version shows it read only, with **Back to current**, **Compare with current**, **Restore** (Admins and
  Owners) and **Download this version**.
- **Compare** shows what changed, **As the document** or **Line by line**, with **Previous change** and **Next
  change**. Changes are marked with `-` and `+`, not by colour alone.
- **Restore** makes that version's text the document's text for everyone, at once. The text before it is kept as a
  version named "Before restore": restore that one to undo. An approved document must be reopened first.
- **Restore the spec to a point in time** (the spec's History tab) restores every document of the spec to its last
  version at or before a time you choose, after showing what changes. The spec's approvals do not change.
- The project's **History** tab lists the versions of every document you can read, with filters.
- Every version is kept for 30 days; after that, unnamed automatic versions are thinned to one an hour, and after 90
  days to one a day.

## Working offline

When the connection drops, keep typing. Your edits stay in the browser and are sent when you are back, merged with
what others typed. The status line says "Offline. Your changes are kept on this device and sent when you are back."
Edits that waited more than 14 days are sent only if you say so.

The browser keeps a copy of each document you open, so offline edits survive a closed tab. It is deleted when you
sign out, when someone else signs in on that browser, and when you lose access. On a shared computer, sign out when
you are done.

## When something goes wrong

| The editor says | What to do |
|---|---|
| **Offline. Your changes are kept on this device…** | Nothing: they are sent when the connection is back. |
| **You were signed out. Sign in again to send your changes.** | Select **Sign in again**; you come back to the document and your edits are sent. |
| **Read only**, with a reason | Your role lets you read only, it changed, or the document is approved. Ask a project Admin, or suggest instead. |
| **Some of your changes could not be saved…** | The document turned read only while you had unsaved edits. **Copy my unsent text** keeps them. |
| **This document reached its size limit (512 KB)** | Delete something, or split the document. |
| **This document was changed by a newer version of the app. Reload to keep editing.** | Reload the page. |
| **This document could not be opened.** | Use the link to download its Markdown, and report the problem. |
| **This feature is turned off for now.** | Nexgile turned co-editing off for a while: the document is read only, and suggestions and comments still work. |
| A suggestion or comment with **Retry** | It was not saved. Select **Retry**; your text is kept. |

If it keeps happening, use **Help > Report a problem** ([Get help](./cloud-help.md)).
