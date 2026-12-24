# Running an organisation in Cloud

This page is for Nexgile Cloud, and for the owners and admins of an organisation. It covers roles, invitations, who can
open each workspace, secrets, usage, the audit log, limits, and exporting or deleting the organisation's data.

**Screens on this page:** the organisation's **Settings** pages: General, Data, Members, Workspaces, Git, Secrets,
Network access, Usage and plan, Audit log and Activity. Open them from the organisation menu at the top of any page.
**AI**, **Single sign-on**, **API tokens** and **Billing** have pages of their own: [AI
connections](./cloud-ai-connections.md), [Single sign-on](./cloud-sso.md), [The Cloud API](./cloud-api.md) and [Plans
and billing](./cloud-billing.md).

## Roles

Everyone in an organisation has one role in it.

| Role | Can |
|---|---|
| **Owner** | Everything below, and also: delete or transfer the organisation, manage billing and single sign-on. |
| **Admin** | Invite and remove members (not owners) and change their roles, install the GitHub App, manage the organisation's secrets and service tokens, read usage and the audit log, export the organisation's data, and stop or delete any workspace. |
| **Editor** | Create workspaces and work in the ones they are added to. |
| **Viewer** | Read the organisation's lists, and read the workspaces they are added to. |

An organisation always keeps at least one owner. To leave as the last owner, first make someone else owner with
**Transfer ownership** on **General**.

A workspace has roles of its own: its owner (who made it) chooses who else can open it, as an **Editor** (works in it)
or a **Viewer** (reads only), on **Workspaces** > **Who can open it**. Organisation owners and admins can stop or delete
any workspace, but they open only the ones they were added to.

## Inviting people

On **Members**, press **Invite** and give an email address and a role (Admin, Editor or Viewer). The page shows the
invitation link with **Copy**: send it yourself, or let the invitation email reach them. A link works once and expires
after a week.

- **Resend** on a pending invitation makes a new link; the old one stops working. **Revoke** cancels it.
- An invitation is for one email address. The person must sign in with that address to accept it.
- An organisation has room for 50 members and open invitations on the default plan.

## Members who leave

**Remove** on a member's row takes them out at once: their open pages close, and they lose access to its workspaces.
Their own workspaces stop. On **Workspaces**, an owner or admin can **Transfer** such a workspace to another member,
or delete it.

## Secrets for workspaces

Secrets give workspaces values their agents need, such as a deploy token or a package registry token, without pasting
them into a chat. Owners and admins add the organisation's secrets on **Secrets**; a workspace's owner adds that
workspace's own ones on **Workspaces** > **Secrets**.

- A secret is stored encrypted and never shown again, to anyone.
- An organisation secret reaches workspaces only when **Give to every workspace in this organisation** is on.
- Workspaces get secrets as environment variables for the agent's commands, terminals and hooks, within about 30
  seconds of a change.
- When a command prints a secret's value, the agent and the chat get `[secret NAME]` instead (values of 8 characters or
  more). Your own terminal shows it, and so does a file it was written to.
- Never put an AI provider's key in a secret: set it in the workspace's **Settings > AI**
  ([AI connections](./cloud-ai-connections.md)).

## Network access

Besides GitHub, the package registries and the AI providers, workspaces reach only the hosts on the organisation's
list. Owners and admins keep that list on **Network access**: [Security](./cloud-security.md#what-a-workspace-may-reach-on-the-internet)
says how.

## Usage and limits

**Usage and plan** shows your plan and each of its limits to everyone. Owners and admins also see how much is used this
period, day by day, and can export it as a CSV file. A row says "Over 80%" from 80% of a limit, and "Limit reached" at
100%, and owners and admins get a notification at both levels.

What a limit stops, when reached, is named on the page that refuses it. [Workspaces](./cloud-workspaces.md#limits)
lists the limits people meet most; a higher limit is a plan change ([Billing](./cloud-billing.md)).

## The audit log

**Audit log** (owners and admins) lists who did what and when: invitations, role changes, repositories connected,
secrets changed, workspaces started and deleted, and more. Filter it by days, person, kind of action and outcome, then
**Export** it as CSV or JSON Lines. The desktop app's "Verify a file…" checks that an exported JSON Lines file was not
changed.

**Activity**, for every member, shows recent changes and finished or failed tasks, limited to the workspaces each
person can open.

## Exporting and deleting

- **Export the organisation's data:** owners and admins, on **Data** > **Export data**. You get a zip of the
  organisation's settings, members, workspaces and their sessions, Specs, usage and audit log. Secret values, keys and
  tokens are never in it. The download link works for 24 hours, and the file is deleted after 7 days.
- **Delete the organisation:** owners, on **General** > **Delete organisation**, after typing its URL name. For 7 days
  every owner can restore it with all its data, from the link in the email they get. After that it is deleted for
  good.
- **Your own data:** everyone, on **Account** > **Data and privacy**, exports what belongs to you, or deletes your
  account.

## When something goes wrong

| What you see | What to do |
|---|---|
| "You are not allowed to do this" | Your role does not allow it, or changed while the page was open. Ask an owner. |
| The invitation email did not arrive | Ask them to check their spam folder, or **Copy** the link from **Members** and send it yourself. |
| "This invitation can no longer be used" | It expired, was revoked or was used. Invite them again. |
| The organisation has no free seat | Remove a member or revoke an invitation, or change the plan. |
| "For your security, sign in again to do this." | Some actions need a recent sign-in. Sign in again; the page brings you back. |
| An export failed | Try again later; an organisation can start 5 exports a day. Quote the request id from the message to support. |
| "This organisation is suspended." | Write to support ([Get help with Cloud](./cloud-help.md)). |
