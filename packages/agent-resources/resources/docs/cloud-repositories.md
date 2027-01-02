# Repositories in Cloud

This page is for Nexgile Cloud. It says how workspaces reach your GitHub repositories, what the Nexgile GitHub App may
do and why, how private repositories work, why each repository is trusted first, and how to take access away.

**Screens on this page:** **New workspace**, the organisation's **Settings > Git**, and the trust card in a workspace's
start-up view.

## The Nexgile GitHub App

Workspaces check out, pull and push repositories through the Nexgile GitHub App. An owner or admin of your
organisation installs it once on each GitHub account (a person's or a GitHub organisation's): from **New workspace** >
**Connect GitHub**, or **Settings > Git** > **Install on another account**.

On GitHub you choose **which repositories** the App may use: all of them, or only the ones you select. We recommend
selecting only the repositories you want to work on in Cloud. Workspaces can never reach a repository the App was not
given.

To add or remove repositories later, change the installation on GitHub (**Add or change repositories on GitHub** on
New workspace), then press **Refresh list** on **Settings > Git**.

## What the App may do, and why

The App asks GitHub for these repository permissions, and nothing at the level of your account or organisation:

| Permission | Level | Why |
|---|---|---|
| Metadata | read | GitHub requires it; it lists the repositories. |
| Contents | read and write | The agent checks out the code, commits, and pushes branches. |
| Pull requests | read and write | The agent opens and updates pull requests, and Specs links them to work items. |
| Issues | read and write | Comments on a pull request's conversation go through GitHub's issue comments; the agent can also work on issues. |
| Checks | read and write | Specs' drift check reports on pull requests. The agent itself can only read checks. |
| Commit statuses | read | The agent reads CI results. |
| Actions | read | The agent reads workflow runs and their logs. |
| Workflows | none | The agent cannot change `.github/workflows/`, so it cannot run code in your CI or reach its secrets. |

So the agent **can** read and push branches, open, update and comment on pull requests and issues, and read checks,
statuses and workflow runs, in the repositories you chose. It **cannot** change workflows, change a repository's
settings, branch protection, collaborators, secrets, webhooks or deploy keys, write a CI result, merge past branch
protection, or reach any other repository.

Commits and pull requests the agent makes show the App's bot as their author.

## Private repositories

Private repositories work the same way as public ones: the App reads only the ones it was given, with a short-lived
token for each checkout and push. Their code is checked out only on the workspaces of your organisation that use them.
As in the desktop app, what the agent reads is sent to the AI provider the workspace uses. **Settings > Git** marks each
repository **Private** or **Public**.

## Trusting a repository

A repository can bring things the agent loads: context files (`AGENTS.md`, `CLAUDE.md`), skills, agents, steering
files and **hooks**. Hooks run commands on the workspace. So the first time a workspace checks out a repository, it asks
you to trust it.

- The trust card lists everything that would be loaded. **Trust this repository** trusts it at the commit you looked at.
- If you do not read code, **Copy the question** gives you the words for the person who looks after the repository, with its files.
- If the repository changed since, the card says so and shows the new list to review again.
- Only the workspace's owner can trust. Others see "Waiting for the workspace's owner to trust", with a link to send
  them.
- Until a repository is trusted, you can open the workspace and read it, but tasks wait.
- A repository that holds links to files outside itself cannot be trusted.

Trust only a repository whose contents you know, as you would before running its scripts on your own computer.

## Taking access away

- **One repository:** remove it from the App's installation on GitHub. Workspaces that use it stop, and say why.
- **A whole GitHub account:** **Settings > Git** > **Remove** (owners and admins), then type the account's name.
  Workspaces can no longer clone, pull or push its repositories; the workspaces and their files stay. The App stays
  installed on GitHub until an owner of that GitHub account uninstalls it: the page links to the place to do that.
- **Everything:** uninstall the App on GitHub. Branches and pull requests already pushed stay on GitHub.

## Other Git hosts

Besides GitHub, **Settings > Git** lists your organisation's connections to GitLab and other Git servers, made with an
access token. Their repositories can be used in workspaces like GitHub's. When a host refuses the token or it expires,
the page says so, and owners and admins get a notification before it does.

## When a repository gets another name

Rename a repository, move it to another account, or give its main branch another name whenever you like. The workspaces that have it keep
its folder with everything in it, and chats, threads and their pull requests go on at the new address. Nobody has to do anything.

## Large files (Git LFS)

Of a file that a repository keeps in Git LFS, a workspace has the pointer only, so that nobody waits for gigabytes of pictures. An agent can
fetch a single file up to 50 MB when it needs to read it, and `git lfs pull --include <path>` in the terminal brings any other. A large file
that an agent adds goes where the repository wants it: its commit holds the pointer, and the content goes up with the push.

In an environment of your own without the program `git-lfs`, such a file is not committed, and the agent says what is missing. Repositories
that are reached over a relay, and not directly, cannot send the content of large files yet.

## When something goes wrong

| What you see | What to do |
|---|---|
| A repository is not in the list | It was not given to the App. Change the installation on GitHub, then **Refresh list**. |
| "The list was refreshed a short while ago." | The list can be read again once every 5 minutes. Wait for the time shown. |
| The App is **suspended** | An owner of that GitHub account unsuspends it in the account's GitHub settings. Until then its repositories cannot be checked out. |
| The install did not finish | The **Git** page says why (GitHub did not answer, the link expired or was opened in another browser, the account's installation belongs to another organisation). Try again from the same browser. |
| A push fails because it changes `.github/workflows/` | The App may not change workflows, on purpose. Make that change yourself. |
| The host refuses the name of a thread's branch | Your repository has a rule for such names. Set names that fit under **Names of branches** ([Pull requests](./cloud-tasks.md#pull-requests)). |
| A checkout failed | The workspace's start-up view says why; press **Try again**. If GitHub is having trouble, its status page says so. |

For anything else, [Get help with Cloud](./cloud-help.md).
