# Move a chat between the computer and the cloud

A chat of the desktop app goes on in a cloud workspace, with everything that belongs to it: the messages, the pictures and files, the branch, the commits that nobody pushed yet, and the changes that are in no commit. Nothing is pushed to the Git host for it. The chat on the computer stays as it is.

A chat of the cloud comes to the computer in the same way, and back into the chat that it came from: [Back to the computer](#back-to-the-computer).

Tasks CLI-5 (#2374) and CLI-6 (#2375). The switch is `cloud.handoff`, off by default ([kill switches](../runbooks/kill-switches.md#cloudhandoff)). Limits are in [limits.md](limits.md#chats-that-move).

## For the person

**Go on in the cloud** is in the menu of a chat (above the chat, in the sidebar, and in the narrow window's menu) and a button in the chat's title row. It is there when this computer is signed in to Nexgile Cloud, one of the person's organisations has the switch on, the chat has a message, and the workspace is one of this computer. It opens a panel beside the chat:

- **Where:** the workspaces in which the person may work, by organisation, those that have the chat's repository first. *New workspace at …* opens the page of the web app that makes one, with the repository chosen, because the desktop app's sign-in may not make workspaces. The panel asks every five seconds and chooses the new one as soon as it is there.
- **What goes along:** the chat with its steps, pictures and files, each folder with its branch, commits and changed files, and what stays (ignored files, stashes, other repositories inside). A program, a source or a browser that is only on this computer is named here.
- **Keys:** each one with its file and line, never with its value, and **Leave it out** or **Send it**. The button works once every one is decided.
- **How far it is:** four steps, the megabytes that are sent, and **Stop**. The panel and the app can be closed: it goes on at the next start, with the parts that did not arrive yet.

When the chat is there, it gets a card, *Went on in the cloud, 17:42 · Open there*, after the last message that both sides have. The chat stays and works on. It can be sent once more, which makes another chat in the cloud.

## The way of a chat

1. **Look.** The desktop app reads the chat and its folder (`packages/server-core/src/chat-moves/send.ts`, `lookAtMove`): the branch, the commits that the Git host does not have, the changed files, what stays, and every key that it finds. Nothing leaves the computer for it, and nothing is written into the folder or its `.git`.
2. **Choose and ask.** `POST …/chat-moves/targets` answers in which workspaces the person may work, those that have the repository first, and whether a new one can be made. `POST …/workspaces/:workspaceId/chat-moves/ask` sends the addresses of the folder's Git hosts and up to 400 commit numbers. The workspace wakes up and answers which of the commits it has, whether it has the repository, and which sources are connected there.
3. **Pack.** `packMove` writes one file (`chat.move`): only the commits that the workspace does not have, the changed files, and the chat. A key that nobody decided about stops it here.
4. **Send.** `POST …/chat-moves` begins the move under a number that the app chose, `PUT …/parts/:part` sends parts of 5 MiB with their SHA-256, `POST …/finish` ends it. After a line that broke the same number answers which parts arrived, and only the others are sent.
5. **Take.** The job `chat_moves.take` wakes the workspace, asks its runner for the chat (`chatMoves:take`), and the runner reads the file piece by piece over the internal listener (`apps/cloud-runner/src/chat-moves.ts`). It makes the folder first and the chat last (`packages/server-core/src/chat-moves/take.ts`).
6. **Over.** What was sent is deleted from the storage as soon as the chat is there. A move that did not get there is deleted after a day (`chat_moves.sweep`).

On the computer the engine `ChatsToCloud` (`packages/server-core/src/chat-moves/to-cloud.ts`) does steps 1 to 4 and waits for the rest. It keeps one record and one packed file for each move in `<CONFIG_DIR>/chat-moves` and deletes both at the end, sends three parts at a time, and tries again for up to 30 minutes when nobody answers. The window talks to it over `chatToCloud:*` (`packages/server-core/src/handlers/rpc/chat-to-cloud.ts`), which are local only: only the desktop app offers it (`deps.chatsToCloud`), and no browser and no cloud runner does.

`GET …/chat-moves/:moveId` says how far a move is, and `DELETE` stops it. Once the workspace makes the chat it cannot be stopped any more (409 `being_taken`, then `chat_is_there`): the chat is there in a moment, and is deleted like every other one.

## Once, and whole

Every step can be asked again. The runner writes down what it is going to make before it makes it, and the chat comes last: a runner that dies in the middle leaves nothing behind after its next start, and a move that is asked for twice answers the chat that is there. `take.test.ts` kills the program 30 times at random places to check this.

## Where the folder goes in the workspace

| The folder on the computer | In the workspace |
| --- | --- |
| A clone of a repository that is connected there. The addresses are compared, not the names, and SSH and HTTPS are the same (`packages/shared/src/chat-moves/addresses.ts`) | A worktree of the workspace's checkout, in the app's own folder, as a thread has one. It is trusted as long as the repository is |
| A clone of another repository | A folder of its own below `moved` in the workspace folder. Its owner decides whether it is trusted, as for a repository that was just connected |
| A folder without Git | The same |
| Only looked at: the home folder, the root of a disk, a folder without Git with more than 5,000 files or 200 MB | It stays, and the chat says so |

The branch keeps its name. If the workspace uses the name already for something else, the chat's branch gets a number behind it, and the answer says so (`branchRenamed`).

## What goes along and what stays

- **Goes along:** the branch and its commits, files that are staged, changed, new, deleted or renamed, with their rights and their line endings; a merge that is under way with its conflicts; submodules and large files (Git LFS); the chat with its pictures, files and plans; what the agent's engine remembers.
- **Stays, and is said:** ignored files (`.env`, `node_modules`), stashes, hooks and settings of `.git`, other Git folders inside of the folder, sources that only this computer reaches, and the person's sign-ins.
- **A key** in a file or in a commit stops the move until the person decides for each: leave it out, or send it. A file that is left out does not travel, and neither does a commit that holds it: what these commits changed arrives as staged. Keys in the messages of the chat are hidden without a question.

What the chat says of paths of the computer is turned to the paths of the workspace, and the agent is told once where it is now and what is not there (`packages/shared/src/chat-moves/note.ts`).

## Back to the computer

### For the person who brings it

**Go on on my computer** is in the menu of a chat of a cloud workspace and in its title row, in the web app and in a window of the desktop app. On the computer from which a chat went out, its card *Went on in the cloud* has **Bring it back**. It is there for whoever may work in the workspace, while the switch is on for the organisation.

- **In the desktop app** it opens a question: which chat comes and from where, what comes along and what stays in the workspace, and where it goes on. Nothing is brought before its button is pressed. A workspace that sleeps wakes up for the question.
- **In the web app** a link opens the desktop app with the same question. Beside it are the page with the desktop app's installers, the branch with the two commands that fetch it (and how many commits and files are only in the workspace so far), and the chat as a Markdown file.
- **How far it is:** the workspace wakes up, the agent ends the step that it is in (**Stop it now** does not wait for that), the workspace packs, the file is loaded, the folder and the chat are made. The question and the app can be closed: it goes on at the next start, with the parts that are not here yet.

### Where it goes on

| Place | When it is offered |
| --- | --- |
| A folder of its own beside the person's, `shop-demo-voucher` beside `shop-demo`: a worktree on the chat's branch | The repository is on this computer. Chosen first, because open work is never touched |
| The person's folder | While nothing is open in it: no changed file, no new one, no merge or rebase, no submodule. Otherwise the reason stands beside it. The folder that the chat had before is chosen first when it is free |
| A new folder with the whole repository | The repository is not on this computer |

A repository is found by the addresses of its Git hosts, or by its commits when nobody published it, in the folders of the last chats and beside them; if it lies in two folders, both are offered. **Another folder…** takes one that was not found, and says so when it belongs to another repository. A branch that is in use in another folder gets a number behind its name.

In the person's folder nothing is ever written over: when an ignored file lies where one of the chat belongs, or something was changed since the question, the move stops before it changes anything (`packages/server-core/src/chat-moves/in-place.ts`). When the app, its Git or the whole computer ends in the middle, the next start puts the folder back as it was, with the file that was written by half and the lock that Git left (`cut-off-git.ts`), and begins again; a folder in which somebody wrote since stays as it is. A new folder is not trusted by itself: what came was made elsewhere, and the chat asks as for every folder that is new.

### One chat, or two

Every move has a number that both sides keep in the chat. A chat that comes to a side which has one of its moves goes on in the chat that is there: what was said since then is put behind the last message that both have, with a card at each move (`partnerOfMoves` and `joinMovedChat` in `packages/server-core/src/sessions/session-manager/moves.ts`). It is written beside the chat first and takes its place in one step, so that a program that ends in the middle leaves the chat as it was.

When the chat that is there went on as well, nothing is mixed: what comes is a chat of its own, both stay, and both say it. The question says so before.

### The way of a chat that comes

1. **Look.** `POST …/chat-moves/look` asks the workspace what the chat holds, its Git hosts and up to 400 commit numbers. The desktop app compares them with the repositories of the computer.
2. **Ask for the file.** `POST …/chat-moves/out` has the runner pack the chat, with only the commits that the computer does not have, and store it in parts of 5 MiB. The app asks every three seconds and hears how far that is.
3. **Load.** `GET …/chat-moves/:moveId/content` reads the parts, three at a time; a line that broke goes on with those that are missing.
4. **Make.** The folder first and the chat last, as in the workspace.
5. **Tell.** `POST …/chat-moves/:moveId/arrived` puts the card *Went on at a computer* into the chat of the workspace, and what was stored is deleted. Until then, and also after it, the cloud has all of the chat.

The engine is `ChatsToComputer` (`packages/server-core/src/chat-moves/to-computer.ts`), over `chatToComputer:*`, which are local only. Its records and the files that are on their way are in `<CONFIG_DIR>/chats-from-cloud`.

### A link of a foreign page

`nexgilecode://cloud-chat/<organisation>/<workspace>/<chat>?at=<address of the cloud>` opens the question and nothing else: any page may show such a link. Only these four words are read from it. An address at which this computer is not signed in is named, and no sign-in is offered there.

## Who may

The owner and the editors of the workspace (`mayMoveInto` in `apps/platform-api/src/modules/chat-moves/service.ts`), in their session, with the desktop app's sign-in (`workspaces:connect`) or with a personal API token (`workspaces:write`). A service token cannot: a chat belongs to a person. The right is asked again at each step, and in the job once more right before the workspace makes the chat. The same people may bring a chat of the workspace to their computer, also one that somebody else began there: they can read all of it, and its folder, already. A move is only there for the person who began it.

The audit log has `chat_move.begun`, `chat_move.taken`, `chat_move.failed` and `chat_move.dropped`, and for the way to the computer `chat_move.out_begun`, `chat_move.out_taken`, `chat_move.out_failed` and `chat_move.out_dropped`, with the workspace, the size and the number of the chat. No entry, no row and no line of a log says what the chat is called, what its branch or its folder is called, or what is in them.
