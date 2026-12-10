# Getting started with Cloud

This page is for Nexgile Cloud: the agent works on a computer in the cloud, and you use it from your browser. It takes
you from a new account to a first finished task with a pull request, in about 15 minutes.

**Screens on this page:** Sign in, Before you continue, Welcome, Create an organisation, Agents, New workspace, the
organisation's Settings > Git, the workspace's start-up view, Choose your provider, and the workspace itself.

## What you need

- A **Nexgile account**. You sign in to Cloud with it, as in the desktop app.
- A **GitHub account** that may install apps on the repositories you want to work on. For a repository of a GitHub
  organisation, that is usually one of its owners.
- An **API key** of an AI provider that works in the cloud, such as Anthropic, OpenAI or Google. Signing in with a
  Claude, ChatGPT or GitHub Copilot subscription is not offered in Cloud yet. [AI connections](./cloud-ai-connections.md)
  lists the providers.

## 1. Sign in and accept the terms

1. Open the web app at <https://app.cloud.nexgile.com> and press **Continue with your Nexgile account**.
2. The first time, **Before you continue** lists the terms, the acceptable use policy and the privacy notice. Each one
   opens in a new tab. Read them, tick **I have read and accept the documents listed above** and press **Accept and
   continue**.

Your Cloud account is made the first time you sign in, so signing up is the same as signing in: **New here? Create
your account** on the same page does the same.

## 2. Create your organisation, or join one

Everything in Cloud belongs to an organisation: its repositories, workspaces and members.

- **If a teammate invited you**, open the link in their invitation email and press **Accept invitation**. You join
  their organisation with the role they chose. Skip to step 4 if their GitHub App is already installed.
- **Otherwise**, on **Welcome** press **Create an organisation**. Give it a name. The URL name is filled in from the
  name; it becomes part of the organisation's address. Press **Create organisation**.

You are now the organisation's **owner**, on its **Agents** page.

## 3. Install the Nexgile GitHub App

Workspaces reach your repositories through the Nexgile GitHub App. An owner or admin of the organisation installs it
once for each GitHub account.

1. On **Agents**, press **New workspace**, then **Install the Nexgile GitHub App**. Your browser goes to GitHub.
2. On GitHub, choose the account and **Only select repositories**, pick the repositories Cloud may use, and press
   **Install**.
3. GitHub sends you back to the organisation's **Settings > Git** page, which says the App is installed. Press
   **Create a workspace**.

The list of repositories can take a few seconds to arrive from GitHub. If **Settings > Git** says "No repositories
from this account yet", wait a moment and reload the page. [Repositories](./cloud-repositories.md) says
what the App may do and why.

## 4. Create a workspace

A workspace is your own computer in the cloud, with the repositories you choose checked out on it.

1. On **New workspace**, pick 1 to 5 repositories. The first one is the main one: the workspace opens on it.
2. Keep the name it suggests, or change it, and check the **Time zone**: automations and the agent's sense of "today"
   follow it.
3. Press **Create workspace**. The workspace starts at once, and you see its steps: **Start the workspace**, **Check
   out the repositories** and **Trust the repositories**.

## 5. Trust the repository

A repository can bring instructions, skills and hooks for the agent. Hooks run commands, so the workspace asks you to
**trust** each repository before it loads them. The trust card lists what would be loaded. If you know the repository,
press **Trust this repository**, and the workspace opens.

Only the workspace's owner trusts its repositories. You can open the workspace before trusting (**Open the
workspace**), but tasks wait until each repository is trusted.

## 6. Add your AI key

The first time you open the workspace, it shows **Choose your provider**, as the desktop app does on a first start.
Choose your provider in **API Provider**, paste your API key and press **Finish**. When it says "You're all set!",
press **Get Started**. The key is kept on the workspace's computer, encrypted, and never in your browser. If your
organisation shares its own AI connections, one may already be there.

A bar at the top may ask whether the workspace should use your time zone. Press **Use it**, or **Not now** to keep the
one chosen on New workspace.

## 7. Start your first task

1. The workspace opens on the main repository's workstream. Write what you want done in its chat, for example "Add a
   test for the date parser and open a pull request", and send it.
2. The coordinator answers, and proposes a **thread** for each piece of work under **Suggested threads**. Press **Start
   all**, or the arrow of one thread, to start it. (A project's settings can let the coordinator start threads without
   asking.)
3. Each thread works on a branch of its own and shows its state on its card: **Working**, **Needs you** when it has a
   question, then **Finished** with a report.
4. When a thread opens a pull request, its card shows it, such as **Pull request #1**, with its state. Review it on
   GitHub as you would any other.

## 8. Close the tab and come back

Closing the tab stops nothing: the work goes on in the cloud. Come back later, from any computer, and the chat and the
threads show what happened meanwhile. A workspace that nobody uses stops after a while to save resources, and wakes
when you open it again, with its files and chats kept. [Workspaces](./cloud-workspaces.md) says how that works, and
[Tasks](./cloud-tasks.md) how to follow, answer and stop a task.

## When something goes wrong

| What you see | What to do |
|---|---|
| The sign-in page says the sign-in did not complete | It says why (cancelled, took too long, started in another tab). Press **Continue with your Nexgile account** again. |
| New workspace says to ask an owner or admin | Only they install the GitHub App. Press the button that copies the page's link and send it to them. |
| Your repository is not in the list | It was not chosen when the App was installed. Use **Add or change repositories on GitHub** on New workspace, then **Refresh list**. |
| Create is refused because of a limit | The page names the limit and links to the organisation's usage page. [Organisations](./cloud-admin.md) explains the limits. |
| A repository's checkout failed | The step says why. Press **Try again**. |
| The message box says the workspace has no AI connection | Add one in the workspace's **Settings > AI** (only the workspace's owner can). |
| The provider refuses your key | Create a new key at the provider and replace it in **Settings > AI**. [AI connections](./cloud-ai-connections.md) has more. |

If you are stuck, [Get help with Cloud](./cloud-help.md) says how to reach us and what to send.
