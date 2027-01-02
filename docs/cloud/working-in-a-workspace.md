# Working in a workspace

A cloud workspace is the desktop app's screens in your browser, working on a computer in the cloud (the workspace's
**runner**) instead of yours. You open it from **Agents** (`/o/<organisation>/agents`): pick a workspace and press
**Open**. This page says what runs where, what happens when you close the tab or come back later, how several tabs and
several people share a workspace, and what stays in the desktop app.

- [What runs where](#what-runs-where)
- [Opening a workspace](#opening-a-workspace)
- [Cowork, before a workspace runs](#cowork-before-a-workspace-runs)
- [Closing the tab](#closing-the-tab)
- [Coming back and waking](#coming-back-and-waking)
- [When the connection drops](#when-the-connection-drops)
- [A hint when a task is too thin](#a-hint-when-a-task-is-too-thin)
- [Several tabs and several people](#several-tabs-and-several-people)
- [Viewers](#viewers)
- [Links to a screen](#links-to-a-screen)
- [What is only in the desktop app](#what-is-only-in-the-desktop-app)

## What runs where

| Where | What |
|---|---|
| **The workspace's runner** (a container in the cloud) | The repositories' checkouts and every file the agents write; chats, the project chat and its coordinator, threads and their worktrees and branches; the Tasks board and its runs; scheduled tasks; source control (commit, push); the AI connection's key; pull request watching. |
| **Your Git host** (GitHub, GitLab and [the others](git-hosts.md)) | What the agents push: branches and pull requests. They stay there when the workspace is deleted. |
| **Your browser tab** | Only the screens. It keeps nothing of the work: your colour theme, how you type (send key, spell check, capitals), links, downloads, notifications and copy and paste are the tab's. |

The screens are the desktop app's own: chats (send, stop, permission prompts, plans, the model menu), the project chat
and its coordinator, threads (their chat, questions, Review changes, Apply to my folder, Resolve, pull request cards),
the source control panel, the Tasks board, scheduled tasks and settings. Where the browser does something differently
(uploads, downloads, links), [Features in the browser](features-in-the-browser.md) says how.

A new chat works in the workspace's own folder, above the repositories, so its agent sees all of them. The panels beside
it find the repositories by themselves:

- **Source Control** shows the repository at once when the workspace has one, and asks which when it has several. The
  picker at its top changes to another. A merge with conflicts is finished there, or left with **Give up the merge**:
  the files are then as they were before it. A repository with checks of its own (Git hooks: husky, lefthook, pre-commit, or a script) has up
  to 15 minutes for them before a commit, a push or the merge of a pull. After a few seconds the panel says that they may be running, with
  **Stop** (`sourceControl:stop`), which ends them with all that they started. When one says no, the panel names it and keeps what it wrote until the next try
  (`packages/server-core/src/services/git-hooks.ts`). A failed step after a change of branch (`post-checkout`) is told as that: the branch is changed.
  In a workspace these checks run in the sandbox of the runner's own Git, and those before a commit without the network.
- **The editor** checks each file with the language server of the repository the file is in. In TypeScript, JavaScript and
  Python, F12 goes to a definition in another file, Shift+F12 lists the uses in the repository, and F2 renames in all
  of its files: open files keep the change unsaved, the others are saved. In TypeScript, press F2 where the name is
  defined (F12 goes there): on a name that the file imports, F2 changes it in that file only and writes `as` into the
  import. A file that the `tsconfig.json` excludes, such as a test, is not renamed unless it is open. Files with no
  `tsconfig.json` or `jsconfig.json` in their folder or above count too, open or not: up to 300 that mention the name,
  those that import the file first. No server checks files in other languages, such as C# or Go: **Problems** says so
  when one is open. Build them in the terminal, or let the agent do it.
- **Run and Debug** lists the configurations of every repository's `.vscode/launch.json`, with the repository's name when
  more than one has some. It debugs JavaScript, TypeScript and Python without anything to install: a Python program
  runs with the virtual environment (`.venv` or `venv`) of its folder or one above, which needs no `debugpy`. It names
  the configurations it cannot start, such as those of .NET.

To let the agent work in one repository only, choose it with the folder button under the message box.

The folder above the repositories is trusted once each repository in it is; until then a command there asks first. A
repository that could not be checked out does not count, since nothing of it is there. In a workspace without a
repository, such as a personal one, there is nothing to trust: a command that can change something asks first.

## Opening a workspace

**Open** on the Agents page goes to the workspace's page, `/o/<organisation>/agents/w/<workspace>`. If the workspace is
stopped, the page starts it. The start-up view shows its steps: start the workspace, then check out the repositories. Then
the app opens on the project of the workspace's first repository, unless the address names another screen (see
[Links to a screen](#links-to-a-screen)). Whether a repository may bring its own commands and instructions is asked there
([Connect a repository](connect-a-repository.md#starting-checking-out-and-trusting)).

Where the organisation shares an AI connection ([Organisation AI](organisation-ai.md)), a new workspace uses it from the
start. Otherwise it has none yet: the app opens on its setup, as the desktop app does on a first start. Once a connection
is added, every chat, thread and task of the workspace uses it.

A workspace you cannot open (you were not added to it, your access was taken away, it belongs to another organisation,
or it was deleted) shows "Page not found": the page does not tell which of these it is, and says to ask for access.

The workspace has one name, everywhere: **Settings > Workspace** shows the name of the Agents page, and **Edit** there
changes it for everybody (whoever may change the workspace's settings has the button).

## Cowork, before a workspace runs

**Cowork** in the top bar opens the app at once, without a repository. Someone who may create workspaces gets one of
their own, named **Chats**, which costs nothing until their first message starts it. Until then only the message
box works: every other page says that it is there after the first message, and Settings offers **App**,
**Appearance**, **Input** and **Shortcuts**, which are kept in the browser. The same holds while that workspace is
stopped: the next message starts it again, and **Open previous chats** starts it without one.

A Viewer gets no workspace of their own. Cowork tells them to choose one that somebody shared with them, or, when nobody
has, whom to ask.

## Closing the tab

Closing the tab, or the browser, stops nothing. Chats that are answering, threads at work, task runs and scheduled tasks
go on on the runner. Come back from any computer: the chat shows the finished answer, and the threads show their
reports, their branches and their pull requests.

## Coming back and waking

A workspace that nobody has open and whose agents are not working is stopped after a while (its idle time: 30 minutes
unless it was set to another, from 5 minutes to 4 hours; see
[Workspaces and runners](workspaces-and-runners.md#idle-stop-and-scheduled-wakes)).
Its files, chats and threads are kept. A scheduled task wakes it at its time, and when nobody is there it sleeps again five minutes after its work.

A page that you leave open does not keep the workspace running: after ten minutes without a touch its connection rests, and it is back with the next one. What you start
and forget, a test server for instance, has an end too ([how long each thing counts](workspaces-and-runners.md#what-only-stands-there)).

**An agent asked you something, and the workspace stopped before you answered.** The chat repeats the question. Write your answer, and the agent goes on from there. If it
wanted to run something, nothing of it was done: write "go on", and it asks you again. A thread does so by itself as soon as you open the workspace.

Each chat that works takes 150 to 200 MB of the workspace's memory, so a workspace of 2 GiB has room for five to seven
at once. When it gets short, chats that have answered give their memory back, the longest idle first; their next message
goes on where they were. Where every chat works, the next message waits up to two minutes until one of them is through,
and its chat says "Waiting for memory: other chats are working here". Chats that waited for the same
[sign-in of yours](personal-sign-ins.md) go on one after the other, as the memory allows, the one that you used last first. Threads
take a place of their workstream for it (**Threads at once**), and what somebody asks for meanwhile goes first.

Opening it again wakes it: "Waking the workspace" shows while it starts, then the app opens where it was. If the
workspace's machine ends by itself (out of memory, a lost host), it is started again at once, and an open page says that
it stopped unexpectedly and comes back by itself. A thread that
was working when the workspace stopped carries on by itself, with no Resume to press: its card first says it stopped when
the app closed, then shows its report.

If the organisation has turned waking off for a while (an operator's switch), the page says so instead of waking it.

## Threads on machines of their own

While `cloud.thread_machines` is on for the organisation, a thread can work on a machine of its own. Five threads that build and test at the
same time then have five machines, and none makes another one slow.

- **Where the threads of a workstream work** is said under **Workstream settings, Threads, Threads work on**: this workspace's machine, or a machine
  of their own in one of the sizes that the plan has. It holds for threads that start from then on.
- **For one thread** the same choice, **Works on**, stands on the coordinator's card before you start it, and in the thread's pane until it starts.
- **What it begins with** is a copy of the workspace as it is at that moment: the repositories, installed packages, caches and [databases](databases-in-a-workspace.md#one-database-for-each-thread) with what is in them. What Git
  ignores in a checkout (`node_modules`, `.venv`, `.env`, what a build made) is in the folder of the thread too, so nothing has to be installed again. It has its own processors, memory,
  ports and Docker. It gets the workstream's memory, instructions, skills, sources and variables, and no other chat.
- **You work with it as with every thread.** Steps, questions, Review changes, Run app, Browser, the terminal, Rewind, Update from base, Fix CI and Resolve are in the same
  places. Its app has its own port there, so two threads can both use port 3000: **Open** shows it in the thread's own browser.
- **Your plan says how many machines work at once**, all workspaces of the organisation together. One more thread waits for its machine, and its card says its place in the line. You can press **Use
  this workspace's machine** instead.
- **The workspace may sleep** while its threads work. When it wakes up, it shows what happened.
- **When the thread is finished** and nobody uses it, its machine sleeps, and is deleted some hours later. Nothing is lost with it: the branch, what was not committed, the chat and the
  files are in the workspace. **Keep it** keeps the machine for 30 days. Looking at the thread never wakes the machine; a message, its app and its terminal do.
- **What it wants to remember** is shown in its pane: **Remember** puts it into the memory of the workstream, **Dismiss** drops it.
- **What it costs** is shown beside the machine. The time of each machine counts for the workspace ([usage](usage-and-quotas.md#the-machines-of-threads)).

Viewers see all of this and change nothing. A thread without a repository, and one that goes on from a chat, always work on the workspace's machine.

How it works inside: [How a thread works there](workspaces-and-runners.md#how-a-thread-works-there).

## When the connection drops

The page reconnects by itself and says what is going on:

- **Reconnecting**: a banner above the app while the connection is down (your network, or the runner restarting). What
  you typed stays in the box; the answers that arrived meanwhile show once the page is back, each once.
- **Offline**: the page says that you are offline, waits for your network to come back, then reconnects.
- **The connection is limited**: too much went to the workspace at once. Try again in a moment.
- **Can't reach the workspace**: the connection kept dropping. Retry, or come back later: your threads keep running.
- **This page needs a reload**: the page and the workspace no longer understood each other; reloading fixes it.
- **Stopped**: somebody pressed **Stop** on the workspace, or it was stopped for a reason such as a limit of the plan.
  The page says so and offers **Start**. It does not start the workspace by itself, so an open tab does not undo a Stop,
  and it goes on as soon as somebody starts the workspace.
- **The workspace crashed**: it starts again by itself within seconds, at most three times in ten minutes; after that the
  page says that it kept stopping, and offers **Try again**. An answer that was being written is not finished then: the chat
  says so under it, and the project chat says that the coordinator could not answer and offers **Retry**. Threads are
  resumed by themselves.
- **Signed out**: if you signed out in another tab, or your session ended, the page goes to sign-in and back here after.

A part of the app that is fetched when you first open it (the editor, the terminal, a PDF, a settings page) may not arrive: the
connection was away, or Nexgile released a new version since you opened the page. That part then says so where it would stand and
offers to reload; the rest goes on, so save what you have open first.

If sending is turned off for a while (an operator's switch), a message says so and your text stays in the box.

## Building a project

The agent's commands and your terminal have the same programs. Ready to use are Node.js 24 with `npm`, `npx`, `yarn` and
`pnpm`, Bun, Python 3.12 with `pip` and `uv`, a C and C++ compiler with `make`, Git and `gh`. Nothing else needs an
administrator: what you or the agent install goes into the workspace's home folder and is there again after a stop.
Of the home folder, only the folders of such tools can be written (`~/.local`, `~/.cache`, `~/.m2`, `~/.cargo`, `~/.dotnet`
and the like); a file of your own goes into the working folder, or into `/tmp` until the workspace stops.

- **Python**: `pip install` works in a virtual environment and outside one, where it writes to `~/.local`. An old project
  that asks for `distutils` needs `pip install setuptools`, since Python 3.12 no longer has it. For another version of
  Python, `uv python install 3.11` puts it in the workspace, and `uv venv --python 3.11` uses it.
- **Node.js** is version 24 since January 2027. Before, it was 22, which gets no repairs after April 2027. A package with a part in C or C++
  that was built before the change says "was compiled against a different Node.js version": delete `node_modules` and install the packages again. A project that
  needs another version names it, and the agent installs it into the home folder.
- **Java, .NET, Go, Rust, PHP, Ruby**: ask the agent to install the version your project needs. An owner or admin first
  allows the download hosts, a button for each language under Settings > Network access; a workspace gets them when it
  next starts. Two threads may build with Gradle at the same time: the second build gets a folder of its own beside
  `~/.gradle`, which begins with the same downloaded libraries.
- **A database for tests**: where your organisation has [databases beside the workspace](databases-in-a-workspace.md), PostgreSQL, MySQL and Redis are a
  switch in the workstream's settings, and every command finds their addresses in `DATABASE_URL`, `MYSQL_URL` and `REDIS_URL`. Where it has
  [Docker in workspaces](docker-in-a-workspace.md), Testcontainers and Docker Compose
  start as on your own computer. Without either they do not, and tests that need them are skipped or fail. A database that starts as a normal
  program works then, such as the library `io.zonky.test:embedded-postgres` for PostgreSQL in Java and Kotlin. Tests on another database than
  your own (H2 for MySQL) do not show that a migration works on yours: the agent reads its statements and says that they did not run there.
- **A Debian package** that a build needs (`libvips-dev`, `postgresql-client`): `apt-get install` works where your organisation has
  [system packages](docker-in-a-workspace.md#system-packages).
- **A server** you or the agent start is reached in the Browser panel, and at `localhost` by the commands, the servers and the
  terminal of the same chat ([browser and terminal](browser-and-terminal.md)).

### What the agent's commands can reach

The agent's commands run in a sandbox and reach only the hosts on the workspace's network list: the package registries,
GitHub, the AI providers, and what an owner or admin added under the organisation's Settings > Network access. The
workspace's owner sees that list in the workspace app under **Settings > App > Sandbox**, as **Allowed domains**.

- **The sandbox is always on in the cloud.** Its three switches are shown but fixed, and the network is **Limited** or
  **Blocked**; Open is not offered.
- **A list of your own can only narrow the workspace's.** **Save** tells you which entries were not added, and under
  the field the form keeps naming each host of yours that is not on the workspace's list, since it stays out of reach;
  an organisation admin can allow it under Settings > Network access, and the workspace gets it when it next starts.
  When no host of your list is allowed, the form says that commands reach no host at all.
- **Use the workspace's list** drops your own list, and commands reach everything the workspace allows again.
- **Systems in your company's own network**, such as a server for packages, an API or a database, are reached by their name once
  an Owner or Admin opened them for the workspace ([Let workspaces use systems in your own network](inner-systems.md)). A command that calls
  one that is closed says whom to ask. This is behind a switch, and off for most organisations.

## When a thread says that it is finished

A report is the words of an agent. Nexgile holds them against what it saw in the thread's own steps, and says under the summary what does not fit:

| Under the report | What was seen |
| --- | --- |
| **Finished, but tests fail** | In the last run of the tests some failed; the line says how many of how many |
| **Finished, but not tested after the last change** | The tests ran, and then the agent changed code again |
| **Finished, but not tested** | There are tests for what was changed, and no run of them, or one without a result |
| **Finished, but changed no file** | The task was a change, and the thread's branch is the same as before |
| **Not verified** | With **Verify threads before review** on: a second look found a "Done when" line that is not met |

The agent hears the same at once, while it still works: it then runs the tests, or writes into its summary why it could not. The line goes away when they pass.
A thread with such a line stays open until you have looked at it, and a channel or a ticket that hears of the thread gets the line too.

Nothing is said where there is nothing to hold against the words: only documents, styles or pictures were changed, the package has no tests, sub-tasks
did the work, or the checks of the pull request say it themselves. The tests are read from the output of the usual programs (`npm test`, `pytest`,
`go test`, `dotnet test`, `mvn`, `gradle` and others). That tests pass does not say that they test the right thing: the change is still yours to review.

In a chat there is no report. There the agent is asked to run the tests after its last change, or to say in its answer that it did not, and why.

## When the disk is full

A workspace's disk has the size it was made with. Each thread has a folder of its own on it, with the code and with what its setup installs.
When the disk is 85% full, the workspace makes room by itself: threads that are resolved, and threads that nobody has touched for a day, give
their folders back. Their work is kept in Git, also what was not committed yet, and your next message to such a thread brings its folder back and
runs the setup command again. Files that Git ignores and that you put there by hand do not come back: pin a thread whose folder has to stay.

When that is not enough and the disk is 95% full, what package managers keep of their downloads goes too; the next install
loads it again. Last of all goes what the Claude engine keeps of chats that nobody has used for a month: you can go on with
such a chat, and its agent then knows what was said in it, but not what its tools answered. A notice above the app then says that the disk is full, and the workspace
starts no new chat, thread or upload until less than 90% is used. Chats that are there go on, so you can ask the agent
what takes the room, or look in the terminal (`du -sh /data/* | sort -h`), and delete it: build output and data that
somebody loaded are often the largest. For more room for good, make a new workspace with a larger size.

## When the memory gets short

A chat keeps its agent, and its tool servers, ready for your next message: 150 to 200 MB for each. When the workspace's
memory gets short, the chats that nobody has used the longest give theirs back, and start again by themselves with their
next message, with the whole conversation. A tool server that keeps something in its own memory begins afresh then, and
so do commands you allowed for one chat only. A chat that works, waits with a message or has a command in the background
is left alone. When work needs more than there is all the same, the system ends a process, and the chat says so: do less
at the same time, or make a workspace with a larger size. Most often that is a build that runs beside the builds of other
threads. The agent knows how much memory the workspace has, and tries again with fewer workers, or waits for the others.

What commands write to `/tmp` is in the memory too. Each chat has its own `/tmp`. It goes when the chat's agent gives its
memory back, and that of its dev servers and builds five minutes after the last of them has ended.

## A hint when a task is too thin

"fix login" can mean five things, and the agent then works on the wrong one. When a **first** message leaves out something
important, a line under the message box asks for it when you stop typing, with an example: which code it is about, what
goes wrong, what it should do, where, or how to check it. It is one question at a time, it goes with the next key, and the
same text is never asked about twice. You need not answer: **Send** works as always.

- **Insert** puts a small form below your text, with a line for each thing that is missing, and the cursor in the first
  one. A line that you leave empty is not sent.
- **Choose a repository** (in a chat without a folder: **Choose a folder**) opens that choice.
- **Do not show again** ends the hints everywhere in this browser. **Settings > Input > Hints for a first message** brings
  them back.

The line is there in the box of the first page, in Cowork, and for the first message of a chat and of a workstream. Fixed
rules in the page decide it, for English and German: no model is asked and nothing that you type is sent for it. A question, a single
word, a command (`/`, `@`, `#`), a long text, a message with a file and other languages get no hint. A chat with an agent of your
own gets none either.

It is there when `cloud.prompt_hints` is on for the organisation ([switches](../runbooks/kill-switches.md)). In the desktop
app it is off until you turn it on in the same place in the settings.

## Mentioning a file, a skill or a source

Type `@` in the message box and go on typing: the menu lists the skills and sources of that name, and the files and
folders of the chat's folder. A word inside a name is enough (`@OrderController` finds
`OmsPortalOrderController.java`), names in every script are found (`@订单`), and after a Chinese or Japanese character
no space is needed before the `@`. Files that the agent may not use ("Agent ignore files" in the settings), hidden files and what
a build made (`node_modules`, `dist`, Maven's `target`) are not offered. When the menu says "No results", Enter sends
the message as it is.

"Agent ignore files" (Settings > Permissions > Global) keep a file from the agent's own tools and from commands that name
it. A script or a test that the agent runs can still read it, so a password belongs in the workspace's
[secrets](organisation-settings.md) and not in such a file.

## Your own agents

**Settings > Agents > New agent** writes an agent of your own: a file in `.nexgile/agents` with its instructions and, if you
add them there, its model, tools and permissions. In a chat, type `/` and the first letters of its name and press Enter, or
send `/its-name` with your message. That agent then answers every message of the chat; the message box says **Agent:** and
its name, and the **×** on it goes back to the default one. **Default for new chats** on the same page gives each new chat
an agent from the start.

## Rules, commands and agents from another AI tool

Whoever worked with Claude Code, Codex, Cursor, Gemini CLI, OpenCode or GitHub Copilot before types nothing in again. Open the settings of the workspace (the wheel at the
bottom left) and choose **Bring your setup**.

- **What the repository has is found at once**, such as `.cursor/rules` or `.claude/commands`. The table says what each thing becomes here. What works here already, such as a
  command in `.claude/commands`, is listed apart and needs nothing.
- **What is in the home folder of your own computer** comes with **Choose a folder**: pick the folder of the tool. Your keys are taken out before anything is sent.
- **Take over what is ticked** writes it into the folder `.nexgile` of the repository. Commit it, and everybody who has the repository has it. What runs something arrives
  switched off until you have read it.

Only the owner of the workspace takes something over; everybody else sees the table. The page **Bring your setup** in the app's own help says all of it, also for the desktop app
and the terminal.

## Several tabs and several people

Open the same workspace in as many tabs as you like, on one computer or several. Every tab can send; each shows what the
others send within a moment, in the project chat and in each thread. There is no "read-only" tab.

Its owner adds people under the organisation's **Settings > Workspaces**, with **Who can open it** in the workspace's row.
They work in it the same way, each with their own role:

- The **owner** uses everything, and is the only one who changes the settings that all members share: sources, permissions,
  scheduled tasks, hooks, modes, agents, plugins and preferences.
- **Editors** use everything else: chats, threads, tasks and source control. When an editor asks the agent to change one of
  the owner's settings, the agent says that the owner has to do it.
- **Viewers** read everything (see below).

What you write in a chat's message box is yours until you send it: the others do not see it, and it is there again when
you come back. A message that still waits for its turn when somebody presses **Stop** goes back into the box of the person
who wrote it, and **Restore** puts the old message into the box of the person who restores. A new chat that you leave
without writing anything goes away; somebody else's stays, and yours too when somebody has begun to write in it.

**Undo** under an answer, and **Reject** in a review of the agent's changes, never take a colleague's work unasked: when a
file was changed after the agent's turn, Undo names it and asks first, and a review that is out of date is shown again
before anything is accepted or rejected. **Restore**, **Edit** and **Undo** refuse when somebody sent a message in the chat
after you were asked, so that you can look at it first. When two people answer the same request of the agent, the first
answer counts, and the other person is told that theirs came too late.

When two people, or two of your own tabs, change the same **instructions**, **environment**, **note of the memory**, **rule**,
**hook** or **scheduled task**, nobody's words are lost. Whoever did not save yet reads **This was changed while you were
typing**, and what they typed is still in the form. **Keep both** puts the two changes together and is there when they do not
touch each other, **Keep mine** lets you save yours in place of the newer one, **Take the newer one** lets go of yours, and
**Show the difference** compares the two line by line. When it was deleted meanwhile, **Put it back** keeps your words. It is
the same when an agent wrote the note or the file of the rule.

Somebody who has no place in the workspace can still be shown one chat of it, to read or to write in: **Share** at the top of the chat ([Share one chat](share-a-chat.md)).

If the owner changes your role while you have the workspace open, the page reloads at the same place with your new role.
If they remove your access, the page shows "not found".

## Viewers

A viewer sees a **View only** banner above the app. Chats, the project chat, threads, Review changes, the Tasks board and
the files are all there to read. A change you try anyway, such as sending a message, is not made: a message says "You can
only view this workspace, so that change was not made.", and what you typed stays in the box. The workspace's owner can
let you make changes.

Creations are drawn for a viewer as for everyone, with the rows a page keeps. What a page would change, such as adding a
row, or ask the AI model, is not done. When a page asks to be allowed something, only the workspace's owner is asked,
because the answer counts for everybody.

Only the owner may trust a folder. Everyone else reads above the message box that it is not trusted yet and that the
owner can trust it. A connected repository is trusted as a whole: in a chat that works in one of its folders, the line names
the repository, and its button trusts that. A folder you or the agent made beside the repositories stays untrusted, and the
line says so.

## Links to a screen

The page's address can name a screen of the app with `?route=`: for example
`/o/<organisation>/agents/w/<workspace>?route=projects/project/<project>` opens that project, and `?route=board` the
Tasks board. Notifications open the project or thread they are about this way. The address follows you as you move in
the app, so a copied address opens the same screen for someone else who may open the workspace. Settings open above the
screen you were on, so the address keeps naming that screen; to send somebody to a page of the settings, write it yourself,
for example `?route=settings/ai`.

## What is only in the desktop app

Most of the app works the same in the browser; [Features in the browser](features-in-the-browser.md) lists, method by
method, what is different and what is only in the desktop app, with the reason. Among them, for threads:

- **Copy wake link** (a thread's More actions, a scheduled task's row) is not shown: a wake link starts a thread from a
  script on your computer.
- **Open trace** (a thread report's recording) is not shown: it opens Playwright's trace viewer on your computer. The
  recording's video still plays.
- Your own computer's folders, terminals and local apps are the desktop app's: in the browser, files are the runner's,
  and choosing a file uploads it to the workspace.
