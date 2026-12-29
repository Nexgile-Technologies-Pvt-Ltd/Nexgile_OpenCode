# Connecting a repository and working in a cloud workspace

How a person connects repositories to their organisation, makes a cloud workspace from them, trusts what a
repository loads, and stops or deletes a workspace. Repositories on GitHub come through the Nexgile GitHub App, as described
here; those on GitLab, Bitbucket, Azure DevOps and other Git servers through a connection that an owner or admin makes in
**Settings, Git** ([git-hosts.md](git-hosts.md)). The pages are WEB-04's (`apps/web/src/cloud/agents/`); the server
side is PLT-05 ([github-app.md](github-app.md)) and PLT-07 ([workspaces-and-runners.md](workspaces-and-runners.md)),
the checkout and trust happen in the runner (RUN-03, RUN-05).

On the local stack (`bun run cloud:dev`, [local-stack.md](local-stack.md)) open `http://localhost:5180/` and sign in
([signing-in.md](signing-in.md)). The local stack's GitHub is the fake one: its install page makes a GitHub account
named `e2e-…` with copies of the fixture repositories. Workspaces made from the web app run in runner containers, so
start the stack with `NEXGILE_DEV_RUNNERS=provider` and build the runner image once (`bun run runner:image`).

## The Agents home

**Agents** (`/o/<organisation>/agents`) lists the workspaces you can see:

- **Yours**: the workspaces you made.
- **Shared with you**: workspaces whose owner added you, with your role there (editor or viewer).
- **Other workspaces in this organisation**: for owners and admins of the organisation, the workspaces they were not
  added to. They can stop and delete them, not open them.

Each row shows the workspace's name, repositories, state, owner and when it was last active. The list keeps itself
current: every 2 seconds while a workspace is on its way somewhere (queued, preparing, starting, stopping, deleting),
else every 30 seconds, and not while the tab is in the background. When the server cannot be reached three times in a
row the page says "Can't reach the server, retrying" and tries again every 30 seconds.

With no workspace yet the page says **Create a workspace to start**, with the **New workspace** button. A Viewer, who cannot create one, reads **No workspaces yet** and whom to ask.

## Installing the Nexgile GitHub App

A workspace checks out repositories through the Nexgile GitHub App, which an owner or admin of the organisation installs
once on a GitHub account (a person or a GitHub organisation).

In a personal space, choose **Connect GitHub** on **New workspace** or in **Settings → Git**.
If GitHub shows **Configure** beside your own account, choose **Connect my existing personal installation**.
Authorize Nexgile on GitHub if asked. Nexgile checks the owner and syncs the repositories you already selected.

In a team, an owner or admin can choose **Connect existing GitHub App** on **New workspace** or in
**Settings → Git**. Enter the exact GitHub username or organisation login beside **Configure**.
Review the installation's repository access first. The team gets access to every repository the installation
covers, including private ones. Choose **Continue to GitHub** and sign in as that user or a GitHub organisation
owner. Nexgile returns to the team's Git page and syncs its repositories. An installation already attached to
another space stays there.

For a new installation, follow these steps.

1. Choose **Connect GitHub**. Your browser goes to GitHub.
2. On GitHub choose the account and the repositories the App may use, and install it.
3. GitHub sends you back to the organisation's **Git** page, which says the App is installed and on which account.
   **Create a workspace** takes you back to New workspace.

Right after an install GitHub's list of repositories may take a few seconds to arrive: New workspace says "Getting the
repository list from GitHub…" and shows them when they come.

Editors cannot connect a Git account. New workspace tells them to ask an owner or admin, with a button that copies
the page's link to send them.

If the install did not finish, the Git page says why (you cancelled it on GitHub, GitHub did not answer, the
installation link expired or was opened in another browser, that GitHub account's installation already belongs to
another organisation, your GitHub account cannot manage the installation) and offers to try again.

Only the owners of a GitHub organisation can install an App there. When somebody else tries, GitHub asks the owners,
and the Git page says that your request was sent. Once they have approved it, install the App from the Git page again.

To add or remove repositories later, use **Add or change repositories on GitHub** on New workspace, which is there while a
GitHub account is chosen; for an account of another host **Manage Git connections** leads to **Settings, Git**. **Refresh list**
(owners and admins) asks GitHub for the list again; it can be used once every 5 minutes per account.

When the App is suspended on GitHub, New workspace says so: its repositories cannot be checked out until someone
unsuspends it on GitHub. The people who look after the Specs projects that use its repositories get a message about it.

When the sign-in of a connection to another host no longer works, such as a token that was revoked, New workspace says so
and owners and admins replace it under **Manage Git connections**. With several connections, New workspace opens with one that
works.

## How much of a repository the agent reads

After a repository is connected to a project, the project's agent copies it and reads its files. Four
places say how far that is, always with the same words: the step "Connect your code" of
[Get started](../specs/getting-started.md#get-started-in-six-steps), the line above the question box of the agent, the project's **Settings, Repositories**, and the page of a new change when you
choose **Existing code**. The numbers move by themselves while the agent reads.

| It says | What it means | What you can do |
|---|---|---|
| **Waiting** | nobody asked the agent anything since the repository was connected, or it reads another one first, or the repository is empty | ask a question, or press **Read it now** |
| **Reading**, 214 of 542 files | the agent goes through the files. It answers already, and says under the answer that it has read only a part | wait a moment |
| **Ready**, 542 files | every file with code or text is read, on the branch and the commit that stand below it | |
| **Partly read**, 50,000 of 60,000 files | code is missing that somebody may ask about | see below |
| **Failed** | the files could not be fetched or read. One sentence says why | do what the sentence says, then press **Try again** |
| **Read when needed** | the project has more than five repositories, and the agent opens this one when a question needs it | |
| **Not read** | the agent may not read it for you. One sentence says why | |

**Partly read** has one of these reasons, and the sentence below it says which:

- **There is no room for all files.** The agent has room for 20,000 files of each repository, and for 40,000 and more when its machine is
  larger or its other repositories are small ([Large repositories](code-index.md#large-repositories)). Its search does not find the
  others, but it opens one of them when a question names it. Say in the project's **Settings, Repositories** under **Folders to
  index first** which folders matter most, or leave out the ones that nobody asks about ([Folders that are not
  counted](../specs/repository.md#folders-that-are-not-counted)).
- **Files are too large:** source code over 4 MB, other files over 512 KB.
- **The agent does not know the type of many files,** more than one in twenty.
- **A submodule is not read,** because its repository is not connected. Connect it to the project, too.

Open **What was left out** for the whole list with the number of files for each reason. Pictures, downloaded libraries, generated
files, lock files, large files that Git LFS keeps, and what your project leaves out on purpose are in that list as well. They hold
no code of yours, so a repository without them is still **Ready**.

**Read it now** and **Try again** are for owners and admins of the project. Everybody else sees the same states without the
buttons. When the agent cannot fetch what changed since the last time, the repository stays **Ready**, the agent answers from the older
code, and a sentence says so.

## Making a workspace

Owners, admins and editors of the organisation can make workspaces. On **New workspace**:

1. **Choose repositories.** Pick the Git account (when there is more than one), then 1 to 5
   repositories. Search finds repositories by name; **Load more** shows the next 100. Archived repositories are not
   offered. The first repository you choose is the main one: the workspace opens its project.
2. **Name and size.** The name starts as the main repository's name; it can be up to 80 characters. The time zone
   starts as your browser's; scheduled tasks of the workspace use it. The size is Small, Medium or Large: building a
   large project needs one of the last two. All of it can be changed later with **Settings** in the workspace's row,
   but the disk keeps the size it was made with.
3. **Create.** The workspace starts at once, and you see it start.

Create is refused when the organisation has reached a limit of its plan (for example its number of workspaces): the page
names the limit and links to the usage page. When an administrator turned workspace creation off, New workspace is
disabled and says so.

## Starting, checking out and trusting

While a workspace starts you see its steps: queued, preparing and starting, then "Checking out <account/repository>"
for each repository, each one ready, failed (with the reason and, for the workspace's owner and editors, **Try again**)
or disconnected (Nexgile no longer reaches it; what was checked out stays in the workspace, and it is connected again by
itself, within about a minute, when Nexgile reaches it again).

Then the workspace opens, on the project of its first repository. Each repository asks to be **trusted** there: above the
message box of a chat ("May this repository run commands by itself?") and on the project's page. Trusting lets the workspace load what the repository brings with it:
context files (`AGENTS.md`, `CLAUDE.md`), skills, agents, steering files and hooks. **Hooks run commands** on the
workspace, so trust a repository that your organisation looks after, and none from strangers. Whoever does not read code presses **Copy the
question** and sends it to the person who does: it names the repository and its files. The question in the chat lists what would be loaded; **Allow**
trusts it at the commit you looked at. If the repository changed in the meantime, the question says so and shows the new
list to review again.

A chat works without an answer: nothing of the repository is loaded, and the agent asks before each command. Tasks that
agents do on their own (threads) wait until each repository is trusted. Whoever comes from **Run in cloud** of a work item is
asked right after the checkout, because that work needs it, and goes back to the item then.

Only the workspace's owner can trust its repositories; editors and viewers read that the owner can. A repository that holds
links to files outside itself cannot be trusted.

You can open the workspace although a checkout failed.
A reload of the page then opens the workspace at once, until something about its checkouts changes. What you do once it is
open, and what happens when you close the tab or come back later, is in [Working in a workspace](working-in-a-workspace.md).

## Stopping, starting and deleting

On the Agents home:

| Action | Who |
|---|---|
| Open | the owner, editors and viewers of the workspace (a stopped workspace starts when it is opened) |
| Start (a stopped or failed workspace) | the owner, editors and viewers; owners and admins of the organisation |
| Stop | the owner and editors; owners and admins of the organisation |
| Delete | the owner; owners and admins of the organisation |

An owner or admin of the organisation keeps Stop, Settings and Delete when the workspace's owner adds them as an editor or
a viewer.

A workspace may also stop by itself; its row then says why: after a while without activity, because a limit of the
plan was reached, because Nexgile no longer reaches one of its repositories, because its owner left the organisation or changed, or
because it was suspended.

**Delete** asks you to type the workspace's name exactly. It deletes the workspace's files, chats and any work that was
not pushed; branches and pull requests already pushed stay in their repositories. If someone else deleted the workspace
meanwhile, the page says it no longer exists and takes it off the list.

## Switching workspaces inside a workspace

Inside a workspace, the workspace menu at the bottom of the sidebar lists your workspaces and those shared with you, with
their state; **All workspaces** goes back to the Agents home and **New workspace** to New workspace.
