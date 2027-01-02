# Organisation settings

How an organisation is run from the web app: its name and address, who is in it and with which role, who can open
each workspace, the Git accounts its workspaces use, the secrets its workspaces get, its API tokens, what it uses, what
it pays, and what happened in it. The pages are WEB-07's and WEB-18's (`apps/web/src/settings/`); the server side is
PLT-04 ([organisations-and-roles.md](organisations-and-roles.md)), PLT-05 ([github-app.md](github-app.md)), PLT-07
([workspaces-and-runners.md](workspaces-and-runners.md)), PLT-09 ([secrets-and-keys.md](secrets-and-keys.md)), PLT-10
([audit-log.md](audit-log.md)), PLT-11 ([usage-and-quotas.md](usage-and-quotas.md)), PLT-14
([api-tokens.md](api-tokens.md)) and PLT-16 ([billing.md](billing.md)).

Open **Settings** from the organisation menu at the top of any page, or go to `/o/<organisation>/settings/general`. On
a wide screen the pages are listed on the left; on a phone, pick one from the list at the top. They stand in six groups:

| Group | Pages |
|---|---|
| Organisation | Setup, General, Languages, Data |
| People | Members, Guests, Roles, Single sign-on |
| Code and agents | Workspaces, Environments, Machines, Databases, Git, AI, Automations, Chat programs, New parts of Studio, Design of emails |
| Documents | Knowledge, Connections, Files nobody can read |
| Security | Rule sets, Sign-in and data, Secrets, Cloud sign-in, Network access, Browser sign-ins, API tokens, Audit log |
| Usage | Usage and plan, Benefit, Billing, Activity |

A group without a page that your role can see is not shown.

## What each role sees

| Page | Owner | Admin | Editor | Viewer |
|---|---|---|---|---|
| Setup | what is left to set up; hand a step over to a colleague ([setup.md](setup.md)) | as owner, without the company sign-in | not shown | not shown |
| General | change, transfer, delete | change | read only | read only |
| Languages | the language that new people start with, and how far each language is translated and read ([translations.md](../translations.md)); behind the switch `cloud.languages` | as owner | read only | read only |
| Data | export, download your own exports | as owner | not shown | not shown |
| Members | invite, change roles, remove, pass on | invite, change roles, remove, pass on (not owners) | read only | read only |
| Guests | who is a guest, end an access, the rules for guests | as owner | not shown | not shown |
| Groups | groups of people, for budgets, roles, sets of rules and shared chats: make, name, fill, delete; those of the company's directory are only read ([groups.md](groups.md)); there as soon as one of these parts is on | as owner | not shown | not shown |
| Roles | the built-in roles, and those that the organisation puts together itself: make, change, give, take away, delete; what one person may do ([roles.md](roles.md)) | as owner, for the rights that they have | not shown | not shown |
| Single sign-on | domains, identity providers, enforcement | not shown | not shown | not shown |
| Workspaces | the workspaces you own or were added to; Settings, Stop and Delete for any workspace | as owner | the workspaces you were added to | as editor |
| Environments | add, change, build, stop, delete; the steps, the files and the log | as owner | read only: state, age, duration, size | read only |
| Machines | pair a machine of your own, pause, rename, remove it, and say who may have workspaces there ([own-machines.md](own-machines.md)) | as owner | not shown | not shown |
| Databases | connect a database or a warehouse, choose what may be seen, the limits, who may ask, the record ([data-connections.md](data-connections.md)); behind the switch `cloud.data_agent` | as owner | read only: those that are open for them | not shown |
| Git | install, remove, refresh | as owner | read only | read only |
| Automatic review | opened from Git: the settings and limits of each repository, the numbers, the rules, reviews to make up ([automatic-review.md](automatic-review.md)) | as owner | the numbers of repositories that they may open; adds lines to the rules | read only: the same numbers |
| AI | shared AI connections, the rules for AI | as owner | read only | read only |
| Automations | pause and resume every automation | as owner | read only | read only |
| Chat programs | connect a program, change its channels, end anybody's link | as owner | the open channels and their own link | as editor |
| New parts of Studio | turn on what is open, turn it off, ask for the rest | as owner | read only | read only |
| Design of emails | make, change, take into use, delete; the pages that may stand in front | as owner | read only | read only |
| Knowledge | the organisation's knowledge files and the rules for files | as owner | read only | read only |
| Connections | the document systems knowledge is read from | as owner | not shown | not shown |
| Files nobody can read | the copies whose readers are not known, with the reason | as owner | not shown | not shown |
| Rule sets | sets of rules that differ from the organisation, where each one holds, and what holds for a person in a workspace ([rule-sets.md](rule-sets.md)); behind the switch `cloud.rule_sets` | as owner | not shown | not shown |
| Message rules | what is looked for in a text before a model gets it, and what the rules found ([message-rules.md](message-rules.md)); behind the switch `cloud.message_rules` | as owner | not shown | not shown |
| Plugins | which plugins may be used in the work of the organisation, the ones that it gives out, and new versions to take over ([plugin-rules.md](plugin-rules.md)); behind the switch `cloud.plugin_rules` | as owner | not shown | not shown |
| Sign-in and data | from which addresses the organisation is reached, who was refused ([allowed-addresses.md](allowed-addresses.md)); behind the switch `cloud.ip_list` | as owner | not shown | not shown |
| Secrets | add, replace, delete; what people may have of their own, whose they are, and end one ([personal-secrets.md](personal-secrets.md), behind the switch `cloud.personal_secrets`) | as owner | not shown | not shown |
| Cloud sign-in | which work gets a token for your own cloud account, the steps there, and a check ([cloud-sign-in.md](cloud-sign-in.md)); behind the switch `cloud.identity_tokens` | as owner | not shown | not shown |
| Network access | the hosts workspaces may reach, and which [systems in the company's own network](inner-systems.md) (behind a switch) | as owner | not shown | not shown |
| Previews | the apps of workspaces that are open to others, with who came; end them; who may share with whom, and for how long (behind the switch `cloud.previews`) | as owner | not shown | not shown |
| Published pages | how far people may publish creations, for how long, and whether a page may ask an AI model (behind the switch `cloud.published_creations`) | as owner | not shown | not shown |
| Shared chats | how far people may share a single chat with others of the organisation (behind the switch `cloud.shared_chats`) | as owner | not shown | not shown |
| Own computers | how far people may let their own chats use folders of their computers (behind the switch `cloud.local_folder`) | as owner | not shown | not shown |
| Browser sign-ins | the sign-ins at test environments that every workspace gets: who shared each, which workspaces used it, make one new, end one (behind the switch `cloud.org_sign_ins`) | as owner | not shown | not shown |
| SSH access | whether people may reach their workspaces [with SSH](ssh.md) from their own computers, and with SSH keys of their own (behind the switch `cloud.tunnels`) | as owner | not shown | not shown |
| API tokens | service tokens up to Admin, revoke any member's token | as owner | not shown | not shown |
| Audit log | read, filter, export | as owner | for an [auditor](organisations-and-roles.md#auditors) | for an auditor |
| Usage and plan | the plan, the meters, day by day, CSV export | as owner | the plan only | the plan only |
| Benefit | what agents did beside the work of people, the two values for the hours, single people on and off | as owner | not shown | not shown |
| Billing | the subscription, plans, billing email | not shown | not shown | not shown |
| Activity | the organisation's activity, and the workspaces you can open | as owner | as owner | as owner |

A [personal space](organisations-and-roles.md) has no Members, Guests, Roles or Single sign-on: it has one person.

The server decides every action. If your role changes while a page is open, the page shows "You are not allowed to do
this" for what you can no longer do. The address of a page your role cannot see says
"Not available to your role".

## General

- **Name** (1 to 80 characters) and **URL name**, the `<organisation>` part of every address. The page moves to the new
  address when you save. Links with the old URL name, in emails, pull requests and chats, lead to the same page under the new name
  for a year, for members and guests, and so does the tile of your company's own portal that starts its sign-in. For 30 days nobody
  else may take the old name; once another organisation has taken it, the old links end.
- **Time zone** (owners and admins change it, everyone reads it): when a day begins for the rules in Knowledge that hold from or
  until a day ([knowledge.md](../specs/knowledge.md#when-a-rule-holds)). Without one, a day begins at midnight UTC. The panel offers
  the time zone of your browser.
- **Transfer ownership** (owners): pick a member. They become an owner and you become an admin.
- **Leave organisation** (everyone). The last owner cannot leave: transfer ownership first.
- **Delete organisation** (owners): type its URL name to confirm. Deleting needs a recent sign-in. If you signed in a
  while ago, the page asks you to sign in again and brings you back. For 7 days its owners can restore it with all its
  data: the email every owner gets links to `/o/<organisation>/settings/data#restore=<id>`, which shows only
  **Restore organisation** (OPS-07). API tokens, Git connections, single sign-on (its email domains, providers and the
  rule that members must use it) and the subscription that the deletion ended are set up again by an owner; the page
  says so. After 7 days the data is deleted for good.

## Data

Owners and admins (OPS-07, `apps/web/src/privacy/OrgDataPage.tsx`). **Export data** makes a zip file of the
organisation's data: settings, members, workspaces and their sessions, Specs, usage and the audit log, with a
`manifest.json` that counts each part. Secret values, keys and tokens are never in it. Of Specs it holds:

- in `specs/<project key>/repository/`, the documents of every project, archived ones too, as the Markdown files a
  connected repository gets. The folder `nexgile` in it is `.nexgile` in a repository;
- in `specs/<project key>/repository/nexgile/knowledge/`, the pages of the project's Knowledge that you may open, in
  [the folders of their tree](../specs/knowledge.md#knowledge-in-an-export), and in `specs/organisation/knowledge/` those of the organisation;
- in `tables/`, one file each with a JSON object per line: the documents with their versions, suggestions and comments,
  the sources of requirements, work items, approvals and signatures, open points, change requests, releases, guests and
  the activity;
- in `tables/` too, each file of Knowledge that you may open with what people decided about it (who keeps it, from when until when
  it holds, whether it is a draft, why it no longer counts, what somebody corrected in a scan), the folders, and the Skills Library;
- in `tables/` too, where Knowledge comes from and what people decided about it: connections and sources, labels, notes on
  pictures, who said that everybody in a recording agreed, what was deleted for good and why; what was read out of
  meetings, without names where the project keeps none; the files of Figma, and what was measured of the system of today;
  which project of Jira or Azure DevOps Boards is followed, by which rules, and which ticket belongs to which work item (the
  tickets themselves are there and not in the zip); how feedback arrives, without its keys; and each run of an automation
  with its notes and what somebody let it do or not;
- in `tables/` as well, the work of testing: the test cases with their runs, results, comments, bugs and test data,
  the test sets of AI features, the runs that agents made for work items, the lines that people ticked, your standards
  with their exceptions, and fixes that went live before their document;
- also in `tables/`, what a project plans with: [demands](../specs/demands.md) with their answers and proofs,
  [questions](../specs/question-sets.md) and what each person answered, [scope](../specs/scope.md) and
  [goals](../specs/goals.md), folders, templates and [terms](../specs/terms.md), missing topics and quality targets,
  variants, places and product merges, requests between projects, [programmes](../specs/programmes.md), deputies and handovers, and where specs
  are published (never the credential); also the settings of each project, your Word template, the rules and templates for new
  repositories, and the chats that somebody shared on a work item;
- in `tables/` too, everything about [replacing an old system](../specs/parity.md): the plan with what was decided on each feature
  and rule and why, the steps, the days on which both systems got the same input with the differences that somebody expects, the
  switch with its log, and what was closed with its proof; what a long recovery run read and what people left out of it; and of
  features their rules with who confirmed them, where each is live, which are retired and why, what a second look at the code found,
  and how they compare with a fork or with the same feature of another project;
- in `tables/` too, what people know of the code and its rules: databases and folders of code that somebody brought in (which
  versions, not the code), what is business and what is technical, tables of settings and lists of calls that were imported,
  [programs whose source is lost](../specs/lost-programs.md) with what was tried on them, and [old systems](../specs/old-systems.md) with
  each difference from an old spec and what was decided about it; the [checks of rules](../specs/rule-checks.md) with every answer,
  the questions to people who know and what they said, the samples with every grade, and each change of words; the
  [impact reports](../specs/impact.md) with what people said of their entries, the callers of an interface, and the
  [upgrades of a platform](../specs/platform-upgrades.md);
- in `specs/<project key>/`, the feedback and the automations.

What is read or worked out from your code again at any time is not in it: lists of components, looks for callers and for code that nothing uses.
Nor is what is only on its way: a sign-in, an email, an undo. The last column of the
[data inventory](../privacy/data-inventory.md) says of every table whether it is in the zip, and if not, why.

A file copied from a document system where you may not open it is not in your export, nor what is quoted from it. The same
holds for a [list of demands](../specs/demands.md) that is for named people, with its files and answers, when you are not
one of them, and for what a frozen release recorded of it. The manifest says how many files and lists were left out.
An impact report counts what it found in a project that you may not open and does not name it, as its page does. Where the
agent reads only repositories that the person can open on the Git host, the names that it found in the code are not there.
What the agent made of somebody's answer is in it once that person said yes to it. What people have for themselves is not in
it: their private area with its attachments, and the files that they gave to their own chats with the agent. Each person finds
these in their own export (**Download my data** on the **Data and privacy** tab of their account): tell them before you delete an
organisation. A file that waits for a decision about personal data in it, or that was refused for it, is left
out too.
When a project is deleted for good while the export is made, the manifest says that what is here of it is not whole.
[Restricted findings](../specs/security-findings.md) and the rows of [real test data](../specs/test-data.md#real-data) are in
nobody's. The page says beside the button what is left out.

What could be a secret in a text is replaced by `[REDACTED]`. The files, releases and test cases of Studio's projects are
exactly as they are there ([taking everything along](../agents/projects.md#taking-everything-along)).

Of Studio the folder `studio/` holds what other programs take as it is: each project as one file, its signed releases, its test sets, and the
library. [Go on without our cloud service](leaving.md) says what takes which file. The page leads there (`/guides/leaving`).

An organisation can start 5 exports a day. The list shows the recent exports, their state and who asked; only the
person who asked for an export can download it, through a link that works for 24 hours. Each archive is deleted 7 days
after it was made.

## Members and invitations

- The members table lists everyone with their role and when they joined. Owners and admins also see email addresses.
- The search finds a person by any part of their name, without case or accents ("elodie" finds "Élodie"), and by email
  for owners and admins. With the role filter it looks at everybody, not only at the rows shown so far.
- **Invite**: an email address and a role. The page shows the invitation link with **Copy**. Send the link to the person
  yourself, or rely on the invitation email when the site sends one. The link works once and expires after a week.
- **Pending invitations**: **Resend** makes a new link and the old one stops working. **Revoke** cancels the
  invitation.
- An admin can change a role or remove a member, but cannot make someone an owner or change an owner's row.
- Removing the last owner is refused: transfer ownership first.
- The page reads the lists again every 20 seconds and when you come back to the tab, so an accepted invitation shows
  without a reload.
- A link to `/o/<organisation>/settings/members#invite` opens the Invite dialog directly.

- **Pass on** in a person's row, and the list **Remove** shows first, give what the person looks after to somebody else
  ([passing things on](../specs/handover.md)).
- **Last day** lets a member's access end by itself on a day you choose ([guests](../specs/guests.md#the-last-day-of-a-member)).
- **Deputies**: who stands in for whom while somebody is away ([deputies](../specs/deputies.md)).

## Guests

Owners and admins see everybody from outside who can open something here, and every open invitation: the person, their mail
domain, what they may see, until when and when they were last here. Filter by mail domain, and end one access, several or a
whole domain. **Past** lists those whose access is over. Under **Rules for guests** you turn guests off, name the mail domains
they may come from, allow them beside your own sign-in, choose how often somebody has to confirm that they still need their
access, and whether they may use the agent. Guests are invited in Specs: [guests](../specs/guests.md).

## Workspaces and who can open them

The table lists the workspaces you can see, with their repositories, owner, state and last activity.

- **Who can open it** (the workspace's owner only): add a member as **Editor** (works in the workspace's chats and
  terminals) or **Viewer** (reads only), change someone's role, or remove them. An organisation viewer can only be a
  Viewer. Everyone who can open a workspace acts with the same AI connections and sees the same chats. A role change
  reconnects that person: made a viewer, their page reloads read only; removed, their page closes and the workspace
  leaves their list.
- **Code index** (everyone who sees a workspace that checks out a repository): how fresh the workspace's search index
  of each repository's default branch is ("Ready, 12,345 files, at a1b2c3d, updated 3 minutes ago", "Indexing…",
  "Waiting for the workspace to start (2 pushes since)", or why the last update failed). The workspace's owner and
  organisation owners and admins can **Rebuild index** while the workspace runs ([code index](code-index.md)).
- **Settings** (name, size, idle time and time zone), **Stop** and **Delete**: the workspace's owner, and organisation
  owners and admins for any workspace.
- **Transfer** (organisation owners and admins): shown only when a workspace's owner has left the organisation. The list
  still names that person, with "(left the organisation)". Pick a member who is an owner, admin or editor. Somebody who
  left and came back is picked here too: their workspaces are not theirs again by themselves.
- **Docker and system packages** (where the organisation has them): whether `docker` works in the workspaces, and the most
  memory and disk it gets in each. Every member reads it, owners and admins change it
  ([Docker in a workspace](docker-in-a-workspace.md)).
- **Specs agent workspaces** (organisation owners and admins): the workspaces the Specs agent works in. Nobody opens
  them, so they have Code index, Settings, Stop and Delete only.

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
- **Whose name stands on a commit and a pull request?** (where it is turned on): our bot, our bot with the person beside it, or the person. Each person links their
  account under **Account**, **Git accounts**. At a server that is not GitHub, people can do that once an Owner or Admin entered an application under **Sign-in at your
  other Git servers**. **The last commits of your agents** below it shows the name that each one got, and why our bot's stands there.
  [What is kept of a person, and how it ends](../security/person-git-tokens.md).
- **Index of your code** (where it is turned on): of which commit the platform has an index of each repository, how old and how large it is, and why one is
  missing. Every member sees the repositories that they may open; owners and admins build one now, remove one, and choose whether all repositories
  are in it ([the code index on the platform](code-index-on-the-platform.md#the-page-settings-git-index-of-your-code)).
- **Signed commits** (where it is turned on): a key with which every commit of your agents is signed, so that your Git server shows it as verified. Every member sees its public
  half; Owners and Admins make, check and change it. [How to turn it on](signed-commits.md).

## Secrets

Secrets give workspaces the values their agents need, such as a deploy token, a package registry token or test
credentials, without pasting them into a chat. Organisation owners and admins manage the organisation's secrets on the
**Secrets** page. A workspace's owner manages that workspace's own secrets on the **Secrets** tab next to **Who can open
it** on the Workspaces page.

- **Stored encrypted, never shown again.** After you save a secret nobody can read it back, in the web app or through
  the API. The table shows its name, kind, the last four characters of a value of 16 characters or more (`••••3456`, or
  only `••••`), when it was changed and last used, and when it expires.
- **Who may only see which secrets there are** (the right **See names of secrets** of an [own role](roles.md)) has the page without
  the buttons and without those four characters.
- **Names** are environment variable names: capital letters, digits and `_`, not starting with a digit, at most 128
  characters. Letters you type become capitals. Names the platform sets in workspaces cannot be used: those starting
  with `NEXGILE_`, `GH_`, `GITHUB_`, `GIT_`, `BUN_` or `LD_`, and `PATH`, `HOME` and `NODE_OPTIONS`.
- **Values** are at most 64 KiB (65,536 bytes in UTF-8, so text with accents or symbols holds fewer characters). Turn on
  **Multi-line value** for a key file such as a PEM key.
- **Give to every workspace in this organisation** (organisation secrets, off by default): when it is off, no workspace
  gets the secret. The agent of a project (**Ask the agent**, its jobs and test runs) and Studio's assistant never get it: Viewers, and
  guests where they may ask, could otherwise have a command of the agent print it.
- **Also for builds** (organisation secrets, off by default, shown with the switch `cloud.environments`): a build of an
  [environment](environments.md#secrets) may use it when its description names it. Whatever a build writes to its disk is in
  every workspace that starts from it, so each build is searched for these values before it is used.
- **When one is missing**, the agent says its exact name and where to add it. It knows that a secret which is not set is nowhere in the
  workspace, so it does not look for one in old commits or other repositories.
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
  starts. This holds for an agent that is working too: nobody has to stop it, and its next command has the new value. A
  command already running keeps the value it started with, and so does an open terminal until you press
  **Restart terminal**. On a [computer of your own](own-machines-windows-macos.md) with macOS or Windows, an agent that is
  working gets it with your next message.
- The MCP servers of a chat have the new value after the chat's next message: they start again then. While agents of the
  chat still work in the background, that waits until they are done.
- The old value stays hidden after you replaced or deleted it, because a program that still runs could print it. Revoke it
  where you got it from all the same.
- When a command prints a secret (`env`, a build that lists its settings), the agent, the chat and everyone who reads it
  get `[secret NAME]` in place of the value. The agent can still use the variable. The same holds for what a hook, a
  skill's command and a workstream's **Run** and **Run setup** print, and for the workstream's own secrets. Three things
  to know: a value of fewer than 8 characters, or of fewer than 16 with only letters, is not replaced, because ordinary
  text could hold it; a file the agent opens is shown as it is, so do not write a secret into one; and your own terminal
  shows everything you print. An agent that means to can still disguise a value: the workspace's
  [allowed hosts](#network-access) decide where it could send it.
- **A thread cannot commit a secret.** A thread works alone and opens a pull request at the end, so a commit in it that
  would put the value of a secret into a file is refused, with the names of the file and of the secret; the agent takes
  the value out and reads the variable instead. In a chat, where you are there, the agent warns you and does what you
  ask, and your own commits are yours.
- A workspace's own secret wins over an organisation secret with the same name.
- A secret named like an AI provider variable (for example `ANTHROPIC_API_KEY`) is ignored, so a secret cannot replace
  the workspace's AI connection. The Name field warns you. Set the key in AI connections instead.
- A workspace's own secrets are deleted with the workspace, when its files are deleted (7 days after the workspace is
  deleted unless your administrator set another time). A workspace restored before then keeps them.

The audit log records each change (`secret.created`, `secret.updated`, `secret.deleted`, with the name, scope and
kind) and each delivery to a workspace (`secret.delivered`, names only). It never records a value.

## AI

The AI connections the organisation shares with its workspaces, and the rules for AI: which models and MCP servers may be used,
the permissions a new session starts with, whether members may add AI connections of their own, and whether the agent may
search the web and look at pictures. Everybody reads the page; only owners and admins change it, and only they see the last
four characters of a key. More in [organisation AI settings](organisation-ai.md).

## Network access

The hosts the organisation's cloud workspaces may reach besides the built-in ones, one to a line (`api.example.com`, or
`*.example.com` for every name below it, also `a.b.example.com`, but not `example.com`), at most 200, without `https://`, a port or
a path, and no IP address. Each wrong line is named under the list, and nothing is saved until all are right. A server that tests
are run against, an MCP server or a package registry has to be listed here. Buttons add the hosts of common sources, of the
tools of a language, and of Docker's images and Debian's packages. A workspace takes the change when it next starts. The
agents of Specs have no Stop button: they take it by themselves once nobody has used them for a minute, and a test run with the
agent waits for it.

## Single sign-on

Owners let members sign in through the company's identity provider and, with enforcement, make it the only way in: the domains,
the providers and what each does are in [single sign-on](single-sign-on.md).

## Message rules

Behind the switch `cloud.message_rules`. What must not go to a model: keys and passwords, personal data, your own words and patterns, subjects and files by
their name, and what a checking service of your own refuses. For each rule the page says what happens then and how often it did in the last seven days.
**Try it** shows what a model would get of a text or a file, and the record says what was found, where and in whose work. How the rules work and what they do
not see: [message-rules.md](message-rules.md).

## Plugins

Behind the switch `cloud.plugin_rules`. Which plugins may be used in the work of the organisation: all, only those of the list, or none. Each plugin of the list goes to
everybody, is recommended, allowed or forbidden. A new version waits until somebody has read what it changes and takes it over. How a plugin gets on the list and what a
workspace does with it: [plugin-rules.md](plugin-rules.md).

## Sign-in and data

Behind the switch `cloud.ip_list`. **Only from these addresses** lets an organisation be reached only from the office or the VPN: the ranges with their names and for
whom each is, the three states Off, Only watch and On, and who was or would have been refused. The page says from where you came, and does not save a list that
would refuse you. How it works, what is refused and how an Owner comes back in: [allowed-addresses.md](allowed-addresses.md).

Behind the switch `cloud.customer_keys`, in the same page: **Your own key** puts the organisation's data under a key in its own account at Amazon, Google or Microsoft.
Owners name it, check it, put the data under it and change back; Admins see it. The card says for each kind of data whether it lies under the key and why not, shows
the change-over, and what to do to take the right away and to give it back. All of it: [customer-keys.md](customer-keys.md).

## API tokens

API tokens let scripts and services call the Nexgile REST API ([api-tokens.md](api-tokens.md)). Owners and admins
manage them on **API tokens**, in two tabs.

- **Service tokens** belong to the organisation, not to a person: they keep working when their creator leaves. The
  table shows each token's name, the first characters of the token (`ngs_` and four more), its scopes, role, expiry,
  last use and who created it.
- **Create service token**: a name, an expiry (7 to 366 days, or a date), a **Role** and the scopes. The Role list
  offers Admin, Editor and Viewer, never Owner and nothing above your own role; it starts at Viewer. A scope the
  token's role does not allow is turned off with the reason. Creating needs a sign-in within the last 15 minutes: if
  yours is older, the page asks you to sign in again and brings you back.
- **The token shows once**, with **Copy**. Close the dialog and it is gone: the web app keeps it nowhere. If you lose
  it, revoke it and create another.
- Refusals keep what you typed: a name already used by an active service token, the organisation's limit of 50
  active service tokens (with a link to **Usage and plan** when the plan sets the limit), and a role above your own.
- **Members' tokens** lists every member's own `ngp_` tokens in this organisation, with their owner. Revoke one that
  should not be used any more; each member manages their own on **Account, API tokens**.
- **Revoke** asks first, naming the token. A revoked token stops working at once (the next request answers 401) and
  leaves the list.
- An "API token expiring" notification for a service token opens this page; for a personal token it opens the
  member's own tab.

## Usage and plan

Every member sees the organisation's **plan**: its name, each limit with its value ("No limit" when there is none),
and when the monthly limits reset. Owners and admins also see:

- **Usage**: one row per meter, for this period or the previous one, with what was used, the limit and a bar with the
  percent. From 80% the row says "Over 80%"; at 100% it says "Limit reached" (PLT-11 warns at the same two levels, and
  a refused action names the limit it reached). Units follow the meter: runner time in hours and minutes, AI cost in
  US dollars marked "(estimate)", storage in MB or GB (1 GB is 1,024 MB), counts as numbers. Models that nobody entered a
  price for ([organisation-ai.md](organisation-ai.md#the-models-of-a-server-of-your-own)) are named under the AI cost, which
  does not hold what they did; when there was nothing else, it is "Not known".
- **Docker and system packages**, where the organisation has them: for each workspace how long Docker ran, the most memory and
  disk it had, and what was installed ([Docker in a workspace](docker-in-a-workspace.md)).
- **Day by day**: a meter, a range of days (UTC, at most 400) and a split (workspace, member, runner size or model),
  as a bar chart of the day totals and a table, newest day first (the first 500 rows; the export has all).
- **Export CSV** downloads `usage-<organisation>-<from>-<to>.csv` with every meter for those days; its first line is
  `day,meter,dimension,quantity`. If the export fails, the page says so with **Retry**.

## Benefit

Behind the switch `cloud.adoption_numbers` (off by default). Owners and admins see what agents have done, beside the work of people
in the same repositories: how many people used one, the pull requests by week, how long until they were merged, what was changed or
taken back afterwards, and the cost. What each number means and does not say, the hours as a calculation, the list of single people
and the file are in [benefit.md](benefit.md).

## Billing

Owners manage the subscription on **Billing** ([billing.md](billing.md)). Payment details stay with the payment
provider; Nexgile never sees a card.

- **Subscription**: the plan, its status (no subscription, trial, active, payment failed, cancelled), when it renews
  or ends, and the provider. **Manage billing** opens the provider's portal to change the payment method, see invoices
  or cancel.
- **Choose a plan** lists the plans with their price (in the currency's own format) and main limits. The current plan
  is marked. A plan that cannot be bought here has no button: contact Nexgile to change to it.
- A plan's button opens the provider's checkout. When you come back, the page waits up to 30 seconds for the provider
  to confirm and then shows the new status. If the confirmation takes longer, reload the page a minute later. Coming
  back from a cancelled checkout says nothing changed.
- When a payment failed the page says so, with **Update payment method**.
- **Billing email**: where invoices and payment notices go.
- The page only ever goes to the provider's own addresses (`allowedRedirectOrigins`). Any other address is refused
  with a message and reported to Nexgile, and nothing opens.
- When Nexgile manages the organisation's billing, the page says so and shows no buttons.
- Refusals are worded: a plan that cannot be bought here, and a paid plan that already exists (change it in
  **Manage billing**, which the page moves you to).

## Audit log

Owners, admins and [auditors](organisations-and-roles.md#auditors) read the organisation's audit log on **Audit log**
([audit-log.md](audit-log.md)): who did what, when, to what, and with which outcome, newest first, 25 at a time with **Load more**.

- **Filters**: a range of days (the last 30 by default, at most 400; from the start of the first day to the end of
  the last, in your time zone), who (a member, or a kind of actor such as an API token or the system), an action
  family (`member.*`, `workspace.*`, `git.*`, …), a target (its type and id) and the outcome. Nothing is asked until
  you press **Apply filters**; **Reset** goes back to the last 30 days.
- **Connect a monitoring system** says what to enter in Splunk, Microsoft Sentinel, Elastic or a script so that it reads new
  events by itself ([how it works](audit-log.md#following-it-from-a-monitoring-system)).
- **Details** opens an event read only: its details exactly as recorded (shown as text), the IP address, the user
  agent, the request id and its place in the chain.
- **Export** writes the events of the applied filters as CSV (for spreadsheets) or JSON Lines (the desktop app's
  "Verify a file…" checks it). In Chrome and Edge you pick the file first and the export is written straight into it;
  other browsers download it when it is complete, and above 100,000 rows the page says that a smaller range is
  faster. An export holds events already in the chain (they are added within seconds).
- If an export fails, nothing is saved, your filters stay, and the message gives the request id to quote to support.
  One export runs at a time per organisation; a second one says so. An export has at most 1,000,000 rows.

## Activity

Every member sees the organisation's recent activity on **Activity**: who joined or left, whose role changed, the
organisation's own changes, and threads and tasks that finished or failed in workspaces, each with when it happened
("5 minutes ago"; hover for the exact time). Pick a workspace to see only its activity.

- Activity in a workspace shows only to the people who can open that workspace (its owner and the people on its
  access list). Others never receive it.
- A finished thread links to the workspace, on the thread's session, when you can open it.

## Settings that are kept in code

A program with an API token can read and write what these pages set ([settings through the API](settings-api.md)), while the switch
`cloud.settings_api` is on. The audit log names the token of each change. With files of Terraform or OpenTofu a plan shows a change before
it is made ([settings as code](settings-as-code.md)).

## Knowledge, Connections and Files nobody can read

- **Knowledge**: files and notes that every project of the organisation can use, such as a glossary or coding rules, and what
  happens to secrets, personal data and recordings in files ([knowledge](../specs/knowledge.md)).
- **Connections**: the systems knowledge is read from, such as SharePoint, Confluence or Jira
  ([knowledge sources](../specs/knowledge-sources.md)).
- **Files nobody can read**: copies that are closed to everybody, because Nexgile could not find out who may read them in the
  system they come from, with the reason for each and what to do.

## Automations

**Pause all automations** stops every automation of the organisation: new runs are skipped, and those that are queued or running
are cancelled within a minute. Each project's Automations page says that they are paused. **Resume** lets them run again. Every
member sees whether they run ([automations](../specs/automations.md)).

## Chat programs

The chat programs from which people start and follow threads, what holds in each of their channels, and whose account is whose
([chat programs](chat-programs.md)). The page is there while `cloud.chat_programs` is on.

## New parts of Studio

The 17 groups of what is new in Studio, each with what people get, what it needs and how it was tried. Nexgile opens a group for an
organisation. An owner or an admin turns it on and off, each time with a reason, and asks for a group that is not open yet.
Everybody else sees what is on. Turning a group off deletes nothing, and the window says before what stops and which rules hold all
the same. The page is in the menu only where Studio is on
([New parts](../agents/new-parts.md#new-parts-of-an-organisation)).
