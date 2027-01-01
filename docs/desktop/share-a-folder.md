# Let the cloud use a folder of your computer

A chat that runs in Nexgile Cloud can read and change files in folders of your own computer, when you let it. The computer stays at
home, the desktop app is open there, and you write from your phone: "take the budget from my desk and put it into the report".

It is behind the switch `cloud.local_folder` (off by default) and a setting of the organisation
(**Settings, Own computers**), which is off too until an administrator allows it.

## For the person

1. Open the desktop app and sign in to Nexgile Cloud ([how](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/desktop/nexgile-cloud.md#sign-in)).
2. Go to **Settings, Account, Nexgile Cloud** and choose **Let the cloud use a folder**. The same card is in **Go on in the cloud** of a chat.
3. Pick up to ten folders, whether chats may only read there or also write, whether they may ask for commands, and for how long. A day is
   the usual.
4. Write in a chat of yours in the cloud, in the web app, on the phone or in the desktop app: "read budget.xlsx on my computer".

In the web app the computer stands in the list of a chat's sources, with whether it can be reached now.

While it is open, the sign of the app in the bar of the system has a dot, and its menu says what was used last, with **Stop**.

| What | Where it is asked |
| --- | --- |
| To read a file, list a folder, search | nowhere: you picked the folder |
| To change a file | in the chat, as for any change; a rule of the chat can allow it for longer |
| To change a hook or a setting of Git (`.git`), or the settings of agents, their hooks and servers (`.claude`, `.nexgile`, `.mcp.json`) | at the computer as well, each time: what stands there can start programs, or change what agents may do |
| To run a command | at the computer, each time. The words of the command, the folder and the chat stand there. After five minutes without an answer it counts as a No |

What a chat did stands under **What was done** in the same place, also what was refused. The list stays on the computer (the last
5,000 entries, 30 days at most) and can be searched.

**Stop** is in the menu of the bar, in the settings, and in the web app under **Own computers**, also from a phone. What is under way ends
at once: a command with everything that it started, and a file is the old one or the new one, never half. The folders are closed as well
when the time is over, when you sign out or leave the organisation, when the organisation is suspended or asks for its own sign-in by now, and when an administrator says so.

When the computer sleeps, is off or has no network, a chat is told so at once and goes on without it. As soon as the computer is back,
also in another network, it goes on.

### Who gets there

Only your own chats: those that you began, with a message that you wrote. When somebody else writes in your chat, or when an automation, a
mail, a program or another thread began it, the chat has no computer. It says whose computer it is, and nothing about the folders.

### What cannot be reached

- Everything outside the folders that you picked. `..`, a link that leads out, another name of the same place, large and small letters:
  the computer looks at the place itself, each time, not at what the cloud says.
- Folders with keys and settings (`~/.ssh`, the folder of this app, the folders of browsers and mail programs) cannot be picked, and stay
  closed when they are inside of a picked folder. They count where they really are: if `~/.ssh`, or one file in it, is a link into
  `~/dotfiles`, then `dotfiles` cannot be picked, and its keys stay closed when you make the link later.
- A file with a second name elsewhere (a hard link) is not changed.
- The rules of the app on this computer hold as well. What **Permissions** forbids here is forbidden for the cloud, whatever the chat allows.
- A command runs in the sandbox of the app: it sees the picked folders and the programs, not the rest of your home folder, and it gets no
  key of your environment. Where the system has no sandbox, the question says that the command can reach all that you can, and it is not run
  when the settings of the app allow commands in the sandbox only.

### What stays in the cloud

What a chat reads becomes part of the chat, as if you had pasted it. A file that it read whole has a copy in the folder of the chat in the
workspace, so that programs there can open it. Who can open the chat can read both. They go when the chat is deleted; **Stop** does not
delete them. The names of the folders stand nowhere on the platform itself, only in the chat.

One file can be 25 MB for reading and 10 MB for writing. A folder on a network drive works while the drive is there.

## For administrators

**Settings, Own computers** says how far it may go for everybody: nothing (as delivered), read files, read and write files, or also run
commands. A computer allows less than that, never more. A narrower rule holds at once, also for computers that are open. The setting can
be kept in code as `own-computers` ([settings as code](/guides/settings-as-code)).

On computers that a company looks after, `"allowCloudFolders": false` in the
[managed settings](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/packages/agent-resources/resources/docs/managed-settings.md) switches it off in the app, whatever the cloud says.

The audit log has an entry when a computer is opened and closed, for each file that a chat changed, for each command, and one a day for each
chat that read. It never holds names of folders or files, or the words of a command.

## For whoever runs the product

| Part | Where |
| --- | --- |
| The computer: which paths, files, commands, questions, the list | `packages/server-core/src/local-folders` |
| The desktop app: card, form, question, sign in the bar | `packages/app-ui/src/renderer/components/local-folders`, `apps/electron/src/main` |
| The line between them, its messages | `packages/platform-client/src/computer-line.ts` |
| The platform: shares, rules, lines, calls | `apps/platform-api/src/modules/computers` |
| The tools of a chat | `packages/session-tools-core`, `packages/server-core/src/sessions/session-manager/computers.ts` |
| The runner | `apps/cloud-runner/src/computers.ts` |

- **The computer calls out**, and nothing calls in: one WebSocket to `/api/v1/computers/line`, opened with a secret that belongs to this one
  share. The database keeps its SHA-256 only. The app keeps it in the store for credentials.
- **The platform only makes it narrower.** Before each call it asks: is the switch on, may the organisation do it, is it the person's own
  chat, does the sign-in still hold. The computer asks everything again that it can know by itself.
- **No folder is known to the platform.** The names, the contents and the words of commands pass through it and are not kept, not in the
  database and not in a log.
- **Two copies of platform-api**: the line of a computer is in one of them (`computers.line_address`). The other one asks it over the internal
  address, with a token that holds for a minute. When a copy ends, the app opens its line at the other one.
- **Nothing twice.** Each call has a number. After a lost connection the runner asks again with the same number; the computer answers with
  what came of it. It writes down that a change or a command begins before it begins. If the app was ended in between, it says of a file
  whether it was written, and of a command that nobody knows.

| To find out | Look at |
| --- | --- |
| How many computers are there now | `computer_lines_open` |
| What came of calls, and why lines ended | `computer_calls_total`, `computer_lines_ended_total` |
| Why one does not come | the event `computers.disconnected` with its `close_code` in the log of platform-api |

[Switching it off](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/runbooks/kill-switches.md#cloudlocal_folder) closes every line within ten seconds.
