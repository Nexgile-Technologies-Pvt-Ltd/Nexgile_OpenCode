# Runner control channel

A runner proves to platform-api which workspace it serves before it gets anything, and then tells platform-api how it
is doing. This page covers the runner's credentials and the internal API under `/internal/v1/runner/` (PLT-15). The
code is `apps/platform-api/src/modules/runners/` (`credentials.ts`, `control.ts`, `control-handlers.ts`,
`heartbeat.ts`); the schemas are in `@nexgile/platform-client/internal` (`packages/platform-client/src/internal/`).

PLT-15 lands in three milestones. This page describes what is in place:

| Milestone | Routes and parts |
|---|---|
| M1, credentials and liveness (done) | `register`, `workspace`, `refresh`, `heartbeat`, the JWKS, the readiness check `registered`, `runnerBusy`, `registerDisabledFeaturesSource`, the transport rules |
| M2, deliveries and events | `git-credentials`, `protector-key`, `secrets`, `events`, the event sinks, the clean-up of old credentials and events |
| M3, platform calls and wakes | `callRunner`, `subscribeRunner`, `PLATFORM_SERVICES`, the watches of `watchedPullRequests` and `githubTriggers` and the wakes on GitHub events |

Until M2 lands, a runner that calls one of the M2 routes gets 404.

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
  request never names them: a query string, header or body field that does is ignored or refused by the strict
  schemas. PLT-07's stop, delete and crash handling revoke every token of the instance (`stopInstance`), so a token
  of instance I1 answers 401 `instance_stopped` once the workspace runs as I2.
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

Each refusal logs `runner_auth_refused` (route, reason, instance and workspace id when known; never the token) and
counts `runner_credentials_refused_total{reason}`. On `register` it also writes the audit row
`runner.register_refused` (organisation and instance when the token was found, otherwise organisation null and an
anonymous actor) and counts `runner_register_total{outcome=<reason>}`. RUN-01's client reads the reason from
`error.details.reason` (`apps/cloud-runner/src/platform-api.ts`).

## Routes

All runner routes are `auth: 'runner'`, `scope: 'none'`, on the internal listener only, with `POST` bodies strict and
at most 1 MiB (`RUNNER_MAX_BODY_BYTES`). Limits are counted per runner instance. Answers that carry a token are
`Cache-Control: no-store`.

| Route | Credential | Limit | Audit |
|---|---|---|---|
| `POST /internal/v1/runner/register` | bootstrap | 5 per 10 minutes | `runner.registered`, `runner.register_refused` |
| `GET /internal/v1/runner/workspace` | session | 60 per hour | none (reads only) |
| `POST /internal/v1/runner/refresh` | session | 10 per hour | `runner.token_refreshed` |
| `POST /internal/v1/runner/heartbeat` | session | 6 per minute | none (state, not a setting) |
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
  "settings": { "heartbeatSeconds": 30, "idleStopMinutes": 30 }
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
| `busy`, `busyReasons` (≤ 20, ≤ 40 characters each) | RUN-08's busy state. `busy` or `activeClients > 0` moves `workspaces.last_active_at` to now and makes `runnerBusy` true, so the idle stop waits |
| `idleSince`, `lastActivityAt`, `uptimeSeconds`, `busySessions` | stored for on-call |
| `activeClients` | connections the runner has (counts as in use) |
| `nextWakeAt` | RUN-08's earliest scheduled work: becomes `workspaces.next_wake_at`, so PLT-07 wakes the stopped workspace then (reason `scheduled`). A time already passed, or null, clears it |
| `watchedPullRequests`, `githubTriggers` | the wakes on GitHub events (M3; accepted and not used yet) |
| `diskFull` | writes one `runner.warning` activity (`{ warning: 'disk_full', runnerInstanceId }`) per instance and logs `runner_disk_full` once; nobody is notified (RUN-09 owns disk limits) |
| `credentialKeyId` | the key id RUN-04's credential file is encrypted with (stored; PLT-09 retires a key once no runner reports it) |
| `version` | the runner's version |

`runner_heartbeats` keeps the latest heartbeat per instance, and `runner_instances.last_heartbeat_at` its time. The
answer:

```json
{ "desiredState": "running", "secretsVersion": "sv_…", "repositoriesVersion": "rv_…", "protectorKeyId": "wk_v1_0f4e7d1c", "disabledFeatures": ["cloud.tasks.start"] }
```

- `desiredState: 'stopped'` tells the runner to drain (RUN-08 finishes or saves its work, then exits) before the
  provider's stop arrives.
- `secretsVersion` changes when a secret the workspace receives is added, changed, removed or expires;
  `repositoriesVersion` as above; `protectorKeyId` is the workspace's current protector key. The runner refetches only
  when one changes (RUN-03, RUN-04). A workspace without a protector key answers 503 `unavailable`
  (`details.reason: protector_key_missing`) and logs `runner_protector_key_missing`.
- `disabledFeatures` comes from `registerDisabledFeaturesSource(source)` (`heartbeat.ts`): OPS-16 registers its flag
  evaluation there, `(orgId, workspaceId) => Promise<readonly string[]>`, so a kill switch such as
  `cloud.tasks.start` reaches the runner within one heartbeat. With no source the field is left out. A source that
  throws or takes longer than 500 ms gives the organisation's last list (kept in memory, at most 10,000
  organisations; `[]` when there is none) and logs `disabled_features_source_failed`. Keys are deduplicated, empty
  ones dropped, at most 200 of at most 100 characters.

**Lock order.** A heartbeat changes the workspace row first (only when it is in use or its wake time changed), then
the instance row, as the reconciler does, so the two never wait on each other in a circle.

### runnerBusy and the idle stop

`runnerBusyFrom(db, now)` is PLT-07's `WorkspaceActivitySource.runnerBusy`, registered by `main.ts`: the active
instance's last heartbeat, busy when it reports `busy` or a client, and null (unknown, which keeps the workspace
running) when there is none or it is older than 90 s. The provider's status decides whether a silent runner crashed
([workspaces-and-runners.md](workspaces-and-runners.md#idle-stop-and-scheduled-wakes)).

## Readiness

The reconciler makes a `starting` workspace `running` when the provider reports the runner running and every
readiness check passes (PLT-07). PLT-15 registers `registered`: the instance spent its bootstrap token in a
successful `register`. A provider whose runners do not register says `registers: false` (`FakeRunnerProvider` by
default; `new FakeRunnerProvider({ registers: true })` and `bootstrapTokenOf(workspaceId)` let a test register as
RUN-01 would) and passes the check at once. The Docker provider's runners register.

## Network

The internal listener (`PLATFORM_INTERNAL_HOST:PLATFORM_INTERNAL_PORT`, default `127.0.0.1:8081`) carries runner
credentials and, from M2, deliveries of tokens and secrets. It is never on a public address, and the public listener
answers 404 for every `/internal/` path.

| Environment | Expectation |
|---|---|
| `development` with the Docker provider | Runners reach the listener at `RUNNER_DOCKER_PLATFORM_URL` (default `http://host.docker.internal:<port>`). On Linux `host.docker.internal` is the bridge gateway (often `172.17.0.1`), so `PLATFORM_INTERNAL_HOST` must be that address, or a relay must listen there (the local stack's `container-gateway` relays 4101, [local-stack.md](local-stack.md)) |
| `test` | `FakeRunnerProvider`; tests call the internal app in-process, or serve it on the bridge gateway for the Docker stub |
| `staging` | As production; the rules below are checked only in `production` |
| `production` | A private network between platform-api and runners (D2). Startup stops when `PLATFORM_INTERNAL_HOST` is `0.0.0.0` or `::` without `PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES=1` (set together with OPS-02's network policy), and when the listener would serve plain HTTP without `PLATFORM_INTERNAL_TLS_CERT` and `PLATFORM_INTERNAL_TLS_KEY` or `PLATFORM_INTERNAL_PLAINTEXT_OK=1` (a private network the provider encrypts). The messages name the variables. mTLS comes with the production provider (D2, RUN-09) |

With `PLATFORM_INTERNAL_TLS_CERT` and `_KEY` set (PEM file paths, checked at startup), the internal listener serves
HTTPS only.

## What a runner may and may not do

- It may register once per instance, refresh its own session, read its own workspace and report heartbeats.
- It acts only for the workspace and organisation of its credential; it can never name another one.
- It cannot use a user route (a runner token is not a session) and a user session cannot use a runner route.
- It never receives another workspace's repositories, and from M2 only Git tokens for its own repositories.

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
`RunnerRefreshResponse`, `RunnerHeartbeat`, `RunnerHeartbeatResponse`), `RUNNER_PROTOCOL_VERSION`,
`RUNNER_AUTH_REFUSALS` and `RunnerAuthRefusalDetails`. RUN-01's `createPlatformApi` sends the token as a bearer
token, retries 5xx and network errors with backoff and never a 4xx, and checks every answer with its schema.

The runner stub (`apps/platform-api/test/fixtures/runner-stub/stub.ts`, rebuilt with `docker build -t
nexgile/runner-stub:dev apps/platform-api/test/fixtures/runner-stub`) is the smallest client: it registers (prints
`registered <runnerInstanceId>`, or `register refused <status>` and exits 1; a network error or 5xx prints `register
failed …` and retries), heartbeats every `heartbeatSeconds` (`heartbeat 200 running`), stops after a 401 (`heartbeat
refused 401`) and keeps answering health, and never prints a token. `GET /stub` on its health port shows its state and
`POST /stub` with `{ busy, activeClients, nextWakeAt, diskFull }` changes what it reports (tests).

## Observability

- Metrics: `runner_register_total{outcome}` (`ok` or a refusal reason), `runner_credentials_refused_total{reason}`,
  `runner_heartbeat_age_seconds` (the oldest last heartbeat among running workspaces, from readiness when none came
  yet; set by every idle check).
- Log events: `runner_registered`, `runner_auth_refused`, `runner_disk_full`, `runner_protector_key_missing`,
  `disabled_features_source_failed`.
- Audit: `runner.registered`, `runner.register_refused`, `runner.token_refreshed` ([audit-log.md](audit-log.md)).
- Alerts for OPS-04: `runner_register_total{outcome!="ok"}` above 5 in 10 minutes; `runner_heartbeat_age_seconds`
  above 120.
- On-call follows one runner by its instance id: `runner.registered`, the `runner_heartbeats` row and
  `runner_auth_refused` lines.

```sh
bun -e "import {SQL} from 'bun'; const s = new SQL('postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile'); console.log(await s.unsafe('select runner_instance_id, busy, at from runner_heartbeats')); process.exit(0)"
```

## Tests

- `src/modules/runners/credentials.test.ts`: token format, hashing, expiry, single use, refresh overlap.
- `packages/platform-client/test/internal/runner-control.test.ts`: every request and response schema and the routes.
- `test/runner-control.integration.ts`: every route and refusal, the refresh overlap, I1 after I2, heartbeats, idle,
  disabled features, limits, the public 404, isolation between workspaces and organisations, and the token scan.
- `test/runner-stub.integration.ts`: the stub on the Docker provider against a real internal listener (skipped with
  the reason when `docker info` fails), with create and wake times (`RUNNER_TIMING_RUNS`, default 3).
- `test/server.test.ts` and `src/config.test.ts`: the HTTPS listener and the production transport rules.
