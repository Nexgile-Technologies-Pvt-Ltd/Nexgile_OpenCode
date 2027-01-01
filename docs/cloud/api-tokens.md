# API tokens

Scripts, CI jobs and integrations call the platform with API tokens instead of a browser session (PLT-14). A token
belongs to one organisation and can only narrow what a person or role may do. The code is
`apps/platform-api/src/modules/api-tokens/`, the scopes are `src/authz/scopes.ts`, and the table is migration
`0023_api_tokens.sql`.

## Kinds

| Kind | Prefix | Acts as | Role |
| --- | --- | --- | --- |
| Personal | `ngp_` | its owner, in one organisation | the owner's current role, read on every request |
| Service | `ngs_` | the organisation, made by an owner or admin | its own `service_role`: `admin`, `editor` or `viewer` |

A personal token loses rights as soon as its owner is demoted. A service token keeps working when its creator leaves,
with its own role. Creating a workspace with such a token answers 409 `token_creator_left`, because the creator would
own it.

A [guest with a role on a project](../specs/guests.md#a-role-on-a-whole-project) has personal tokens too. The account page
offers them `specs:read`, `specs:write` and `knowledge:read`, the scopes that reach that project; every other route answers
them 404. Their tokens stop with their access.

## Format and storage

```text
ngp_<43 base64url characters: 32 random bytes><6-character checksum>     53 characters, ^ng[ps]_[A-Za-z0-9_-]{49}$
```

The checksum is the first 6 base64url characters of the SHA-256 of the prefix and the body. The server checks it
before any database query, so a typo or garbage costs nothing.

The database keeps:
- only `token_hash`, the SHA-256 of the whole token;
- `display_prefix`, the first 8 characters, for lists.

The secret is shown once, when the token is created. Logs redact `ngp_…` and `ngs_…` values and every field whose name
says token, key, secret, password, credential, auth or cookie.

## Scopes

A token's rights are the intersection of its role and its scopes. A scope never adds a right the role lacks: an
editor's `members:write` token gets 403 on the members routes.

Each route names the scopes that reach it (`scopes` in `packages/platform-client`), and its action must also be in one
of the token's scopes.

| Scope | Routes | Lowest role it is for |
| --- | --- | --- |
| `org:read` | `GET /api/v1/orgs` (only the token's organisation), `GET …/orgs/:orgId`, `…/members`, `…/activity` | viewer |
| `members:write` | `POST …/invitations`, `PATCH` and `DELETE …/members/:userId`, `POST …/people/change` (several people at once) | admin |
| `repos:read` | `GET …/repositories`; the automatic review of a pull request (PRQ-1): `GET …/review/repositories` and `GET …/review/pull-request`; in which repositories [commands in comments](pull-request-commands.md) are read: `GET …/comment-commands/repositories` (DOR-9) | viewer |
| `workspaces:read` | `GET …/workspaces`, `GET …/workspace-line`, `GET …/work` and `…/work/waiting` ([every chat and thread as it is now](all-work.md); these need `workspaces:connect` too), `GET …/shared-chats` and below ([chats that are shared alone](share-a-chat.md); the same), `GET …/workspaces/:workspaceId/thread-machines` (and one of them, and its `/load`), `GET …/workspaces/:workspaceId/tasks` and below ([what came in for a task](start-a-task.md#the-routes)), `GET …/workspaces/:workspaceId/previews` and `…/previews/apps` ([preview addresses](previews.md)), `GET …/publications` and below, and `GET …/workspaces/:workspaceId/publications` ([published creations](published-creations.md)), `GET …/environments`, its builds and its workspaces, `GET …/environment-choice`, `GET …/workspaces/:workspaceId/environment` ([environments](environments.md)), `GET …/computers` ([folders of the own computers](../desktop/share-a-folder.md)), `POST …/plugin-rules/mine` and `GET …/plugins/:pluginId/versions/:number/bundle` ([which plugins the desktop app may load](plugin-rules.md#on-somebodys-own-computer), and a version of one; these need `workspaces:connect` too) | viewer |
| `workspaces:write` | `POST …/workspaces`, look at a creation, publish, change and end it (`POST …/workspaces/:workspaceId/publications/look`, `POST …/workspaces/:workspaceId/publications`, `PATCH` and `DELETE …/publications/:publicationId`, with a person's token; [published creations](published-creations.md)), `…/workspaces/:workspaceId/start`, `…/stop`, `GET …/workspace-places` (where a new one can run), `…/tasks/:taskId/address` and `…/messages/:messageId/again`; start, stop, keep and end the [machine of a thread](workspaces-and-runners.md#a-machine-for-a-thread) (`…/workspaces/:workspaceId/thread-machines`); answer a question of a chat or thread (`POST …/workspaces/:workspaceId/work/answer`, with `workspaces:connect`); share a chat alone, change who may read or write and what is left out, write into it, answer in it and end it (`…/workspaces/:workspaceId/shared-chats/:chatId`, `…/shared-chats/:sharedChatId`, also with `workspaces:connect`; [chats that are shared alone](share-a-chat.md)); bring a chat of a computer into a workspace (`POST …/chat-moves/targets`, `…/workspaces/:workspaceId/chat-moves`); `POST …/workspaces/:workspaceId/start-fresh` ([a new one from a newer environment](environments.md#start-fresh)); `…/environment-proposals`: let an agent propose an environment for repositories, read, stop and delete the proposals ([environments](environments.md)); `POST …/workspaces/:workspaceId/previews`, `PATCH` and `DELETE …/previews/:previewId`; let the cloud use folders of an own computer and end that (`…/computers`, with `workspaces:connect`; [folders of the own computers](../desktop/share-a-folder.md)); for a token of an owner or admin also adding, changing, building and deleting `…/environments`, and the log of a build | editor |
| `audit:read` | `GET …/audit-events`, `GET …/audit-events/follow` (for a [monitoring system](audit-log.md#following-it-from-a-monitoring-system)), `POST …/audit-events/export`, `GET …/audit-events/things`, `GET …/audit-events/overview`, `…/overview/file`, `…/look` and `…/seal` ([the overview](audit-log.md#the-overview)). `GET …/studio/content-rules/report` and `…/report/file`, the [report for a time](../agents/rules-for-laws.md#the-report-for-a-time). `GET …/studio/findings/audit` and `…/audit/csv`, the [findings of all agents](../agents/improve.md#for-auditors) without a word of a case | admin, or any role as an [auditor](organisations-and-roles.md#auditors) |
| `usage:read` | `GET …/usage/summary`, `…/usage/daily`, `…/usage/threads`, `…/usage/export`, `…/plan`, `…/storage/usage`, `…/budgets`, `…/budgets/people`, `…/budgets/each`, `…/budgets/groups`, `…/budgets/several`, `…/budgets/rule`, `…/budgets/report` and `…/budgets/report.csv` ([budgets in money](budgets.md)), `…/benefit`, `…/benefit/lines` and `…/benefit/lines.csv` ([whether it helps](benefit.md)). With a personal token, for the person themself: `…/budgets/mine`, `…/budgets/mine/use`, `…/budgets/mine/places` and `…/budgets/mine/chat` ([what a person used](budgets.md#what-a-person-used)), `…/budgets/mine/asks`, `…/budgets/requests` and `…/budgets/looked-after` ([asking for more](budgets.md#asking-for-more)). `GET …/benefit` and below, without its settings ([what agents have done](benefit.md)) | admin (for the own use: viewer) |
| `specs:read` | `POST /mcp`, the read tools of the Specs MCP endpoint (personal tokens only; HND-04); `GET …/specs-search` (SPC-14). `GET` of the Tests module (TST-1): `…/test-cases`, `…/test-criteria`, `…/line-tests` (WRK-3: the tests of an item's "done when" lines), `…/test-runs`, `…/test-executions`, `…/test-bugs`, `…/test-accounts`, `…/test-data` (OLD-8; the rows of real data are shown to people only), `…/ai-test-sets`; of releases (SCP-4): `…/releases`, `…/spec-releases`; of `…/measurements` (IMP-8); of `…/connections` (LNK-1: knowledge files are hidden without `knowledge:read`); of `…/design-map` (MAP-1); of `…/spec-documents/:documentId/depth-check` and `…/spec-depth-checks/:checkId` (the check of a document for its depth); of `…/features/numbers` (EAS-1: how complete each feature is); and of clickable designs and slides, `…/drawings` and `…/documents/:documentId/drawings` (KNW-5) | viewer (the spec project's role decides) |
| `specs:write` | `POST /mcp`, the write tools: status, links, comments, suggestions (personal tokens only; HND-04). Creating, changing and commenting on `…/test-cases` (`bulk` without `delete`; deleting one is session only), linking them to a "done when" line (`…/line-tests`), `…/test-runs` with their `results`, `…/test-executions`, `…/test-bugs` and `…/ai-test-sets` with their results; made-up `…/test-data` as a draft, which a person keeps, and the rows that a test case uses; importing `…/measurements`; a run of a parity check (`…/parity/:planId/runs`); starting the check of a document for its depth (`…/spec-documents/:documentId/depth-check`) | viewer (the spec project's role decides) |
| `feedback:write` | `POST …/spec-projects/:projectId/feedback` and the attachments of what was sent (`…/feedback/:itemId/attachments`; SAG-05, [feedback.md](../specs/feedback.md)) | viewer (the spec project's role decides) |
| `skills:read` | `GET` of the Skills Library: `…/skills`, a skill with a version's bundle, and `…/me/library-skills`, the ones a person installed (SAG-03) | viewer |
| `skills:write` | `POST …/skills` publishes one for review; `…/me/skills/:skillId/install` installs and removes one for whoever the token acts as. Reviewing is session only | editor |
| `knowledge:read` | Knowledge files of a spec project (`…/spec-projects/:projectId/knowledge`) and of the organisation (`…/knowledge`; SRC-1): `GET` of the lists, a file with its versions, the folders (`…/knowledge-folders`), one level of the pages inside pages, and what was deleted there and can be brought back (`…/knowledge-places`; KNW-2) and the sources (`…/knowledge-sources`), search, and a version's download. Also what the token's person keeps for themselves in a project (`…/private-area`; KNW-3) | viewer (the spec project's role decides) |
| `knowledge:write` | The same places, `…/knowledge`, `…/knowledge-folders`, `…/knowledge-places` (KNW-2) and `…/knowledge-sources` (SRC-1): upload and push, complete an upload, notes, rename, describe, file, move, retry and delete; folders; deleting with everything below and bringing back; sources and their full run; opening the area of the token's person (`…/private-area`; KNW-3). Also the lists it needs (files, a file, folders, sources), but not search or a download | viewer (the spec project's role decides) |
| `security:read` | `GET` of the list of [security findings](security-findings.md) (SCN-1): `…/security/findings`, one finding, `…/security/groups`, `…/security/numbers`, `…/security/settings` and `…/security/file` (the list as SARIF or as a table). With `area=` it is what the [other searches](quality-searches.md) found (SCN-5). `GET` of the [searches of whole repositories](code-searches.md) (SCN-2): `…/code-searches`, one search, and those of a repository. `GET` of the [checks of new code against public code](public-code-check.md) (SCN-7): `…/public-code`, `…/public-code/checks` and the record as a table; its settings are session only. `GET` of [Are the [attackwe testsaffected?](attack-tests.md, are-we-affected.md) (SCN-6, SCN-4): `…/attack-tests`, one test`…/security/packages`, its requests, answer, the, its addresses, repositories and what, its was, lists agreed, as for onefiles | viewer |
| `security:write` | `POST …/security/file` takes in a file of a scanner (SARIF 2.1.0); `…/security/findings/state`, `…/assignee` and `…/severity` say something about findings. What a service token says has no person's name. `POST …/code-searches` and what is below it: estimate, start, stop and go on with a search of a repository (SCN-2, SCN-5: `search` says which of the five); its settings are session only. `POSTMarks …/attack-tests/:runId/stop`a stops, version an [attackof test](attack-tests.md) (SCN-6);a adding an address, the agreementrepository and the, has start, one are, read sessionagain (SCN-4: only `…/security/packages/versions`) | editor |
| `incidents:read` | `GET` of the [incidents](alerts-and-incidents.md) (AUT-6): `…/incidents`, one incident with its report, and `…/incident-agents`, the agents that look into alarms | viewer |
| `incidents:write` | `POST …/incidents/:incidentId/look` lets the agent look again, `…/draft` makes and saves the report afterwards (AUT-6). Setting an agent up, writing to its thread and asking for a repair are session only | editor |
| `studio:read` | `GET` of [Studio](../agents/projects.md): the projects (`…/studio`) that its person sees, with their versions, files, map, tests, tries, reports and releases, the company's library, its texts, its store and its Runtimes (OPN-1; personal tokens only) | viewer (the project's own rights decide) |
| `studio:write` | `…/studio`: make a project, save a version, draw a branch, make and start tests and tries, bring files in, comment (OPN-1; personal tokens only) | editor (the project's own rights decide) |
| `studio:release` | `…/studio/projects/:projectId/releases`: ask for a release and withdraw what was asked for (OPN-1; personal tokens only). Approving, refusing and signing are session only | editor (the project's own rights decide) |
| `directory:sync` | `…/scim/v2/…`: the people and groups of the company's directory ([directory.md](directory.md)), and nothing else. Only an owner makes such a token, under Settings, **Single sign-on**; it is always a service token | admin |
| `machines:read` | `GET …/machines` and `…/machines/:machineId`: the [machines that the organisation connects itself](own-machines.md), with their state and load (MCH-9) | admin |
| `roles:write` | `…/roles`: the [roles that the organisation puts together itself](roles.md), who has them, and giving and taking them (CTL-3). Not part of `members:write`: whoever gives a role decides what others may do. Nobody gives a right that they do not have, with a token neither | admin |
| `rules:write` | `…/rule-sets`: the named [sets of rules](rule-sets.md), where each one holds, and giving and taking them (CTL-6); `…/message-rules` and `…/message-rules-for-all`: [what is looked for in messages](message-rules.md) before a model gets them (CTL-13); `…/plugin-rules`, `…/plugins` and `…/plugin-marketplaces`: [the plugins of the organisation](plugin-rules.md) (CTL-14), to read them, hand over a file and forbid one. Saying that a plugin may be used is session only. Not part of any other scope: a set says what agents may do in a repository or for a group. What a token gives can only make things stricter than the organisation; taking a set away makes them as the organisation says | admin |
| `machines:write` | `…/machines`: a key that pairs a machine, its name, a pause, who is trusted with it, its pool, emptying and removing it, and the pools with their rules (`…/machine-pools`); and what `machines:read` reads. Not part of `workspaces:write`, because whoever pairs a machine decides where code runs (MCH-9) | admin |
| `pull_requests:read` | `GET …/pull-requests`, `GET …/repositories/:repositoryId/pull-requests/:number` with its commits, files, differences and pictures: what the [page of a pull request](read-pull-requests.md) shows, so also code. A token made before with `repos:read` does not have it. Where only people who may open a repository at its Git host may read it, the token of a person reads what that person may, and a service token nothing | viewer |
| `wiki:read` | `GET …/wikis`, `GET …/repositories/:repositoryId/wiki` with its pages and its search: what the [wiki of a repository](repository-wiki.md) says. Where only people who may open a repository at its Git host may read it, that holds here too, and a service token then reads none | viewer |
| `code_index:read` | `GET …/code-index` and one repository of it: the [code index on the platform](code-index-on-the-platform.md), how old each one is and why one could not be made. Where only people who may open a repository at its Git host may read it, that holds here too, and a service token then finds none | viewer |
| `code_index:write` | `PATCH …/code-index`, `POST …/code-index/repositories/:repositoryId/build`, `DELETE …/code-index/repositories/:repositoryId`: which repositories have an index, building one now, and removing one; and what `code_index:read` reads | admin |
| `data:read` | `GET …/data-connections` and below: the [databases that a chat can ask](data-connections.md), with the names of their tables and columns, what is hidden in them, the [notes](data-questions.md) on them and, for a person's token, the questions that the person asked; `GET …/data-questions-across/:questionId` and below: how [an answer over several sources](questions-over-several-sources.md) was worked out; and `GET …/company-map/sources` and below: the [sources of the company map](company-map-sources.md) that are open for whoever holds it. At `/mcp` a personal token asks the company's systems through the map, as its person ([from another AI tool](company-map-from-other-tools.md); USE-8), and with `POST …/company-map/ask` it asks in words, as [`nexgile data`](../terminal/data.md) does (USE-2), where the organisation lets other AI tools use its map. `GET /api/v1/company-map/places` says where. Except for that and the numbers of `company_map:ask`, no token can ask a database, and none can change a connection or say which two sources are one | editor |
| `company_map:read` | `GET …/company-map`, one entry of it, its history, and the map as a graph (`…/graph`, `…/graph/parts`, `…/graph/find`) and [as files](company-map-as-code.md) (`…/files`), and its entries in `GET …/config/company-map-entries` of the [settings](settings-api.md): what counts in the [company map](company-map.md), of the sources that the person of the token may ask at this moment; a service token reads what is open for everybody. At `/mcp` it opens the tools that look at the map, with a service token too ([from another AI tool](company-map-from-other-tools.md); USE-8). Never a draft | viewer |
| `company_map:write` | `POST …/company-map/drafts` and `…/try`: puts in drafts, and checks a text without keeping it. The same with the [files of the map](company-map-as-code.md) (`…/files`), with one entry (`…/files/entries`), and with `…/config/company-map-entries` of the [settings](settings-api.md). At `/mcp` a personal token proposes entries ([from another AI tool](company-map-from-other-tools.md); USE-8). Nothing that a token puts in counts before a signed-in person has approved it, and no scope approves | editor |
| `company_map:ask` | `GET …/company-map/numbers` and `…/numbers/:numberId/value`: the values of the numbers of the [company map](company-map-as-code.md) that a person chose for this token, in the name of that person, and nothing else: no rows, and nothing that depends on a person. They are chosen when the token is made (`numbers`), and later under **Numbers**. `GET /api/v1/company-map/places` says whether the token can ask for them now, and if not, why | editor |
| `threads:read` | `GET …/threads`, one thread (also with `waitFor=change`), its `…/messages`, `…/changes`, `…/patch`, `…/asks` and `…/calls` ([the API for threads](api-threads.md); DOR-2), and `GET /api/v1/threads/places` (CLI-2). At `/mcp` the tools that read threads, with a personal token ([from another AI tool](threads-from-other-tools.md#with-an-api-token); DOR-3). Only threads of workspaces that its person may open; for a service token, of the workspaces that an administrator named for it | viewer |
| `threads:write` | `POST …/threads`, `…/threads/:threadId/messages` and `…/stop`: start a thread in the cloud, send it a message and stop it (DOR-2). What a thread asks to be allowed is answered by a signed-in person, never by a token (`…/asks`, CLI-2). The same at `/mcp`, with a personal token (DOR-3). A thread works with the rights of a person and within the [limits](limits.md#threads-from-outside) of threads. Approving and merging are for people | editor |
| `settings_general:read` | `GET …/config` and `…/config/:kind` of the [settings](settings-api.md) of this area: the name, the time zone and the messages of the organisation (CLI-10). Reading some of them takes the role that the page asks for | viewer |
| `settings_general:write` | The same settings: read, make, change and delete them, and ask with `…/config/check` what would change | admin |
| `settings_people:read` | `GET …/config` and `…/config/:kind` of the [settings](settings-api.md) of this area: people, invitations, groups, roles, guests (CLI-10). Reading some of them takes the role that the page asks for | admin |
| `settings_people:write` | The same settings: read, make, change and delete them, and ask with `…/config/check` what would change | admin |
| `settings_git:read` | `GET …/config` and `…/config/:kind` of the [settings](settings-api.md) of this area: Git servers, repositories, reviews, wikis, templates (CLI-10). Reading some of them takes the role that the page asks for | viewer |
| `settings_git:write` | The same settings: read, make, change and delete them, and ask with `…/config/check` what would change | admin |
| `settings_secrets:read` | `GET …/config` and `…/config/:kind` of the [settings](settings-api.md) of this area: variables, secrets, what is allowed of [people's own](personal-secrets.md), and sign-ins to a cloud; the values of secrets are written and never read (CLI-10). Also `…/cloud-sign-ins` ([cloud-sign-in.md](cloud-sign-in.md), MCH-13). Reading some of them takes the role that the page asks for | admin |
| `settings_secrets:write` | The same settings: read, make, change and delete them, and ask with `…/config/check` what would change. Also the [sign-ins to a cloud](cloud-sign-in.md): `POST …/cloud-sign-ins`, `PUT` and `DELETE …/cloud-sign-ins/:signInId`, and its `/check`, which shows what stands in a token and never the token | admin |
| `settings_network:read` | `GET …/config` and `…/config/:kind` of the [settings](settings-api.md) of this area: network access, private systems, containers, previews, the list of addresses (CLI-10). Reading some of them takes the role that the page asks for | admin |
| `settings_network:write` | The same settings: read, make, change and delete them, and ask with `…/config/check` what would change | admin |
| `settings_tools:read` | `GET …/config` and `…/config/:kind` of the [settings](settings-api.md) of this area: AI connections, sources, connected systems, databases, chat programs (CLI-10). Reading some of them takes the role that the page asks for | viewer |
| `settings_tools:write` | The same settings: read, make, change and delete them, and ask with `…/config/check` what would change | admin |
| `settings_budgets:read` | `GET …/config` and `…/config/:kind` of the [settings](settings-api.md) of this area: budgets and limits (CLI-10). Reading some of them takes the role that the page asks for | admin |
| `settings_budgets:write` | The same settings: read, make, change and delete them, and ask with `…/config/check` what would change | admin |
| `settings_rules:read` | `GET …/config` and `…/config/:kind` of the [settings](settings-api.md) of this area: sets of rules, personal data, labels, templates, terms, security (CLI-10). Reading some of them takes the role that the page asks for | viewer |
| `settings_rules:write` | The same settings: read, make, change and delete them, and ask with `…/config/check` what would change | admin |
| `settings_workspaces:read` | `GET …/config` and `…/config/:kind` of the [settings](settings-api.md) of this area: environments, pools of machines, automations, agents for incidents (CLI-10). Reading some of them takes the role that the page asks for | viewer |
| `settings_workspaces:write` | The same settings: read, make, change and delete them, and ask with `…/config/check` what would change | admin |
| `settings_protected:write` | What the page asks a person to sign in again for, together with the scope of its area: the role of people of the company's own domain, the list of addresses, rules for approvals, the review of the Skills Library, and that more plugins may be used. A token with it ends after a day at most | admin |

**Studio** ([studio-for-programs.md](../agents/studio-for-programs.md)) takes only the token of a person: what is done there counts as
somebody's, who then may not approve it. A service token cannot be made with a right for Studio (400) and is refused there (403). While
`studio.gaps.opn` is off for the organisation, no token reaches Studio (403 `feature_disabled`) and none is made for it.

In a spec project (its tests, releases, feedback and knowledge) a service token's own role counts, as an organisation role
without a role on any project, and never the rights of the person who made it: an `admin` token is an Admin of every
project, an `editor` or `viewer` token a Viewer of the organisation-wide ones. So a script that writes test results or uploads
files needs an `admin` service token with the one scope for that, or the personal token of somebody who is an Editor of the
project. An `admin` token manages the organisation's own knowledge too. A personal token has its owner's rights, project roles
included. The guide for a script is
[knowledge-sources.md](../specs/knowledge-sources.md).

The lowest role, `minRole` in `API_TOKEN_SCOPES`, is what WEB-15 and WEB-18 show. `specs:read` and `specs:write` are
also the OAuth scopes of `/mcp` (HND-06); a personal token with them is for a coding agent that cannot sign in through
OAuth ([mcp.md](../specs/mcp.md); each client's token form is in
[connect-coding-agents.md](../specs/connect-coding-agents.md)), and acts only in the token's organisation. A
service token is refused on `/mcp`.

No scope lets a token approve a phase, decide a change request or restore a version: a person does that, signed in.

The pages under **Settings** have routes of their own for a token: [settings through the API](settings-api.md), which
[the provider for Terraform and OpenTofu](settings-as-code.md) uses too. The routes that the pages themselves use stay session-only.

Every other route is session-only and answers 401 to a bearer token. That includes:
- sign-out and sessions;
- organisation create, delete and transfer;
- invitation accept;
- billing and the workspace gateway;
- object downloads (a knowledge file's `download` route takes a token, `objects.downloadUrl` does not);
- a knowledge file's preview, its document in the editor and its links;
- token management.

## Making and ending tokens

The token routes are session-only: a token cannot list, create or revoke tokens, so a stolen token cannot mint more.

| Route | Who | What |
| --- | --- | --- |
| `GET /api/v1/me/api-tokens` | the person | their personal tokens in every organisation they are in |
| `POST /api/v1/orgs/:orgId/me/api-tokens` | any member | `{ name (1..80), scopes, expiresInDays (1..366, default 90) }` → 201 `{ token, apiToken }` |
| `DELETE /api/v1/orgs/:orgId/me/api-tokens/:tokenId` | the owner of the token | revoke one's own token (204) |
| `GET /api/v1/orgs/:orgId/api-tokens?kind=service\|personal` | owners and admins (`api_token.service.manage`) | the service tokens and the members' personal tokens: name, owner, scopes, role, expiry, last use, `creatorIsMember`, never the secret |
| `POST /api/v1/orgs/:orgId/api-tokens` | owners and admins | `{ name, scopes, role, expiresInDays }` → 201 `{ token, apiToken }` |
| `DELETE /api/v1/orgs/:orgId/api-tokens/:tokenId` | owners and admins | revoke a service token or any member's personal token (204) |
| `GET`, `PUT /api/v1/orgs/:orgId/api-tokens/:tokenId/workspaces` | owners and admins | the workspaces in which a service token starts and reads [threads](api-threads.md) (DOR-2). It works there with the rights of whoever named them, so one names only workspaces that one may change |
| `GET /api/v1/orgs/:orgId/thread-doors`, `PUT …/:door` with `{ isOpen }` | owners and admins, in a session only | the ways in for threads that an administrator can close for the whole organisation: `api`, `mcp` and `cli`. A closed one refuses starts, messages and answers with 403 `door_closed`; reading and stopping go on ([threads from outside](threads-from-outside.md)) |
| `GET`, `POST /api/v1/orgs/:orgId/callback-hosts`, `POST …/:hostId/secret`, `DELETE …/:hostId` | owners and admins | the hosts that threads may call with their changes, each with its secret, which is shown once (DOR-2) |

**Creating a token:**
- The secret is in the 201 answer only, with `Cache-Control: no-store`, and `Idempotency-Key` is refused on both
  create routes.
- Creation needs a sign-in within the last 15 minutes, else 401 `reauth_required` with `details.signInUrl`.

**Limits:**
- 20 active personal tokens per person and organisation: the 21st answers 409 `conflict`,
  `details.reason: 'token_limit'`.
- A name is unique among one's active tokens there: 409 `name_taken`.
- Where the organisation enforces its single sign-on for the person, a personal token of theirs would be refused on every
  route ([single-sign-on.md](single-sign-on.md#enforcement)), so none is made: 409 `conflict`, `details.reason:
  'sso_enforced'`. An owner or an admin can create a service token instead.
- Active service tokens follow the plan's `api_tokens.service.max`: 50 on `default`, then 402 `quota_exceeded`
  ([usage-and-quotas.md](usage-and-quotas.md)).
- A service token's role may not be above its creator's: 403 `forbidden`, `role_above_creator`.
- Creation: 10 an hour per person.

**Revoking:**
- Revoking twice changes nothing.
- `api_token.created` and `api_token.revoked` are audited in the change's transaction.

## Expiry and lifecycle

Every token expires; there is no "never". The hourly `api_tokens.expiry` job:
- sends `api_token.expiring` once, 7 days before expiry: to the owner of a personal token, and to the creator (while
  a member) and the owners and admins for a service token. The notice is mandatory, in the app and by email. A token
  made for 7 days or less is warned at the next run.
- records `api_token.expired` once, for each token that has expired.

The daily `api_tokens.cleanup` job deletes the rows that were revoked or expired more than 30 days ago.

A token also stops working before its expiry:

| When | What happens to tokens | `revoked_reason` |
| --- | --- | --- |
| A member is removed or leaves (PLT-04's `onMemberRemoved`, in the same transaction) | their personal tokens there are revoked | `member_removed` |
| An organisation is deleted | authentication refuses its tokens at once; PLT-04's `onOrgDeleted` job revokes them | `org_deleted` |
| A person is disabled (PLT-03's `disableUser`) | their personal tokens in every organisation are revoked | `user_disabled` |
| Someone revokes it | that token | `revoked` |

A service token outlives its creator's membership. The admin list shows `creatorIsMember: false`, so it can be
replaced on purpose.

## When a token leaks

1. Revoke it: `DELETE …/me/api-tokens/:tokenId`, or an admin's `DELETE …/api-tokens/:tokenId`. The next request
   with it answers 401.
2. Look at what it did: the audit log filtered by `actor_type = api_token` and its id. A thread or a message that it asked for
   and that had not begun is refused (`access_lost`). A thread that works already goes on for its person: stop it in the app.
3. Look for its use after the revocation: `auth.api_token_rejected` rows and `api_token_auth_failed` log lines with
   its id.
4. Make a new token with the scopes the script really needs.

## Development

A personal token without the web pages, in `development` only. It is audited with `source: 'dev_script'`, and exits
1 when the person is not a member:

```bash
cd apps/platform-api && TOKEN=$(bun --env-file=../../infra/.env.local scripts/api-token.ts create --org acme-dev --user owner@acme.test --scopes org:read)
```

The REST conventions (lists, errors, idempotency, deprecation) and the OpenAPI document of the token routes are in
[rest-api.md](rest-api.md).

## Calling with a token

```bash
curl -s -H "Authorization: Bearer $TOKEN" https://<host>/api/v1/orgs/$ORG
```

| Situation | Answer |
| --- | --- |
| Unknown, expired, revoked, malformed or wrong checksum | 401 `unauthenticated` with `WWW-Authenticate: Bearer error="invalid_token"`; the body is the same in every case. The reason goes only to the log line `api_token_auth_failed` (with `actor_id`, the token's id, when it is known) and to `api_token_auth_failures_total{reason}` |
| A known token that is expired or revoked | as above, plus the audit row `auth.api_token_rejected` (at most one per token an hour) |
| The token's organisation is not the path's | 404, as for a non-member |
| The route needs a scope the token lacks | 403 `forbidden`, `details: { requiredScopes }`, `WWW-Authenticate: Bearer error="insufficient_scope", scope="…"` |
| A session cookie and a bearer token together | 400 `bad_request`, `details: { reason: 'ambiguous_credentials' }` |
| A bearer token on a session-only route | 401 `unauthenticated`, `details: { reason: 'session_only' }`, whatever the token: another token does not help |

A bearer request without a cookie needs no CSRF token and no `Origin` (it carries no ambient credential), and it gets
no CORS headers unless its origin is allowed. With any cookie the `Origin` check applies first (403 `csrf_invalid`). A change made with a token is audited with `actor_type = 'api_token'` and `actor_id` the token's id.
`Idempotency-Key` answers are kept per token (`token:<id>`, PLT-13).

## Limits

- **Per token:** 600 requests a minute; 1,800 for the token of the [company's directory](directory.md), which sends people one by one.
- **Per organisation:** 3000 a minute across all its tokens; sessions are not counted.
- **Per address:** after 30 failed bearer authentications in a minute, every bearer request from it answers 429,
  even with a valid token.
- **Refusals:** 429 `rate_limited` with `Retry-After` and the `RateLimit-*` headers.
- **Last use:** `last_used_at` and `last_used_ip` are written at most once every 5 minutes per token. A personal
  token used on the Specs MCP endpoint also keeps the name and version its coding agent last gave
  (`last_client_info`, HND-04), for the audit of the agent's tool calls.

Measured on PostgreSQL 16 in Docker: 1,000 requests of `GET /api/v1/orgs/:orgId` by bearer token and by cookie each
had p95 within about 1 ms of each other, both about 5 ms (`test/api-tokens.integration.ts`).

## Operations

- **Metrics:**
  - `api_token_auth_failures_total{reason}`;
  - `api_token_requests_total{kind}`;
  - `api_deprecated_calls_total{route}`.
- **Suggested alerts (OPS-04):**
  - `api_token_auth_failures_total{reason="unknown"}` above 300 in 5 minutes: page. Someone is guessing tokens, or
    trying a leaked list.
  - `auth.api_token_rejected` for one token more than 10 times in an hour: ticket to the organisation's owners. A
    revoked token is still in use.
- **"My script gets 401":** look at the token's row (`expires_at`, `revoked_reason`) and at the
  `api_token_auth_failed` lines with its id.
- **Privacy:** `api_tokens.name` and `last_used_ip` are personal data. They go with the row, 30 days after the token
  ended, or with the organisation (OPS-07).
