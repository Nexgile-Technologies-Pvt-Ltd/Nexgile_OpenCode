# Security in Cloud

This page is for Nexgile Cloud. It says how your workspaces are kept apart from everyone else's, what they may reach on
the internet, how keys and secrets are stored, what Nexgile staff can and cannot see, and how to report a
vulnerability.

**Screens on this page:** the organisation's **Settings > Network access**, **Settings > Secrets** and **Settings >
Audit log**, and **Account settings > Profile and sessions**.

## Each workspace on its own

Each workspace runs on a computer of its own in the cloud, kept apart from every other workspace, yours and other
customers'. The agent and the commands it runs there:

- run as an ordinary user, never as an administrator of the computer;
- cannot change the workspace's system files, only its work folders;
- cannot see or reach another workspace's files, processes or network;
- cannot reach the cloud's own services, such as its database or the hosting provider's credentials;
- run each command in a sandbox of its own inside the workspace, so a command cannot read the workspace's own
  credentials;
- have limits on CPU, memory, disk and processes, so a runaway command slows only its own workspace.

We test this boundary with a suite of break-out attempts on every change to the workspace's image and settings.

What the agent writes in HTML (pages, previews, artifacts) opens on a separate site that holds no session, so a page
made from a hostile source cannot act as you.

## What a workspace may reach on the internet

A workspace reaches only an allow-list of hosts. Every workspace reaches GitHub, the package registries (such as npm
and PyPI) and the AI providers' hosts. Anything else must be on your organisation's list.

Owners and admins keep that list on **Settings > Network access**: one host per line, such as `api.example.com`, or
`*.example.com` for every name under it, up to 200. Buttons add the hosts that Java, .NET, Go, Rust, PHP and Ruby projects
download from ([Building a project](./cloud-workspaces.md#building-a-project)), and those of the built-in sources. IP addresses and private network addresses cannot be allowed, and a
host is reached on its ports 80 and 443 only. A change applies when each workspace next starts.

A name that is not on the list is not even looked up, so a command cannot send data out through it.

## Keys and secrets

- **Your AI keys** are kept on the workspace, encrypted with that workspace's own key, never in your browser and never
  in logs ([AI connections](./cloud-ai-connections.md)).
- **Secrets** you add for workspaces, your organisation's shared AI keys, and access tokens for other Git hosts are
  encrypted with a key of your organisation, which is itself encrypted with a master key that is kept outside the
  database. A saved secret is never shown again to anyone, and a workspace gets only the secrets meant for it.
- **GitHub** gives each checkout and push a short-lived token, for the repositories the App was given only
  ([Repositories](./cloud-repositories.md)).
- **Your sign-in** is a session that no script in the page can read. **Account settings > Profile and sessions** lists
  where you are signed in, and signs any of them out.

## What Nexgile staff can and cannot see

- **Staff cannot open your workspaces.** Their files, chats, threads, Specs documents and comments are not shown to
  staff, and Cloud offers no way to look into a workspace at launch.
- **Support works from what you send.** When you ask for help, support sees your organisation, its members and roles,
  the states of its workspaces, and the service's records found by the request ids in your message. Support never
  asks for a password, a key or a token. [Get help with Cloud](./cloud-help.md) says more.
- **Your secrets and keys** cannot be read back by anyone, staff included.
- **Every change** to your organisation, its members, repositories, secrets and workspaces is in its audit log
  (**Settings > Audit log**, for owners and admins), including changes made by Nexgile's operators, such as a
  suspension.

## Your part

- Trust a repository only when you know what it loads ([Repositories](./cloud-repositories.md#trusting-a-repository)).
- Give the GitHub App only the repositories you work on in Cloud.
- Keep your organisation's network allow-list short, and its members and roles current.
- Give secrets to the workspaces that need them, not to all of them, and set an expiry date.
- If your organisation uses single sign-on, enforce it ([Single sign-on](./cloud-sso.md)).

## Reporting a vulnerability

If you find a security problem in Cloud, do not post it in a public place. Write to
[security@nexgile.com](mailto:security@nexgile.com): what you found, where, and how to reproduce it. We acknowledge a
report within 48 hours. The security policy is at <https://code.nexgile.com/security>.

If you think someone else used your account or your organisation, write to
[support@nexgile.com](mailto:support@nexgile.com) at once, sign out of every session in **Account settings > Profile
and sessions**, and replace any API keys you stored in Cloud at their providers.

## When something goes wrong

| What you see | What to do |
|---|---|
| A command in a workspace cannot reach a host | The host is not on the organisation's list. An owner or admin adds it on **Settings > Network access**; it applies when the workspace next starts. |
| A key or token was pasted into a chat, a file or a commit | Replace it at its provider at once, then update it in Cloud. Removing it from the chat or the file does not make it safe. |
| You think someone used your account | Sign out of every session in **Account settings > Profile and sessions**, and write to support at once. |
| You found a security problem | Write to [security@nexgile.com](mailto:security@nexgile.com), as [Reporting a vulnerability](#reporting-a-vulnerability) says. |
