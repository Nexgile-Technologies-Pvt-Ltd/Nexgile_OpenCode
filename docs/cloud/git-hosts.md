# GitLab and other Git hosts

Besides the [GitHub App](github-app.md), an organisation can connect repositories on GitLab (gitlab.com or a
self-managed GitLab) and on any Git server that speaks Git smart HTTP (Gitea, Forgejo, a plain
`git http-backend`), each with an access token, an [Azure DevOps organisation](#azure-devops-services) with an application of
the customer's Microsoft Entra ID, and [Bitbucket](#bitbucket), Cloud and Data Center, with an access token. A connection appears in the same lists as a GitHub installation
(`git.installations.list`, `repositories.list` with `provider`, `host`, `canPush` and `credentialState`), and its
repositories can be picked for workspaces like GitHub's.

The code is `apps/platform-api/src/modules/git/` (PLT-06): `connections.ts` (create, rotate, add and remove
repositories, sync), `gitlab.ts` (GitLab's REST API), `smart-http.ts` (Git's `info/refs`), `url-normalise.ts`,
`token-store.ts` (the encrypted tokens), `token-jobs.ts`, `connection-handlers.ts` (the routes), and
`src/http/safe-fetch.ts` (every call to a host a customer gave).

- [Creating a GitLab token](#creating-a-gitlab-token)
- [Connecting a generic Git server](#connecting-a-generic-git-server)
- [Azure DevOps Services](#azure-devops-services)
- [Bitbucket](#bitbucket)
- [A server behind a relay](#a-server-behind-a-relay)
- [Routes](#routes)
- [What is checked before anything is stored](#what-is-checked-before-anything-is-stored)
- [Private hosts and the network rules](#private-hosts-and-the-network-rules)
- [Where the token is kept](#where-the-token-is-kept)
- [Repositories, syncs and branches](#repositories-syncs-and-branches)
- [Rotating and removing](#rotating-and-removing)
- [Runners](#runners)
- [What works with which scope](#what-works-with-which-scope)
- [Webhooks](#webhooks)
- [The daily validation](#the-daily-validation)
- [Audit events, logs and metrics](#audit-events-logs-and-metrics)
- [Runbook](#runbook)
- [Running against the fakes](#running-against-the-fakes)

## Creating a GitLab token

What the customer's administrator does is in [gitlab.md](gitlab.md), which the app also shows at `/guides/connect-gitlab`. An owner or
admin connects it under **Settings → Git → Connect GitLab**. Here is what the platform asks for.

Use a **project access token** (one project) or a **group access token** (a group and its subgroups), never a
personal access token: a connection refuses a token whose user is not a bot, because a person's token reaches
everything that person can see and leaves with them.

1. In GitLab, open the project (or group), then **Settings → Access tokens → Add new token**.
2. Name it (for example `nexgile`), pick an expiry date, and choose the role **Developer** (Maintainer is not needed;
   Reporter can read but not push).
3. Tick the scopes **`read_api`**, **`read_repository`** and, so workspaces can push branches, **`write_repository`**.
   To open merge requests (a thread's, or a spec export's, RUN-19), tick **`api`** instead of `read_api`: GitLab has no
   narrower scope that opens one. Without it workspaces still clone and push, and the PR card and the export dialog say
   "This GitLab token cannot open merge requests (needs the api scope)." Drift checks on merge requests need **`api`**
   too, for their commit status and note ([docs/specs/drift-checks.md](../specs/drift-checks.md#on-gitlab-merge-requests)).
4. Create the token and copy it (GitLab shows it once).
5. In Nexgile, an owner or admin opens **Settings → Git → Connect GitLab**. It sends `POST /api/v1/orgs/:orgId/git/connections` with
   `{ "provider": "gitlab", "baseUrl": "https://gitlab.com", "token": "<token>", "label": "GitLab" }`. For a
   self-managed GitLab, `baseUrl` is the address people open in the browser, with its sub-path if GitLab is installed
   under one (`https://example.com/gitlab`).

What GitLab itself requires (GitLab documentation, "Project access tokens" and "Group access tokens"): creating a
project access token needs the Maintainer or Owner role on the project, a group access token the Owner role on the
group. On gitlab.com, project and group access tokens need the Premium or Ultimate tier (a trial allows one token);
self-managed GitLab allows them on any licence. Tokens expire after at most 365 days unless an administrator changed
the maximum (GitLab 17.6 and later).

Because a GitLab token lives up to a year (GitHub's installation tokens live an hour), prefer **one project access
token per project**, with the Developer role and only the three scopes above. A group token is convenient for many
projects, but everything in the group and its subgroups is then reachable with it.

Without `write_repository` the connection is still made: workspaces can clone but not push, the answer carries the
warning `cannot_push`, and the repositories say `canPush: false`.

## Connecting a generic Git server

Any server with Git smart HTTP and HTTP Basic authentication works: create a token (or an application password) for
a user that can read the repositories, then choose **Settings → Git → Connect another Git server**
([git-server.md](git-server.md), in the app at `/guides/connect-git-server`), which sends

```
POST /api/v1/orgs/:orgId/git/connections
{ "provider": "generic", "baseUrl": "https://git.example.com", "username": "ci-bot", "token": "<token>",
  "label": "Gitea", "cloneUrls": ["https://git.example.com/team/app.git", "https://git.example.com/team/lib.git"] }
```

Each clone URL (at most 50 a request, on the same host and port as `baseUrl`) is proven readable with
`GET <url>/info/refs?service=git-upload-pack`; the `symref=HEAD:` capability gives its default branch (none for an
empty repository). `service=git-receive-pack` answering with an advertisement means the token may push to that
repository (`canPush` is per repository for generic servers). Many servers answer 401 for a repository that the user may not see:
when others of the list answer, that one is named (`repository_unknown`), and the token counts as right; when none does, the token is
refused (`token_refused`), after three tries at most. More repositories are added with
`POST …/git/connections/:installationId/repositories` `{ cloneUrls }` and one is removed with
`DELETE …/git/connections/:installationId/repositories/:repositoryId`.

## Azure DevOps Services

An Azure DevOps organisation is connected through a service principal of the customer's Microsoft Entra tenant (RPO-3.1). What
the customer's administrator does, what the check needs and what each refusal means is in
[azure-devops.md](azure-devops.md), which the app also shows at `/guides/connect-azure-devops`. Here is what the platform does:

- **The switch.** `cloud.azure_devops`, on by default since RPO-3.3, is a kill switch
  ([kill switches](../runbooks/kill-switches.md#cloudazure_devops)). Off: connecting, a new credential, branches, exports, imports and the path search answer 403 `feature_disabled`, link checks and
  the coverage say that they are paused, the sync and the daily validation skip these connections, workspaces get no token, events end
  `ignored`, and nothing is asked of Azure DevOps. Connections stay in the list and can be removed.
- **The request.** `{ "provider": "azure_devops", "baseUrl": "https://dev.azure.com/contoso", "label": "contoso", "signIn": … }`.
  `baseUrl` may also be `https://contoso.visualstudio.com`, the name alone or a clone URL; `https://dev.azure.com/contoso` is
  stored. `signIn` is one of `{ method: "certificate", tenant, clientId, certificate, privateKey }`,
  `{ method: "client_secret", tenant, clientId, secret, expiresAt? }` and `{ method: "token", token, expiresAt? }`. A rotation
  sends `{ signIn }`, which may be of another method.
- **The checks**, in this order, before anything is stored: the certificate fits its key and has not ended; the sign-in at
  `login.microsoftonline.com`; the organisation and the identity (`_apis/connectionData`); the access level (Stakeholder has no
  repositories; Azure DevOps does not tell it to everybody, and then the next check decides); the list of repositories, which must
  not be empty; the right to push to each (`permissionevaluationbatch`, 500 a call; without it the warning `cannot_push`). A
  refusal's `details` have the `path` of the field and a `reason` of `AZURE_DEVOPS_PROBLEMS`
  (`packages/platform-client/src/schemas/git-connections.ts`).
- **What is stored.** The secret, the token, or the private key with its certificate in `git_token_credentials`, encrypted as
  [below](#where-the-token-is-kept), with `sign_in`, `tenant` and `client_id` in the clear. Access tokens of the sign-in live an
  hour and stay in the process's memory.
- **Repositories.** `external_id` is `<repository id>@<installation id>`, so a renamed repository or project stays the same row
  with new names. `full_name` is `organisation/project/repository`, names as they are; addresses have them percent-encoded. A
  repository that is turned off at Azure DevOps counts as archived. At most 2,000 a connection: the ones it has already come
  first. Azure DevOps' list has no date of the last push.
- **Limits of Azure DevOps.** `Retry-After` is honoured also when the answer has status 200, and calls are spread out when
  `X-RateLimit-Remaining` is under a tenth of the limit. A person's request waits 15 seconds in all, a job 2 minutes; past that
  it is 503 with `Retry-After`, or the job's next try.

The code is `apps/platform-api/src/modules/git/azure-devops/`: `entra.ts` (the sign-in), `api.ts` (calls and waits),
`organisation.ts` (names, checks, repositories, branches), `connection.ts` (what `connections.ts` and the jobs use), `webhooks.ts`
and `events.ts` (the service hooks), `runner-token.ts` (what a workspace gets); and
`apps/platform-api/src/specs/repo-sync/azure-host-client.ts` for the inside of a repository. The local stack has a made-up
organisation ([local stack](local-stack.md#fake-azure-devops)).

### Files, exports and drift checks

RPO-3.2. Everything in Specs that reads or writes a repository goes through one interface, `GitHostClient`, and one suite tests
it on every host (`specs/repo-sync/__tests__/host-contract.test.ts`). For Azure DevOps:

- **Files.** The branch's head (`GET refs`), the list of files with their sizes in one call (`GET trees/<id>?recursive=true`),
  and a file by the id of its blob, so a file that is too large is never asked for. A list over 24 MB (about 60,000 files) is
  read folder by folder and kept in `repository_trees`, as GitHub's cut lists are.
- **Comparisons** (`GET diffs/commits`, from the common commit, in pages, at most 3,000 files). Azure DevOps gives no diffs: where
  one is needed it is made here from the two files, each up to 256 KB. A moved file that was changed too is looked for among the 20
  files whose names are most alike.
- **An export** is one `POST pushes` with every file and the commit that the branch has to be at (`oldObjectId`): when somebody
  pushed meanwhile, nothing is written and the export takes a new branch. Then one pull request, whose description has at most
  4,000 characters, the most that Azure DevOps takes: a longer one ends with a line that says so. Its merge is read by the daily
  job `specs.repo_sync.follow`.
- **Drift checks** ([their page](../specs/drift-checks.md#on-azure-devops-pull-requests)) set the pull request status `nexgile/Nexgile drift check` on
  the iteration that was checked, and one comment that is updated in place. The comment is in a thread that is closed from the
  start, so that a policy which wants every comment resolved does not hold the pull request. The states are `pending`, `succeeded`,
  `failed`, `error`, and `notApplicable` for a check that compared nothing, which a branch policy lets pass.
- **Refusals**: `azure_devops_access_unavailable` (409, with `cause`: the sign-in was refused, the application is no longer in the
  organisation, or a permission is missing, with its name in Azure DevOps), `azure_devops_refused` (409, for example a branch
  policy), `azure_devops_unavailable` and `azure_devops_rate_limited` (503; jobs try again at the time that Azure DevOps named).
- **Metrics:** `specs_link_check_azure_devops_calls_total{result}`, and the label `provider="azure_devops"` of the exports' metrics.

## Bitbucket

Bitbucket Cloud is connected with an access token of a workspace, a project or a repository, and a Bitbucket Data Center server
with one of a project, a repository or a person (RPO-4). Both are the provider `bitbucket`: which of them it is, the host of the
address says (`bitbucket.org`, or any other). What the customer's administrator does is in [bitbucket.md](bitbucket.md) and
[bitbucket-server.md](bitbucket-server.md), which the app also shows at `/guides/connect-bitbucket` and
`/guides/connect-bitbucket-server`. Here is what the platform does; what is said of Cloud's API is different on a server as
[the next part](#bitbucket-data-center) says:

- **The switch.** `cloud.bitbucket` is a [kill switch](../runbooks/kill-switches.md#cloudbitbucket), on by default. Off:
  connecting, a new token, branches, exports, imports and the path search answer 403 `feature_disabled`, link checks, drift checks
  and the coverage say that they are paused, the sync, the daily validation and the look for pushes skip these connections, events
  end `ignored`, workspaces get no token, and nothing is asked of Bitbucket. Connections stay in the list and can be removed.
- **The request.** `{ "provider": "bitbucket", "baseUrl": "https://bitbucket.org/contoso", "label": "contoso", "token": …,
  "expiresAt"? }`. `baseUrl` is the address of what is connected, as the browser shows it or as it is cloned from: a workspace, a
  project (`/contoso/workspace/projects/SHOP`) or a repository. `https://bitbucket.org/<workspace>` is stored; `account_type` says
  which of the three it is and `account_login` names it (`contoso`, `contoso/SHOP`, `contoso/web`). Bitbucket does not say when a
  token ends, so a person gives the day. A rotation sends `{ token, expiresAt? }`.
- **The check** is one read: the list of the repositories of the place (`GET /2.0/repositories/<workspace>`), or the one
  repository. The scopes come with its answer (`x-oauth-scopes`); without `repository:write` there is the warning `cannot_push`. A
  refusal's `details` have the `path` of the field and a `reason` of `BITBUCKET_PROBLEMS`
  (`packages/platform-client/src/schemas/git-connections.ts`).
- **Repositories.** `external_id` is `<repository id>@<installation id>`, so a renamed repository stays the same row with new
  names; a connection of one repository asks for it by this id. At most 2,000 a connection, those that were changed last first.
  When there are more, a sync takes none away, because one that is not in the list may still be there.
- **Limits of Bitbucket.** A token has 1,000 calls of the API an hour. Bitbucket says with `X-RateLimit-NearLimit` when less than a
  fifth is left: the calls are then spread out over the hour. A 429 stops all calls with this token for as long as `Retry-After`
  says, or 2 minutes without it. A person's request waits 15 seconds in all, a job 2 minutes; past that it is 503 with
  `Retry-After`, or the job's next try.
- **Files** are read over Git itself (`git-fetch.ts`, protocol version 2), which Bitbucket counts apart from the API: the branches,
  the tree of a commit in one request without the files (`filter blob:none`), and the files that are needed by the ids of their
  blobs. A list over 24 MB is read folder by folder and kept in `repository_trees`.
- **An export** is one `POST src` with every file and the commit that the branch has to be at (`parents`): when somebody pushed
  meanwhile, nothing is written and the export takes a new branch. Then one pull request. Its merge is read by the daily job
  `specs.repo_sync.follow`, and at once with the webhook.
- **Drift checks** ([their page](../specs/drift-checks.md#on-bitbucket-pull-requests)) set a build status with a key of their own on the
  pull request's newest commit, so a later check of the same commit writes over it, and one comment that is updated in place. The comment is
  found again by a link reference at its beginning, which Bitbucket does not show; it would show an HTML comment as text. The states are
  `INPROGRESS`, `SUCCESSFUL`, `FAILED`, and `STOPPED` for a check that compared nothing.
- **Refusals**: `bitbucket_access_unavailable` (409, with `cause`), `bitbucket_scope_missing` (409, with the `scope`),
  `bitbucket_refused` (409, for example a branch restriction), `bitbucket_unavailable` and `bitbucket_rate_limited` (503; jobs try
  again when Bitbucket takes calls again).
- **Metrics:** `specs_link_check_bitbucket_calls_total{result}`, and the label `provider="bitbucket"` of the exports' metrics.

The code is `apps/platform-api/src/modules/git/bitbucket/`: `place.ts` (addresses), `api.ts` (calls and waits), `cloud.ts` and
`server.ts` (the check, repositories), `connection.ts` (what `connections.ts` and the jobs use), `webhooks.ts` and `events.ts` (the webhook); and in
`apps/platform-api/src/specs/repo-sync/` `bitbucket-host-client.ts` with `bitbucket-cloud-client.ts` and
`bitbucket-server-client.ts` for the inside of a repository. The local stack has a made-up workspace and a made-up server
([local stack](local-stack.md#fake-bitbucket)).

### Bitbucket Data Center

A server from 8.19 on, whose REST API is at `<address>/rest/api/latest` and Git at `<address>/scm`. It is reached as every other host of
a customer ([private hosts](#private-hosts-and-the-network-rules)), also below a path of its host.

- **The request** has the address of the server, of a project (`/projects/SHOP`, `/users/ada`) or of a repository
  (`/projects/SHOP/repos/web`, or its clone address). `base_url` is the server's address with its path; `account_type` is `server`,
  `project` or `repository`. Without a repository to list, on an older server, or where no Bitbucket answers, the connection is refused with
  the `reason` `no_repository`, `version_old` or `not_bitbucket`.
- **The user name of Git.** A server takes a person's token only with the name of that person, and the token of a project or a
  repository with `x-token-auth`. The answers name the account (`X-AUSERNAME`): the check asks whether it is a person's and keeps
  the name with the token, and the daily check changes it when the person got another one. The platform itself signs in with the
  token alone.
- **Default branches** are one call for each repository: 30 are asked for while a person waits, 400 by the job, unknown ones first and
  the known ones in turns of six hours.
- **Rate limiting** is the server's setting, by account: a 429 has the seconds to wait. The waits are kept as Cloud's are.
- **An export** makes its commit itself and pushes it with Git (`git-push.ts`), because the REST API takes one file a commit. The push
  names the commit that the branch has to be at. The author is the person of the token, with the address that the server
  has of them, for a server can be set to take only the commits of who pushes them; else `Nexgile <specs@nexgile.invalid>`.
- **What a server does not tell**: the permissions of a token. Whether it may push is asked with the list of the repositories that it may
  write to; what is missing for a call shows as `bitbucket_scope_missing` with **Repository read** or **Repository write**.
- **Drift checks**: a check that compared nothing has the state `CANCELLED`, the server's word for `STOPPED`.
- **Merging** with a token is refused by the server, so a person merges in Bitbucket.

## A server behind a relay

A GitLab, a Bitbucket Data Center or a plain Git server that only the customer's network reaches (RPO-9,
[ADR 0032](../adr/0032-git-through-the-relay.md)). The customer's IT adds it to the file of the relay that runs there
([connect-git-relay](git-relay.md), the guide for them), and an Owner or Admin connects it here with

```
POST /api/v1/orgs/:orgId/git/connections
{ "provider": "relay", "connectionId": "<the relay's knowledge connection>", "source": "<the relay's word for the server>", "label": "GitLab" }
```

`GET /api/v1/orgs/:orgId/git/relays` lists the relays with the servers that their files name.

- **It is a connection of its kind** (`gitlab`, `bitbucket` or `generic`) with `relay_connection_id` and `relay_source` in
  `git_token_credentials` and no credential. `base_url` is the server's own address, so links to files and to merge requests
  are those that people know. Whoever calls the server here does it with the fetch of `viaRelay` (`relay-connection.ts`), which makes
  an order for the relay of each request.
- **Which repositories there are** comes from the relay's file, and so does `canPush` of each. The list is read again when the relay
  says that its file changed, and every six hours.
- **A workspace** gets `<platform>/api/v1/git-relay/<connection>` as `baseUrl` and a token of its own for it, and an `insteadOf` in Git's
  configuration leads from the server's address there. The runner may reach the platform's host for it, never the server.
- **What goes through** is the list in `src/relay/git-requests.ts`: Git over HTTPS, and the REST calls that workspaces and Specs make. No
  SSH, no Git LFS.
- **Webhooks** come from the relay (`POST /api/v1/relay/events`), when the relay's file says where it listens for them. Without
  them the 15 minute look finds pushes, as for every connection.
- **When the relay is away** the connection stays `valid`, for its credential is no matter of ours. Every page with its repositories
  says since when, and Git prints it.

## Routes

All for owners and admins (`git.installation.manage`), signed in with a session and the CSRF token; editors and
viewers get 403 `forbidden` (and an `authz.denied` audit row), another organisation's ids answer 404. Schemas:
`packages/platform-client/src/schemas/git-connections.ts`.

| Route | Method and path | Answer |
| --- | --- | --- |
| `git.connections.create` | `POST /api/v1/orgs/:orgId/git/connections` | 201 `{ installation, repositories, warnings }`; `Idempotency-Key` supported |
| `git.connections.rotate` | `PUT /api/v1/orgs/:orgId/git/connections/:installationId/token` `{ token, username? }`, for Azure DevOps `{ signIn }`, for Bitbucket `{ token, expiresAt? }` | 200 `{ installation, repositories, warnings }` |
| `git.connections.repositories.add` | `POST /api/v1/orgs/:orgId/git/connections/:installationId/repositories` `{ cloneUrls }` | 201 with the added repositories; generic only (409 `not_generic` for the others) |
| `git.connections.repositories.remove` | `DELETE /api/v1/orgs/:orgId/git/connections/:installationId/repositories/:repositoryId` | 204; generic only |
| `git.connections.webhook` | `POST /api/v1/orgs/:orgId/git/connections/:installationId/webhook` `{ signingToken? }` | 200 `{ url, secretToken?, username? }`; GitLab, Azure DevOps and Bitbucket (409 `not_gitlab` for the others); `username` for Azure DevOps only; a `signingToken` for GitLab only (400 for the others); `Idempotency-Key` refused ([Webhooks](#webhooks)) |
| `webhooks.gitlab` | `POST /api/v1/webhooks/gitlab/:installationId` | GitLab's deliveries: 202, 200 for a repeat, 401, 400, 413 |
| `webhooks.azure_devops` | `POST /api/v1/webhooks/azure-devops/:installationId` | Azure DevOps' events ([service hooks](#service-hooks-of-azure-devops)): 202, 200 for a repeat, 401, 400, 413 |
| `webhooks.bitbucket` | `POST /api/v1/webhooks/bitbucket/:installationId` | Bitbucket's events ([webhooks](#webhooks-of-bitbucket)): 202, 200 for a repeat, 401, 400, 413 |

Removing a connection is PLT-05's `DELETE /api/v1/orgs/:orgId/git/installations/:id` with `{ "confirm": "<namespace
or host>" }`; it also deletes the stored token and answers, as `uninstallUrl`, the page where the token is revoked
on GitLab or Bitbucket, or where the application is taken out of the organisation on Azure DevOps (Nexgile cannot do either). Listing is PLT-05's `repo.list` routes, so viewers see the repositories.

`warnings` may hold `project_limit_reached` (a group with more than 2000 projects: the 2000 with the newest
activity are listed), `cannot_push` and `clone_url_skipped` (a GitLab project whose clone URL is not `https` on the
connection's host, which is not trusted).

Rate limits, counted per organisation once the caller is authorized, refused attempts included, so the routes cannot
be used to try tokens or probe hosts: 10 creates and 10 rotations an hour, 30 additions of clone URLs an hour; every
route also has the person's 30 a minute ([limits.md](limits.md)).

## What is checked before anything is stored

Everything that calls the host runs before the transaction that stores the result; a refusal stores nothing and
answers 400 `validation_failed` with `details: [{ path, message, reason }]`, `path` being `baseUrl`, `token`, `username`,
`label` or `cloneUrls`, and `reason` one of `GIT_HOST_PROBLEMS`
(`packages/platform-client/src/schemas/git-connections.ts`), which the dialogs put into words. A refused clone URL has itself as `url`. The token is never in an answer, message or log line.

- `baseUrl`: at most 2048 characters, `https:` only, no user name or password, query or fragment; the host is
  lower-cased (at most 253 characters with its port) and a trailing slash dropped. `token`: 8 to 512 printable
  characters. `username` (generic only; GitLab uses `nexgile`): 1 to 100 characters, no spaces or colons. `label`:
  1 to 80 characters.
- GitLab: `GET <baseUrl>/api/v4/personal_access_tokens/self` must say `active` and not `revoked`, with `read_api` (or
  `api`) and `read_repository` among its `scopes` (`missing scope read_api` otherwise; GitLab's 403
  `insufficient_scope` means the same); `expires_at` becomes `tokenExpiresAt` (the end of that day, UTC). Then
  `GET /api/v4/user` must be a bot, `GET /api/v4/groups` finds a group token's group (the shortest path among the
  groups it reaches), otherwise `GET /api/v4/projects?membership=true` the project token's project. If a GitLab answers
  404 to the self endpoint for project or group tokens, the connection falls back to the user and project calls and
  proves `read_repository` and `write_repository` with Git smart HTTP; the `git.connection.created` audit row records
  which path worked (`validation_path` `self` or `fallback`).
- Generic: every clone URL as above; the first one refused names its URL.
- What another connection of the organisation has is refused as `already_connected`: the project or group of a GitLab token on
  `token`, a clone URL of a generic server on `cloneUrls`. Its new token goes to `git.connections.rotate`. The dialogs for Azure
  DevOps and Bitbucket say it while the address is typed, and take the connection.
- A host that does not answer within 10 s: `host did not answer within 10 s` on `baseUrl`. A host answering 5xx:
  `host answered with a server error`; 429: `host asks to slow down`. A redirect is never followed: `host answered with a redirect; give the final URL`.

## Private hosts and the network rules

Every call to a host a customer gave goes through `safeFetch` (`apps/platform-api/src/http/safe-fetch.ts`): `https:`
only, no user info in the URL, the host resolved (`name-addresses.ts` beside it) and refused when
**any** address is unspecified, loopback, private (RFC 1918), carrier-grade NAT (100.64.0.0/10), link-local (including
169.254.169.254), reserved, multicast, IPv6 unique local or link-local, or an IPv4-mapped or embedded form of these;
`redirect: 'manual'` with every 3xx refused; a 10 s timeout; answers read up to 5 MiB. A refusal answers 400 on
`baseUrl` (`host resolves to an address that may not be called (private)`, with the range's name) and logs `git_ssrf_refused` with the host
and organisation (never the token).

`PLATFORM_ALLOW_PRIVATE_GIT_HOSTS` (a comma list of CIDRs, empty by default) lets addresses in those ranges through,
for single-tenant deployments whose GitLab is on the internal network: `PLATFORM_ALLOW_PRIVATE_GIT_HOSTS=10.0.0.0/8`
allows a GitLab at 10.0.0.5. Do not set it on a multi-tenant deployment: every organisation could then make
platform-api call those ranges. It is for platform-api only: runners reach Git hosts through RUN-09's egress gateway,
which refuses private addresses, so a GitLab on a private address is not offered for cloud workspaces.

The connection goes to the addresses that were checked, and the certificate has to be that of the name, so a name that
resolves to a public address for the check and to a private one a moment later (DNS rebinding) leads nowhere. Behind a
proxy (`HTTPS_PROXY`) the call goes by its name, because the proxy looks it up. In production the egress policy of
platform-api's network (OPS-02) blocks the private ranges as well.

A name server that never answers holds up its own call only, for as long as that call may take (10 s): names are asked
for without the threads that all calls of the process share. Of several addresses, one that takes no connection is
passed over.

## Where the token is kept

`git_token_credentials` (one row per connection, row-level security by organisation): the token encrypted with the
organisation's data key (PLT-09, label `git-token`, the installation id as the row id, so a ciphertext copied to
another row does not decrypt), the scopes, `can_push`, `token_expires_at`, `state` (`valid`, `invalid`, `expired`),
`validated_at`, `last_error` and `rotated_at`. It is decrypted only to validate it, to list repositories and branches,
and (PLT-15) to hand it to a runner. Log lines redact `glpat-` and `gldt-` tokens like GitHub's.

**A token that is replaced while agents work.** A runner keeps the tokens of its repositories for up to 15 minutes. Its next heartbeat
says that one was replaced (`gitTokensVersion`, [runner-control-channel.md](runner-control-channel.md)), so after half a minute at most each Git command and each call to the server has the new one, without a
restart. When the server refuses the old token before that, this one command fails, and the same command works when it is given again.
Pushes in the name of a person go through the platform, which reads that person's sign-in for each push.

A connection is a `git_installations` row with `provider` `gitlab` or `generic`, `external_id` set to the row's own
id (so two organisations can connect the same GitLab project without either learning of the other),
`account_login` the GitLab namespace or the host, and `account_type` `project`, `group` or `server`. Its repositories
are PLT-05's `repositories` rows with `provider` `gitlab` (`external_id` `<project id>@<installation id>`) or
`generic` (`external_id` the SHA-256 of the installation id and clone URL); `repositories.can_push` holds a generic
server's answer per repository.

## Repositories, syncs and branches

- GitLab project token: its project. Group token: `GET /api/v4/groups/:id/projects?include_subgroups=true&archived=false`
  newest activity first, 100 a page, up to 2000 projects (a group of 2,100 projects at 100 ms a page lists in about
  3 s against the fake). When the list ends at that limit, projects that a Specs project or a workspace has are kept
  although they are not in it: they may only be quiet.
- Sync: `POST /api/v1/orgs/:orgId/repositories/sync` (PLT-05's route, at most once per 5 minutes per connection) queues
  `git.tokens.sync` for a connection; `git.tokens.sync_all` queues one for every attached connection every 6 hours.
  GitLab projects no longer listed, and generic repositories, are updated; the ones gone are marked removed and
  PLT-05's "repositories removed" hook takes them out of workspaces. A host that is down leaves the list as it is.
- Branches: PLT-05's `repositories.branches.list`, from GitLab's branches API or the generic server's `info/refs`,
  cached 60 s. A token the host refuses answers 409 `credential_invalid`; a host that does not answer 503
  `unavailable` with `Retry-After: 30`.
- Reading: how much of a connected repository the agent reads, what **Partly read** means and what to do when the host refuses
  access: [How much of a repository the agent reads](connect-a-repository.md#how-much-of-a-repository-the-agent-reads).

## Rotating and removing

`PUT …/git/connections/:installationId/token` validates the new token exactly as on create, then replaces the old
one in one transaction and sets `rotated_at`. A new token that fails validation answers 400 and the old one stays in
use; a GitLab token of another project or group than the connection's is refused (`the new token reaches another
project than this connection's`). A generic connection keeps its user name unless `username` is given. Where a new
token reads less than the old one, the repositories it cannot read leave the list, and the answer says how many in
`repositoriesRemoved`.

Detaching (`git.installations.detach`) deletes the credential with the connection, and so does deleting the
organisation. Revoke the token on the host as well: Nexgile no longer has it, but the host still accepts it until it
expires.

**Connected again.** A repository of a new connection that a removed connection of the organisation had is the same row (the
host's id at the same `base_url`, or the clone URL on another Git server): `bringBack` in `modules/git/connections.ts` gives it
the new connection's `external_id`, so projects of Specs and workspaces go on with it. Of several removed rows the one in use
counts. A repository that a connection lost while the connection stayed keeps its row there. What a webhook of the removed
connection reported (`push_reported_at`) is forgotten: until the new connection has a webhook of its own, the look every 15
minutes finds the pushes.

## Runners

A runner asks PLT-15's `POST /internal/v1/runner/git-credentials` for its workspace's credentials
([runner-control-channel.md](runner-control-channel.md#git-credentials)). Besides GitHub's installation tokens it
gets one entry per GitLab or generic connection of the workspace's repositories:

```json
{ "provider": "gitlab", "host": "gitlab.com", "username": "nexgile", "token": "<token>", "expiresAt": "2027-11-30T23:59:59.999Z",
  "repositories": ["acme/app"], "baseUrl": "https://gitlab.com", "scopes": ["api", "read_repository", "write_repository"] }
```

- Only the repositories of that workspace and connection; only while the token's state is `valid` and its expiry has
  not passed. Otherwise (since RUN-19) the connection is listed in the answer's `unavailable` instead,
  `{ "provider", "host", "repositories", "reason": "credential_invalid", "message" }`, with "The access token of the Git
  connection to <host> is not valid: an owner or admin must replace it." The runner shows that message on those
  repositories; GitHub's entry and the other connections are unaffected. (Before RUN-19 the whole answer was 409
  `conflict`.)
- `baseUrl` is the connection's URL with its sub-path (a GitLab installed under `/gitlab`), as the runner reaches it;
  `scopes` are the token's scopes as the last validation recorded them, sorted.
- `host` is the connection's host (`host:port` for a port other than 443); the credential helper (RUN-03) must answer
  only for that exact host. Git over HTTPS takes `username` and the token as the password.
- Each delivery is audited `git.token.issued` (provider, host, the runner instance; never the token) and counted in
  `git_credentials_issued_total{provider}`.
- The runner's egress allow-list gets the hosts of the workspace's GitLab and generic connections when it starts
  (PLT-07's `registerWorkspaceEgressHosts`), so a connection added later reaches a running workspace at its next
  start. A workspace with uploaded code also gets the platform's own host, where that code is fetched ([code-upload.md](code-upload.md)).

- An Azure DevOps connection's entry (RPO-3.3) has `provider: "azure_devops"`, `host: "dev.azure.com"`,
  `baseUrl: "https://dev.azure.com/<organisation>"` and `authScheme`: `bearer` with the access token that Microsoft Entra ID gives a
  service principal, which ends within about an hour, so the client secret or the certificate never leaves platform-api; `basic`
  with a personal access token. Git takes either as the password of Basic authentication, and REST calls send it as `authScheme`
  says. When Microsoft refuses the sign-in or does not answer, or the switch is off, the connection is in `unavailable` with why.
- A Bitbucket connection's entry (RPO-4) has `provider: "bitbucket"`, `host: "bitbucket.org"`,
  `baseUrl: "https://bitbucket.org/<workspace>"`, `username: "x-token-auth"` and `authScheme: "bearer"`. The token is the connection's own:
  Bitbucket gives none that is narrower or ends sooner. The runner may also reach `api.bitbucket.org`, the host of the REST API.
  For a Data Center server, `host` and `baseUrl` are the server's, the only host the runner may reach for it, and `username` is the
  person's whose token it is, or `x-token-auth`.
- `register` and `GET workspace` list those repositories with `provider: 'gitlab'`, `'generic'`, `'azure_devops'` or `'bitbucket'`. Their `mountPath` is
  `/data/workspace/<project path>` (`group/subgroup/project`), or `/data/workspace/<host>/<project path>` when that path
  is a GitHub repository's or one inside it.

What the runner does with them (RUN-19, [apps/cloud-runner/README.md](../../apps/cloud-runner/README.md#gitlab-and-other-git-hosts-run-19)):

- It clones each connected project at start (a project in a subgroup included) and fetches it at each sync. Git gets
  the token only from the credential helper, for that connection's host, sub-path and projects; no file, remote URL,
  log line or agent environment holds it. An agent's `git push` works within the token's scopes (`write_repository`).
- Each checkout commits as the token's bot (GitLab's `GET /user`).
- A connection listed in `unavailable` shows PLT-06's message on its repositories; a token GitLab refuses makes the
  runner ask again, so a token an owner replaced works without a restart.
- When the runner's network gateway refuses the host, the checkout status names it and RUN-09's reason (`not_allowed`).
- Merge requests (RUN-19's second step): a thread in a GitLab project pushes its branch and the runner opens its merge
  request as the bot when the turn ends (or on the card's **Create PR**). The card follows the pipeline, approvals and
  mergeability, the thread is told of a failed pipeline and new notes, **Merge it** and **Merge when ready** merge from
  the runner at the head it read, and the chat chip shows the branch's merge request. A watcher read is 3 API calls.
  Generic Git servers have no merge requests ("Merge requests are not available for this Git host.").
- **More work after a merge.** A request that was merged or closed takes no more commits, on any host. After each turn of a thread whose
  request has ended, the runner compares its branch with the request's last commit (`later-work.ts`). Commits that came after a merge go into a second
  request: the app opens it where it opens the others, and on GitHub the agent is told to. After a close nobody opens one by itself, and the
  card offers **Create PR**. A thread is told once that its request ended, with its next message, or at once while it works
  (`packages/shared/src/threads/ended-requests.ts`). One that works at the merge is resolved after its turn, when nothing is left. The same news a
  second time changes nothing.
- **Others push to a thread's branch, or write its history anew.** Before each turn of a thread whose branch is on its remote, the app fetches that branch
  (`others-commits.ts`, called by `takeOthers` in `runner.ts`). New commits come into its worktree with a fast-forward. A new history (a rebase by hand, or the
  host's "Rebase" button) is taken over with `git reset --keep`, and the state before stays at `refs/nexgile/rewritten/<thread>`. Where commits or changed
  files of the thread are in the way, nothing moves. The thread hears each of these with its next message (`packages/shared/src/threads/branch-changes.ts`), and
  its rules say what to do when a push is refused in the middle of a turn. A host that does not answer holds no turn for longer than 15 seconds. The
  parts of a stack have their own way.
- **A branch with a queue.** A branch of GitHub can have a merge queue, and a project of GitLab merge trains: nobody merges into the branch then. There
  **Merge it** and **Merge when ready** put the request into the queue at the commit that they read, and the card says that it waits there, with its place
  where the host counts. Nobody goes past the queue from here, also not a person who may at the host. When the host takes it out again, the chat says so and why. Under
  **Merge when ready** the thread then brings its branch up to date and repairs what failed, at most three times a day, and its new commit goes into the queue
  again; what a person took out stays out. `packages/shared/src/threads/pr-holds.ts` says what each host tells of it.
- **A rule that no check says.** A request can be green and approved, and the host still holds it: conversations that have to be resolved, a check that is required and
  never began, commits that have to be signed, a ticket that the title has to name, a locked file. The card names the rule, and **Merge when ready** says once in the
  chat what it waits for. At GitHub the rules of sets and the rules of the branch are read (`GET /repos/{owner}/{repo}/rules/branches/{branch}` and
  `refUpdateRule`), and the way to merge keeps to the ones that they let through. What the connection may not read is left out: then GitHub's own refusal is shown.
- **The host has no time, or is not there.** When it answers **Merge when ready** with "too many requests" or an error of its own, or does not
  answer at all, the next reads try again, up to six hours for one commit (`isPassingFailure`, on every host). Only then does the chat say that it was not merged. An answer that
  says no is said at once.
- A repository of Azure DevOps works the same (RPO-3.3): clone, fetch and push with that connection's token, a pull request from the
  thread, its checks, branch policies and reviews on the card, and **Merge it**, which completes the pull request and never
  overrides a policy ([the runner's README](../../apps/cloud-runner/README.md#azure-devops-rpo-33)). So does one of Bitbucket (RPO-4),
  with its builds and merge checks ([the runner's README](../../apps/cloud-runner/README.md#bitbucket-rpo-4)).
- Specs' export opens a merge request too ([below](#spec-export-as-a-merge-request)).
- Ask the agent and the automations read a GitLab project in those checkouts as they read a GitHub repository, also one
  in subgroups (RPO-2). A runner image from before 23 December 2026 refused such a project's turns
  (`runner_error:HANDLER_ERROR`): it needs the current image.

## Spec export as a merge request

SPC-13's **Export to repository** works with a GitLab connection's projects (RUN-19's third step), through the same
route and job as GitHub's (`POST /api/v1/orgs/:orgId/spec-projects/:projectId/exports`); it does not need the GitHub
App. **Import** reads a GitLab repository too, since RPO-2.2 ([below](#import-from-a-gitlab-repository)). A generic Git
server has neither: 409 `provider_not_supported`.

- **Before anything is written** the token's scopes are checked: those the last validation recorded, else GitLab's
  `GET /personal_access_tokens/self`. Without `api` the export is refused, 409 `conflict` with
  `reason: api_scope_missing`, and the dialog says "This GitLab token cannot open merge requests (needs the api
  scope)." Where that endpoint is not available, GitLab's own 403 to the commit says the same, and nothing is written
  either. A token PLT-06 marked invalid or expired is refused without a call to GitLab.
- **One commit, one merge request.** The files go onto a new branch `nexgile/specs/<key>-<yyyymmdd-hhmm>` in one commit
  (`POST /projects/:id/repository/commits` with `start_sha`, the base branch's head) and one merge request opens to
  the base branch with SPC-13's description. Only the spec and steering folders are read from the repository
  (`GET …/repository/tree`, paged, at most 10,000 entries) to find files someone changed since the last sync.
- **Again while it is open:** a second export adds a commit to the merge request's branch and updates its
  description. GitLab cannot move a branch, so the commit names the branch and its expected parent; when someone
  pushed to the branch meanwhile, the export opens a new branch and merge request instead (and a push between the
  read and the commit is `repository_changed`).
- **Refusals** are SPC-13's (`repository_changed`, `secret_in_export`, `path_not_allowed`, which now includes roots under
  `.gitlab/`, where GitLab reads CI includes, templates and CODEOWNERS) and GitLab's: `gitlab_refused` (409, with
  GitLab's status and the call, for example a protected branch or a push rule), `gitlab_unavailable` and
  `gitlab_rate_limited` (503; the job retries them), and `gitlab_access_unavailable` (409, with `cause`: the token was
  refused, or PLT-06 marked it invalid or expired).
- **The follow-up.** With the connection's webhook (**Merge request events**), a merged merge request sets each exported
  file's sync state to the merge commit (else the squash commit, else, for a fast-forward, the merge request's last
  commit) and the export becomes `merged`; one closed unmerged becomes `closed`. A merge request of another branch
  changes nothing, and the same delivery twice changes nothing more. Without a webhook, the daily job
  `specs.repo_sync.follow` reads the merge request of each open GitLab export (at most 500 a run, organisations with
  `specs.repo_sync` on) and does the same.
- **Metrics:** `specs_repo_exports_total{result,provider}` and `specs_repo_export_duration_seconds{provider}`.

A deploy between GitLab's commit and the job recording it can leave a `nexgile/specs/…` branch that no export names
(or, on a reused branch, a commit its export does not know): the job runs again from its last recorded step, makes
its commit on the next free branch name and opens a merge request from it. A `nexgile/specs/…` branch without a merge
request can be deleted.

### Import from a GitLab repository

SPC-13's import ([repository sync](../specs/repository.md)) works as from GitHub, with the connection's token
(`read_api` or `api`). GitLab's list of files does not say how large a file is, so the preview lists only the folders
specs, product and steering documents, skills and features are in, and reads each file up to its limit: a file over 512 KB is
refused as `too_large` once that much of it has come. The refusals of a connection are the export's:
`gitlab_access_unavailable`, `gitlab_rate_limited`, `gitlab_unavailable`.

## What works with which scope

**Settings → Git** lists under a GitLab connection what works with its token and what each other thing needs
(`gitlabFunctions` in `apps/web/src/settings/pages/git-model.ts`):

| Function | The token needs one of | Webhook |
|---|---|---|
| Workspaces clone and pull | `read_repository` | |
| Workspaces push branches | `write_repository` (`api` alone does not make the connection say that it can push) | |
| Specs check code links, count the coverage, search for files (RPO-2.1) | `read_api`, `api` | |
| A push refreshes the code index, checks code links again and starts automations (RPO-2.2) | `read_api`, `api` | faster with it: [pushes](#pushes) |
| Work items follow the merge requests that name them ([pull requests](../specs/pull-requests.md)) | `read_api`, `api` | at once with it, within an hour without |
| Specs are exported as merge requests | `api` | |
| Drift checks on merge requests | `api` | needed |

GitHub cuts the list of a repository's files at 100,000 entries or 7 MB. Such a list is read folder by folder and kept in
`repository_trees` (RPO-6, [design documents](../specs/design-documents.md#checking-code-links)); the kill switch is
`specs.code_areas`.

With the code links the file `CODEOWNERS` is read, if there is one: at most three blobs, and only when its version changed
([code owners](../specs/code-owners.md)).

The code of a GitLab repository is read through the REST API, as GitHub's is
([design documents](../specs/design-documents.md#checking-code-links)): the branch's head, its list of files
(`GET /projects/:id/repository/tree`, 100 entries a call, kept for each commit in `repository_trees`), comparisons
(`GET …/repository/compare`, `GET …/repository/merge_base`), and single files. A call GitLab refuses with 403
`insufficient_scope` names the missing scope, a 429 waits for `Retry-After`, and a comparison that says
`compare_timeout`, or that lists exactly as many files as GitLab's limit, counts as cut short and never as complete. The
kill switch is `specs.gitlab_code`.

On GitLab.com a token's bot has the limits of a user of the group's plan: 100 API calls a minute and 5,000 an hour on
Free, more on the paid plans ([GitLab.com rate limits](https://docs.gitlab.com/user/gitlab_com/rate_limits/), read on
2026-12-22); a self-managed GitLab may have its own. The first list of a repository with 50,000 files takes 500 calls, one
after another, so it takes 5 to 10 minutes there.

## Webhooks

GitLab can tell Nexgile about pushes and merge requests at once ([without it](#pushes)). Project webhooks work on
every tier; group webhooks need Premium or Ultimate. GitLab must be able to reach platform-api's public URL
(gitlab.com cannot reach `localhost`).

1. An owner or admin sets it up with **Settings → Git → Webhook** at the connection:
   `POST /api/v1/orgs/:orgId/git/connections/:installationId/webhook`.
   - Preferred (GitLab 19.0 and later): copy the **signing token** that GitLab makes in the form of the webhook
     (`whsec_…`) and send `{ "signingToken": "whsec_…" }`. Nexgile stores the key encrypted with the organisation's
     data key and answers `{ "url" }`.
   - Older GitLab: send `{}`. Nexgile makes a secret token and answers `{ "url", "secretToken" }`, the only time it is
     shown; paste it into GitLab's **Secret token** field. Only its SHA-256 is stored.
   - Calling it again replaces the stored key or secret: the previous one stops working at once. 10 setups an hour per
     organisation; an `Idempotency-Key` is refused (the answer holds a secret).
2. In GitLab (**Settings → Webhooks** of the project), the URL is the answered `url`
   (`<PLATFORM_PUBLIC_URL>/api/v1/webhooks/gitlab/<installationId>`); tick **Push events** (all branches), **Tag push
   events**, **Merge request events** and, for the [automatic review](automatic-review.md) and [commands in comments](pull-request-commands.md), **Comments**; keep SSL verification on.

Each delivery is checked before anything is stored: with a signing token, `webhook-signature` (`v1,<base64>` entries
of HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{body}`; one matching entry is enough) and a
`webhook-timestamp` within 5 minutes; with a secret token, `X-Gitlab-Token`; both in constant time. A wrong or missing
proof, a stale timestamp, or a connection that does not exist answers 401 the same way, logs `gitlab_webhook_rejected`
and writes `git.webhook.rejected` (at most once per connection a minute). Then `webhook-id` (or `Idempotency-Key`)
deduplicates in PLT-05's `webhook_deliveries` (provider `gitlab`; the same delivery again answers 200 and changes
nothing), the body is stored with its `gitlab.webhook` job and the answer is 202. Bodies over 1 MiB answer 413 and
are not stored. Past 20 deliveries a second per connection (counted once the proof is good) a delivery is answered 202
and dropped, logged `gitlab_webhook_dropped`, because GitLab disables a webhook that keeps failing (OPS-13).

The job publishes `Push Hook`, `Tag Push Hook` and `Merge Request Hook` events of the connection's projects on the Git event
bus with `provider: 'gitlab'` (the code index, the link rechecks, automations, SPC-13's export follow-up, the drift checks, the
automatic review and RUN-19's workspace wakes subscribe), and a `Note Hook` about a merge request only as the numbers of the comment and of the
merge request (`modules/git/gitlab-note.ts`), when its text asks for something (its first line begins with `/nexgile`); other events, and projects that are not the connection's, end `ignored`. The body
is dropped when the job ends.

### Service hooks of Azure DevOps

RPO-3.3. **Settings → Git → Service hooks** at the connection makes a password (the same route, with `{}`), which is shown once with the
address `<PLATFORM_PUBLIC_URL>/api/v1/webhooks/azure-devops/<installationId>` and the user name `nexgile`. An administrator of each
Azure DevOps project makes three subscriptions of **Web Hooks** with them, for `git.push`, `git.pullrequest.created` and
`git.pullrequest.updated`, and a fourth for `ms.vss-code.git-pullrequest-comment-event` where the automatic review is on ([the steps](azure-devops.md#5-let-azure-devops-tell-nexgile-what-happens)). Azure DevOps calls only
public HTTPS addresses.

- **The proof** is the password of Basic authentication, compared in constant time with the stored SHA-256; any user name is taken. It
  is not a header of our own, because everybody who may see a subscription can read its headers. A wrong or missing password, and a
  connection that does not exist, answer 401 before the body is read, log `azure_devops_webhook_rejected` and write
  `git.webhook.rejected`, at most once per connection a minute. Nothing is stored.
- **What is stored**: of a body of at most 5 MiB (413), only the fields that Nexgile reads, in `webhook_deliveries` with the
  delivery id `<connection>:<event id>`, so the same event again answers 200 and changes nothing. The other events answer 202 and
  are not stored. Past 20 events a second per connection an event is answered 202 and dropped (`azure_devops_webhook_dropped`),
  because Azure DevOps turns a subscription off that keeps getting errors.
- **The job** `azure_devops.webhook` publishes one event for each branch and tag of a push (at most 50, the default branch first)
  and one for a pull request, with `provider: 'azure_devops'`, to the same subscribers as GitLab's. Azure DevOps does not say which
  files a push changed: where that counts, Nexgile compares the two commits. A repository that is not the connection's, which the
  button **Test** in Azure DevOps names, ends `ignored`.

### Webhooks of Bitbucket

RPO-4. **Settings → Git → Webhook** at the connection makes a secret (the same route, with `{}`), which is shown once with the address
`<PLATFORM_PUBLIC_URL>/api/v1/webhooks/bitbucket/<installationId>`. An administrator adds a webhook with them to each repository, or
one to the whole workspace over Bitbucket's API ([the steps](bitbucket.md#let-bitbucket-tell-nexgile-what-happens)). On a Data Center
server a project has webhooks too ([the steps](bitbucket-server.md#let-bitbucket-tell-nexgile-what-happens)). Nexgile's token is not
asked to do it: it would need a further permission. Both products send to the same address; what differs is read by `events.ts`.

- **The proof** is `X-Hub-Signature: sha256=<hex>`, the HMAC-SHA256 of the body with the secret, compared in constant time. The secret
  is stored encrypted, because the platform has to compute the same. The body is read first, at most 1 MiB (413). A wrong or missing
  signature, and a connection that does not exist, answer 401, log `bitbucket_webhook_rejected` and write `git.webhook.rejected`, at
  most once per connection a minute. Nothing is stored.
- **What is stored**: only the fields that Nexgile reads, in `webhook_deliveries` with the delivery id `<connection>:<X-Request-UUID>` (a server:
  `X-Request-Id`), so
  the same event again answers 200 and changes nothing. The other events answer 202 and are not stored. Past 20 events a second per
  connection an event is answered 202 and dropped (`bitbucket_webhook_dropped`).
- **The job** `bitbucket.webhook` publishes one event for each branch and tag of a push (at most 50, the default branch first) and
  one for a pull request, with `provider: 'bitbucket'`, to the same subscribers as GitLab's. Bitbucket Cloud names the commits of a pull request
  by the beginning of their ids: the job asks for the whole one, with one call. Neither product says which files a push changed: where that
  counts, Nexgile compares the two commits. What people say about a pull request only wakes a workspace that waits for it. A repository that
  is not the connection's ends `ignored`.

## Pushes

A push to a GitLab, Azure DevOps or Bitbucket repository does what a push to a GitHub one does (RPO-2.2): it refreshes the code index of the workspaces
that check the repository out ([code index](code-index.md#freshness)), checks the code links into it again
([design documents](../specs/design-documents.md#checking-code-links)) and starts the automations with the trigger **Code is
pushed** ([automations](../specs/automations.md)).

| | With the webhook (Azure DevOps: the service hooks) | Without it |
|---|---|---|
| Noticed | at once | within 15 minutes |
| Default branch | every push | what was pushed between two looks, as one push |
| Other branches (automations, and [fixes on release branches](../specs/release-fixes.md)) | every push | not noticed |

- **The look.** Every 15 minutes Nexgile asks for the default branch of each GitLab, Azure DevOps and Bitbucket repository that is in use: one in a workspace
  that ran in the last 14 days, or connected to a project where something happened in that time. That is one API call (at Bitbucket one
  request of Git) a repository, at most 300 repositories of a connection in one look, the ones looked at longest ago first. The first look at a
  repository only remembers its commit.
- **Both.** A repository whose push the webhook reported in the last 24 hours is not looked at. After a silent day it is, so a
  webhook that the host turned off loses no push of the default branch. A push that both see starts everything once.
- **When the host refuses.** A rate limit (429) ends the look, and the rest goes first in the next one. So do three answers in a
  row that say "not now". A refused token ends it too, and the [daily validation](#the-daily-validation) tells the owners.
- **Another default branch.** The message of GitLab, Azure DevOps and Bitbucket Cloud names the default branch. When that is another one than Nexgile
  knows, it counts at once, and the connection's list is refreshed. Without a webhook, a look that finds no such branch any more
  refreshes the list, at most once a day for one branch. A new default branch beside the old one shows with the next refresh of
  the list, as on a Bitbucket server, whose message does not name it. When the earlier branch is gone, it only got another name, and what
  [names it](github-app.md#what-names-the-main-branch) follows.
- **Nobody pushed, and the code is another one.** When the default branch of a repository is another one, or a repository that was taken away is
  given back, the code index, the links, the evidence and the reports are read again a few minutes later, on GitHub too
  ([The GitHub App](github-app.md#another-default-branch-and-access-that-comes-back)). No automation with the trigger **Code is pushed**
  starts, because nobody pushed.
- **Another name.** A repository that is renamed or moved to another group stays the same row, and what Specs kept with the earlier name
  follows ([The GitHub App](github-app.md#another-name-or-another-account), and so does
  what people have in their workspaces ([the folder stays](github-app.md#in-the-workspaces-that-have-the-repository)).
- **Which files changed.** GitLab's message lists at most the newest 20 commits of a push, and a renamed file only under its new
  name. So where the changed files count, Nexgile asks GitLab to compare the commit before with the one after. If
  GitLab cuts that short (3,000 files on GitLab.com, 1,000 by default elsewhere), the push counts as "may have changed anything".
- **A forced push.** GitLab's message does not say that a push was forced. The comparison is of the two commits themselves, so
  files that only the replaced commits had count as changed too. A push that takes the branch back to a commit it had before
  is followed like any other: the code index, the links, the evidence and the reports are looked at again.

**Settings → Git** says under the connection which of the two it is. The kill switch is `specs.gitlab_pushes` for GitLab
([kill switches](../runbooks/kill-switches.md#specsgitlab_pushes)) `cloud.azure_devops` for Azure DevOps and `cloud.bitbucket` for
Bitbucket. The numbers of files above are GitLab's; the comparisons of the other two are read up to 3,000 files.

## Names of branches

A thread calls its branch `nexgile/thread-<8 characters of its project>/<title>`. Many companies have a rule at their host for the names of branches, and the host
then refuses every push of another one. So:

- **A project says how** ([Workstream settings, Environment, **Names of branches**](../../packages/agent-resources/resources/docs/cloud-tasks.md#pull-requests)):
  `feature/{ticket}-{title}`, with `{title}`, `{ticket}`, `{thread}` and `{project}` (`packages/shared/src/threads/branch-names.ts`). The ticket is that of its work
  item, else the first key in its title or its task, else the number of an issue there; without one its place and the mark behind it are left out. Where the
  name exists here or at the host, the next one ends with `-2`.
- **A refused push is understood** (`threads/refused-name.ts`): the thread hears what the host says, gives its branch another name with a command of its own, and pushes
  again; the workstream's chat has a line with the way to the setting, once for a thread. A thread may push under its new name without asking, as under the first one:
  only what is surely its own branch is followed (`server-core/src/threads/own-branch.ts`), never one that the host has with other people's commits.
- **Whose branch it is** is asked in many places: what a thread pushes or opens starts no task, its pull request counts as an agent's, it is no base for another
  thread. The name alone says it only for `nexgile/thread-…`. Of every other the workspace tells the platform with its next heartbeat, which goes out at once when
  a branch gets such a name (`ownBranches`, kept in `runner_watches` until a week after the thread is resolved). A workspace can never say so of the main branch of a
  repository, whose pushes would then start nothing anywhere.

| Host | What it says when a name does not fit |
| --- | --- |
| GitHub | `GH013: Repository rule violations found for refs/heads/…` with a line for the name, or `Cannot create ref due to creations being restricted` |
| GitLab | `GitLab: Branch name '…' does not follow the pattern '…'` (push rules) |
| Azure DevOps | `TF401027: You need the Git 'CreateBranch' permission` (folders of branches) |
| Bitbucket | `Permission denied to create branch …` (permissions of branches) |

Every other rule of a push, such as the message of a commit, its author, the size or the path of a file, is between the thread and its host: it reads the refusal in
its command and repairs its own commits, which nobody has yet.

## The daily validation

`git.token.validate` runs every day and queues `git.token.validate_one` for each attached connection. Each one
validates the token as on create:

| What happens | State | Owners and admins are told |
| --- | --- | --- |
| The host accepts it | `valid`; `validated_at`, scopes, push right and expiry updated | `git.token_expiring` when it expires within 14 days, again within 3 |
| The host refuses it (401, 403, a missing scope, revoked) | `invalid`, `last_error` | `git.token_invalid`, once when it stops working |
| `token_expires_at` has passed | `expired` (the host is not called) | `git.token_invalid` |
| The host cannot be reached (timeout, 5xx, DNS, an address that may not be called, a repository gone) | unchanged; `last_error` says why | nobody: only the host's refusal proves a token bad |

A move from `valid` to `invalid` or `expired` is audited `git.connection.validation_failed` with operation `daily`.
Rotating the token sets `valid` again. The job also sets the `git_connections{provider,state}` gauge.

## Audit events, logs and metrics

- Audit ([audit-log.md](audit-log.md)): `git.connection.created` (provider, host, kind, scopes, expiry, repositories,
  validation path), `git.connection.token_rotated`, `git.connection.validation_failed` (provider, host, a reason code
  such as `missing_scope`, `token_refused`, `address_blocked`, `timeout`, and the operation), and
  `git.connection.repositories_changed` (counts), `git.connection.webhook_enabled` (method, whether it replaced one),
  `git.webhook.rejected` (the reason), and `git.token.issued` with the provider and host. Detaching writes PLT-05's
  `git.installation.detached`.
- Logs: `git_connection_validated` (`result` `valid`, `invalid`, `expired` or `unreachable`, provider, host,
  installation id, reason code), `git_ssrf_refused` (host, the refused range, organisation; never the token),
  `git_connection_sync_failed`, `git_connection_synced`, `gitlab_webhook_received`, `gitlab_webhook_rejected`,
  `gitlab_webhook_dropped`, `gitlab_webhook_processed`, and the same four with `azure_devops_webhook_` and
  `bitbucket_webhook_`. Tokens never reach a log line: `glpat-` and `gldt-` values are redacted like GitHub's.
- Metrics: `git_token_validations_total{provider,result}` (`valid`, `invalid`, `unreachable`),
  `git_webhooks_total{provider,result}`, `git_credentials_issued_total{provider}`, and the gauge
  `git_connections{provider,state}`.
- Suggested alerts (OPS-04): `git_ssrf_refused` more than 20 times in 10 minutes from one organisation (probing);
  `git_connections{state="invalid"}` growing by more than 10 in a day (a host-wide outage or a revoked group).

## Runbook

- **A connection stopped working:** find it by its installation id in `git_token_credentials.last_error` and the
  `git.connection.validation_failed` audit rows (reason code and operation). `invalid`: the host refused the token;
  an owner or admin rotates it. `expired`: rotate. `valid` with a `last_error`: the host was unreachable at the last
  daily run; nothing to do unless it stays so.
- **Webhooks are refused:** `gitlab_webhook_rejected` gives the reason (`mismatch`: the signing token in GitLab is
  not the one set up, set it up again; `stale`: GitLab's clock or a delayed retry; `not_set_up`; `unknown_connection`:
  the URL names a removed connection). `azure_devops_webhook_rejected`: the password in Azure DevOps is not the newest one; make a
  new one under **Service hooks** and enter it in every subscription. Azure DevOps may have turned the subscription off by then:
  turn it on again there, under **Project settings**, **Service hooks**. `bitbucket_webhook_rejected`: the secret in Bitbucket is not the
  newest one (`mismatch`) or the webhook has none (`missing`); make a new one under **Webhook** and enter it in every webhook.
- **Privacy:** the host, base URL, user name, label, scopes and expiry are stored, the token and webhook key as
  ciphertext, the secret token as a hash; all go with the connection or the organisation (OPS-07). Webhook bodies are
  kept only until their job ends.

## Running against the fakes

The tests need no GitLab account: `apps/platform-api/test/fakes/fake-gitlab.ts` (project and group tokens, the token
self endpoint or a 404 in its place, projects, groups and subgroups with paging, branches, Git smart HTTP for the
projects, latency, redirects and failures, and `gitlabWebhook` to build a delivery signed with a signing token or
carrying a secret token), `fake-git-http.ts` (smart HTTP `info/refs` with Basic authentication), and `fake-network.ts`
(a resolver that maps the test host names to the addresses a test chooses, and a fetch that delivers to the fakes;
`safeFetch` checks the URL and addresses exactly as in production). The tests that use them:

```
cd apps/platform-api
bun test src/modules/git src/http/__tests__/safe-fetch.test.ts
export TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres
bun test ./test/git-tokens.integration.ts ./test/gitlab-webhooks.integration.ts ./test/git-credentials-multi-host.integration.ts
```
