# When a file of the app breaks

The app keeps its settings and what you made with it in plain files: in its own folder (`~/.nexgile-opencode`) and in the folder of each workspace. Such a file can
break: the power goes while the computer writes it, the disk is full, or somebody changes it by hand and makes a mistake. This page says what the app does then
(#2305). It is the same in the desktop app, in a server of your own, and in a cloud workspace.

## What you see

After the start, and when you come back to the window, a notice names the files that could not be read, for example `labels/config.json`. **Show in …** opens the
folder. The app goes on without what was in the file:

| File | Until it is repaired |
| --- | --- |
| `config.json` of the app | What was last saved counts (`config.json.last-saved`), else the copy of one of the last three days (`config.json.bak-<date>`): your workspaces and AI connections stay |
| `config.json` of a workspace | What can still be read of it counts; for the rest, the settings of a new workspace |
| `labels/config.json`, `statuses/config.json`, `views.json`, `preferences.json`, `drafts.json` | The defaults |
| `trusted-folders.json`, the approvals of hooks and MCP servers | Nothing is trusted or approved: you are asked again |
| `permissions.json` of a workspace or a source | What a rule could forbid is asked first ([the guide to permissions](../../packages/agent-resources/resources/docs/permissions.md#when-the-file-cannot-be-read)) |
| A project, source, page or creation | It is missing in its list; the others are there |
| `automations.json` | The scheduled tasks do not run, and the Automations screen says why |
| A chat whose first line broke | Its first line is written again from its messages. Messages that are whole stay |
| A chat with a message that broke | All its other messages are there. The notice names the chat, and its next message keeps the file as it was |
| `hooks.json` of the app | No hook of yours runs, also none that stops an agent. The page of the hooks says where the mistake is |
| The threads or the goal of a workstream, the look back | Its page says that they cannot be read, and nothing is changed in them until they are repaired |
| A version of a page | It is missing in the list of versions; the page and its other versions are there |

## Nothing is deleted

Before anything is saved in the place of a broken file, the file is kept beside it as it was: `config.json.broken-2027-01-02T08-15-00`. Repair the file by hand, or
copy from the one that was kept what you miss. A repaired file counts at once, or after a start of the app.

A file that is whole and only cannot be opened at that moment (a virus scanner holds it, too many files are open) is not written over: the change is refused with a
message, and works when you try it again.

## When an earlier version is taken over

An app from before its new name kept everything in another folder. The app of today copies it once, at its first start, and so does `nexgile`, the program for the
terminal, when that one is started first. The old folder stays as it is.

- **Something in it cannot be read**, because it belongs to somebody else or another program holds it: everything else comes along, and a notice names what stayed there.
- **The copy does not work at all**, for example because the disk is full: the app says why and ends, and so does `nexgile`. Nothing was changed. Make room and open it
  again. To begin without the old chats, give the old folder another name first.
- **The computer went off in the middle:** the next start takes the half copy away and begins anew.

An app from before the new name that you still use goes on with the old folder. What you do there after the copy does not come along, so update it.

## For those who change the app

- Read a file that the app keeps with `readOwnJson` (`packages/shared/src/utils/files.ts`), and call `noteBrokenFile` when it is JSON but not what you need. Never let
  "cannot be read" and "is not there" be the same: the first save after that replaces what the person had.
- Write with `saveFileSync` or `atomicWriteFileSync`. They wait until the disk has the new file before it takes the name of the old one, and keep a broken one.
- Add lines to a file of lines with `appendLinesSync` (`packages/shared/src/utils/append-lines.ts`). A full disk takes half a line, and the next one must not stand behind it.
- What a rule forbids is asked when the rule cannot be read. It is never open.
- `packages/shared/src/config/__tests__/broken-own-files.isolated.ts` breaks each file in seven ways. A new file of the app gets a line there.
