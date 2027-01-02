# Roles and rights

An organisation can put together its own roles beside the built-in ones: "Reviewer", who approves and never starts an agent, or "Keeper of secrets", who
sees no cost (CTL-3, issue #2383). This page is for the person who makes and gives such roles, and for whoever runs or changes the service. What the
built-in roles may do is in [organisations-and-roles.md](organisations-and-roles.md#roles-and-the-permission-matrix).

It stands behind the switch [`cloud.own_roles`](../runbooks/kill-switches.md#cloudown_roles), off by default. Without it the routes answer 403
`feature_disabled`, and own roles that were made before count for nothing until it is on again; nothing is deleted.

## How it works

- **A built-in role stays what it is.** Everybody has exactly one: Owner, Admin, Editor or Viewer, beside the two
  [extra rights](organisations-and-roles.md#extra-rights) auditor and Studio approver. Everybody who sees the organisation reads, so a Viewer has none of the
  rights below.
- **An own role only adds.** It has a name, a description and a list of rights. A person can have several: what they may do is the built-in role and all their
  own roles together. Somebody who should have only the rights of one own role is made a Viewer and gets that role. `only: true` does both at once.
- **It is given to a person, a group, a group of the company's directory, or a service token.** Whoever is in the group has the role as long as they are in it. A
  personal token acts with the roles of its person, a service token with its own.
- **Nobody gives a right that they do not have.** That holds for making a role, adding a right to one, giving one, putting somebody into a group that has
  one, replacing one role by another at its deletion, and for the built-in roles: whoever may manage people and lacks the rights of an Editor makes nobody an
  Editor. An Owner's or an Admin's place is changed by Owners and Admins only.
- **Some things stay with the built-in roles**, and no own role can hold them: paying, closing, restoring and handing over the organisation, how its people sign in,
  the last Owner, the sync of the directory, a Runtime that Nexgile runs for real work, giving an app to other organisations, and the data of real people in tests.
- **A change holds from the next request on.** Whoever has the role is told: their open pages ask again what they may do.
- **Deleting a role that somebody has** asks what they get instead: nothing, or another role.
- **A right that a later version adds** is off in every own role and shown as new until the role is saved again.

## The page

Settings, Roles ([organisation-settings.md](organisation-settings.md)) is there for whoever has "Manage roles".

- **Make a role.** Start from a built-in role, from one of your own or from nothing, then switch rights on and off. A right with a lock is one that you do not have
  yourself, so you cannot add it. Save says how many people it changes.
- **Give it.** To people, [groups](groups.md) and service tokens, with a search. "This role only" makes the people Viewers and takes their other own roles away in the same step.
- **Who has it** stands beside the role, also for the built-in ones, with whether somebody has it themselves or through a group.
- **What may this person do?** answers for one person which rights they have and where each comes from. The page of the members has the same under "Show rights".
- **Two people at one role**: whoever saves second is told who changed it, and chooses between their own changes on top of the others' and the saved role.
- **Merging alone** is a role with one right: "Merge" needs no "Start threads".

## The rights

A right opens actions of `authorize()`; each action belongs to one right, to everybody, or to the built-in roles only.

| Right | In words | What it opens | Takes along | Built in for |
|---|---|---|---|---|
| `cowork.threads.start` | Start threads | Give work to an agent: start a thread, write to it, stop it, and ask for changes |  | admin, editor |
| `cowork.comment` | Comment | Write comments on changes, plans and pages, and answer them |  | admin, editor |
| `cowork.approve` | Approve | Answer what an agent asks before it goes on, accept a plan, and approve changes |  | admin, editor |
| `cowork.merge` | Merge | Merge a pull request | `cowork.approve` | admin, editor |
| `cowork.files.change` | Change files | Edit, add and delete files in the editor of a workspace, and undo what an agent changed |  | admin, editor |
| `cowork.terminal` | Use the terminal | Open a terminal and run commands in a workspace. They run with the access of the workspace to the Git server, so they can push and merge too |  | admin, editor |
| `cowork.browser.use` | Use the browser | Use the browser of a workspace, take it over from the agent, and share previews |  | admin, editor |
| `cowork.browser.sign_ins` | Use saved sign-ins of the browser | Sign in with accounts that are saved for test environments | `cowork.browser.use` | admin, editor |
| `cowork.sources.use` | Use sources | Add sources to a chat and let the agent use them |  | admin, editor |
| `cowork.settings` | Change the settings of a workspace | Its instructions, permissions, sources, skills and schedules |  | admin, editor |
| `workspaces.create` | Create workspaces | Make workspaces, and with them threads and chats of one’s own |  | admin, editor |
| `workspaces.manage` | Manage all workspaces | Stop, start and delete the workspaces of other people |  | admin |
| `environments.manage` | Manage environments | Set up what workspaces start with, and build it |  | admin |
| `machines.manage` | Manage own machines | Connect, pause and remove machines of the organisation |  | admin |
| `git.manage` | Connect Git | Connect Git servers and repositories, and change the settings of Git |  | admin |
| `wiki.edit` | Edit the wiki | Change pages of a repository’s wiki |  | admin, editor |
| `wiki.manage` | Manage wikis | Turn wikis on and off, and choose what they cover | `wiki.edit` | admin |
| `specs.work` | Work in Specs | Change what one has a place in: projects, specs, documents and work items |  | admin, editor |
| `specs.projects.create` | Create projects in Specs | Start new projects | `specs.work` | admin, editor |
| `specs.manage` | Manage all projects in Specs | See and manage every project, also the private ones | `specs.work` | admin |
| `automations.pause` | Pause automations | Stop all automations of the organisation, and let them go on |  | admin |
| `knowledge.connect` | Connect document systems | Connect the places where documents are kept, and add and remove files of the whole organisation |  | admin |
| `knowledge.erase` | Erase knowledge for good | Delete a document with every copy of it |  | admin |
| `data.ask` | Ask databases | Ask the databases of the organisation that are open for one, in a chat |  | admin, editor |
| `data.manage` | Connect databases | Connect databases and warehouses, and say what of them may be seen, by whom and how much | `data.ask` | admin |
| `company_map.write` | Write in the company map | Add entries to the company map and change them. They count once somebody else has approved them |  | admin, editor |
| `company_map.approve` | Approve in the company map | Say that an entry of the company map counts. Nobody approves what they wrote themselves |  | admin |
| `skills.publish` | Publish skills | Put a skill or a new version into the library |  | admin, editor |
| `skills.review` | Review skills | Approve or refuse skills, and change the rules of the library |  | admin |
| `studio.build` | Build in Studio | Make projects, agents and tests in Studio, and share them |  | admin, editor |
| `studio.entries.approve` | Approve entries of the business map | Say that a term or a test case may be used |  | admin, Studio approver |
| `studio.releases.approve` | Approve releases in Studio | Approve or refuse a release that somebody else made |  | admin, Studio approver |
| `studio.store.approve` | Approve apps for the store | Say which apps people can use |  | admin, Studio approver |
| `studio.skills.approve` | Approve skills in Studio | Approve a version of a skill for all projects |  | admin, Studio approver |
| `studio.runtimes.manage` | Run agents of Studio | Connect Runtimes, service accounts and Git, and place agents |  | admin |
| `people.invite` | Invite people | Invite people, and answer those who ask to join |  | admin |
| `people.manage` | Manage people | Change the role of a member, and remove members |  | admin |
| `studio.people.manage` | Manage groups | Make groups, say who is in them, and who sees new projects in Studio |  | admin |
| `guests.manage` | Manage guests | See every guest, end their access, and set the rules for them |  | admin |
| `roles.manage` | Manage roles | Make and change roles, and give and take them |  | admin |
| `organisation.change` | Change the settings of the organisation | Its name and address, and the rules for what its workspaces and agents may do |  | admin |
| `organisation.export` | Export the organisation | Download everything that the organisation has here |  | admin |
| `secrets.names` | See names of secrets | Which secrets there are. Never the values |  | admin |
| `secrets.manage` | Manage secrets | Add, replace and delete secrets of the organisation | `secrets.names` | admin |
| `tokens.manage` | Manage service tokens | Make and revoke tokens for programs |  | admin |
| `audit.read` | Read the audit log | See who did what, and export it |  | admin, auditor |
| `findings.work` | Work on security findings | Sort findings, and have them repaired |  | admin, editor |
| `findings.manage` | Manage security findings | Set the rules for findings, and accept a risk | `findings.work` | admin |
| `incidents.work` | Work on incidents | Have an alarm looked into, write to the agent, and have the repair prepared |  | admin, editor |
| `incidents.manage` | Set up the agent for alarms | Choose which alarms start it, what it reads, and whom it tells | `incidents.work` | admin |
| `rules.manage` | Manage sets of rules | Make and change sets of rules, and say where each one holds |  | admin |
| `usage.read` | See the use and its cost | What was used by whom, and what it cost |  | admin |
| `budgets.manage` | Change budgets | Set what the organisation and each person may spend | `usage.read` | admin |

An Owner has every right. A right that makes no sense without another one takes it along: switching it on switches on the other, and switching the other off
switches off this one. What a set of rules is: [Sets of rules](rule-sets.md).

## In a workspace

What somebody may do in a workspace has two halves: their **place** there (whose workspace it is, who works in it, who only looks on; its owner says so) and the
**rights** of their roles in the organisation that begin with `cowork.`. Each thing needs both.

- Owner, Admin and Editor of the organisation have all of these rights, so for them the place alone decides, as it always did.
- **A Viewer of the organisation with an own role** has exactly the rights of that role in the workspaces where they are added to work. Without a single one of
  them they can only be added to look on.
- What the workspace is set up with (its instructions, permissions, sources, skills, schedules, secrets) needs the place of its owner and "Change the settings of
  a workspace". Its Docker and system packages need this right too, and any place where somebody works.
- "Edit automatically" and "Skip all approvals" let an agent go on without a person's answer. Only somebody with "Approve" can choose them.
- "Use the terminal" is a wide right: a command runs with the access of the workspace, so whoever has it can push and merge at the Git server too. What nobody
  should be able to do there belongs into the rules of the repository. Where [commits have to stand in the name of the person](../security/person-git-tokens.md),
  a push from the terminal is theirs: without "Merge" nothing goes to the main branch, and without a place to work in the workspace nothing goes anywhere.
- **A scheduled task works for whoever the workspace belongs to.** It does not begin while they may not start threads there, and the history of the task says so for
  each time that was left out. It begins again by itself once they may.

[What the cloud offers](../cloud-features.md) names the rights of every call. The gateway checks each one before it goes to the workspace, and the workspace
checks it again: its access token names the rights in its signed header (`nexgile_rights`) for somebody who does not have all of them. The page of the workspace
hides what is not theirs.

When a role changes, the open connection of everybody with it ends at once and the page connects again with what holds now. That takes about two seconds.

### What the agent may do for somebody

An agent works for whoever wrote to it, often long after they did. It does these things only when that person may do them at that moment:

- **Merge**: `gh pr merge` and the same of GitLab and Azure DevOps, a merge through the API of GitHub, GitLab, Azure DevOps or Bitbucket, putting a request into a merge queue or a merge train, a line `/merge` in a text
  for GitLab, a push that names the main branch or asks GitLab to merge, a change of the main branch through an API, a tool of a source that does one of these,
  and "Merge when ready", which looks at the moment of the merge at who turned it on. However such a command is written, it is read as the shell reads it. What a script does
  that it starts is held by the access at the Git server and the rules of the branch.
- **Use sources**: every tool of a connected source, its resources and its prompts.
- **Use saved sign-ins of the browser**: opening a page with a sign-in that is saved for a test environment, or typing a saved test account.

Where `cloud.auto_approve` is on, an agent never approves a pull request, whoever wrote to it: only a [rule of the organisation](approval-rules.md) approves one
without a person, with a record.

The answer of each heartbeat of the workspace (every 30 seconds) names whoever may work in it, with the rights of those who do not have all. So a change holds
for running work within that time. Somebody who came after the last answer is not refused: the workspace asks again when they open it, and before a source is
used for them. A merge cannot be taken back, so right before each one the workspace asks who may do what now, and a right that was taken
away a second ago holds; without an answer nothing is merged. What waited for somebody to press Allow is looked at once more after they did. If several people
wrote to one turn, all of them need the right. Work that nobody known asked for, such as a schedule, has the rights of the owner of the workspace. If the platform has not answered for two minutes, the agent does none of these things and says so; "Merge when ready" waits.

**A workspace with an image of the runner from before own roles** does not know these three. The gateway refuses every call without its right there too, but
an agent merges and uses sources and saved sign-ins for whoever may write to it, until the workspace starts with today's image. Where the organisation has a
role of its own, its page [names these workspaces](rule-sets.md#a-workspace-that-runs-an-older-version).

**Somebody who left** the organisation or the workspace, or may only look on there now, is refused all three, also where the organisation has no roles of its own. There
the workspace names for whom it did something, every 30 seconds and right before a merge, and hears who of them left. The rest of their work goes on for their colleagues
([handover.md](../specs/handover.md#what-they-had-started-in-cowork)). While the platform does not answer, such an organisation's agents go on with everything.

Each time it is in the [audit log](audit-log.md) as `workspace.work_refused`, with the person and the right that is missing ([rule-sets.md](rule-sets.md#who-tried-it)).

This keeps an agent from doing by mistake or on request what the person may not do. It reads the command, so it is no wall against a script that hides a merge: the
rules of the repository at the Git server are.

## Over the API

All of them take a personal or a service token with the scope `roles:write` ([api-tokens.md](api-tokens.md)), except the search for whom to give a role to.

| Route | What it does |
|---|---|
| `GET /api/v1/orgs/:orgId/roles` | the built-in roles with their rights, the own ones, and the rights of whoever asks |
| `POST /api/v1/orgs/:orgId/roles` `{ name, description?, madeFrom?, rights }` | makes a role; 409 `name_taken`, 422 `limit_reached` at 200 roles |
| `PATCH /api/v1/orgs/:orgId/roles/:roleId` `{ expectedVersion, name?, description?, rights? }` | changes it; 409 `version_conflict` when somebody else was first |
| `DELETE /api/v1/orgs/:orgId/roles/:roleId?expectedVersion=&instead=` | deletes it; 409 `role_in_use` when somebody has it and `instead` (`nothing`, or the id of a role) is missing |
| `GET /api/v1/orgs/:orgId/roles/:roleId/holders?q=&offset=` | who has it, 50 on a page; also for a built-in role (`owner`, `viewer` and so on) |
| `POST /api/v1/orgs/:orgId/roles/:roleId/holders` `{ to: [{ kind, id }], only? }` | gives it to people, groups (`group`), groups of the directory (`directory`) and service tokens (`token`) |
| `DELETE /api/v1/orgs/:orgId/roles/:roleId/holders/:grantId` | takes it away |
| `GET /api/v1/orgs/:orgId/members/:userId/rights` | what a member may do, and through which role or group; everybody reads their own |

Whoever asks for a right that they do not have gets 403 with `details.reason: 'right_missing'` and the names in `details.rights`.

Each change is in the [audit log](audit-log.md): `role.created`, `role.changed` with what was added and removed, `role.deleted`, `role.given`, `role.taken`.

## In the code

- The list of rights: `packages/platform-client/src/schemas/rights.ts`. **A new action** of `authorize()` needs a right there, or a line in
  `EVERY_MEMBER_ACTIONS` or `BUILT_IN_ONLY_ACTIONS`: `apps/platform-api/src/authz/__tests__/rights.test.ts` fails for one that has none of them.
- **Ask for the right, never for the name of a role.** A route names its action in `authz`. Code that needs to know more asks `memberAllows(who, action)`, a
  statement over members asks `memberMay(tx, action)` or `peopleWho(tx, action)` of `apps/platform-api/src/authz/own-roles.ts`, and the web app asks
  `memberAllows(org, action)` with the organisation of `/api/v1/me`, which holds the person's `rights`.
- The rights are read in the same statement as the membership, with each request; nothing is kept between two of them. If the database cannot answer, the request
  fails and nothing is allowed.
- Tables: `org_roles` and `org_role_grants` ([database.md](database.md)). A transaction of an organisation says whether own roles count there
  (`app.own_roles`), and every function of the database asks for that itself.
- `rightsChanged` (`apps/platform-api/src/modules/own-roles/changed.ts`) tells the open connections and pages. Whoever writes another place that
  changes who is in a group calls it.
