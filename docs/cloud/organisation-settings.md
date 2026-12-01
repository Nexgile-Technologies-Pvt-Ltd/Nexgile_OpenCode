# Organisation settings

How an organisation is run from the web app: its name and address, who is in it and with which role, who can open
each workspace, the Git accounts its workspaces use, and the secrets its workspaces get. The pages are WEB-07's
(`apps/web/src/settings/`); the server side is PLT-04 ([organisations-and-roles.md](organisations-and-roles.md)),
PLT-05 ([github-app.md](github-app.md)), PLT-07 ([workspaces-and-runners.md](workspaces-and-runners.md)) and PLT-09
([secrets-and-keys.md](secrets-and-keys.md)).

Open **Settings** from the organisation menu at the top of any page, or go to `/o/<organisation>/settings/general`. On
a wide screen the pages are listed on the left; on a phone, pick one from the list at the top.

## What each role sees

| Page | Owner | Admin | Editor | Viewer |
|---|---|---|---|---|
| General | change, transfer, delete | change | read only | read only |
| Members | invite, change roles, remove | invite, change roles, remove (not owners) | read only | read only |
| Workspaces | the workspaces you own or were added to; Stop and Delete for any workspace | as owner | the workspaces you were added to | as editor |
| Git | install, remove, refresh | as owner | read only | read only |
| Secrets | add, replace, delete | as owner | not shown | not shown |

The server decides every action. If your role changes while a page is open, the page shows "You are not allowed to do
this" for what you can no longer do. An address of a page your role cannot see says the same.

## General

- **Name** (1 to 80 characters) and **URL name**, the `<organisation>` part of every address. Links with the old URL
  name stop working when you change it, and the old URL name stays reserved for 30 days. The page moves to the new
  address when you save.
- **Transfer ownership** (owners): pick a member. They become an owner and you become an admin.
- **Leave organisation** (everyone). The last owner cannot leave: transfer ownership first.
- **Delete organisation** (owners): type its URL name to confirm. Deleting needs a recent sign-in. If you signed in a
  while ago, the page asks you to sign in again and brings you back.

## Members and invitations

- The members table lists everyone with their role and when they joined. Owners and admins also see email addresses.
- **Invite**: an email address and a role. The page shows the invitation link with **Copy**. Send the link to the person
  yourself, or rely on the invitation email when the site sends one. The link works once and expires after a week.
- **Pending invitations**: **Resend** makes a new link and the old one stops working. **Revoke** cancels the
  invitation.
- An admin can change a role or remove a member, but cannot make someone an owner or change an owner's row.
- Removing the last owner is refused: transfer ownership first.
- The page reads the lists again every 20 seconds and when you come back to the tab, so an accepted invitation shows
  without a reload.
- A link to `/o/<organisation>/settings/members#invite` opens the Invite dialog directly.

## Workspaces and who can open them

The table lists the workspaces you can see, with their repositories, owner, state and last activity.

- **Who can open it** (the workspace's owner only): add a member as **Editor** (works in the workspace's chats and
  terminals) or **Viewer** (reads only), change someone's role, or remove them. An organisation viewer can only be a
  Viewer. Everyone who can open a workspace acts with the same AI connections and sees the same chats. A role change
  reconnects that person: made a viewer, their page reloads read only; removed, their page closes and the workspace
  leaves their list.
- **Stop** and **Delete**: the workspace's owner, and organisation owners and admins for any workspace.
- **Transfer** (organisation owners and admins): shown only when a workspace's owner has left the organisation. Pick a
  member who is an owner, admin or editor.
- **Specs agent workspaces** (organisation owners and admins): the workspaces the Specs agent works in. Nobody opens
  them, so they have Stop and Delete only.

## Git

Every member sees the Git accounts the organisation's workspaces use, with their repositories.

- **Install on another account** (owners and admins) installs the Nexgile GitHub App on a GitHub account or
  organisation. When GitHub sends you back, the page says the account was added and offers **Create a workspace**.
- **Remove** (owners and admins): type the account name to confirm. Workspaces can then no longer clone, pull or push
  that account's repositories; the workspaces and their files stay. The App stays installed on GitHub until an owner of
  that GitHub account uninstalls it; the page links to the place to do that.
- **Refresh list** reads the account's repositories from GitHub again. If it was refreshed a short while ago, the
  button says when it can run again.
- A **suspended** installation shows a link to its settings on GitHub, where an owner of that account can unsuspend it.

## Secrets

Secrets give workspaces the values their agents need, such as a deploy token, a package registry token or test
credentials, without pasting them into a chat. Organisation owners and admins manage the organisation's secrets on the
**Secrets** page. A workspace's owner manages that workspace's own secrets on the **Secrets** tab next to **Who can open
it** on the Workspaces page.

- **Stored encrypted, never shown again.** After you save a secret nobody can read it back, in the web app or through
  the API. The table shows its name, kind, the last four characters of a value of 16 characters or more (`••••3456`, or
  only `••••`), when it was changed and last used, and when it expires.
- **Names** are environment variable names: capital letters, digits and `_`, not starting with a digit, at most 128
  characters. Letters you type become capitals. Names the platform sets in workspaces cannot be used: those starting
  with `NEXGILE_`, `GH_`, `GITHUB_`, `GIT_`, `BUN_` or `LD_`, and `PATH`, `HOME` and `NODE_OPTIONS`.
- **Values** are at most 64 KiB (65,536 bytes in UTF-8, so text with accents or symbols holds fewer characters). Turn on
  **Multi-line value** for a key file such as a PEM key.
- **Give to every workspace in this organisation** (organisation secrets, off by default): when it is off, no workspace
  gets the secret.
- **Expires** (optional): from the start of that day workspaces no longer get the secret. The table shows it as
  "Expired: no longer given to workspaces".
- **Add secret** never replaces one: if the name exists, even if someone else created it a moment ago, the dialog says
  so and keeps what you typed. Use **Replace value** on its row instead, which asks before it overwrites the old value.
  If two people replace the same secret at once, the last one saved wins.
- **Delete** asks you to type the name.
- **Limits**: 500 secrets for the organisation and 200 for each workspace. Changes are limited to 60 a minute per
  person; when you reach that, the dialog says how long to wait.

### When a workspace gets a change

Workspaces get secrets as environment variables for their agents' commands, terminals, hooks and MCP servers, never for
the browser or language servers.

- A new, replaced or deleted secret reaches new commands within about 30 seconds, and every command after a workspace
  starts. A command already running keeps the value it started with.
- A workspace's own secret wins over an organisation secret with the same name.
- A secret named like an AI provider variable (for example `ANTHROPIC_API_KEY`) is ignored, so a secret cannot replace
  the workspace's AI connection. The Name field warns you. Set the key in AI connections instead.
- A workspace's own secrets are deleted with the workspace, when its files are deleted (7 days after the workspace is
  deleted unless your administrator set another time). A workspace restored before then keeps them.

The audit log records each change (`secret.created`, `secret.updated`, `secret.deleted`, with the name, scope and
kind) and each delivery to a workspace (`secret.delivered`, names only). It never records a value.
