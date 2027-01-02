# Settings through the API

What Owners and Admins set on the pages of **Settings** can be read and written by a program (CLI-10): people and roles, Git, secrets,
network, sources and tools, budgets, rules, environments and automations. One shape holds for all of it. With it a company keeps its
settings in files, looks at a change before it is made, and sees on the page which settings come from there.

Nexgile has this behind a switch (`cloud.settings_api`) and turns it on for one organisation after the other. Without it each of these
routes answers 403 `feature_disabled`. They follow the conventions of the REST API (`docs/cloud/rest-api.md` in the source), and
`GET /api/v1/openapi.json` has every kind with its own paths and fields.

## A first change

Make an API token (Account settings, **API tokens**) with the permission `settings_people:write` (in the group **Settings** of the window for a new token), then:

```bash
curl -s -H "Authorization: Bearer $TOKEN" "https://<host>/api/v1/orgs/$ORG/config/groups"
```

```json
{
  "items": [
    {
      "kind": "groups",
      "id": "01a2…",
      "value": { "name": "Platform", "description": "", "people": ["01a1…"] },
      "about": { "fromDirectory": false, "projects": 2, "createdAt": "2026-12-01T09:00:00.000Z" },
      "etag": "\"3f…\"",
      "managedByCode": null
    }
  ],
  "nextCursor": null
}
```

`value` is what is set, and what you send back to change it. `about` is what the page says about it besides, and nobody sets.

```bash
curl -s -X PATCH -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -H 'If-Match: "3f…"' \
  -d '{ "value": { "description": "Runs the build machines" }, "managedByCode": true }' \
  "https://<host>/api/v1/orgs/$ORG/config/groups/01a2…"
```

## The routes

All of them live under `/api/v1/orgs/:orgId/config`. `:kind` is a name of [the list below](#every-kind).

| Route | What it does |
| --- | --- |
| `GET …/config` | Every kind: its scopes, what a token can do, which fields are never read back, how one finds the same thing in another organisation (`key`, `refs`), and what only a person sets, with the reason |
| `GET …/config/:kind` | The settings of a kind, page by page (`limit` up to 100, `cursor`) |
| `POST …/config/:kind` | Makes one: `{ "value": { … }, "managedByCode": true }`. 201 with the whole setting. What is there already answers 409 with `details: { reason: "exists", kind, id }`, so a program that starts again goes on with that one |
| `GET …/config/:kind/:id` | One, with its `ETag`. Of what an organisation has once, such as `time-zone`, the id is `org` |
| `PATCH …/config/:kind/:id` | Changes the fields that are given, and leaves the others. Needs `If-Match` |
| `DELETE …/config/:kind/:id` | Deletes one (204). Needs `If-Match` |
| `POST …/config/check` | Says [what a whole set would change](#look-before-you-write), and changes nothing |
| `GET …/config/managed` | What is kept in code, for the pages (`?page=` for one of them) |
| `DELETE …/config/managed/:kind/:id` | Says that a setting is not kept in code any more |

- **`If-Match`** is the `etag` that you read. Did somebody change the setting since, on the page or with another token, then nothing is
  written: 412 `precondition_failed` with `details: { reason: "changed_meanwhile", etag }`. `*` stands for whatever is there. A
  request without the header answers 400. A page and a program that change the same setting in the same instant go one after the
  other, and the program is told. Only where the page asks another system before it writes, such as a Git server for a new key,
  or has no version of its own (`git`), the last of two changes within that instant stands, as it does for two people on the page.
- **The same request again** is no change: where the setting stands as asked for already, the answer is the setting, nothing is written
  and the audit log gets no row, also with the tag of before. So a program that lost an answer sends its request again.
  A `value` without any field, which only says that the setting is kept in code from now on, needs the tag of today.
- **A field that is only written**, such as the value of a secret, is in no answer. Sent again it is written again, because nobody can
  tell whether it is the same.
- **A field that is set once** (`fixed` in the list of kinds) cannot change: 400 names it. Delete the setting and make another one.
- **Unknown fields** are refused with their name.
- **What a page refuses, the API refuses**: a setting is written by the code of its page, with the same checks, limits, messages
  and rows of the audit log. The limits of how often count for both together.
- **How often**: 120 changes, 600 reads and 20 checks a minute for each person. 429 `rate_limited` says in `Retry-After` when to go on.

## Rights

A token never does more than its person may on the page, and a service token never more than its role.

- **Scopes**: a pair for each area, `settings_AREA:read` and `settings_AREA:write`. Whoever may write may read. A missing one
  answers 403 with its name in `details.requiredScopes`. None of them is part of another scope, and a token that was made before has
  none of them.
- **What the page asks a fresh sign-in for** needs the scope `settings_protected:write` besides. It lasts a day at most, no button
  of the page selects it with the others, and a pipeline makes such a token for one run.
- **Who owns the organisation** is decided on the page only. No token makes an owner, takes one away, changes the role of its own person or
  makes a token.
- **A right that was taken away** counts from the next request.
- **A token of the organisation** is an admin at most. Where the Git host says who reads a repository, it stands for nobody: it does not
  see the wikis, the searches and the projects of scanners of private repositories. Use the token of a person for these.

## Look before you write

`POST …/config/check` takes up to 500 settings and answers for each one what would happen:

```json
{
  "settings": [
    { "kind": "groups", "as": "platform", "value": { "name": "Platform", "description": "" } },
    { "kind": "group-budgets", "value": { "groupId": "@platform", "share": "shared", "work": "all", "period": "month", "amountUsd": 600, "warnPercent": 80, "ownerId": null } },
    { "kind": "time-zone", "value": { "timeZone": "Europe/Zurich" } },
    { "kind": "roles", "id": "01a3…", "gone": true }
  ],
  "whole": ["groups"]
}
```

- `as` gives a setting a name, and `@name` stands for its id in the settings after it, also when it does not exist yet.
- `gone` asks what deleting it would do. `whole` names kinds of which the set holds everything: what it leaves out would be deleted.
- What another system keeps is no part of a whole set: a group of the directory that a sign-in brings is neither missing in the file nor deleted.
- A setting without an `id` is found by what names it (`key`), or else by everything that never changes about it.

The answer has one line for each: `what` (`create`, `change`, `delete`, `nothing`), `differences` with the old and the new value
(of a secret only that it is written), and `problem` with the code and the words of the refusal that the change would meet.

It is a real try: every setting is written by its page in one transaction, one after the other, and then everything is taken back. Nothing
of it stays, neither in the audit log. Where a page asks another system first (a Git host, a warehouse), the value is only compared with
what is there and looked at as far as nobody has to be asked; `isTried` is false then.

## All settings in a file

`scripts/settings-file.ts` in the source is a small program that does all of this with `fetch` alone: it reads the settings into a file, says
what the file would change, and writes it. Take it as it is, or as an example for your own.

```bash
export NEXGILE_URL=https://<host> NEXGILE_ORG=<id> NEXGILE_TOKEN=<token>
bun scripts/settings-file.ts read > acme.json
bun scripts/settings-file.ts check acme.json
bun scripts/settings-file.ts write acme.json --managed
```

- In the file a setting points at another one by a name (`@groups.Platform`), not by an id. So the file of one organisation sets up another one.
- What is never read back is named in `add`. Put it into `value` as `env:NAME`, and it comes from the environment of the program:
  `"access": { "token": "env:GITLAB_TOKEN" }`. Of a setting that is there already such a field is written only with `--secrets`.
- `--only groups,budgets` takes these kinds alone. With `--whole groups` the file holds all groups, and what it leaves out is deleted; nothing is
  deleted of a kind while the program could not make sense of one entry of it.
- `--invite` invites whoever is in the file and is no member yet. An owner is made on the page.
- What the platform refuses is left, with its reason, and the rest goes on. The program ends with 1 then. Write the file again when the reason is
  gone, for example when the people came: what stands already is no change.
- Take the address of the organisation (`slug`) out of a file for another one, and put the ids of projects and workspaces there into it.

Whoever has files of Terraform or OpenTofu takes [the provider](/guides/settings-as-code) instead: it plans, applies and remembers what it made.

## Kept in code

A program that sends `managedByCode: true` says that the setting is kept in code. The page then says so beside it, with the name of the token
and the time, and asks before somebody changes it by hand. It does not forbid it: a change by hand stands until the next run, which sees it as
a difference. `managedByCode: false`, the button on the page, deleting the setting or revoking the token end it.

## Every kind

<!-- begin kinds: bun scripts/settings-kinds.ts -->

### The organisation

Scopes: `settings_general:read` and `settings_general:write`.

| Kind | What it is | A token can | Never read back | What only a person does |
| --- | --- | --- | --- | --- |
| `organization` | The name and the address of the organisation | read, change | nothing | nothing |
| `time-zone` | The time zone in which a day starts, also for budgets | read, change | nothing | nothing |
| `language` | The language that the app starts in for people who chose none | read, change | nothing | nothing |
| `messages` | Which messages go to the devices of people | read, change | nothing | nothing |

### People, groups and roles

Scopes: `settings_people:read` and `settings_people:write`.

| Kind | What it is | A token can | Never read back | What only a person does |
| --- | --- | --- | --- | --- |
| `invitations` | Who is invited, and with which role (several) | read, make, delete | `sendEmail` | An invitation does not change: delete it and make another one. |
| `members` | The role of each member, the end of their time, and who approves in Studio or reads the audit log (several) | read, change, delete | nothing | Nobody becomes a member without wanting to: invite them. |
| `groups` | Groups of people (several) | read, make, change, delete | nothing | A group that comes from the directory of the company is changed there. |
| `roles` | Roles that the organisation puts together itself (several) | read, make, change, delete | nothing | nothing |
| `role-holders` | Who has such a role: a person, a group, a group of the directory or a service token (several) | read, make, delete | nothing | Who has it does not change: take it away and give it to somebody else. |
| `guests` | Whether people from outside may be let in, from where, for how long, and what they may do | read, change | nothing | nothing |
| `company-domain` | With which role people of the company’s own domain come in | read, change, with `settings_protected:write` | nothing | nothing |
| `single-sign-on` | The domains of the organisation and the identity provider at which people sign in | read | nothing | It can only be read: it could lock everybody out, so an owner sets it on the page. |

### Git, repositories and reviews

Scopes: `settings_git:read` and `settings_git:write`.

| Kind | What it is | A token can | Never read back | What only a person does |
| --- | --- | --- | --- | --- |
| `git` | With whose name agents commit, and what they may read with the access of a person | read, change | nothing | nothing |
| `git-connections` | Git servers that are connected with an access token or through a relay (several) | read, make, change, delete | `access`, `cloneUrls` | GitHub is connected by a person who installs the app there. |
| `git-sign-ins` | The apps with which people sign in to a Git server of their own (several) | read, make, change, delete | `clientSecret` | nothing |
| `repositories` | The repositories that the connected Git servers show (several) | read, delete | nothing | They are what the Git server shows: change it there. Only one of a server that cannot be asked can be taken away here. |
| `signing-keys` | The key that signs commits of agents, and the one that takes its place (several) | read, make, change, delete | `privateKey`, `changesAt` | A person enters its public half at the Git server and tries it from the page. |
| `comment-commands` | Whether a comment on a pull request gives work to an agent, in which repository, and for whom it works (several) | read, change | nothing | Every connected repository has these settings from the start. |
| `reviews` | Automatic review of the pull requests of a repository (several) | read, change | nothing | Every repository has these settings from the start. |
| `approval-rules` | When an agent may approve a pull request (several) | read, make, change, delete, with `settings_protected:write` | nothing | nothing |
| `wiki` | What all wikis of repositories together may cost | read, change | nothing | nothing |
| `repository-wikis` | The wiki of a repository: whether it is kept, how often, and for whom it is written (several) | read, change | nothing | Every repository has these settings from the start. |
| `repository-templates` | Repositories from which new ones are made (several) | read, make, change, delete | nothing | nothing |
| `repository-names` | How new repositories are called | read, change | nothing | nothing |

### Secrets

Scopes: `settings_secrets:read` and `settings_secrets:write`.

| Kind | What it is | A token can | Never read back | What only a person does |
| --- | --- | --- | --- | --- |
| `secrets` | Variables and secrets of all workspaces. Values can be written and never read (several) | read, make, change, delete | `value` | nothing |
| `cloud-sign-ins` | For the work of which repositories, or under which sets of rules, commands sign in to a cloud account without a saved key (several) | read, make, change, delete | nothing | The page also shows what to enter in the cloud, and tries it. |
| `personal-secrets` | Whether people may have secrets of their own, for which names, and whose value counts when both have the name | read, change | nothing | nothing |

### Network

Scopes: `settings_network:read` and `settings_network:write`.

| Kind | What it is | A token can | Never read back | What only a person does |
| --- | --- | --- | --- | --- |
| `network` | The hosts that workspaces may reach | read, change | nothing | nothing |
| `network-systems` | For whom a system behind a relay is open (several) | read, change | nothing | The systems are written in the file of the relay. |
| `containers` | Whether agents may use containers in a workspace, and how large these may be | read, change | nothing | nothing |
| `file-limit` | The largest file that a person may put into a workspace, in MB | read, change | nothing | nothing |
| `previews` | How far people may share an app that runs in a workspace | read, change | nothing | nothing |
| `published-pages` | How far people may publish what was made in a workspace, for how long, and whether a published page may ask a model | read, change | nothing | nothing |
| `shared-chats` | How far people may share a single chat with others of the organisation: to read, to write in, or not at all | read, change | nothing | nothing |
| `own-computers` | How far people may let their own chats in the cloud use folders of their computers: to read, to write in, to run commands, or not at all | read, change | nothing | nothing |
| `ssh-access` | Whether people may reach their workspaces from their own computer with SSH, and with which keys | read, change | nothing | nothing |
| `addresses` | The network addresses from which the organisation can be reached | read, change, with `settings_protected:write` | nothing | nothing |

### AI, sources and connected systems

Scopes: `settings_tools:read` and `settings_tools:write`.

| Kind | What it is | A token can | Never read back | What only a person does |
| --- | --- | --- | --- | --- |
| `ai-connections` | Providers of AI models with their keys. A key can be written and never read (several) | read, make, change, delete | `apiKey` | nothing |
| `ai-use` | Whether the organisation uses AI at all | read, change | nothing | nothing |
| `ai-policy` | Which models are allowed, which one is the default, and how agents may work | read, change | nothing | nothing |
| `ai-models` | Which model is used for “fast”, “standard” and “thorough” | read, change | nothing | nothing |
| `ai-hosted-model` | Whether the model that comes with the platform is offered | read, change | nothing | nothing |
| `dictation` | Where spoken words become text | read, change | nothing | nothing |
| `talk` | Who speaks in a talk with the agent, and for how long | read, change | nothing | nothing |
| `helpers` | Whether agents may have helpers, and how many | read, change | nothing | nothing |
| `cowork-specs` | Whether agents in a workspace see the specifications | read, change | nothing | nothing |
| `web-search` | Whether agents search the web while they write specifications | read, change | nothing | nothing |
| `pictures` | Whether pictures in documents are described for the search | read, change | nothing | nothing |
| `skills-library` | Whether a skill is looked at by a person before others can use it | read, change, with `settings_protected:write` | nothing | nothing |
| `knowledge-connections` | Document systems and trackers that are read. A key can be written and never read (several) | read, make, change, delete | `credential`, `acceptExcessRights` | nothing |
| `knowledge-sources` | Libraries whose files are read: how often, who may see them, and how much they are trusted (several) | read, change | nothing | A library is added on the page, which counts first what would be copied; and a person says when files go for good, or with their library. |
| `person-sources` | Whether agents use a system with the account of each person (several) | read, change | `client` | Such a system stands here as soon as a workspace has it. |
| `outside-actions` | What an automation may do outside of the organisation | read, change | nothing | nothing |
| `publish-targets` | Places outside where specifications are published (several) | read, make, change, delete | `credential` | Only its credential changes: for another place delete it and make another one. |
| `data-connections` | Databases that can be asked, and for whom they are open (several) | read, make, change, delete | `secret` | nothing |
| `chat-programs` | Chat programs that are connected (several) | read, change, delete | nothing | A chat program asks the person who connects it, in the browser. |
| `chat-rooms` | What a channel of a chat program is for, and who may start a thread there (several) | read, change | nothing | A channel stands here as soon as somebody writes to the agent there. |
| `ticket-answers` | What is written back to a ticket | read, change | nothing | nothing |
| `ticket-starts` | Whether a ticket starts a thread, for whom and in which repository (several) | read, change | nothing | Every connected tracker of a project has these settings from the start. |

### Budgets and limits

Scopes: `settings_budgets:read` and `settings_budgets:write`.

| Kind | What it is | A token can | Never read back | What only a person does |
| --- | --- | --- | --- | --- |
| `budgets` | Budgets of the organisation and of single people (several) | read, make, change, delete | nothing | nothing |
| `group-budgets` | Budgets of groups (several) | read, make, change, delete | nothing | nothing |
| `budget-raises` | What people may add to their budget by themselves | read, change | nothing | nothing |
| `group-choices` | In which of their groups the use of a person counts (several) | read, change | nothing | It is there for people who are in several groups with a budget for each person. |
| `agent-limits` | How long and how much an agent may work by itself | read, change | nothing | nothing |

### Rules, data and templates

Scopes: `settings_rules:read` and `settings_rules:write`.

| Kind | What it is | A token can | Never read back | What only a person does |
| --- | --- | --- | --- | --- |
| `rule-sets` | Sets of rules that differ from those of the organisation (several) | read, make, change, delete | nothing | nothing |
| `rule-places` | Where such a set holds: a repository, a group, a workspace and others (several) | read, make, delete | nothing | A place does not change: take the set away there and give it to another place. |
| `message-rules` | What is looked for in messages, files and results before they go to a model (several) | read, make, change, delete | nothing | The secret of a service of your own is shown once, to the person who makes a new one on the page. |
| `message-rules-for-all` | What holds for all rules for messages: whom to ask, and what everybody may read | read, change | nothing | nothing |
| `plugin-rules` | Which plugins may be used: all, only those of the list, or none | read, change, with `settings_protected:write` | nothing | nothing |
| `plugins` | The plugins of the list: which ones everybody has, which ones are recommended, allowed or forbidden (several) | read, make, change, delete, with `settings_protected:write` | nothing | One out of a file is added on the page, and there a person takes over a newer version, who saw what it does. |
| `plugin-marketplaces` | Marketplaces of plugins, allowed or forbidden as a whole (several) | read, make, change, delete, with `settings_protected:write` | nothing | nothing |
| `personal-data` | What happens to personal data in files that are read | read, change | nothing | nothing |
| `secret-files` | Whether a file that holds a secret is refused | read, change | nothing | nothing |
| `recordings` | Whether recordings are kept after they became text | read, change | nothing | nothing |
| `real-test-data` | Whether tests may use real data | read, change | nothing | nothing |
| `accept-one-by-one` | Whether suggestions are accepted one by one only | read, change | nothing | nothing |
| `labels` | Labels of files, and what agents may do with them (several) | read, make, change, delete | nothing | nothing |
| `label-defaults` | What holds for a file without a label | read, change | nothing | nothing |
| `approval-templates` | Ready rules for who approves a specification (several) | read, make, change, delete | nothing | nothing |
| `spec-templates` | The texts from which specifications and other documents begin (several) | read, change | nothing | Every kind of document has one from the start. |
| `requirement-cases` | Which cases every requirement is asked about | read, change | nothing | nothing |
| `spec-terms` | The words of the organisation: what they mean, and which ones not to use (several) | read, make, change, delete | nothing | nothing |
| `spec-topics` | What else every project is asked about (several) | read, make, change, delete | nothing | nothing |
| `quality-entries` | Which quality targets are offered, and in which words (several) | read, make, change, delete | nothing | nothing |
| `standards` | Whether specifications are compared with the standards of the organisation | read, change | nothing | nothing |
| `security` | How findings in the code are repaired by agents | read, change | nothing | nothing |
| `security-sources` | Scanners whose findings are read. A key can be written and never read (several) | read, make, change, delete | `key` | nothing |
| `security-projects` | Which projects of a scanner are read, and which repository each one is (several) | read, change | nothing | The projects are what the scanner shows. |
| `public-code` | What happens when new code is like public code, by the kind of its licence, and whose code may be used | read, change | nothing | nothing |
| `security-searches` | How often a repository is searched for weaknesses, slow places, code that nobody uses, missing tests and barriers (several) | read, change | nothing | Every repository has these settings from the start. |

### Environments, machines and automations

Scopes: `settings_workspaces:read` and `settings_workspaces:write`.

| Kind | What it is | A token can | Never read back | What only a person does |
| --- | --- | --- | --- | --- |
| `environments` | What is made ready for the workspaces of a repository (several) | read, make, change, delete | nothing | nothing |
| `machine-pools` | Who may use which of the organisation’s own machines (several) | read, make, change, delete | `accepted` | nothing |
| `automation-pause` | Whether all automations are paused | read, change | nothing | nothing |
| `automations` | Automations of projects (several) | read, make, change, delete | nothing | nothing |
| `incident-agents` | Which agent looks into an incident, in which repositories, and where it reports (several) | read, make, change, delete | `address` | nothing |

### The company map

Scopes: `company_map:read` and `company_map:write`.

| Kind | What it is | A token can | Never read back | What only a person does |
| --- | --- | --- | --- | --- |
| `company-map-entries` | The entries of the company map, as they stand in its files. What a token writes waits until a person approves it (several) | read, make, change, delete | nothing | Only people approve an entry, and only a person takes out what counts. |

<!-- end kinds -->

## What only a person sets

<!-- begin person: bun scripts/settings-kinds.ts -->

| What | Why |
| --- | --- |
| Single sign-on, the domains of the organisation and the link to its directory | It could lock everybody out: an owner who has just signed in does it and tries it before it holds. |
| Closing, restoring and handing over the organisation | An owner who has just signed in does it, and types the name of the organisation: it cannot be taken back by a program. |
| The organisation’s own key for its data | With the key its data is lost: an owner who has just signed in puts the data under it and takes it away again, and tries it first. |
| Making an owner | Only an owner does it, on the page. A token can give every other role that its person may give. |
| API tokens | A token that makes tokens would give itself more time and more rights: a person who has just signed in makes them. |
| Hosts that are called when a thread from outside ends | Its key is shown once, to the person who gives it to the other side. |
| Closing and opening a way in for threads: the API, other AI tools, the terminal program | A token would open its own way in again: a person who is signed in decides it. |
| Opening and closing the lock of the approvals by agents | It is the emergency stop: whoever opens it again has looked at what happened. |
| The licence of the Android tools, for phones in workspaces | A licence is accepted by a person who has read it. |
| The webhook of a Git server | Its key is shown once, to the person who enters it at the Git server. |
| A new secret for a service of your own that checks messages | It is shown once, to the person who enters it at the service. |
| An outside service that is asked whether new code is like public code | Fingerprints of the code go there: a person who has just signed in reads what goes there and agrees to it. |
| What an attack test may reach: its addresses, their proof, the repository behind them and the agreement | An agent attacks what stands there: an Owner who has just signed in agrees to it, for addresses that are proven to be theirs. |
| Taking a library away, and the rule that deletes files which are gone at their source | Files go for good with it: an Owner or Admin decides it on the page. |
| Installing the app on GitHub | GitHub asks the person who installs it, in the browser. |
| A sign-in of the browser at a test environment for every workspace | Somebody signs in there in a browser first, and an administrator who is signed in says for how long it holds for all. |
| Connecting a chat program, and whose account is whose there | The chat program asks the person who connects it, in the browser. |
| What may leave an installation of your own, and the question whether there is a newer version | Each switch lets something out of the company, or stops something that people wait for: an Owner or Admin who has just signed in decides it. Whoever runs the installation closes a line for good with PLATFORM_OUTGOING_OFF. |
| Plan and payment | It is a purchase: a person makes it at the payment provider, and says where the invoices go. |
| Opening a new part of Studio, and who is in charge of Studio | Whoever opens a part says why, and that stands beside it. |
| What Studio keeps for itself: its units, Runtimes, content rules, ways from development to live, signatures and the hosted Runtime | The people in charge of Studio set it there, and for much of it a second person signs. A program works in Studio with the scopes studio:read and studio:write. |
| How the emails of Studio look | A second person signs a design before it is used. |
| What the words and columns of a connected library mean | They are known only once its files were read, and a person who knows the library says what they mean. |
| The Word template and the standards of the organisation | They are files, which a person uploads and reads through. |
| Adding a folder or a space of a connected system to the library | What would be copied is counted first, and a person who saw the numbers starts it. |
| Lists of demands and regulations that all projects are compared with | They are read out of files, and a person goes through what was found in them. |
| What the page Benefit takes for the hours of one pull request, and whether it lists single people | Every member is told which person switched on the list of single people, and the hours are an estimate that a person answers for. |
| Handing a step of the setup to a colleague | It is a message from one person to another. |
| A plugin out of a file, a newer version of a plugin, and looking for one at once | A plugin runs programs in everybody’s work: a person reads what a newer version does before anybody uses it. New versions are looked for every day. |
| The sources of the company map: which databases are one and the same, who is responsible for each, and who sees it | That two databases are the same is a judgement: a person looks at both and answers for it. |
| How many people have to approve an action of the company map that cannot be taken back, and whether other AI tools may read the map | Whoever approves in the map answers for what these people approve and for what leaves it, and both are changed where they read what it is about. |
| Whether the pairs of a match of the company map are kept | Whoever switches it on lends their own rights to both sources to each night, and answers for what is kept of them. |
| The repository that is the home of the company map | Whoever reads that repository reads the whole map, so somebody who may ask every source looks at who that is. |
| What people say about doubtful pairs of a match | Somebody has looked at both records and answers for what they say: a program that could write it would teach the match its own mistakes. |
| Whether a term of the organisation says what the company map says | Somebody has read both meanings and answers for which one counts. |
| Who sees which rows of a database that can be asked | One wrong word opens the rows of others, so a person looks first at what somebody else would get. |
| The account that a person has in such a database | Its password or sign-in is theirs, and only they enter it. |
| Exporting all data of the organisation | There is nothing to set, and an owner or admin who has just signed in asks for it. |

<!-- end person -->

## What has a scope of its own

Nothing is set there, or it had its routes before:

<!-- begin elsewhere: bun scripts/settings-kinds.ts -->

| What | Scope |
| --- | --- |
| Taking the audit log out | `audit:read` |
| The organisation’s own machines | `machines:write` |
| For which repositories the platform keeps an index of the code | `code_index:write` |
| Changing many people at once | `members:write` |
| A library that a script fills, and its files | `knowledge:write` |

<!-- end elsewhere -->

## Good to know

- **An empty organisation** is set up in the order of the list of kinds: what a kind points at stands before it. People cannot be made
  members, only invited; what names somebody who has not come yet is refused, so run the program again afterwards.
- **`members`, `reviews`, `chat-rooms`** and other kinds that a token cannot make are there as soon as the person, the repository or the room is.
- **Signing in with the company's account** is part of some plans: a kind that needs it answers 402 `quota_exceeded` without it.
- **`publish-targets`**: `place` is read back as the address of the place that the system gave.
- **`requirement-cases`**: name every case that comes with the platform, with `on: false` for one that is not asked about.
- **`secrets`**: the names are read, never a value.

## How it is built

`apps/platform-api/src/modules/settings-api/`: a kind is a small driver (`kinds/`) that names the routes of its page and turns their
answers into one value. `call.ts` calls these routes in the process with everything that the binder does for a request from outside: switch,
right, scope, checks and limits. `run.ts` is the same for all kinds: comparing, tags, marks and `check`. What a value looks like is in
`packages/platform-client/src/schemas/settings-kinds.ts`, made of the schemas of the pages.

**A new setting** needs a kind. `__tests__/every-setting.test.ts` fails when a route that changes something for the organisation is neither
named by a kind nor by `kinds/words.ts` with the reason why only a person does it. The new kind then gets a sample in `__tests__/samples.ts`,
and the tests of rights, scopes, secrets and `check` go over it by themselves. The lists above are written by
`cd apps/platform-api && bun scripts/settings-kinds.ts`. The same kinds are the resources of [the provider for Terraform and
OpenTofu](/guides/settings-as-code): each field gets its words in `kinds/field-words.ts`, the resource an example, and
`bun scripts/settings-provider.ts` writes the rest.
