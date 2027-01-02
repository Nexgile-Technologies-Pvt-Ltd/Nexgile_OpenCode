# Runner control channel

A runner proves to platform-api which workspace it serves before it gets anything, and then tells platform-api how it
is doing. This page covers the runner's credentials and the internal API under `/internal/v1/runner/` (PLT-15). The
code is `apps/platform-api/src/modules/runners/` (`credentials.ts`, `control.ts`, `control-handlers.ts`,
`heartbeat.ts`, `watches.ts`, `deliveries.ts`, `events.ts`, `event-sinks.ts`, `control-cleanup.ts`, `call-runner.ts`);
the schemas are in `@nexgile/platform-client/internal` (`packages/platform-client/src/internal/`). The other
direction, a platform service calling a runner, is [Platform calls](#platform-calls-callrunner) below.

PLT-15 landed in three milestones:

| Milestone | Routes and parts |
|---|---|
| M1, credentials and liveness (done) | `register`, `workspace`, `refresh`, `heartbeat`, the JWKS, the readiness check `registered`, `runnerBusy`, `registerDisabledFeaturesSource`, the transport rules |
| M2, deliveries and events (done) | `git-credentials`, `protector-key`, `secrets`, `events`, the event registry and sinks, the daily clean-up of old credentials, events and delivery records |
| M3, platform calls and wakes (done) | `callRunner`, `subscribeRunner`, `PLATFORM_SERVICES`, `PlatformCallClaims`, `createFakeRunnerCalls`, the watches of `watchedPullRequests` and `githubTriggers` and the wakes on GitHub events |

## Credentials

```mermaid
sequenceDiagram
    participant R as Reconciler (PLT-07)
    participant P as Provider
    participant N as Runner
    participant A as platform-api (internal listener)
    R->>A: bootstrap credential nrb_… (10 min, single use), committed on its own
    R->>P: create / wake with RunnerSpec.bootstrapToken
    P->>N: token file at NEXGILE_RUNNER_CREDENTIAL_FILE
    N->>A: POST /internal/v1/runner/register (Bearer nrb_…)
    A-->>N: session nrs_… (24 h), workspace, platform, settings
    Note over R,A: readiness "registered" passes: the workspace becomes running
    loop every heartbeatSeconds (30)
        N->>A: POST /internal/v1/runner/heartbeat (Bearer nrs_…)
        A-->>N: desiredState, versions
    end
    N->>A: POST /internal/v1/runner/refresh when less than 2 hours are left
    A-->>N: new nrs_…; the old one works 60 s more
    R->>A: stop, delete or crash: every token of the instance revoked
```

- **Bootstrap token** `nrb_<43 base64url characters>` (32 random bytes). The reconciler makes one for every start
  (`create` or `wake`) and commits its credential just before the provider call. It is valid 10 minutes and works
  once: `register` spends it in the transaction that issues the first session token, so two registers racing with
  one token give one session and one `token_used`.
- **Session token** `nrs_<43 characters>`, from `register` and `refresh`, valid 24 hours. A runner refreshes when less
  than 2 hours are left; the token it replaces keeps working for 60 s, so calls already sent with it finish. Any valid
  session token of the instance may refresh (a runner that lost a refresh answer refreshes again with the old token
  within its 60 s); a second refresh never extends the old token.
- **Binding.** Every token belongs to one runner instance, and through it to one workspace and organisation. The
  request never names them: a query string, header or body field that does is ignored or refused. PLT-07's stop,
  delete and crash handling revoke every token of the instance (`stopInstance`), so a token of instance I1 answers 401 `instance_stopped` once the workspace runs as I2.
- **Storage.** Only SHA-256 hashes are stored (`runner_credentials.token_hash`). A token arrives before its
  organisation is known, so its hash is looked up with the system task `runner.auth`
  ([database.md](database.md#cross-organisation-access)); everything else runs in `Db.withOrg` of the organisation
  the credential names. No token is ever written to a log, an audit row, an activity row or a job payload (the
  integration tests scan for `nr[bs]_` in all of them, and the logger masks both prefixes).

### Refusals

A refused credential answers 401:

```json
{ "error": { "code": "unauthenticated", "message": "The runner credential was refused.", "requestId": "…", "details": { "reason": "token_used" } } }
```

with `WWW-Authenticate: Bearer error="invalid_token"` and `Cache-Control: no-store`. The reasons
(`RUNNER_AUTH_REFUSALS`), in the order they are checked:

| Reason | When |
|---|---|
| `token_invalid` | No `Authorization: Bearer`, not a runner token, unknown, or the other kind (a session token on `register`, a bootstrap token anywhere else) |
| `instance_stopped` | The instance was stopped, deleted or crashed |
| `token_used` | A bootstrap token that already registered |
| `token_revoked` | A session token replaced by a refresh more than 60 s ago |
| `token_expired` | A bootstrap token older than 10 minutes, a session token older than 24 hours |

A runner that hears nothing but `token_invalid`, `token_expired`, `token_revoked` or `instance_stopped` from its heartbeats
for 10 minutes ends by itself with exit code 75, as at every stop, and the platform starts another one on the same disk if
the workspace should run. Any other answer, or none, starts the count again.

Each refusal logs `runner_auth_refused` (route, reason, instance and workspace id when known; never the token) and
counts `runner_credentials_refused_total{reason}`. On `register` it also writes the audit row
`runner.register_refused` (organisation and instance when the token was found, otherwise organisation null and an
anonymous actor) and counts `runner_register_total{outcome=<reason>}`. RUN-01's client reads the reason from
`error.details.reason` (`apps/cloud-runner/src/platform-api.ts`).

## Routes

All runner routes are `auth: 'runner'`, `scope: 'none'`, on the internal listener only, with `POST` bodies strict and
at most 1 MiB (`RUNNER_MAX_BODY_BYTES`). Only the heartbeat and [events](#events) take a field that this release does not know, and leave
it out: while one release follows another, and after one was taken back, a runner speaks with a platform that is older
than itself, and a runner whose heartbeats are refused counts as lost. Where the release before refuses a field, the
runner sends the same beat again without it. Limits are counted per runner instance. Answers that carry a token, a key
or a secret are `Cache-Control: no-store`, and none of them is cached by platform-api (beyond PLT-05's in-memory cache
of installation tokens).

| Route | Credential | Limit | Audit |
|---|---|---|---|
| `POST /internal/v1/runner/register` | bootstrap | 5 per 10 minutes | `runner.registered`, `runner.register_refused` |
| `GET /internal/v1/runner/workspace` | session | 60 per hour | none (reads only) |
| `POST /internal/v1/runner/refresh` | session | 10 per hour | `runner.token_refreshed` |
| `POST /internal/v1/runner/heartbeat` | session | 12 per minute: two of its clock, and one shortly after something that it reports has changed | none (state, not a setting) |
| `POST /internal/v1/runner/git-credentials` | session | 60 per hour | `git.token.issued` (purpose `runner`, the instance), by PLT-05's token service |
| `GET /internal/v1/runner/people` | session | 120 per minute | none (reads only): who may do what in the workspace now, asked right before a merge ([roles.md](roles.md#what-the-agent-may-do-for-somebody)) |
| `POST /internal/v1/runner/people` | session | 120 per minute | none (reads only): the same where the organisation has no roles of its own. The runner names up to 100 people for whom it did something (`doneFor`) and hears who of them left (`left`). A heartbeat asks it too, after an answer that had `left` |
| `POST /internal/v1/runner/tunnels` | session | 60 per minute | none (reads only): whether those who came with SSH may still be there, asked every 30 seconds while only what they left running is ([ssh.md](ssh.md#who-gets-in)) |
| `GET /internal/v1/runner/protector-key` | session | 30 per hour | `runner.protector_key_delivered` (key ids only) |
| `GET /internal/v1/runner/secrets` | session | 30 per hour | `secret.delivered` (names only), once per instance and version |
| `POST /internal/v1/runner/events` | session | 120 per minute | the security event types through PLT-10's sink (`repository.trusted`, `repository.untrusted`) |
| `GET /internal/v1/runner/file-transfers/:transferId/content?offset=n` | session | 6,000 per minute (with the parts) | none (reads only) |
| `POST /internal/v1/runner/file-transfers/:transferId/claimed` | session | 120 per minute | `workspace.file_uploaded` (the person as actor) |
| `POST /internal/v1/runner/file-transfers` | session | 60 per minute | none until the download is stored |
| `PUT /internal/v1/runner/file-transfers/:transferId/parts/:partNumber` | session | 6,000 per minute (with the content reads) | none (a part shows nothing) |
| `POST /internal/v1/runner/file-transfers/:transferId/complete` | session | 120 per minute | `workspace.file_downloaded` (the person as actor) |
| `POST /internal/v1/runner/run-films` | session | 120 per minute (with the completes) | none: a film shows nothing until who may see the run opens it |
| `PUT /internal/v1/runner/run-films/:filmId/pictures/:place` | session | 600 per minute (with the parts) | none |
| `PUT /internal/v1/runner/run-films/:filmId/parts/:partNumber` | session | 600 per minute (with the pictures) | none |
| `POST /internal/v1/runner/run-films/:filmId/complete` | session | 120 per minute (with the starts) | none |
| `POST /internal/v1/runner/source-sign-ins` | session | 120 per minute | none: a recorded sign-in changes no setting; how it ends is `source.signed_in` ([sources.md](sources.md#routes)) |
| `GET /internal/v1/runner/ai-settings` | session | 120 per hour | `ai_connection.delivered` (connection ids only), once per instance and version that hands out a key ([organisation-ai.md](organisation-ai.md#the-runners-side)) |
| `GET /internal/v1/runner/library-skills` | session | 30 per hour | none (reads only): the Skills Library skills the workspace loads (SAG-03) |
| `GET /internal/v1/runner/library-skills/:name/versions/:version/bundle` | session | 200 per hour | none (reads only): the tar of a version that list may hold, streamed, never a signed address (SAG-03) |
| `POST /internal/v1/runner/specs-access` | session | 600 per hour | none: the spec projects of the workspace's repositories that a person there can open, and with `call: true` an access of 15 minutes for the calls of their sessions (CWK-1, [cowork-specs-access.md](../security/cowork-specs-access.md)); each call made with it is `mcp.tool_called` |
| `POST /internal/v1/runner/person-git` | session | 600 per hour | none: whose name stands on commits for one person in the workspace ([PRQ-6](../security/person-git-tokens.md)): the organisation's choice, and for each Git server the name and the address to commit with, or what is missing |
| `POST /internal/v1/runner/person-git/push` | session | 600 per hour | none: an access of ten minutes for pushing to one repository through `/api/v1/git-person/<repository>.git`. 404 `not_here`, 409 `account_needed` (`needs`: `not_linked`, `ended`, `sso`) |
| `POST /internal/v1/runner/person-git/bot` | session | 600 per hour | none: an access of ten minutes for a push in our bot's name, where people do only what they may at the Git host ([CTL-5](repository-rights.md)). The host is asked about everybody whose work it is. 404 `not_here`, 409 `account_needed` or `host_refused`, 503 `host_away` |
| `POST /internal/v1/runner/person-git/pull` | session | 120 per hour | `git.person_pull_request`: opens one pull request in the person's name; `isByChat` says that the agent of a chat asked for it, and not a button or a shell (only where the answer about the person says `takesByChat`). Also 409 `host_refused` with the Git server's reason, and 503 `host_away` |
| `POST /internal/v1/runner/commit-signing` | session | 600 per hour | none: whose keys sign the commits of this workspace ([PRQ-7](signed-commits.md)): the account of the organisation's key, the person's own one, the addresses of the repositories, and the public halves that are known as good |
| `POST /internal/v1/runner/commit-signing/sign` | session | 6,000 per hour | `git.commit_signature_refused`, for a no: the signature of one commit. 404 `not_here`, 400 `not_a_commit`, 409 `committer` or `no_key` |
| `POST /internal/v1/runner/browser-sign-ins/offer` | session | 60 per hour | none: a sign-in of the browser that an Owner or Admin wants to share with the organisation (SHW-9, [browser-sign-ins.md](browser-sign-ins.md)): the cookies and storage of one environment, and its test accounts, encrypted for 15 minutes until that person says in the web app for how long it holds. A runner cannot share one by itself: 403 when the person named may not, 409 `not_for_all` for production. 404 while the switch is off, as for the next four |
| `POST /internal/v1/runner/browser-sign-ins/open` | session | 300 per minute | none: a browser opens an environment of the approved project file. The answer is the sign-in (`there`), nothing (`none`), the turn to sign in again with the test account (`turn`, 90 seconds, `browser_sign_in.ended` when it ends without one), `wait`, or why there is none any more (`over`). The heartbeat's `browserSignInsVersion` says when something changed; without it nobody asks |
| `POST /internal/v1/runner/browser-sign-ins/renewed` | session | 300 per minute | `browser_sign_in.renewed`: how signing in again went. A turn that is over changes nothing |
| `POST /internal/v1/runner/browser-sign-ins/held` | session | 300 per minute | none: which of the sign-ins that its browsers have ended, 200 in one question. They are taken out of the browsers |
| `POST /internal/v1/runner/browser-sign-ins/account` | session | 300 per minute | none: the shared test account of an environment, to type by its name at the sites of the sign-in |
| `POST /internal/v1/runner/person-sources` | session | 900 per hour | none: the workspace's sources as they are now (name, address, how one signs in; never a secret), and the answer says for which of them each person signs in with their own account (CTL-7, [person-source-sign-ins.md](../security/person-source-sign-ins.md)). The heartbeat's `personSourcesVersion` says when to ask again; without it, nobody does. 404 while the switch is off |
| `POST /internal/v1/runner/person-sources/states` | session | 600 per minute | none: whether one person, or the owner of work that nobody waits for, is signed in at these sources |
| `POST /internal/v1/runner/person-sources/call` | session | 1,200 per minute, 600 for one person | none: one call to a source with the sign-in of one person, which the platform makes. The answer is the source's own, with `x-nexgile-answer`; what the platform refuses has `x-nexgile-no` |
| `POST /internal/v1/runner/code-index` | session | 60 per minute | none: which of a repository's files are generated, binary or too large, for the code coverage (CIX-5, [code-index.md](code-index.md#which-files-are-the-repositorys-own-code)) |
| `POST /internal/v1/runner/tasks` | session | 1,200 per hour | none: the scheduled tasks that the workspace has, all of them each time, with the names of the fields that they ask for and never their instructions (AUT-1, [start-a-task.md](start-a-task.md#for-who-runs-it)). The answer names runs that the platform has heard nothing of for a while |
| `GET /internal/v1/jwks.json` | none | | PLT-09's keys, [secrets-and-keys.md](secrets-and-keys.md#signing-keys-the-jwks-and-runner-tokens) |

The limit runs after the credential check and before the body is validated: refused credentials are not counted,
invalid bodies are.

### register

```http
POST /internal/v1/runner/register
Authorization: Bearer nrb_…
Content-Type: application/json

{ "runnerVersion": "1.4.0", "protocolVersion": 1, "imageDigest": "sha256:…" }
```

```json
{
  "sessionToken": "nrs_…",
  "expiresAt": "2026-11-30T10:00:00.000Z",
  "runnerInstanceId": "0193…",
  "workspace": {
    "id": "0193…", "orgId": "0193…", "name": "manual", "kind": "interactive",
    "repositories": [{ "id": "0193…", "fullName": "acme-dev/hello-world", "cloneUrl": "http://host.docker.internal:4110/acme-dev/hello-world.git", "defaultBranch": "main", "mountPath": "/data/workspace/acme-dev/hello-world" }],
    "repositoriesVersion": "rv_…"
  },
  "platform": { "issuer": "https://app.example.com", "jwksUrl": "http://host.docker.internal:8081/internal/v1/jwks.json", "audience": "nexgile-runner:0193…" },
  "settings": { "heartbeatSeconds": 30, "idleStopMinutes": 30 },
  "containers": { "isOn": true, "memoryMb": 2048, "diskGb": 8 }
}
```

- `protocolVersion` is `1` until a breaking change of these routes (`RUNNER_PROTOCOL_VERSION`).
- `issuer` is `PLATFORM_PUBLIC_URL` (PLT-09's `iss`); `jwksUrl` is the provider's `runnerPlatformUrl` plus
  `/internal/v1/jwks.json`; `audience` is the workspace's (RUN-01's token verifier checks all three).
- Every `cloneUrl` goes through the provider's `reachableFromRunner` (the Docker provider turns `127.0.0.1` into
  `host.docker.internal`). Repositories removed from their installation, and names that are not `owner/name` of
  `A–Z a–z 0–9 . _ -` (or hold `.` or `..` parts), are left out; an empty repository's `defaultBranch` is `main`.
- The audit row `runner.registered` holds the instance id, the runner version (or `unknown` when it is not
  `A–Z a–z 0–9 . _ + -`), the protocol version and a safe image digest.

### workspace

`GET /internal/v1/runner/workspace` answers the `workspace` object of `register`. The runner calls it when a heartbeat
answer's `repositoriesVersion` differs from its own (RUN-03). `repositoriesVersion` is a hash of the repository list,
so it changes when a repository is added, removed, renamed or gets another clone URL or default branch.

### refresh

`POST /internal/v1/runner/refresh` with `{}` answers `{ "sessionToken": "nrs_…", "expiresAt": "…" }`.

### heartbeat

Every `settings.heartbeatSeconds` the runner posts a `RunnerHeartbeat`:

| Field | Meaning, and what platform-api does with it |
|---|---|
| `state` | `ready`, `busy`, `draining` or `stopping` (stored) |
| `busy`, `busyReasons` (≤ 20, ≤ 40 characters each) | RUN-08's busy state ([the reasons](../../apps/cloud-runner/README.md#idle-wake-and-durable-work-run-08)). With a person there (`activeClients > 0` or `person_active`) the reason of a wake by the clock or a Git event becomes `connect`, and the workspace's own idle time holds. `busy` or `activeClients > 0` moves `workspaces.last_active_at` to now and makes `runnerBusy` true, so the idle stop waits |
| `idleSince`, `lastActivityAt`, `uptimeSeconds`, `busySessions` | stored for on-call |
| `activeClients` | connections the runner has (counts as in use) |
| `nextWakeAt` | RUN-08's earliest scheduled work: becomes `workspaces.next_wake_at`, so PLT-07 wakes the stopped workspace then (reason `scheduled`). A time already passed, or null, clears it |
| `watchedPullRequests`, `githubTriggers` | the pull requests and GitHub events a stopped workspace is woken for ([Watches and GitHub wakes](#watches-and-github-wakes)) |
| `ownBranches` | `[{ repo, branch }]`: the branches of its threads whose name does not say that they are ([Names of branches](git-hosts.md#names-of-branches)); absent when there are none |
| `diskFull` | writes one `runner.warning` activity (`{ warning: 'disk_full', runnerInstanceId }`) per instance and logs `runner_disk_full` once; nobody is notified (RUN-09 owns disk limits) |
| `credentialKeyId` | the key id RUN-04's credential file is encrypted with (stored; PLT-09 retires a key once no runner reports it) |
| `version` | the runner's version |

`runner_heartbeats` keeps the latest heartbeat per instance, and `runner_instances.last_heartbeat_at` its time. The
answer:

```json
{ "desiredState": "running", "secretsVersion": "sv_…", "repositoriesVersion": "rv_…", "gitTokensVersion": "gt_…", "protectorKeyId": "wk_v1_0f4e7d1c", "aiSettingsVersion": 3, "disabledFeatures": ["cloud.tasks.start"], "enabledFeatures": [] }
```

- `desiredState: 'stopped'` tells the runner to drain (RUN-08 finishes or saves its work, then exits) before the
  provider's stop arrives.
- `secretsVersion` changes when a secret the workspace receives is added, changed, removed or expires;
  `repositoriesVersion` as above; `protectorKeyId` is the workspace's current protector key. The runner refetches only
  when one changes (RUN-03, RUN-04). A workspace without a protector key answers 503 `unavailable`
  (`details.reason: protector_key_missing`) and logs `runner_protector_key_missing`.
- `gitTokensVersion` changes when a Git connection of one of the workspace's repositories gets another token, or stops or starts working; it is
  absent when all of them are GitHub's. The runner then asks for its Git tokens again with the next Git command or call, so
  a token that somebody replaced counts within half a minute. When a host refuses a token before that, the runner asks at once, and the
  command works when it is given again.
- `aiSettingsVersion` is the organisation's AI settings version (WEB-17, `org_ai_settings.version`; 0 before the
  organisation's first change). It moves with every change to a shared AI connection or the AI policy, and the runner
  fetches `ai-settings` again when it differs from the version it applied ([organisation-ai.md](organisation-ai.md)).
- `disabledFeatures` comes from `registerDisabledFeaturesSource(source)` (`heartbeat.ts`): OPS-16 registers its flag
  evaluation there, `(orgId, workspaceId) => Promise<readonly string[]>`, so a kill switch such as
  `cloud.tasks.start` reaches the runner within one heartbeat. With no source the field is left out. A source that
  throws or takes longer than 500 ms gives the organisation's last list (kept in memory, at most 10,000
  organisations; `[]` when there is none) and logs `disabled_features_source_failed`. Keys are deduplicated, empty
  ones dropped, at most 200 of at most 100 characters.
- `enabledFeatures` are the keys of `RUNNER_ROLLOUT_FLAGS` (`packages/platform-client/src/internal/runner-control.ts`) that
  are **on** for the organisation: features that the runner must keep off until somebody opened them. The list above cannot say
  that, because it is cut at 200 keys and empty when the rules cannot be read; this one is then empty too, so such a
  feature stays off. A runner keeps the last list on its volume, so its first terminal after a start already has the feature.

**Lock order.** A heartbeat changes the workspace row first (only when it is in use or its wake time changed), then
the instance row, as the reconciler does, so the two never wait on each other in a circle.

### runnerBusy and the idle stop

`runnerBusyFrom(db, now)` is PLT-07's `WorkspaceActivitySource.runnerBusy`, registered by `main.ts`: the active
instance's last heartbeat, busy when it reports `busy` or a client, and null (unknown, which keeps the workspace
running) when there is none or it is older than 90 s. The provider's status decides whether a silent runner crashed
([workspaces-and-runners.md](workspaces-and-runners.md#idle-stop-and-scheduled-wakes)).

### Watches and GitHub wakes

A runner names in each heartbeat the pull requests it waits for (`watchedPullRequests: [{ repo, number }]`, SAG-06's
agent jobs and RUN-08's durable tasks) and the GitHub events that start a trigger of its own (`githubTriggers: [{
repo, event }]`, where `event` is an event name such as `push` or `event.action` such as `pull_request.opened`).
`watches.ts` keeps them in `runner_watches`, so a workspace that stopped still reacts:

- **Stored per heartbeat.** The heartbeat transaction compares them with the workspace's rows, adds the new ones and removes those
  that are not named any more (a heartbeat with the same watches writes nothing, and a row that stays keeps what is still to be told). Only watches of the workspace's own
  repositories are kept, `repo` in lower case (`owner/name`), a pull request number from 1, an event name of lower-case
  letters and `_` with an optional `.action`; anything else is dropped and logged once per change
  (`runner_watch_dropped` with the count). An empty list removes them. The rows stay while the workspace is stopped
  and are deleted with the workspace ([Clean-up](#clean-up)).
- **Woken by a webhook.** The subscriber `runners.github_wakes` on PLT-05's Git event bus (registered by `main.ts` in
  the worker role, which runs the `github.webhook` job) looks up the watches of the event's repository in its
  organisation, for workspaces that still have that repository and whose `desired_state` is `stopped`. A pull request
  watch matches an event that names its number (`pull_request`, `pull_request_review`,
  `pull_request_review_comment` and the other `pull_request_*` events, an `issue_comment` on a pull request,
  `check_run`, `check_suite` and `workflow_run` by their `pull_requests`); a trigger matches `event` or
  `event.action`. Each matching workspace is woken with PLT-07's `wake(orgId, workspaceId, 'github_event')`: audited
  `workspace.started` (`reason: github_event`) with actor `webhook` `github:<delivery id>`, then a reconcile.
  RUN-19: a GitLab connection's `Merge Request Hook` and `Push Hook` (PLT-06's `gitlab.webhook` job) wake the same way,
  a merge request watch matching its `object_attributes.iid`; the reason is `gitlab_event` and the actor
  `gitlab:<delivery id>`. A GitLab project's `repo` is its path (`group/subgroup/project`, up to 20 segments and 200
  characters). A GitLab installed under a sub-path names its projects with that path in front, so its events match
  no watch, and its workspaces are not woken by webhooks.
  RPO-3.3: the pull request events of an Azure DevOps connection's service hooks wake with the reason `azure_devops_event` and the
  actor `azure_devops:<delivery id>`; the `repo` is `organisation/project/repository`, as people see the names.
  RPO-4: those of a Bitbucket connection's webhook, with what people say about a pull request, wake with the reason
  `bitbucket_event` and the actor `bitbucket:<delivery id>`; the `repo` is `workspace/repository`.
- **At most once per workspace per 5 minutes** (`runner.github_wake:<workspace id>` in the rate-limit store, counted
  only when it woke): a busy repository never keeps a workspace from its idle stop. A held-back wake logs
  `runner_github_wake_limited`.
- A start PLT-07 does not allow (quota, a failed workspace, an owner who left) is logged `runner_github_wake_refused`
  with the reason and never fails the job; a database error fails it, and the queue's retry is safe (the workspace
  is then running already, or held back). RUN-08 reads the pull requests again after a wake.
- **A workspace that runs is told** (LST-6). The same events note their time at the watch, and the answer to the next heartbeat
  names those pull requests in `changedPullRequests: [{ repo, number }]`, which the runner then reads at once. So a thread hears of a
  review, a comment or a red check within about half a minute, and not at its runner's own next look, up to two minutes later. A pull
  request is named once nothing more has happened to it for 5 seconds, because a review writes its comments one by one; a check that
  only begins does not count. The end of our own automatic review counts as well, so this holds at hosts without a webhook too. The
  runner goes on looking by itself, so an answer that is lost costs nothing but the time.

`runner_github_wakes_total{outcome}` counts `woken`, `limited` and `refused`.

### git-credentials

`POST /internal/v1/runner/git-credentials` with `{ "repositoryIds"?: [...], "use"?: "read" | "talk" }` (RUN-03 asks before each fetch or push,
and when a token is near its end):

```json
{ "credentials": [{ "provider": "github", "host": "github.com", "apiUrl": "https://api.github.com", "username": "x-access-token",
  "token": "ghs_…", "expiresAt": "…", "repositories": ["acme/app"], "botLogin": "nexgile[bot]",
  "commitIdentity": { "name": "nexgile[bot]", "email": "…+nexgile[bot]@users.noreply.github.com" } }] }
```

- One entry per GitHub installation of the workspace's repositories (not removed), at most 20 (more: 409
  `conflict`, `details.reason: too_many_installations`). Each token is PLT-05's `installationToken` with the `runner`
  permission set, narrowed to those repositories; `git.token.issued` names the runner instance (actor `runner`).
- `repositoryIds` picks a subset (case does not matter, repeats are ignored). Any id that is not one of the
  workspace's repositories answers 403 `forbidden` (`details.reason: repository_not_in_workspace`) before GitHub is
  called, and logs `runner_git_credentials_refused`. An empty list, or a workspace whose repositories were all
  removed, answers `{ "credentials": [] }`.
- `use` asks for less, of GitHub's installations alone (PRQ-6): `read` gives tokens that read the repositories (set
  `runner_read`), `talk` those that also write pull requests and issues and still not the repository (`runner_talk`). A
  session whose commits stand in a person's name works with these ([person-git-tokens.md](../security/person-git-tokens.md)).
- `host` (with its port when it has one, as Git's credential protocol sends it) and `apiUrl` are `GITHUB_WEB_URL` and
  `GITHUB_API_URL` as the runner reaches them (the provider's `reachableFromRunner`), so `host` always matches the
  `cloneUrl` hosts of `register`.
- Without the GitHub App: 503 `unavailable` (`github_app_not_configured`). GitHub errors map as on the user routes
  (PLT-05's `githubUnavailable`: 503 with `Retry-After` while GitHub is down or rate limited, 409 when the
  installation is suspended or gone, 404 when a repository is no longer in its installation).
- PLT-06: one more entry per GitLab or generic connection of the workspace's repositories (the 20 counts them too),
  `{ "provider": "gitlab" | "generic", "host", "username", "token", "expiresAt" (null when it never expires),
  "repositories", "baseUrl", "scopes" }` with no `apiUrl` or bot: the connection's stored token, for that workspace's
  repositories of the connection only, and only while its state is `valid` and `expiresAt` has not passed. `host` is
  `hostname`, or `hostname:port` for a port other than 443; RUN-03's credential helper must answer only for that exact
  host. `baseUrl` is the connection's URL with its sub-path, `scopes` the token's recorded scopes (RUN-19). Audited
  `git.token.issued` with the provider and host. The runner uses them since RUN-19
  ([git-hosts.md](git-hosts.md#runners)).
- RUN-19: a connection whose token is not valid or has expired is listed in `unavailable`, `[{ "provider", "host",
  "repositories", "reason": "credential_invalid", "message" }]` (present only when not empty, at most 20), and logs
  `runner_git_credentials_unavailable`; the rest of the answer is unaffected. Before RUN-19 it made the whole answer
  409 `conflict`.
- RUN-19: `register` and `GET workspace` list GitLab and generic repositories with `provider` (absent for GitHub's,
  as before). Their `fullName` is the project path (`group/subgroup/project`) and their `mountPath`
  `/data/workspace/<fullName>`, or `/data/workspace/<host>/<fullName>` when that path equals or contains a GitHub
  repository's (compared case-insensitively).

### protector-key

`GET /internal/v1/runner/protector-key` answers PLT-09's `workspaceProtectorKey`: `{ keyId, key, previous: [{ keyId,
key }] }`, the keys base64 (32 bytes), the retired ones newest first (at most 100), so RUN-04 can read a credential
file written before a rotation and write it again with the current key. The heartbeat's `protectorKeyId` says when to
ask again. Each answer is audited `runner.protector_key_delivered` with `current_id` and `previous_ids` (the key ids,
never a key). A workspace without a protector key answers 503 `unavailable` (`protector_key_missing`).

### secrets

`GET /internal/v1/runner/secrets` answers `{ env, platformEnv, version }`, read in one transaction:

- `env`: the organisation's secrets shared with workspaces, then the workspace's own; the workspace's wins on an equal
  name. Expired secrets are left out. These are the customer's, and the runner hands them to agent commands. A workspace that an
  agent of the platform works in (`specs_agent`, `studio_agent`) gets none of the organisation's: people who may ask that agent
  need not be people who may have the secrets.
- `platformEnv`: the platform secrets that are set (PLT-09's `PLATFORM_SECRET_NAMES`, the built-in OAuth client values
  of hosted source sign-in, under the names the engine reads). They belong to the platform, so they are never in `env`:
  the runner keeps them for its engine and never gives them to a command or a file (RUN-04's `platformEnv()`). A
  workspace secret with the same name is the customer's own and stays in `env`. (Until #406's fix they were part of
  `env`, which put them in every agent command's environment.)
- `version`: the heartbeat's `secretsVersion` of the same moment (`sv_…`, a hash of the chosen secrets' ids and change
  times and of the platform secrets), so the runner refetches only when it changes.
- `secret.delivered` (the names of `env`, at most 200, and their count, plus `platform_names` when `platformEnv` has
  any; never a value) is written once per runner instance and version: the first answer inserts a `runner_deliveries` row, a repeat finds it. A value that fails to decrypt fails
  the whole answer (503), never a partial one.

### events

`POST /internal/v1/runner/events` with `{ "events": [ … ] }` (1 to 100) answers `{ accepted, rejected: [{ id,
reason }] }`. An event is `{ id, type, at, userId?, sessionId?, threadId?, projectSlug?, title?, data }` (`RunnerEvent` of
`@nexgile/platform-client/internal`); it never names an organisation or workspace (those come from the credential,
and such a field is `invalid_data`). Each event is judged on its own:

| Reason | When |
|---|---|
| `unknown_type` | `type` is not in `RUNNER_EVENT_TYPES` (a runner newer than the platform) |
| `too_large` | `data` is over 8 KiB as JSON (`RUNNER_EVENT_DATA_MAX_BYTES`) |
| `invalid_data` | the envelope or `data` does not match its schema, the event names an organisation or a workspace, or a sink failed |

- A field that this release does not know, in the envelope or in `data`, is left out before anything stores or reads the event
  (`knownOfRunnerEvent`, log `runner_event_later_fields` with the names of the fields alone). A runner never sends a rejected
  event again, and one that is newer than the platform would lose each change of its threads otherwise. The schemas stay
  strict, so a field that nobody declared, such as message or tool content, is never kept.
- `id` (a UUID) is the event's idempotency key in its workspace: sending it again is accepted and stores nothing new;
  the same id in another workspace is another event. Accepted events are stored in `runner_events` (`{ sessionId,
  threadId, title, data }` as `payload`, kept 30 days) and handed to the sinks of their type, each event in its own
  transaction with them. A sink that throws rolls that event back and rejects it (`invalid_data`, log
  `runner_event_rejected` with `sink_failed: true` and the error message with secrets redacted, cut to 300
  characters); the others are kept. The runner never sends a rejected event again, so what is no fault of the event does
  not reject it: an event whose sink gave way to another transaction (a deadlock, for example) is taken again at once, up
  to 4 times (`runner_event_again`). When that does not help, when a sink finds the database away, and on a database error
  outside the sinks, the call fails (5xx) and the runner sends the batch again; what was stored before counts once. An
  event that fails so in a sink an hour after it happened is rejected after all, for those behind it wait for it.
- `userId` is kept only when that person may connect to the workspace (`workspace.connect`: its owner, editors and
  viewers); otherwise it is stored as null and `runner_event_user_dropped` is logged (never the value sent).
- At most 20 rejections are logged per call (`runner_event_rejected`), then one `runner_event_rejected_more` with
  the count.

**The registry.** `RUNNER_EVENT_TYPES` (`packages/platform-client/src/internal/runner-events.ts`) holds each type's
`data` schema: ids, codes and counts only.

| Type | `data` | Sinks today |
|---|---|---|
| `repository.trusted`, `repository.untrusted`, `repository.trust_files_changed` | RUN-05's trust record (repository, path, commit, files) | the first two become audit rows (PLT-10's `auditRunnerEventSink`) |
| `thread.finished`, `thread.failed` | counts and an error code | activity rows (PLT-10's `activityRunnerEventSink`); PLT-12 will notify |
| `thread.needs_you`, `thread.turn_finished`, `thread.coordinator_posted`, `thread.reminder`, `thread.resume_limit` | a reason, counts or a time | stored; PLT-12 will notify |
| `session.turn_finished` | model, counts; with the person who started the turn, the event's `title` is the chat's | stored; PLT-11 counts turns; the first page lists a person's last chats from it ([home.md](home.md)) |
| `session.committed` | commits that a chat made and pushed (PRQ-6): the repository, up to 50 hashes with their times, whose name stands on them (`person`, `bot`, `bot_with_person`) and why it is our bot's; `signed` when a commit has a signature (PRQ-7); the event's `userId` is the person, its `title` the chat's. Sent only while the organisation puts its people's names on commits, or signs them | `modules/git/person/commits.ts`: the last commits under Settings, Git |
| `task.finished` | task id, outcome, duration | activity rows |
| `task_start.changed` | how the run stands that a message to a task's address started (AUT-1): the message's id, the task, its thread or chat, a state, the cost | `cowork/task-starts/heard.ts`: the list of what came in for the task |
| `task_event.seen` | an event of GitHub that a scheduled task looks for itself, when the task has a check before a run begins (AUT-4, [only when](start-a-task.md#only-when)): the task, the kind of the event, its mark, and its fields as a trigger of the platform brings them, up to 6,500 bytes. The words of others in it go no further than the message | `cowork/task-checks/own-events.ts`: it is a message of the task, which the check looks at |
| `task_limits.reached` | a limit of a scheduled task skipped starts, or the task switched itself off ([task-limits.md](task-limits.md), AUT-5): the task, `kind` (`skipped`, `off`), why, which limit, how many, until when. The event's `title` is the task's name | `cowork/task-starts/limit-notices.ts`: a message to the owner of the workspace, and an audit row for `off` |
| `task_limits.changed` | the owner changed the limits of a task, raised them for the day or ended that: the task and the numbers, with the person | the same file: an audit row in their name |
| `workstream_goal.number` | how the goal of a workstream stands that numbers of the company map measure, or that it is over ([workstream-goals.md](workstream-goals.md), USE-6): what people call the workstream, the target, the numbers, with the person in whose name they are asked; no value | `company-map/watched-numbers/goals.ts`: the row behind the page of the number |
| `workstream_goal.changed` | a person set, changed, paused, resumed or ended the goal of a workstream ([workstream-goals.md](workstream-goals.md), AUT-7): ids, how it is measured, the target and the money of a week, with the person | `cowork/workstream-goals.ts`: an audit row in their name |
| `look_back.changed` | a person took a proposal of the look back at a chat over, said no to it or took it back, or turned the look back at every chat on or off ([look-back.md](look-back.md), WIS-6): where it goes to and the chat, with the person | `cowork/look-back.ts`: an audit row in their name |
| `containers.used` | what Docker and the system packages of the workspace used since the last one ([docker-in-a-workspace.md](docker-in-a-workspace.md), MCH-5): whether this machine can have Docker and why not, seconds, the most memory, the disk, the number and size of the packages. At a start with news, every 10 minutes while Docker runs, and when it ends | `containers/index.ts`: `workspace_containers` and `workspace_container_days`, for the settings and the usage page |
| `side_service.changed` | a person turned a database beside the workspace on or off, changed or emptied it (MCH-6) | [databases-in-a-workspace.md](databases-in-a-workspace.md): an audit row in the person's name. No password and no data |
| `containers.changed` | a person turned Docker off or on in the workspace, deleted what it keeps, or added or removed system packages | the same file: an audit row in their name |
| `work.refused` | an agent, a terminal or a schedule was kept from something, by a right that the person does not have or by a set of rules ([rule-sets.md](rule-sets.md#who-tried-it), LST-3): `by`, `what`, for a rule for the network the `host`, `typed` at a terminal; the event's person is whoever it worked for | `cowork/refused-work.ts`: the audit row `workspace.work_refused` |
| `usage.ai_tokens` | model, `connectionKind`, the four token counts, `costUsd` | stored; PLT-11 bills from it |
| `runner.warning` | a `code`; for `org_ai_connection_error` also `connectionSlug`, `errorCode` and `settingsVersion` | stored, for on-call; `org_ai_connection_error` sets the shared connection's last error (WEB-17's `aiConnectionErrorSink`, [organisation-ai.md](organisation-ai.md)) |

Adding a type: add its strict `data` schema to `RUNNER_EVENT_TYPES` (every string with a `max()`), a sample to
`packages/platform-client/test/internal/runner-events.test.ts`, and a row above. An older platform answers
`unknown_type` for it, and the runner drops it.

**Sinks.** `registerRunnerEventSink(types, sink)` (`event-sinks.ts`; it returns its remover) adds a sink for some
types, for PLT-11, PLT-12 and OPS-04. A sink gets the checked event and `{ tx, orgId, workspaceId, runnerInstanceId,
log }`, runs inside the transaction that stores the event (so it writes nothing when the event is a repeat), must
finish quickly and must not call the network: one that has work to do enqueues a job in `tx`. `createRunnerControl`
wires PLT-10's audit and activity sinks and WEB-17's shared-connection error sink itself, before the registered ones.

### file transfers

WEB-14 moves large files between a person's browser and the workspace through object storage
([files-in-the-browser.md](files-in-the-browser.md)); these five routes are the runner's half. No request carries more
than one part, `TRANSFER_PART_BYTES` (5 MiB, S3's smallest part), because Bun 1.3.10 takes a request body off the
socket before the handler reads it: platform-api's memory grows with the part size times the parts in flight, not
with the file. The schemas are in `packages/platform-client/src/internal/file-transfers.ts`; a transfer of another
workspace answers 404.

- **Importing an upload.** `GET …/content?offset=n` answers at most one part from `offset` (`application/octet-stream`,
  `Content-Length`), with `X-Transfer-Size` (the whole file), `X-Content-Sha256` (the SHA-256 the browser declared
  and `storage.verify` checked) and `X-Transfer-Name` (the file name the browser gave, percent-encoded). The runner reads piece after piece until it has `X-Transfer-Size` bytes, checks the
  hash, and reports `POST …/claimed { workspacePath, sha256 }`; the object is then deleted. An offset past the end is
  400 `offset_out_of_range`; a transfer that is not `stored` is 409 with the state.
- **Exporting a download.** `POST /internal/v1/runner/file-transfers { direction: 'download', fileName, sizeBytes,
  requestedBy }` (`requestedBy` a member of the workspace, else 403; at most 2 GiB, else 413) answers `{ id,
  partBytes, partCount }` and starts a multipart upload in the storage service. The runner sends each part with `PUT
  …/parts/:n`, the part's SHA-256 in `X-Content-Sha256`, exactly `partBytes` bytes (the last part what is left; an
  empty file is one empty part), in any order; sending a part again replaces it. A part of another length is 400
  `part_size`, a part number past `partCount` 400 `part_out_of_range`, a missing hash 400 `part_sha256_missing`, and a
  hash that does not match fails the transfer (422 `checksum_mismatch`) and drops its parts. `POST …/complete
  { sha256 }` joins the parts and, in one transaction, adds the `workspace_download` object (`ready`), marks the
  transfer `stored` and writes `workspace.file_downloaded`; a missing part is 409 `parts_missing` (send it, then
  complete again), and a second complete answers the same.
- The hourly `file_transfers.sweep` job expires transfers that did not finish within a day and drops the parts of a
  download that was still arriving.
- After every 16 MiB these routes move, and every 16 MiB storage reads while it checks an upload's hash, the process
  runs a full collection (`Bun.gc(true)`, about 25 ms, `storage/body-gc.ts`): Bun 1.3.10 frees body buffers only when
  its collector runs. With four imports and four exports of 90 MB at once this keeps
  platform-api about 30 MB above an idle process that has moved files before, and about 55 MB above a fresh one
  (`test/file-transfers.integration.ts`).

### films of cloud runs

CWK-5 sends the film of how the change of a cloud run was tried out ([run-in-cloud.md](../specs/run-in-cloud.md#how-your-application-is-started)): a video, a
picture for each result, and what was done, in words. The schemas are in `packages/platform-client/src/internal/run-films.ts`. A run of another
workspace, organisation or thread is 404.

- `POST …/run-films` names the run, its thread, the round and which try of it (`time`, `at`, as `work_item_thread.tried` says them), and answers what is
  still wanted: `{ id, video: { partBytes, partCount } | null, pictures: [place], arrived }`. The same film again goes on where it stopped. A film of
  a later try of the round takes the place of the one before; one of an earlier try is 409 `film_outdated`, and one of a run that was stopped 409 `run_ended`.
  When the storage of the organisation is full the film is kept without its video (`no_room`), and the run is not failed for it.
- `PUT …/pictures/:place` takes a JPEG of at most 2 MiB, and `PUT …/parts/:n` a part of the video, as a part of a download above. Both have the SHA-256 of
  the body in `X-Content-Sha256`.
- `POST …/complete` joins the parts, checks the SHA-256 of the whole video and shows it; a missing part is 409 `parts_missing`. A second one answers the same.
- The daily job `handoff.films.sweep` deletes videos whose days are over, films whose try was made again, what never arrived, and the files of deleted runs.

### Clean-up

The daily job `runner.control_cleanup` (`control-cleanup.ts`, registered by the worker role even without a runner
provider) deletes, in batches of 5,000 through `Db.system('retention.sweep')`: runner events received more than 30
days ago, credentials that expired or were revoked more than a day ago (a token that old is refused either way; once
its row is gone it answers `token_invalid`), `runner_deliveries` rows older than 30 days, and the `runner_watches` of
workspaces that were deleted. It logs `runner_control_cleanup` with the counts.

## Readiness

The reconciler makes a `starting` workspace `running` when the provider reports the runner running and every
readiness check passes (PLT-07). PLT-15 registers `registered`: the instance spent its bootstrap token in a
successful `register`. A provider whose runners do not register says `registers: false` (`FakeRunnerProvider` by
default; `new FakeRunnerProvider({ registers: true })` and `bootstrapTokenOf(workspaceId)` let a test register as
RUN-01 would) and passes the check at once. The Docker provider's runners register.

## Network

The internal listener (`PLATFORM_INTERNAL_HOST:PLATFORM_INTERNAL_PORT`, default `127.0.0.1:8081`) carries runner
credentials and deliveries of tokens, keys and secrets. It is never on a public address, and the public listener
answers 404 for every `/internal/` path.

| Environment | Expectation |
|---|---|
| `development` with the Docker provider | Runners reach the listener at `RUNNER_DOCKER_PLATFORM_URL` (default `http://host.docker.internal:<port>`). On Linux `host.docker.internal` is the bridge gateway (often `172.17.0.1`), so `PLATFORM_INTERNAL_HOST` must be that address, or a relay must listen there (the local stack's `container-gateway` relays 4101, [local-stack.md](local-stack.md)) |
| `test` | `FakeRunnerProvider`; tests call the internal app in-process, or serve it on the bridge gateway for the Docker stub |
| `staging` | As production; the rules below are checked only in `production` |
| `production` | A private network between platform-api and runners (D2). Startup stops when `PLATFORM_INTERNAL_HOST` is `0.0.0.0` or `::` without `PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES=1` (set together with OPS-02's network policy), and when the listener would serve plain HTTP without `PLATFORM_INTERNAL_TLS_CERT` and `PLATFORM_INTERNAL_TLS_KEY` or `PLATFORM_INTERNAL_PLAINTEXT_OK=1` (a private network the provider encrypts). The messages name the variables. mTLS comes with the production provider (D2, RUN-09) |

With `PLATFORM_INTERNAL_TLS_CERT` and `_KEY` set (PEM file paths, checked at startup), the internal listener serves
HTTPS only.

The other direction, platform-api to a runner's RPC endpoint ([Platform calls](#platform-calls-callrunner)), is
`ws://` with the Docker provider in development and test and `wss://` with the production provider (OPS-11). A `wss://`
runner's certificate is checked against `RUNNER_TLS_CA_FILE` (a PEM file of the authority that signs runner
certificates; read at startup, which stops when it cannot be read or holds no certificate), else against the
system's authorities. The check is never turned off: `WsRpcClient` asks Bun's WebSocket for it explicitly, because
Bun keeps `NODE_TLS_REJECT_UNAUTHORIZED=0` for the rest of a process once any code has used it, even after it is unset.

## What a runner may and may not do

- It may register once per instance, refresh its own session, read its own workspace, report heartbeats and send
  events, and get Git tokens, the protector key and the secrets of its own workspace.
- It acts only for the workspace and organisation of its credential; it can never name another one.
- It cannot use a user route (a runner token is not a session) and a user session cannot use a runner route.
- It never receives another workspace's repositories, keys or secrets, and Git tokens only for its own repositories
  (asking for any other is 403 before GitHub is called).
- Its events can never name a person who may not connect to its workspace: such a `userId` is dropped.

## Platform calls (callRunner)

A platform service (the specs agent, skills, the code index, handoff, privacy export, hosted source sign-in) reaches a
workspace's runner only through `callRunner` and `subscribeRunner` (`call-runner.ts`, `deps.runnerCalls`), never
through the gateway (PLT-08, which is for people):

```ts
// A service takes { callRunner, subscribeRunner } as a dependency (deps.runnerCalls in platform-api).
const answer = await runnerCalls.callRunner<{ jobId: string }>(
  { orgId, workspaceId },
  'specs:runAgentJob',                                  // a channel of the service's PLATFORM_SERVICES entry
  [{ specId, prompt }],                                 // the channel's arguments
  { service: 'specs-agent', actingFor: { userId }, timeoutMs: 30_000, wake: true },
)
for await (const finished of runnerCalls.subscribeRunner({ orgId, workspaceId }, 'specs:agentJobFinished', { service: 'specs-agent', actingFor: { automation: 'agent-jobs' }, signal })) {
  // each push of the channel (its argument, or the array of its arguments when there are several)
}
```

SAG-01's and SAG-09's `specs-agent` service (`sub: platform:specs-agent`) calls `workspaces:get`, `specs:runAgentJob`
and `specs:cancelAgentJob` (agent jobs, acting for the person who asked or the automation) and `specs:agentChatSend`
and `specs:agentChatCancel` (Ask the agent turns, acting for the person who asks); it receives `specs:agentJobFinished`
and `specs:agentChatEvent` (a turn's text as it comes, then its end), each only on the connection that asked
([specs-agent-chat.md](../runbooks/specs-agent-chat.md)). TST-4's test agent goes through the same service:
`specs:runTestExecution` runs one execution of a test run in the run's kept session and browser (recorded, then a
final screenshot), `specs:cancelTestExecution` stops it, `specs:testExecutionEvidence` reads its recording and
screenshot in parts (base64, at most 4 MiB each), `specs:releaseTestExecutionEvidence` deletes them once stored and
`specs:closeTestRun` ends the run's session; `specs:testExecutionFinished` brings each execution's end and its evidence
list, only to the connection that asked (`packages/shared/src/specs/test-execution-runner.ts`). For #793's Test
accounts tab, `specs:testAccountsFile` reads the agent workspace's `.nexgile/browser.json` (its content, sha256 and the
accounts and secret names it uses, never a value) so that a project admin can approve it.

HND-02's `handoff` service (`sub: platform:handoff`) calls `workspaces:get`, `threads:startWorkItemThread`,
`threads:stopThread` and `threads:getProject`, acting for the person who asked for the cloud run; it receives no
pushes (a run's thread reports back through the runner events `work_item_thread.changed`, whose `stopReason` is also
`ai_limit`, `ai_failed` or `ai_budget` while a thread at work waits to ask its AI model again, and, for a run that was
asked for its steps, `work_item_thread.steps`: how each step of the round stands, with counts, a sentence each and what
it cost, and once the thread has reported what the second agent's checks left for the person, never a file's text, and `work_item_thread.tried`: how its change was tried out in the running application, with
a result, a sentence and the second of the recording for each "Done when" line;
[handoff-cloud-runs.md](../runbooks/handoff-cloud-runs.md)).

DOR-1's `cowork-doors` service (`sub: platform:cowork-doors`) calls `workspaces:get`, `threads:startOutsideThread`,
`threads:sendToOutsideThread`, `threads:readOutsideThread` (DOR-2: its chat in pages, or the files that it changed; CLI-2: its patch, its steps and what it asks; such a call never wakes
a workspace), `threads:stopThread` and `threads:getProject`, acting for the person who started the thread from outside the app, or who
reads it. It receives no pushes: such a thread reports back through the runner event `outside_thread.changed`, with its state,
its question or its last report (secrets masked, 8 KiB at most), its pull request (or `changedNothing`: none will follow) and what it cost
([threads-from-outside.md](threads-from-outside.md)).

EVR-1's `push` service (`sub: platform:push`) calls `threads:getWait` and `threads:answerWait`: what a thread waits for,
asked when the message to a person's phone is sent (the platform keeps no word of it), and one of the answers that the
question suggests, by its place, acting for the person who pressed it. It receives no pushes; that a thread does not wait
any more comes as the runner event `thread.wait_over` ([on-the-phone.md](on-the-phone.md)).

Each call:

1. is refused before any network call (`RunnerCallError` `refused`) when the service is not a key of
   `PLATFORM_SERVICES` (`detail: service_unknown`), the channel is not in its `channels` (`channel_not_allowed`; a
   subscription: not in its `pushes`, `push_not_allowed`), `actingFor` is neither `{ userId: <user id> }` nor `{
   automation: <id> }` (1 to 180 letters, digits, `.`, `_`, `:` or `-`; `acting_for_invalid`), or `timeoutMs` is not 1
   ms to 10 minutes (`timeout_invalid`). `subscribeRunner` throws these at once;
2. with `wake` (the default) asks PLT-07's `ensureRunning(orgId, workspaceId, 'platform_call')`, which starts a
   stopped workspace (audited `workspace.started`, `reason: platform_call`, actor `system` `platform:<service>`) and
   waits for it up to `RUNNER_START_TIMEOUT_SECONDS`; with `wake: false` a workspace that is not running now answers
   `workspace_unavailable` (`not_running`) and is left as it is, and with `wake: 'unless_stopped'` only one that a
   person stopped is, which the start checks under the workspace's lock (the report of a thread's machine);
3. connects to the runner's RPC endpoint (from the provider) with a `WsRpcClient` and a platform-call token, or reuses
   the open connection of the same runner instance, service and `act.sub`; callers that ask while that connection is
   still being opened share it too, so a subscription and the call made right after it are on one connection (a
   runner answers some calls with a push to the connection that asked, such as SAG-01's `specs:agentJobFinished`). The
   call is sent only when that subscription listens, or could not be opened: a runner that has the answer already (a job
   asked for again after a restart of the platform) pushes it in the same moment. A connection never reconnects by itself
   (a token is used once at the runner) and is closed after 60 s without a call or a subscription. A runner opens
   its RPC listener a moment after it registers and answers health (RUN-01's runner loads its engine first; about a
   second after the workspace is `running` in the live check), so during the first 30 s after the instance became
   ready (`RUNNER_WARMUP_MS`, from `runner_instances.ready_at`) a connection refused before the handshake (`network`)
   is opened again with a new token, waiting 100 ms and doubling to 1 s. Nothing was sent, so this is safe. Later, a
   refused connection is `disconnected` at once;
4. answers within `timeoutMs` (default 30 s, counted from when the runner is reached), or rejects. A call whose time
   ran out while its connection opened is never sent.

`callRunner` never retries a call it sent: a runner channel may not be idempotent, so the service decides. `RunnerCallError.reason`
(`code: runner_call_failed`), which the service maps to its own answer:

| Reason | When | `detail` |
|---|---|---|
| `refused` | the checks above; the runner refused the handshake or the channel | `service_unknown`, `channel_not_allowed`, `push_not_allowed`, `acting_for_invalid`, `timeout_invalid`; `handshake_refused`, `protocol`; the runner's code (`NOT_OFFERED_IN_CLOUD`, `FORBIDDEN_ROLE`, `CHANNEL_NOT_FOUND`, `AUTH_FAILED`, `CAPABILITY_UNAVAILABLE`) |
| `workspace_unavailable` | not running and not woken, or the start failed or timed out; nothing was sent | PLT-07's reason: `not_running`, `not_found`, `deleted`, `failed`, `quota`, `timeout`, `owner_left`, `no_provider` |
| `timeout` | no answer within `timeoutMs` | |
| `disconnected` | the runner could not be reached, the connection was lost, or platform-api is shutting down | `network`, `close_<code>`, `idle`, `shutdown`, `endpoint_invalid`, `tls_ca_unreadable` |
| `runner_error` | the runner's handler answered with an error | its code (`HANDLER_ERROR`, `DISK_FULL`, …) |

**The token** (`typ: nexgile-platform-call+jwt`, EdDSA, signed with PLT-09's `signWithPlatformKey`, the `kid` of the
JWKS; one per connection) carries `PlatformCallClaims` (`@nexgile/platform-client/internal`):

```json
{ "iss": "<PLATFORM_PUBLIC_URL>", "aud": "nexgile-runner:<workspace id>", "sub": "platform:specs-agent", "act": { "sub": "<user id>" },
  "org": "<organisation id>", "ws": "<workspace id>", "rid": "<runner instance id>", "scope": "platform_call",
  "jti": "<uuid>", "iat": 1764460800, "exp": 1764460860 }
```

`act.sub` is the person's id or `automation:<id>`; `exp - iat` is 60 s. RUN-01 checks the signature against the JWKS,
`typ`, `iss`, `aud`, `ws`, `rid` (its own instance), that `jti` was not used, and that the service is in the same
`PLATFORM_SERVICES`; the connection may then call only the service's `channels` and receives only its `pushes`, and
the runner logs `act.sub`. The handshake names no workspace: the runner serves one engine workspace, so it gives the
connection that one (OPS-07), and a channel that reads the request's workspace (`sessions:export`) answers as it does
for a person after `window:switchWorkspace`.

### Adding a service's allow-list entry

`PLATFORM_SERVICES` (`packages/platform-client/src/internal/platform-services.ts`) maps each service to `{ channels,
pushes }`, and both sides read it: platform-api refuses anything else before a call, the runner at the handshake and
on each request. It holds `test` (`test:echo`, `test:tick`, for tests only), `source-oauth`, `privacy-export`,
`specs-agent` and the other services listed there. An issue that needs a platform call adds or extends its own entry in
its own change, with:

1. the entry: the service name in lower case with `-` (it becomes `sub: platform:<service>`) and the runner channels
   it calls and pushes it receives, which RUN-10's cloud channel table must offer to the platform role;
2. its service code taking `{ callRunner, subscribeRunner }` as a dependency, with `deps.runnerCalls` in
   platform-api;
3. its unit tests with `createFakeRunnerCalls({ services? })` (`apps/platform-api/test/helpers/fake-runner-calls.ts`):
   it records every call (`kind`, `target`, `service`, `channel`, `args`, `actingFor`, `wake`, `timeoutMs`), answers a
   channel with `onCall(channel, handler)` (default `{}`; a handler may throw a `RunnerCallError` to play a failure),
   refuses exactly as `callRunner` does, and `push(channel, payload, target?)` reaches the open subscriptions of the
   channel;
4. the updated expectation in `packages/platform-client/test/internal/platform-services.test.ts`.

The test runner of `apps/platform-api/test/helpers/test-runner.ts` (a `WsRpcServer` on 127.0.0.1 that records each
handshake token and answers `test:echo` and `GET /health`) stands in for a real runner behind `FakeRunnerProvider`'s
`endpoint` option.

## Adding a runner route

Another issue that adds a route under `/internal/v1/runner/` (WEB-14's file transfers, WEB-16's `source-sign-ins`,
WEB-17's `ai-settings`) defines it with `auth: 'runner'`, `scope: 'none'` and `maxBodyBytes` (or PLT-01's `rawBody`
for a streamed body), and its handler uses `runnerRoute` (`control-handlers.ts`) as its `authz`, `runnerPrincipal(ctx)`
for the instance, workspace and organisation, and a `rateLimit` with `key: 'runner'`. It adds an `exempt` entry to
`test/isolation-fixtures.ts` naming its integration test, which must show that a token of one workspace cannot reach
another's data.

## How RUN-01 uses the schemas

`@nexgile/platform-client/internal` exports `RUNNER_ROUTES` (also in `ROUTES`), the request and response schemas
(`RunnerRegisterRequest`, `RunnerRegisterResponse`, `WorkspaceInfo`, `RunnerRefreshRequest`,
`RunnerRefreshResponse`, `RunnerHeartbeat`, `RunnerHeartbeatResponse`, `GitCredentialsRequest`,
`GitCredentialsResponse`, `ProtectorKeyResponse`, `WorkspaceSecretsResponse`, `RunnerEventsRequest`,
`RunnerEventsResponse`, `RUNNER_EVENT_TYPES` and `runnerEventRejection`), `RUNNER_PROTOCOL_VERSION`,
`RUNNER_AUTH_REFUSALS` and `RunnerAuthRefusalDetails`. RUN-01's `createPlatformApi` sends the token as a bearer
token, retries 5xx and network errors with backoff and never a 4xx, and checks every answer with its schema.

The runner stub (`apps/platform-api/test/fixtures/runner-stub/stub.ts`, rebuilt with `docker build -t
nexgile/runner-stub:dev apps/platform-api/test/fixtures/runner-stub`) is the smallest client: it registers (prints
`registered <runnerInstanceId>`, or `register refused <status>` and exits 1; a network error or 5xx prints `register
failed …` and retries), heartbeats every `heartbeatSeconds` (`heartbeat 200 running`), stops after a 401 (`heartbeat
refused 401`) and keeps answering health, and never prints a token. `GET /stub` on its health port shows its state and
`POST /stub` with `{ busy, activeClients, nextWakeAt, diskFull }` changes what it reports (tests).

## Observability

- Metrics: `runner_platform_calls_total{service,channel,outcome}` (outcome `ok`, a `RunnerCallError` reason, or
  `subscribed`; `service="unknown"` and `channel="other"` for names outside `PLATFORM_SERVICES`),
  `runner_github_wakes_total{outcome}`, `runner_register_total{outcome}` (`ok` or a refusal reason), `runner_credentials_refused_total{reason}`,
  `runner_heartbeat_age_seconds` (the oldest last heartbeat among running workspaces, from readiness when none came
  yet; set by every idle check), `runner_events_total{type}` (events stored for the first time) and
  `runner_events_rejected_total{type,reason}` (`type="unknown"` for a type not in the registry), and PLT-05's
  `github_tokens_issued_total{permission_set="runner"}`.
- Log events: `runner.platform_call` (one per call: `platform_service`, `channel`, `org_id`, `workspace_id`,
  `runner_instance_id`, `acting_for`, `duration_ms`, `outcome`, `detail`; a subscription logs `subscribed` and
  `closed` or why it ended), `runner_subscription_dropped`, `runner_watch_dropped`, `runner_github_wake`,
  `runner_github_wake_limited`, `runner_github_wake_refused`, `runner_registered`, `runner_auth_refused`,
  `runner_disk_full`, `runner_protector_key_missing`, `disabled_features_source_failed`,
  `runner_git_credentials_refused`, `runner_event_again`, `runner_event_rejected`, `runner_event_rejected_more`,
  `runner_event_user_dropped`, `runner_control_cleanup`. A token is never logged.
- Audit: `runner.registered`, `runner.register_refused`, `runner.token_refreshed`, `runner.protector_key_delivered`,
  `secret.delivered`, `git.token.issued` with `runner_instance_id`, and `workspace.started` with reason
  `platform_call` or `github_event` ([audit-log.md](audit-log.md)).
- Alerts for OPS-04: `runner_register_total{outcome!="ok"}` above 5 in 10 minutes; `runner_heartbeat_age_seconds`
  above 120; `runner_platform_calls_total{outcome="timeout"}` above 5% of one service's calls over 15 minutes.
- On-call follows one runner by its instance id: `runner.registered`, the `runner_heartbeats` row and
  `runner_auth_refused` lines.

```sh
bun -e "import {SQL} from 'bun'; const s = new SQL('postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile'); console.log(await s.unsafe('select runner_instance_id, busy, at from runner_heartbeats')); process.exit(0)"
```

## Tests

- `src/modules/runners/credentials.test.ts`: token format, hashing, expiry, single use, refresh overlap.
- `src/modules/runners/events.test.ts` and `deliveries.test.ts`: the event intake (each rejection, the log cap,
  idempotency, the userId rule, sinks that throw) and the delivery rules (the host as the runner reaches it, 403 before
  GitHub, 503 without the App).
- `packages/platform-client/test/internal/runner-control.test.ts` and `runner-events.test.ts`: every request and
  response schema, the routes, and a sample and the refusals of every event type.
- `test/runner-control.integration.ts`: every route and refusal, the refresh overlap, I1 after I2, heartbeats, idle,
  disabled features, limits, the public 404, isolation between workspaces and organisations; Git credentials against
  the fake GitHub (the token reaches exactly the repositories answered), the protector key and its rotation, secrets
  with the platform secrets and `secret.delivered` once per version, events with their sinks, audit and activity
  rows, the clean-up job; and the scan for runner tokens and every value handed out in logs, audit, activity, events
  and jobs.
- `src/modules/runners/call-runner.test.ts`: `callRunner` and `subscribeRunner` against the test runner (the answer,
  the token's header and claims verified with the key, every refusal before a connection, the timeout, a start that
  fails, `wake: false`, the runner's refusals and errors, a lost connection, reuse and the idle close, `wss://` with
  and without `RUNNER_TLS_CA_FILE`); `watches.test.ts`: the watch rules and the pull request numbers of each event;
  `test/helpers/fake-runner-calls.test.ts`; `packages/platform-client/test/internal/platform-services.test.ts`;
  `packages/server-core/src/transport/__tests__/client-tls.test.ts` (`WsRpcClient`'s `tlsCa`).
- `test/runner-control.integration.ts` (M3): `callRunner` through PLT-07's real start with the platform's signing key
  (checked against the JWKS), the `workspace.started` row, the timeout, a failed and a failing start, `wake: false`,
  another organisation, subscriptions; heartbeat watches; GitHub wakes through the real webhook route and job
  (`acme-dev/hello-world#7`, once per 5 minutes, triggers, a detached repository).
- The heartbeat load test, `bun apps/platform-api/test/load/heartbeats.ts --runners 1000 --minutes 5` with
  TEST_DATABASE_URL: platform-api (role `api`, the PostgreSQL rate-limit store) and PostgreSQL on one machine, 1,000
  registered runners every 30 s (about 33 per second). It prints the handling p95 (from platform-api's request log;
  limit 20 ms) and the end-to-end p95 (limit 50 ms), and exits 1 when one is over or a heartbeat fails.
- `test/runner-stub.integration.ts`: the stub on the Docker provider against a real internal listener (skipped with
  the reason when `docker info` fails), with create and wake times (`RUNNER_TIMING_RUNS`, default 3).
- `test/server.test.ts` and `src/config.test.ts`: the HTTPS listener and the production transport rules.
