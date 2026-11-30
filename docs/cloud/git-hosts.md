# GitLab and other Git hosts

Besides the [GitHub App](github-app.md), an organisation can connect repositories on GitLab (gitlab.com or a
self-managed GitLab) and on any Git server that speaks Git smart HTTP (Gitea, Forgejo, Bitbucket Server, a plain
`git http-backend`), each with an access token. A connection appears in the same lists as a GitHub installation
(`git.installations.list`, `repositories.list` with `provider`, `host`, `canPush` and `credentialState`), and its
repositories can be picked for workspaces like GitHub's.

The code is `apps/platform-api/src/modules/git/` (PLT-06): `connections.ts` (create, rotate, add and remove
repositories, sync), `gitlab.ts` (GitLab's REST API), `smart-http.ts` (Git's `info/refs`), `url-normalise.ts`,
`token-store.ts` (the encrypted tokens), `token-jobs.ts`, `connection-handlers.ts` (the routes), and
`src/http/safe-fetch.ts` (every call to a host a customer gave).

- [Creating a GitLab token](#creating-a-gitlab-token)
- [Connecting a generic Git server](#connecting-a-generic-git-server)
- [Routes](#routes)
- [What is checked before anything is stored](#what-is-checked-before-anything-is-stored)
- [Private hosts and the network rules](#private-hosts-and-the-network-rules)
- [Where the token is kept](#where-the-token-is-kept)
- [Repositories, syncs and branches](#repositories-syncs-and-branches)
- [Rotating and removing](#rotating-and-removing)
- [Audit events, logs and metrics](#audit-events-logs-and-metrics)
- [Not done yet](#not-done-yet)
- [Running against the fakes](#running-against-the-fakes)

## Creating a GitLab token

Use a **project access token** (one project) or a **group access token** (a group and its subgroups), never a
personal access token: a connection refuses a token whose user is not a bot, because a person's token reaches
everything that person can see and leaves with them.

1. In GitLab, open the project (or group), then **Settings → Access tokens → Add new token**.
2. Name it (for example `nexgile`), pick an expiry date, and choose the role **Developer** (Maintainer is not needed;
   Reporter can read but not push).
3. Tick the scopes **`read_api`**, **`read_repository`** and, so workspaces can push branches, **`write_repository`**.
   `api` works in place of `read_api` but grants much more; do not use it.
4. Create the token and copy it (GitLab shows it once).
5. In Nexgile, an owner or admin connects it: `POST /api/v1/orgs/:orgId/git/connections` with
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
a user that can read the repositories, then

```
POST /api/v1/orgs/:orgId/git/connections
{ "provider": "generic", "baseUrl": "https://git.example.com", "username": "ci-bot", "token": "<token>",
  "label": "Gitea", "cloneUrls": ["https://git.example.com/team/app.git", "https://git.example.com/team/lib.git"] }
```

Each clone URL (at most 50 a request, on the same host and port as `baseUrl`) is proven readable with
`GET <url>/info/refs?service=git-upload-pack`; the `symref=HEAD:` capability gives its default branch (none for an
empty repository). `service=git-receive-pack` answering with an advertisement means the token may push to that
repository (`canPush` is per repository for generic servers). More repositories are added with
`POST …/git/connections/:installationId/repositories` `{ cloneUrls }` and one is removed with
`DELETE …/git/connections/:installationId/repositories/:repositoryId`.

## Routes

All for owners and admins (`git.installation.manage`), signed in with a session and the CSRF token; editors and
viewers get 403 `forbidden` (and an `authz.denied` audit row), another organisation's ids answer 404. Schemas:
`packages/platform-client/src/schemas/git-connections.ts`.

| Route | Method and path | Answer |
| --- | --- | --- |
| `git.connections.create` | `POST /api/v1/orgs/:orgId/git/connections` | 201 `{ installation, repositories, warnings }`; `Idempotency-Key` supported |
| `git.connections.rotate` | `PUT /api/v1/orgs/:orgId/git/connections/:installationId/token` `{ token, username? }` | 200 `{ installation, repositories, warnings }` |
| `git.connections.repositories.add` | `POST /api/v1/orgs/:orgId/git/connections/:installationId/repositories` `{ cloneUrls }` | 201 with the added repositories; generic only (409 `not_generic` for GitLab) |
| `git.connections.repositories.remove` | `DELETE /api/v1/orgs/:orgId/git/connections/:installationId/repositories/:repositoryId` | 204; generic only |

Removing a connection is PLT-05's `DELETE /api/v1/orgs/:orgId/git/installations/:id` with `{ "confirm": "<namespace
or host>" }`; it also deletes the stored token and answers, as `uninstallUrl`, the page where the token is revoked
on GitLab (Nexgile cannot revoke it there). Listing is PLT-05's `repo.list` routes, so viewers see the repositories.

`warnings` may hold `project_limit_reached` (a group with more than 2000 projects: the 2000 with the newest
activity are listed), `cannot_push` and `clone_url_skipped` (a GitLab project whose clone URL is not `https` on the
connection's host, which is not trusted).

Rate limits, counted per organisation once the caller is authorized, refused attempts included, so the routes cannot
be used to try tokens or probe hosts: 10 creates and 10 rotations an hour, 30 additions of clone URLs an hour; every
route also has the person's 30 a minute ([limits.md](limits.md)).

## What is checked before anything is stored

Everything that calls the host runs before the transaction that stores the result; a refusal stores nothing and
answers 400 `validation_failed` with `details: [{ path, message }]`, `path` being `baseUrl`, `token`, `username`,
`label` or `cloneUrls`. The token is never in an answer, message or log line.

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
- A host that does not answer within 10 s: `host did not answer within 10 s` on `baseUrl`. A host answering 5xx:
  `host answered with a server error`. A redirect is never followed: `host answered with a redirect; give the final URL`.

## Private hosts and the network rules

Every call to a host a customer gave goes through `safeFetch` (`apps/platform-api/src/http/safe-fetch.ts`): `https:`
only, no user info in the URL, the host resolved with `dns.promises.lookup(host, { all: true })` and refused when
**any** address is unspecified, loopback, private (RFC 1918), carrier-grade NAT (100.64.0.0/10), link-local (including
169.254.169.254), reserved, multicast, IPv6 unique local or link-local, or an IPv4-mapped or embedded form of these;
`redirect: 'manual'` with every 3xx refused; a 10 s timeout; answers read up to 5 MiB. A refusal answers 400 on
`baseUrl` (`host resolves to an address that may not be called (private)`, with the range's name) and logs `git_ssrf_refused` with the host
and organisation (never the token).

`PLATFORM_ALLOW_PRIVATE_GIT_HOSTS` (a comma list of CIDRs, empty by default) lets addresses in those ranges through,
for single-tenant deployments whose GitLab is on the internal network: `PLATFORM_ALLOW_PRIVATE_GIT_HOSTS=10.0.0.0/8`
allows a GitLab at 10.0.0.5. Do not set it on a multi-tenant deployment: every organisation could then make
platform-api call those ranges.

The gap between the address check and the connection (DNS rebinding: a name that resolves to a public address for the
check and to a private one a moment later) is not closed by `safeFetch` itself. In production it is closed by the
egress policy of platform-api's network (OPS-02), which blocks the private ranges from platform-api.

## Where the token is kept

`git_token_credentials` (one row per connection, row-level security by organisation): the token encrypted with the
organisation's data key (PLT-09, label `git-token`, the installation id as the row id, so a ciphertext copied to
another row does not decrypt), the scopes, `can_push`, `token_expires_at`, `state` (`valid`, `invalid`, `expired`),
`validated_at`, `last_error` and `rotated_at`. It is decrypted only to validate it, to list repositories and branches,
and (PLT-15) to hand it to a runner. Log lines redact `glpat-` and `gldt-` tokens like GitHub's.

A connection is a `git_installations` row with `provider` `gitlab` or `generic`, `external_id` set to the row's own
id (so two organisations can connect the same GitLab project without either learning of the other),
`account_login` the GitLab namespace or the host, and `account_type` `project`, `group` or `server`. Its repositories
are PLT-05's `repositories` rows with `provider` `gitlab` (`external_id` `<project id>@<installation id>`) or
`generic` (`external_id` the SHA-256 of the installation id and clone URL); `repositories.can_push` holds a generic
server's answer per repository.

## Repositories, syncs and branches

- GitLab project token: its project. Group token: `GET /api/v4/groups/:id/projects?include_subgroups=true&archived=false`
  newest activity first, 100 a page, up to 2000 projects (a group of 2,100 projects at 100 ms a page lists in about
  3 s against the fake).
- Sync: `POST /api/v1/orgs/:orgId/repositories/sync` (PLT-05's route, at most once per 5 minutes per connection) queues
  `git.tokens.sync` for a connection; `git.tokens.sync_all` queues one for every attached connection every 6 hours.
  GitLab projects no longer listed, and generic repositories, are updated; the ones gone are marked removed and
  PLT-05's "repositories removed" hook takes them out of workspaces. A host that is down leaves the list as it is.
- Branches: PLT-05's `repositories.branches.list`, from GitLab's branches API or the generic server's `info/refs`,
  cached 60 s. A token the host refuses answers 409 `credential_invalid`; a host that does not answer 503
  `unavailable` with `Retry-After: 30`.

## Rotating and removing

`PUT …/git/connections/:installationId/token` validates the new token exactly as on create, then replaces the old
one in one transaction and sets `rotated_at`. A new token that fails validation answers 400 and the old one stays in
use; a GitLab token of another project or group than the connection's is refused (`the new token reaches another
project than this connection's`). A generic connection keeps its user name unless `username` is given.

Detaching (`git.installations.detach`) deletes the credential with the connection, and so does deleting the
organisation. Revoke the token on the host as well: Nexgile no longer has it, but the host still accepts it until it
expires.

## Audit events, logs and metrics

- Audit ([audit-log.md](audit-log.md)): `git.connection.created` (provider, host, kind, scopes, expiry, repositories,
  validation path), `git.connection.token_rotated`, `git.connection.validation_failed` (provider, host, a reason code
  such as `missing_scope`, `token_refused`, `address_blocked`, `timeout`, and the operation), and
  `git.connection.repositories_changed` (counts). Detaching writes PLT-05's `git.installation.detached`.
- Logs: `git_connection_validated` (`result` `valid` or `invalid`, provider, host, reason), `git_ssrf_refused`,
  `git_connection_sync_failed`, `git_connection_synced`.
- Metric: `git_token_validations_total{provider,result}` with `result` `valid`, `invalid` or `unreachable`.

## Not done yet

PLT-06's second part adds: handing GitLab and generic credentials to runners through PLT-15's `git-credentials` (only
the workspace's repositories, only with `state = 'valid'`, audited `git.token.issued`) and their hosts to the
runner's egress list, GitLab webhooks (`POST /api/v1/webhooks/gitlab/:installationId`, signing token or secret
token), and the daily `git.token.validate` job with the `git.token_expiring` and `git.token_invalid` notifications.
Merge request features for GitLab are RUN-19's.

## Running against the fakes

The tests need no GitLab account: `apps/platform-api/test/fakes/fake-gitlab.ts` (project and group tokens, the token
self endpoint or a 404 in its place, projects, groups and subgroups with paging, branches, Git smart HTTP for the
projects, latency, redirects and failures), `fake-git-http.ts` (smart HTTP `info/refs` with Basic authentication),
and `fake-network.ts` (a resolver that maps the test host names to the addresses a test chooses, and a fetch that
delivers to the fakes; `safeFetch` checks the URL and addresses exactly as in production). `test/git-tokens.integration.ts`
uses them:

```
cd apps/platform-api
TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun test ./test/git-tokens.integration.ts
```
