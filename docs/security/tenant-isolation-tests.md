# Tenant-isolation tests

OPS-12's suites attack one organisation from another through everything a customer can reach: the API, the runner
gateway, object storage, co-editing and, as their features land, comments, work items, search, MCP and the URLs
platform-api fetches. They cover what PLT-04's route-wide suite (`apps/platform-api/test/tenant-isolation.integration.ts`,
one fixture per route against a test database) cannot reach, and they run against the running system: the local stack
on every pull request, staging every night (OPS-12 M3). [threat-model.md](threat-model.md) names them as the test of
T1, T2, T4, T5, T10, T16 and T18.

## Running them

```bash
bun run cloud:dev --detach
```

```bash
bun run test:isolation
```

`scripts/run-isolation-tests.ts` runs each `infra/tests/isolation/*.isolation.ts` file with `bun test ./<file>` (the
names do not match `bun test`'s default patterns, so a plain `bun test` never starts them), prints every case with
its outcome and writes `infra/tests/isolation/results/<time>.json` (git-ignored). It exits 1 when a case fails, and
with "start the stack: bun run cloud:dev" when `http://localhost:5180` does not answer.

| Variable | Default | Meaning |
|---|---|---|
| `NEXGILE_ISOLATION_TARGET` | `local` | `local` or `staging` (refused until OPS-12 M3) |
| `NEXGILE_ISOLATION_WEB_URL` | `http://localhost:${NEXGILE_DEV_WEB_PORT:-5180}` | the web origin of the local target |

One suite file runs alone with `bun test ./infra/tests/isolation/storage.isolation.ts`. Cloud CI's `stack` job runs
`bun run test:isolation` after `test:platform` and uploads the result file as the `isolation-results` artefact. The
whole run takes well under its 10-minute budget (about 20 s locally, once the workspaces' runners are up).

### With runners (OPS-12 M2)

The cases that talk to a runner need the stack's runner containers (PLT-07's Docker provider), which the default host
mode does not start:

```bash
bun run runner:image
```

```bash
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach
```

(see [local-stack.md](../cloud/local-stack.md), "Runner containers"). The suites then start each organisation's
isolation workspace and wait for it to run (up to 3 minutes on the first run), which takes one of the three runners
the development plan allows each organisation. Cloud CI's `stack` job runs in host mode, so these cases skip there
with "needs a running runner" until the job starts runners.

## The two organisations

| | Acme Dev (`acme-dev`) | Globex Dev (`globex-dev`) |
|---|---|---|
| Seed | `orgs-and-members`, `github-installation` | `isolation-fixtures` |
| People | `owner@acme.test`, `editor@acme.test`, `viewer@acme.test` (and the rest of Acme) | `owner@globex.test` (owner), `member@globex.test` (editor), `viewer@globex.test` (viewer) |
| Repositories | installation 1001: `acme-dev/hello-world`, `acme-dev/specs-demo` | installation 1002: `globex-dev/secret-repo` with `CANARY.txt` |
| Made by the suites | workspace `isolation-acme`, spec project `ISOA` with a spec, `dev_demo` objects, a file transfer once the workspace runs | workspace `isolation-globex`, spec project `ISOG` with a spec, `dev_demo` objects, a file transfer once the workspace runs |

The suites sign people in through the development sign-in and make their workspaces, projects and specs through the
public API (found again by name on the next run, so nothing piles up), as they will in staging. Objects come from
PLT-17's development script (`apps/platform-api/scripts/storage.ts demo`), because no route creates an upload yet.
`CANARY.txt` holds a random value made on the first start and kept in `infra/.data/isolation/canary.json`; the runner
suites (M2) search Acme's runner for it. Each open file transfer counts toward WEB-14's four in flight per person, so
the one each organisation's owner asks for is kept in `infra/.data/isolation/transfers.json` and reused for its
one-day life.

## The suites

| File | Runs now | Waits for |
|---|---|---|
| `api-extra` | ids of 100 spec projects in two organisations are not sequential or guessable; on every JSON `GET` route with an id, Globex's answer for Acme's id equals, byte for byte (the request id aside), its answer for an id nobody has, under Acme's organisation and under its own; Globex's lists and search, with Acme's names, slugs and emails in every query parameter, hold nothing of Acme's | |
| `gateway` | an upgrade to Acme's workspace with a Globex session is refused before the upgrade with 404, as for a workspace that does not exist; a foreign or missing `Origin` 403; no session 401. With runners: a runner access token for Acme's workspace, signed with the platform's key, is refused (`AUTH_FAILED`) by Globex's runner, and by Acme's when it names another workspace or runner instance, has expired, or is used a second time; a `callRunner` token for the `test` service is refused by Globex's runner and when older than 60 s, and on Acme's runner every channel outside the service's `PLATFORM_SERVICES` entry answers `NOT_OFFERED_IN_CLOUD`; removing a member from Acme closes both of their open gateway connections with 4106 `access_removed` within 10 s, and their next upgrade gets 404 | the same against staging, where no token can be signed by hand (M3) |
| `storage` | Globex's `complete`, `GET` and `download-url` on Acme's object equal an unknown id's answer; a signed link with its key changed to another Acme key or a Globex key is refused by the store (`SignatureDoesNotMatch`); the personal download route issues no link for an organisation's object; Globex's usage does not count Acme's bytes; Globex cannot start a file transfer (WEB-14) into Acme's workspace, under either organisation. With runners: Acme's file transfer and the object behind it are unreadable by Globex (a transfer needs a running workspace); from inside Acme's runner container, as the runner's user, a TCP connection to the store fails within 5 s, by the host address the runner reaches platform-api by and by the store container's own addresses, while platform-api's internal listener answers | `personal_export` links (OPS-07); the same from an agent's shell command, with the cross-tenant suite (commands in the runner's sandbox, RUN-16) |
| `specs` | a co-editing ticket for Acme's document, asked by Globex, equals an unknown document's answer; a Globex ticket on Acme's organisation or document, Acme's ticket with Globex's session, a foreign `Origin` or an unknown ticket closes the socket with 4401 before any message; a ticket opens one channel; Acme's project event stream answers Globex as an unknown project | comments (SPC-05), suggestions (SPC-04), versions (SPC-06), work items (SPC-10), search (SPC-14), attachments (SPC-17), knowledge (SAG-02), agent chats (SAG-09), `/mcp` (HND-01), project-scoped MCP tokens (HND-06) |
| `ssrf` | the listener harness (a listener on the loopback address records every TCP connection, TLS included; the target list holds the metadata address, platform-api's internal listener, a private-range address, a host name that resolves to loopback and a redirect to the metadata address); the GitLab host URL (PLT-06): each target as a GitLab or generic Git server `baseUrl` is refused, `http` by "must start with https://" and `https` by the address check naming its range (`link-local`, `loopback`, `private`), nothing is stored and the listener records no connection | automation webhooks (SAG-04), an MCP source's OAuth discovery (WEB-16), an organisation's OIDC discovery (PLT-18) |

Every case that refuses something has a positive control next to it (Acme's owner reads the same object, opens the
same socket, gets the same stream), so a refusal is the isolation and not a broken route.

## Skipped cases

A case skips only when the running system says what it needs is missing, and the result file gives the reason:

- **`waits for <ID>: <feature>`**: no route of the feature is in PLT-13's route table (`ROUTES`) of the running commit.
  The table is the one complete list: from outside, a route that does not exist and one of another organisation both
  answer 404, and the OpenAPI document lists only the public API. When a route of the feature lands, the case fails
  with "`<ID>` has landed (…): write this case", so a case whose route exists is never reported as skipped. The issue
  that adds the route writes the case (see [review-checklist.md](review-checklist.md), item 6).
- **`needs a running runner`**: the workspace does not reach `running` within 3 minutes: the local stack's host
  runner mode starts no runner for a workspace, the start was refused (the organisation already runs three
  workspaces: 402 `quota_exceeded`), or the runner failed. The reason names which. These cases run with
  `NEXGILE_DEV_RUNNERS=provider` (see "With runners" above).

## The result file

```json
{
  "target": "local",
  "commit": "<git commit>",
  "startedAt": "…", "finishedAt": "…",
  "files": [{ "file": "infra/tests/isolation/storage.isolation.ts", "exitCode": 0, "seconds": 2.9 }],
  "counts": { "passed": 19, "failed": 0, "skipped": 19 },
  "routesTested": 54,
  "routes": ["GET /api/v1/orgs/:orgId/objects/:objectId", "…"],
  "cases": [{ "suite": "storage", "case": "…", "outcome": "skipped", "reason": "waits for OPS-07: personal data exports", "ms": 1 }]
}
```

## Writing a case

A case is `it('…', async () => …)` from `suiteCases('<suite>')` (`infra/tests/isolation/helpers/cases.ts`), which
records its outcome. `world()` (`helpers/world.ts`) gives both organisations with their people, repositories,
workspace, project, spec and object; `helpers/http.ts` has `call`, `callStream`, `comparable` (an answer with its
request id taken out), `upgradeStatus` (the status of a hand-written WebSocket upgrade) and `socketOutcome` (how a
socket ended). Compare Globex's answer for Acme's id with its answer for `unknownId()`, check the text with
`leaked(text, secretsOf(w.acme))`, and add the positive control. Call `recordRoutes` with the routes the case called.

For a runner: `runningWorkspace(w, org)` starts the organisation's workspace and waits for it, `runnerOf(workspaceId)`
(`helpers/runners.ts`) finds its container's RPC port once the runner's `/ready` answers 200 (a workspace reads
`running` a moment before its runner answers on that port), and `runnerHandshake(endpoint, token, workspaceId)` opens the
runner's socket as the gateway does and says whether the handshake was accepted (with a session to `invoke` channels)
or how it was refused. `signPlatformToken(target, payload, typ, maxLifetimeSeconds)` signs a token with the platform's
active key by running `helpers/sign-token.ts` in `apps/platform-api` with the local stack's environment; it refuses
any target but `local` and any `NEXGILE_ENV` but `development` or `test`, and the token only goes through a pipe.
`connectFromRunner(endpoint, targets)` tries TCP connections from inside the runner's container (`docker exec`, as the
runner's user), and `containerAddressesOf(port)` gives the addresses of the local container publishing a port.
`ensureLocalMember(target, slug, email, name, role)` adds a person to a local organisation (again on the next run,
after a case removed them) and signs them in.

## Known behaviour

The co-editing socket checks the session cookie when the request has one (SPC-02); without a cookie the ticket alone
opens the channel. A ticket is a single-use credential valid 60 seconds, given only to a person who can read the
document, so another organisation has no way to get one, and the `specs` suite checks it is refused a second time.
