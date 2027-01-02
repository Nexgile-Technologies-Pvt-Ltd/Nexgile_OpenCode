# Plugins: what your organisation allows and gives out

A plugin brings commands, agents, skills, hooks and sources with it, and its hooks run programs on the machine where the agent works. So it matters which ones are used
in the work of an organisation. Here an administrator says it in one place: which plugins may be used, which ones everybody has, and which new version is good enough
(CTL-14, #2394).

It stands behind the switch `cloud.plugin_rules`, off by default. Without it every plugin is used as it lies.

## Say what may be used

An Owner or Admin, or whoever has the right to set rules, opens **Settings**, **Plugins**. At the top stands what holds in general:

| | |
| --- | --- |
| **All** | Every plugin may be used, but for those that are forbidden |
| **Only the list** | Only plugins of the list, and of them only the version that somebody took over, with exactly its files |
| **None** | No plugin at all, also none of the list |

Below it is the list. For each plugin one of four things holds:

| | |
| --- | --- |
| **For everybody** | Every workspace has it, without anybody installing it, and nobody can switch it off |
| **Recommended** | People see it first when they look for a plugin, and install it with one click |
| **Allowed** | People may install it |
| **Forbidden** | It is not loaded anywhere, whatever name its folder has |

A change holds in running workspaces within a minute. What an agent is doing at that moment ends first; its next step has the plugin no more.

## Bring a plugin onto the list

**Add** takes a plugin from three places:

- **a file**: a zip or a tar file with the folder of the plugin. A file that holds a key or a password is refused, because everybody would get it
- **a repository**: the address of a repository, or of a folder in it. A private one has to be connected with the organisation. Everybody can read an open one, so it needs no connection
- **a marketplace**: the address of a repository with a file `.claude-plugin/marketplace.json`. All plugins that it lists come onto the list

Nothing of it is used yet. The page shows what each one can do: its commands, agents, skills and sources, every hook with the program that it starts, the addresses that
stand in its files, and the programs that have to be on the machine. Then somebody says what holds for it. **Allow** at a marketplace allows all of its plugins about which
nobody has said anything, each in the version that stands on the page.

A plugin has at most 2,000 files and 50 MB. Of a marketplace the first 300 plugins are read. Entries that cannot be read stand beside it with the reason.

To forbid a plugin that nobody has a file of, its name is enough. When its files are known too, it is found again under another name: half of its files are enough for that.
An address makes sure that it is not installed from there.

## New versions

Once a day the platform looks at each repository and each marketplace. What is new **waits**: the old version stays in use until somebody takes the new one over. Whoever
may do that gets a message. The page says what the new version changes, for example "New: 1 hook, address api.tickets.test". The last ten versions stay, so there is a way back.

When a repository is gone or its host does not answer, the version that was taken over stays in use, because its files are kept here. The page says since when it cannot be
read.

With an API token a program can read the list, hand over a new file, and forbid something. Saying that a plugin may be used, and taking a version over, is left to people:
they have to have read what it does.

Whoever keeps the settings of the organisation in files (`docs/cloud/settings-as-code.md`) can keep these there too: what may be used in general, plugins of a
repository, and marketplaces. Saying that more may be used needs a token with the scope `settings_protected:write`, which lasts a day at most; the review of the file takes
the place of the look at the page. The version that is read first is the one that is used, and a later one waits for a person here too. To hold one version, name its tag or
its commit in `ref`.

## In a workspace

The runner of a workspace gets the list together with the other rules, signed by the platform. It fetches each plugin that it needs, looks at its
checksum, and keeps it in a folder that no agent can write to. From then on:

- **Only what was taken over is loaded.** Before a plugin is used its files are compared with the checksums of the version on the list. One whose files were changed is not
  loaded, and the workspace fetches it again. Whoever may change the rules gets a message, once a day for each plugin.
- **It does not matter how a plugin came there.** Installed on the page, copied into the folder by hand or by an agent, named in the settings of a repository, in `.claude`
  of the home folder, or given by a marketplace that somebody added in a terminal: each way ends at the same check.
- **Plugins of the Claude program itself**, such as one that somebody installed in a terminal with `claude plugin install`, are never used in a chat of a workspace, with or
  without rules, because the app cannot look at them. Whoever needs one installs it on the page **Plugins** of the workspace.
- **A plugin cannot change its own files.** What it wants to keep it has to write somewhere else, for example into the folder that `CLAUDE_PLUGIN_DATA` names.
- **A plugin that needs a program that is missing** is loaded all the same, and the page names the workspace and the program. Add it to the
  environment (**Settings**, **Environments**).
- **While the platform is away** the list stays as it was. With a disk that is nearly full no new version is fetched; the one that is there stays.

A workspace with an older version of Nexgile does not know these rules. The page names each workspace that does not hold them yet, and says whether it only has to hear of
the last change or has to start again.

## On somebody's own computer

The desktop app asks for the rules of every organisation its person belongs to. Plugins belong to a workspace of the app, so the rules hold per workspace: in each one whose
folder, or the folder of a chat in it, is a checkout of a repository that the organisation connected. In all other workspaces nothing changes, because what somebody uses in
their own projects is not the organisation's business. Whoever has both keeps their own projects in a workspace of their own.

- A chat that begins in another folder brings the rules within a moment, and they go with the last chat in such a folder.
- Where two organisations say something about one workspace, the stricter one counts for each plugin.
- The app sends checksums of the addresses of its repositories and hears which of them are the organisation's. No address and no name of a folder leaves the computer.
- The rules stay as they were last heard while the computer is offline, and also after a sign-out. They go when the organisation switches this off, or when the person leaves it.
- Plugins that somebody installed with the Claude program itself (`claude plugin install`) go on working there while nobody says anything. As soon as anything is forbidden or
  only the list counts they are not used in a chat, because the app cannot look at them.
- Sets of rules do not hold on somebody's own computer.

Somebody who changes the app itself, or works with another program, is not held back by this. What must never happen on somebody's own computer has to be stopped there by
other means.

## For some work only

A set of rules (**Settings**, **Rule sets**) can say two things about plugins, for a repository, a group, a workspace, a task or a door: **only these plugins**, and **these plugins are always
there**. A set only makes things stricter: it cannot allow what the organisation forbids, and a plugin that it gives has to be on the list.

## What it does not do

- It does not judge a plugin. The page says what it finds in the files: a hook that loads something at work can do more than stands there.
- A forbidden plugin whose files were all changed and that has another name is a new plugin. Only **Only the list** keeps that away too.
- What an agent does without a plugin is not stopped by this. For that there are sets of rules and message rules.

## For whoever runs the service

- Routes: `GET` and `PATCH /api/v1/orgs/:orgId/plugin-rules`, `…/plugins` and below, `…/plugin-marketplaces` and below. All need the right `rules.manage`. `POST …/plugin-rules/mine`
  and `GET …/plugins/:pluginId/versions/:number/bundle` are for the desktop app of every member, which holds the scope `workspaces:connect`, and give only what is used.
- Runners: what holds comes with `GET /internal/v1/runner/rules`, the files with `GET /internal/v1/runner/plugins/:pluginId/versions/:number/bundle`, and what is wrong goes to
  `POST /internal/v1/runner/plugins/troubles`.
- Jobs: `org_plugins.look` reads a marketplace that somebody added, `org_plugins.due` looks every five minutes for what is due. One that was killed goes on where it was.
- Every change is in the audit log: `org_plugins.rules_changed`, `org_plugin.*` and `org_plugin_marketplace.*`.
- What is stored stands in `docs/privacy/data-inventory.md`. The files of each version are objects of the class `plugin_bundle` and count toward the storage of the organisation.
- Limits: `docs/cloud/limits.md`.
