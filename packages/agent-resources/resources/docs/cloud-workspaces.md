# Cloud workspaces

This page is for Nexgile Cloud. It says what a workspace is, how to change its size, how to build a project in it, when
it stops and wakes, what it keeps, its limits, and when an unused workspace is deleted.

**Screens on this page:** New workspace, Agents, **Settings of <workspace>**, the workspace's start-up view, the
workspace menu, and **Delete this workspace?**

## What a workspace is

A workspace is a computer in the cloud that works for you: up to 5 of your organisation's repositories are checked out
on it, and the agent works there. You use it from your browser with the same screens as the desktop app.

| Where | What it holds |
|---|---|
| **The workspace** | The repositories' files and everything the agent writes, chats, workstreams and threads with their branches, the Tasks board, scheduled tasks, settings, and the AI key. |
| **GitHub** | What the agent pushes: branches and pull requests. They stay on GitHub when the workspace is deleted. |
| **Your browser** | Only the screens. Closing the tab loses nothing. |

Each workspace has an owner (the person who made it) and can be shared with other members of the organisation as
**editors**, who work in it, or **viewers**, who only read it. [Organisations](./cloud-admin.md) explains the roles.

## Its states

The **Agents** page shows each workspace's state:

| State | What it means |
|---|---|
| Queued, Preparing, Starting | The workspace is on its way up. Its start-up view shows the steps. |
| Running | Ready to use. |
| Stopping, Stopped | It stops, or has stopped. Its files and chats are kept. Opening it starts it again. |
| Failed | It could not start, or kept stopping by itself. The row says why. Press **Start** to try again. |
| Deleting | It is being deleted. |

A stopped workspace's row says why it stopped: after a while without activity, because a limit of the plan was
reached, because one of its repositories was removed from the GitHub App, because its owner left the organisation, or
because it was suspended.

## Size, name and times

You choose a workspace's size when you make it. Its owner and the organisation's owners and admins can change it later:
press **Settings** in the workspace's row, on **Agents** or on **Settings > Workspaces**.

| Size | Processors | Memory | Disk | Enough for |
|---|---|---|---|---|
| Small | 1 | 2 GB | 10 GB | reading and changing code, small projects |
| Medium | 2 | 4 GB | 20 GB | building most projects, several agents at once |
| Large | 4 | 8 GB | 40 GB | large Java, C++ or TypeScript builds |

The same dialog changes the workspace's name, how long nobody must use it before it stops (5 minutes to 4 hours), and
its time zone. A new size and time zone apply when the workspace next starts, so stop and start it. The disk keeps the
size it was made with. When your organisation's plan does not include a size, the page says so.

When a command is stopped for lack of memory, it ends with "Killed" or exit code 137, and Gradle says that its daemon
disappeared. The workspace itself goes on. Choose a larger size, or give the build less memory.

## Building a project

A workspace has Git, Node.js, Bun, npm, yarn, pnpm, Python 3.12, uv, micromamba, a C and C++ compiler and `make`. Agents know what is
there and how to install what is not, so usually you only ask: "Run the unit tests of the billing service."

- **Nobody is an administrator** in a workspace, so `apt` and `sudo` do not work. Other languages are unpacked into the
  home folder, where they stay when the workspace stops: Java, Go, Rust and .NET all allow it. PHP and Ruby come from
  conda-forge: `micromamba create -y -p ~/.local/php -c conda-forge php` (it has PHP 8.1, 8.5 and newer, none from 8.2 to 8.4).
- **What a package manager downloads** (`~/.m2`, `~/.gradle`, `~/.npm`, `~/.cargo`, `~/go`, `~/.nuget` and so on) is kept
  too, so the second build is fast. It counts towards the workspace's disk.
- **Downloads need an allowed host.** The packages of Node.js, Python and Rust, GitHub's releases and most of Go's work
  at once. For the others, an owner or admin opens **Settings > Network access** and presses **Java and Kotlin**,
  **.NET**, **Go**, **Rust**, **PHP**, **Ruby** or **conda-forge**. Stop and start the workspace after that. Until then
  an agent still does the work, says that its tests did not run, and names the button.
- **Docker does not run** in a workspace. Tests that start containers need a server elsewhere, or your own computer.

## Stopping when idle, and waking

A workspace that nobody has open, and whose agents are not working, stops after 30 minutes, or after the time set in
its settings. This saves your organisation's running time. Nothing is lost: the files, chats, threads and branches stay on the workspace.

Opening it again wakes it. "Waking the workspace" shows for a moment, then the app opens where you were. A thread that
was working when the workspace stopped carries on by itself. In a chat, the part of the answer that had arrived is kept,
with a note that it is not finished; send a message to continue.

**Stop** stops a workspace at once, also when somebody has it open or an agent is working. A page that is open then says
that the workspace is stopped, and offers **Start**.

A workspace also wakes by itself:

- at the time of one of its **scheduled tasks**, which run with nobody connected, in the workspace's time zone;
- for a GitHub event its agents watch, such as a review on a pull request they opened.

## Opening it in several tabs, or with other people

Open a workspace in as many tabs as you like, on one computer or several. Each tab can send, and each shows what the
others send within a moment. Other people added to the workspace work in it at the same time, each with their role.

If the connection drops, the page reconnects by itself. What you typed stays in the message box.

## Sending a chat from the desktop app

A chat that began on your computer can go on in a workspace. This is new and is turned on for one organisation after the
other; when yours has it, the desktop app shows it.

1. In the desktop app, open the menu of the chat and press **Go on in the cloud**. The same button is above the chat. You
   need to be signed in to Nexgile Cloud (**Settings > Account**).
2. Choose where it goes: a workspace you may work in, those that have the chat's repository first, or a new one, which you
   make in the browser.
3. Look at what goes along: the chat with its files, the branch with the commits you did not push, and the changes you did
   not commit. Files that Git ignores stay on your computer. If a key or a password is in what would go, you decide for
   each one whether it is left out or sent.
4. Press **Go on in the cloud**. You can close the panel, and the app: it goes on when you open it again.

Nothing is pushed to your Git host. The chat works in a folder of its own, with the same commit and the same changes, and
the agent is told where it is now and what is not there, such as a source that only your computer reaches. The chat on your
computer stays and shows when it went and where; what you write there afterwards is not sent, unless you send it once more.

A chat and what goes along with it can be up to 500 MB. Commits that the workspace has already are not sent, so choose one
that has the repository.

## Bringing a chat to your computer

A chat of a workspace can go on in the desktop app, also one that began in the cloud. It is turned on together with the way
to the cloud.

1. Press **Go on on my computer** above the chat or in its menu. In the web app, **Open the desktop app** then opens the
   desktop app, which has to be installed and signed in to Nexgile Cloud. On the computer from which the chat went out,
   **Bring it back** stands at the place where it left.
2. Choose where it goes on. A folder of its own beside yours is chosen first: your open work stays as it is. Your own folder
   can be chosen while nothing is open in it. If the repository is not on this computer, it comes along into a new folder.
3. Press **Go on on my computer**. If the agent is working, it ends its step first; **Stop it now** does not wait for that.

A chat that went out goes on in the same chat again, with a line at each move. If you went on in both places, both chats stay,
and each says so. The chat in the workspace stays too.

Without the desktop app, the web app shows the branch with the commands that fetch it, and saves the chat as a file.

## A folder of your own computer

A chat of yours in a cloud workspace can read and change files in folders of your own computer, when you allow it there. It is there
once it is turned on for your organisation, and an administrator allowed it under **Settings → Own computers**.

1. On your computer, in the desktop app, open **Settings → Account → Nexgile Cloud** and choose **Let the cloud use a folder**.
2. Pick the folders, whether chats may also write, whether they may ask for commands, and for how long.
3. Leave the app open. In a chat in the cloud, also on your phone, write for example: "read budget.xlsx on my computer".

- Only your own chats get there: those that you began with a message of yours. Nobody else in the workspace, and no automation.
- Before a file is changed, the chat asks as it always does. Before a command runs, your computer asks, each time.
- Nothing outside of the picked folders can be reached, and folders with keys such as `~/.ssh` stay closed.
- **Stop** ends it at once: in the bar of your system, in the settings, or in the web app under **Own computers**.
- When the computer sleeps or the app is closed, the chat says so and goes on without it.
- What a chat read stays in the chat, and a copy of each file that it read whole lies in the folder of the chat, until you delete the chat.
- In the web app the computer stands in the list of a chat's sources, with whether it can be reached now.

## Limits

These are the limits of the default plan. Your organisation's plan may differ; its **Settings > Usage and plan** page shows the
limits that apply and how much is used.

| What | Limit |
|---|---|
| Workspaces in an organisation | 20 |
| Workspaces running at once in an organisation | 3 |
| Repositories in one workspace | 5 |
| A workspace's computer | up to 4 CPUs, 8 GB of memory and 40 GB of disk ([sizes](#size-name-and-times)) |
| One turn of the agent | 4 hours; send a message to continue from where it stopped |
| One file you upload to a workspace | 1 GB, or less where your organisation chose less |
| Tabs open at once, for one person | 10 |

When a limit is reached, the page names it. A limit of the plan is raised with a plan change
([Billing](./cloud-billing.md)). When Cloud as a whole is full, starting says "Nexgile Cloud is at capacity. Try again
in a minute."

## Deleting a workspace

On **Agents**, the workspace's menu has **Delete** (for its owner, and for owners and admins of the organisation). Type
the workspace's name to confirm. This deletes the workspace's files, chats and any work that was not pushed. Branches
and pull requests already pushed to GitHub stay on GitHub.

## Workspaces nobody opens

A workspace that nobody has opened for **90 days** is deleted, with its files. Its owner gets a warning in the app and
by email at 60 days and again at 83 days, with the date. Opening the workspace once is enough to keep it. The
repositories on GitHub are not touched.

## When something goes wrong

| What you see | What to do |
|---|---|
| "The workspace could not start because a limit of this organisation's plan was reached." | Stop another workspace (only 3 run at once on the default plan), or ask an owner to change the plan. |
| "Nexgile Cloud is at capacity. Try again in a minute." | Wait a minute and open it again. |
| "This workspace is suspended, so it can't start." | Write to support ([Get help with Cloud](./cloud-help.md)). |
| The state is **Failed** | Read the reason on its row, then press **Start**. If it fails again, write to support with the workspace's name and the time. |
| "This cloud workspace is out of disk space." | Delete files you no longer need, such as build output, until less than 90% of the disk is used, then try again (`df -h /data` in a terminal shows how much is used). |
| "That workspace no longer exists." | Someone deleted it, perhaps in another tab. |
| A turn stopped at its time limit | Send a message in the same chat: the agent continues from where it stopped. |
