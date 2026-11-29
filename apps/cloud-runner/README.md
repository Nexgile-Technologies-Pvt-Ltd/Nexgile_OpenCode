# @nexgile/cloud-runner

**Product:** Cloud (product 2)

Agent host that runs inside each cloud workspace sandbox.

One runner per workspace. It boots `packages/server-core` with the headless platform (as `packages/server/src/index.ts` does),
accepts only tokens issued by `apps/platform-api`, clones the connected repository, uses `packages/browser-host` for the browser tools,
a cloud secret protector, a GitHub App token for Git, and reports health.

Nothing here is shipped in the desktop app (guarded by `scripts/__tests__/desktop-only-scope.test.ts`).

## Status

RUN-01 (#391): the runner starts the engine headless, checks a token on every WebSocket handshake, knows who sent
each request, answers `/health` and `/ready`, stops gracefully, keeps every token out of reach of agent commands and
ships the fake platform the tests and manual checks use. RUN-02 (#403) adds the container image
([`infra/runner/README.md`](../../infra/runner/README.md)): `bun run runner:image` and `bun run runner:smoke`. Later
issues add repositories (RUN-03), the volume, `register` and workspace secrets (RUN-04), heartbeats and events (RUN-05, RUN-08)
and the per-command sandbox (RUN-16). RUN-10 (#387) checks every call against the cloud channel table (see "Channels in the
cloud" below), confines the channels that take a path to the workspace's folders, adds the runner's trash and installs the
engine's host hooks.

## Run it

Always from this folder (see "Working folder" below): `bun run --cwd apps/cloud-runner dev` or `... start`.

### `dev` mode (your machine, no platform)

A client cannot create a workspace in the cloud (`workspaces:create` is not offered there), so the runner makes its one
engine workspace at start, rooted at `NEXGILE_WORKSPACE_ROOT`, when its config folder lists none
(`runner.engine_workspace` in the log; `src/engine-workspace.ts`). A restart keeps it. RUN-03 takes this over with the
platform's workspace. Tests that need the workspace's id before the start make it with
`scripts/dev-workspace.ts --config <NEXGILE_CONFIG_DIR> --root <NEXGILE_WORKSPACE_ROOT>` (running it again keeps it).

```bash
printf '%s' "$(openssl rand -hex 24)" > /tmp/runner-dev-token
NEXGILE_RUNNER_DEV_TOKEN_FILE=/tmp/runner-dev-token NEXGILE_CONFIG_DIR=/tmp/runner-cfg HOME=/tmp/runner-home \
  NEXGILE_WORKSPACE_ROOT=/tmp/runner-ws bun run --cwd apps/cloud-runner dev
```

`dev` builds the Pi subprocess first (`server:build:subprocess`), then starts the runner on `ws://127.0.0.1:9100` with
health on `127.0.0.1:9101`. Clients connect with the dev token:

```bash
curl -s localhost:9101/ready      # {"status":"not_ready",...} for a moment, then {"status":"ok"}
bun run apps/cli/src/index.ts --validate-server --url ws://127.0.0.1:9100 --token "$(cat /tmp/runner-dev-token)"
bun run apps/cli/src/index.ts run --url ws://127.0.0.1:9100 --token "$(cat /tmp/runner-dev-token)" \
  --provider deepseek --api-key "$DEEPSEEK_API_KEY" --model deepseek-chat "hello"
```

Ctrl+C prints `Shutting down (SIGINT)...` and exits within 25 s; the sessions are still there on the next start.

### `platform` mode against the fake platform

```bash
bun run apps/cloud-runner/scripts/dev-platform.ts serve --dir /tmp/fake-platform     # leave it running
set -a; . /tmp/fake-platform/runner.env; set +a
NEXGILE_RUNNER_MODE=platform NEXGILE_ENV=development NEXGILE_CONFIG_DIR=/tmp/runner-cfg HOME=/tmp/runner-home \
  NEXGILE_WORKSPACE_ROOT=/tmp/runner-ws bun run --cwd apps/cloud-runner start
bun run apps/cli/src/index.ts ping --url ws://127.0.0.1:9100 \
  --token "$(bun run apps/cloud-runner/scripts/dev-platform.ts mint --dir /tmp/fake-platform --role editor)"
```

`platform` mode refuses to run as root (exit 78). `serve` writes a fresh single-use credential each time it starts;
the runner deletes it after reading it, so restart `serve` (or run `dev-platform.ts serve` again) before each runner start.

## The fake platform

`src/__tests__/helpers/fake-platform.ts` is the one fake platform every runner issue's tests and manual checks use: a
`Bun.serve` on `127.0.0.1` that signs tokens as PLT-08 and PLT-15 would (Ed25519, PLT-09's claims and `typ` values),
serves PLT-09's JWKS at `GET /internal/v1/jwks.json`, and answers every other `/internal/v1/runner/*` path with 404
`{ "error": "not_faked" }` until a route is set (`route(method, path, handler)`). It records every request without its
`Authorization` header. Each later issue adds the default answers of the routes it uses, in PLT-15's shapes, and
`fake-platform.test.ts` parses them with the schemas of `@nexgile/platform-client/internal`.
`src/__tests__/helpers/test-tokens.ts` wraps its signing code for the refusal tests (`alg: none`, HS256, a foreign key).

`scripts/dev-platform.ts` starts it for manual checks:

- `serve --dir <folder> [--port <n>]` keeps its key in `<folder>/key.json` (mode 0600) and its ids in
  `<folder>/platform.json` (both reused on the next start), writes a fresh credential to `<folder>/runner-credential`
  and the runner's variables to `<folder>/runner.env` (`NEXGILE_PLATFORM_URL`, `NEXGILE_RUNNER_TOKEN_ISSUER`,
  `NEXGILE_RUNNER_JWKS_URL`, `NEXGILE_WORKSPACE_ID`, `NEXGILE_RUNNER_ID`, `NEXGILE_RUNNER_CREDENTIAL_FILE`), and
  prints one line per request (method, path, and the body for `heartbeat` and `events`).
- `mint --dir <folder> --role owner|editor|viewer [--sub <id>] [--name <text>] [--workspace <uuid>] [--ttl <s>]`
  prints one client token valid for 60 s. PLT-09's claims need a UUID `sub`: a `--sub` that is not one (`alice`) is
  turned into the same UUID every time, and the mapping is printed on stderr. `--workspace` mints a token for another
  workspace, which the runner refuses (`audience`).
- `mint --dir <folder> --service <name> --act <id>` prints a platform-call token (`sub: platform:<name>`).

## Runner contract

Proposed in RUN-01 and checked against PLT-07, PLT-08, PLT-09 and PLT-15; where one of those issues defines a field
differently, the PLT issue wins and this README is updated.

### Variables

| Variable | Default | Meaning |
|---|---|---|
| `NEXGILE_RUNNER_MODE` | (required) | `platform` or `dev` |
| `NEXGILE_ENV` | `development` | `development`, `test`, `staging` or `production` (the plan's environment names); PLT-07 passes the platform's value. `dev` mode and the test handlers are refused on `staging` and `production` |
| `NEXGILE_WORKSPACE_ID` | (required in `platform`) | Cloud workspace id (uuid); the token audience must be `nexgile-runner:<id>` |
| `NEXGILE_RUNNER_ID` | (required in `platform`) | This runner instance (uuid, `register`'s `runnerInstanceId`); every client token's `rid` must equal it |
| `NEXGILE_PLATFORM_URL` | (required in `platform`) | Base URL of platform-api for the internal calls |
| `NEXGILE_RUNNER_CREDENTIAL_FILE` | `/run/nexgile/runner-credential` | File with PLT-15's single-use bootstrap token (`nrb_...`): read once, then deleted when the mount allows it. PLT-07's Docker provider mounts it read-only at `/run/nexgile-bootstrap/runner-credential` and sets this variable |
| `NEXGILE_RUNNER_TOKEN_ISSUER` | (required in `platform`) | Expected `iss` of client tokens |
| `NEXGILE_RUNNER_JWKS_URL` | `${NEXGILE_PLATFORM_URL}/internal/v1/jwks.json` | Public keys for client tokens (PLT-09's JWKS, served by PLT-15) |
| `NEXGILE_RUNNER_DATA_DIR` | `/data` | Root of the persistent volume (RUN-04). On `staging` and `production`, or when it is set, the three folders below must be inside it |
| `NEXGILE_CONFIG_DIR` | `/data/config` | Engine config folder (required in `dev`) |
| `HOME` | `/data/home` | Home folder (Claude Code keeps `~/.claude` here); use a scratch folder in `dev` |
| `NEXGILE_WORKSPACE_ROOT` | `/data/workspace` | Repository checkouts (RUN-03; required in `dev`); not inside `NEXGILE_CONFIG_DIR`, nor the other way round |
| `NEXGILE_RPC_HOST`, `NEXGILE_RPC_PORT` | `127.0.0.1`, `9100` | WebSocket listener; RUN-02's image sets `NEXGILE_RPC_HOST=0.0.0.0` |
| `NEXGILE_RPC_TLS_CERT`, `NEXGILE_RPC_TLS_KEY`, `NEXGILE_RPC_TLS_CA` | none | Required in `platform` mode unless `NEXGILE_ENV` is `development` or `test`; cert and key go together |
| `NEXGILE_HEALTH_HOST` | `127.0.0.1` | Address of the health listener; RUN-02's image sets `0.0.0.0` for the provider's probes |
| `NEXGILE_HEALTH_PORT` | `9101` | `/health` and `/ready`; must differ from `NEXGILE_RPC_PORT` |
| `NEXGILE_RUNNER_DEV_TOKEN_FILE` | none | `dev` mode only, and required there: one token of at least 32 characters (at least 8 different ones); read at start and left in place |
| `NEXGILE_RUNNER_ALLOWED_ORIGINS` | empty | Comma-separated Origins accepted on the upgrade; empty refuses any upgrade that carries an `Origin` header (HTTP 403) |
| `NEXGILE_RUNNER_SHUTDOWN_MS` | `25000` | Hard limit for a graceful stop (1,000 to 600,000) |
| `NEXGILE_RUNNER_MAX_CLIENTS` | `50` | Concurrent WebSocket clients (1 to 10,000); one more is closed with 4008 |
| `NEXGILE_RUNNER_TEST_HANDLERS` | `0` | `1` registers `test:echo`, `test:whoami`, `test:pushBoth` and `test:childEnvNames` for tests and manual checks; refused on `staging` and `production` |
| `NEXGILE_BUNDLED_ASSETS_ROOT` | `packages/agent-resources` of this checkout | Folder whose `resources/` holds the agent files (docs, skills, permission defaults, the document tools' scripts); `/app/apps/electron/dist` in RUN-02's image. The tool wrappers (`resources/bin`) and the bundled uv come from this folder when it has them (a built `dist`), else from `apps/electron` of this checkout |
| `UV_CACHE_DIR`, `NEXGILE_UV_CACHE_SEED` | none | Both set: on start the runner copies the seed (the image's cached Python packages for the document tools, `/opt/uv/cache`) to the cache folder (`/data/home/.cache/uv` in RUN-02's image) when that folder is missing or empty, or holds an older image's seed (`runner.uv_cache` in the log). Never fatal |
| `NEXGILE_VERSION` | the root `package.json` version | Reported in the handshake and to the agent |
| `NEXGILE_DEBUG` | unset | `1` or `true` turns on the engine's debug logging |
| `NEXGILE_EGRESS_ALLOWED_DOMAINS` | empty | The gateway's extra allow-list entries (infra/runner/security/README.md, "Network"), checked at start with the gateway's rules: an IP address, a path or a name that is not a host refuses to start, and so does `host.docker.internal` unless `NEXGILE_ENV` is `development` |
| `NEXGILE_COMMAND_NPROC` | set by the runner | Not for you to set: the runner writes the process cap for commands here at start, for `limit-run` (see "Processes") |

A configuration problem prints one line per problem, naming the variable and never its value, and exits with 78.
Every path must be absolute.

### Modes

**`dev`** is for a developer's machine, the CLI validation and RUN-02's smoke test, and is refused on `staging` and
`production`. It needs `NEXGILE_RUNNER_DEV_TOKEN_FILE`, `NEXGILE_CONFIG_DIR` and `NEXGILE_WORKSPACE_ROOT` set
explicitly, so it never writes under `/data` or into your own `~/.nexgile-opencode`. Every client uses the dev token
(compared in constant time) and is the principal `{ sub: 'dev', role: 'owner', name: 'Developer' }`. Without
`NEXGILE_PLATFORM_URL` every platform call (register, Git credentials, keys, secrets, heartbeats, events) is skipped
and logged once at start (`runner.platform_skipped`); with it, `NEXGILE_RUNNER_CREDENTIAL_FILE` must be set too.

**`platform`** is what PLT-07 starts. It refuses to run as root. Every handshake carries a fresh client token minted by
PLT-08 (one per forwarded connection), checked once at the handshake.

### Working folder

The runner process always runs with its working folder set to `apps/cloud-runner` (the `dev` and `start` scripts, and
`WORKDIR /app/apps/cloud-runner` in RUN-02's image), never the repository root: Bun reads `bunfig.toml` only from the
current folder, so the root `bunfig.toml`'s preload of `packages/shared/src/unified-network-interceptor.ts` does not
patch the runner's own `fetch` (as on the desktop, where only SDK subprocesses load it). The runner logs its working
folder at start (`runner.start`, `workingFolder`).

### Client tokens

Minted by PLT-08, claims and keys owned by PLT-09, checked here with the same schema (`src/token-claims.ts`, a copy of
PLT-09's `RunnerTokenClaims` and PLT-15's platform-call claims until those land in `@nexgile/platform-client/internal`).
Claims: `iss`, `aud` = `nexgile-runner:<workspaceId>`, `sub` (the person's id, a uuid), `org`, `ws`, `rid`, `role`
(`owner`, `editor` or `viewer`), `name`, `cid`, `scope` = `rpc`, `jti`, `iat`, `exp`; header `typ` =
`nexgile-runner-access+jwt`, `alg` = `EdDSA`. Checks: signature against the JWKS, EdDSA only, `typ`, `iss`, `aud` and
`ws` equal this workspace, `rid` equals this runner, `exp` not passed (30 s leeway), `exp - iat <= 60`, and the `jti`
not seen before (replay cache of 90 s, at most 10,000 entries). A refusal closes the socket with 4005 and logs one
`runner.handshake` line with the reason: `malformed`, `signature`, `expired`, `issuer`, `audience`, `runner_id`,
`lifetime`, `replay`, `jwks_unavailable`, `platform_service_unknown` or `dev_token`.

The JWKS is kept by the runner: refetched when 5 minutes old, the last good keys used for 10 minutes while the route
fails, one refetch for an unknown `kid` at most every 30 s, and retried every 15 s while it fails. With no usable keys
and 3 failed fetches in a row, `/ready` fails with `jwks`.

**Platform callers.** A platform service calls with a platform-call token (`typ` = `nexgile-platform-call+jwt`,
`sub` = `platform:<service>`, `act.sub` = the person or automation it acts for, `scope` = `platform_call`). Its
principal has `kind: 'platform'`, `role: 'platform'` and `actingFor`. It may call only its service's `channels` from
PLT-15's `PLATFORM_SERVICES` (`@nexgile/platform-client/internal`), and receives only its `pushes`; anything else
answers `NOT_OFFERED_IN_CLOUD`. A person may not call those channels (`callers: 'platform'` in the cloud table). An
unknown service is refused at the handshake. The channel guard (below) enforces both.

**Who sent a request.** Every handler's `RequestContext` carries `principal` (`sub`, `orgId`, `workspaceId`, `role`,
`name`, `kind`, `tokenId` = the `jti`, `actingFor`). A reconnect by another `sub` is a new client and gets no event
replay. The desktop app passes no `authenticateToken`, so its requests carry no principal.

### Internal API

The runner is the client of PLT-15's internal API under `/internal/v1/runner/`, with PLT-15's schemas from
`@nexgile/platform-client/internal`; PLT-15 owns every route and field. Routes: `register` (RUN-04), `refresh`,
`heartbeat` (RUN-08), `git-credentials` (RUN-03), `protector-key` and `secrets` (RUN-04), `events` (RUN-05, RUN-08,
RUN-12). Every call goes through `src/platform-api.ts` (10 s timeout per attempt, 3 retries with jittered backoff on 5xx
and network errors, never on 4xx, one `runner.platform_call` line per attempt, never a token). Events go through the
one outbox, `src/events-outbox.ts`: `enqueueRunnerEvents(events)` appends to
`${NEXGILE_CONFIG_DIR}/cloud-events-outbox.jsonl` (at most 1,000 entries, the oldest dropped and counted in the log),
and `flushRunnerEvents(api, sessionToken)` posts them in order, at most 100 per call, once RUN-04's session token exists.

### Secrets

The credential and dev token files are read once and kept in memory. In `platform` mode the credential file is deleted
right after reading; on a read-only mount the runner logs `credential file is read-only; left in place` once and goes
on (the token is single use). In `dev` mode both files stay. Every `NEXGILE_RUNNER_*` variable whose name contains
`TOKEN` or `CREDENTIAL`, and `NEXGILE_SERVER_TOKEN`, is removed from the environment before any agent command can
start. No log line holds a token: anything that looks like one (`eyJ...`, `nrb_...`, `nrs_...`) is replaced.

## Channels in the cloud

Every RPC channel has one entry in the cloud table, `packages/shared/src/protocol/cloud-availability.ts`
(`CLOUD_CHANNELS`): who answers it (`runner`, `web`, `platform` or `none`), whether it works today or which issue delivers
it, the lowest workspace role that may call it, and a note. `docs/cloud-features.md` is generated from it
(`bun run scripts/cloud-availability/render-docs.ts`), `bun run scripts/cloud-availability/draft.ts --report` prints the
counts, and `docs/adr-transport-locality.md` explains how it relates to the desktop's routing and client capabilities.

**The guard** (`src/channel-guard.ts`) wraps every handler as it is registered (`src/handlers.ts`), so it runs before the
handler, in this order: no principal → `AUTH_FAILED`; an entry that is not `runner` + `available` (or no entry, or a push)
→ `NOT_OFFERED_IN_CLOUD`, even when the engine has a handler; a platform caller outside its service, or a person on a
`callers: 'platform'` channel → `NOT_OFFERED_IN_CLOUD`; a role below the entry's `minRole` → `FORBIDDEN_ROLE`, with the
words `<channel> needs the <role> role in this workspace`. A channel the runner has no handler for answers
`CHANNEL_NOT_FOUND`. Each refusal is logged once per client and channel (`rpc.refused`: channel, code, `principal.sub`,
never the arguments), remembering at most 10,000 pairs. `dev` mode gives every client the owner role.

**Overrides** (`src/overrides.ts`) replace the engine's handler where the cloud needs other rules. Each overridden
channel's note in the table ends with "(runner override)", and the runner logs `runner.override_unused` at start for an
override whose channel the engine never registered.

- `file:readUserAttachment` reads only files inside the workspace's uploads folder
  (`<workspace>/.nexgile/uploads`, where WEB-02's `file:uploadToWorkspace` puts them), by real path, regular files only,
  and answers `null` for anything else (a link out of the folder, `/proc`, the config folder).
- The channels that take a path (file reads, the file explorer, search, source control and git, the composer's
  `#folder` context, Library copies, artifact exports to a folder and shared-artifact imports, and every settings channel
  that takes a working folder: skills, specs, steering, agents, modes, hooks, design systems, plugin commands) accept only
  paths inside the workspace's folders (its root, its working folder, its sessions' working and extra folders) or the
  temporary folder, by real path. Anything else answers `Access denied: <path> is outside the workspace's folders` and
  logs `rpc.path_refused` (the channel only). The full list is `CONFINED_PATH_CHANNELS`. A session's or project's
  working folder is still the creator's choice until RUN-03 confines it to the workspace, and so is the workspace's own
  working folder (`workspaceSettings:update`, owner only).

**The trash** (`src/platform.ts`). The runner's `PlatformServices` add `trashItem`: a deleted custom mode's file
(`modes:delete`) moves to `${NEXGILE_CONFIG_DIR}/.trash/<yyyy-mm-dd>/` (UTC day), never overwriting (`name (2).ext`),
across volumes by copy then delete, and logs `runner.trash` with the name and day only. `openPath`, `openExternal`,
`showItemInFolder`, `quit` and `systemDarkMode` stay undefined: handlers ask the person's tab through client capabilities
(`client:openExternal`, `client:openPath`, …), and a tab without one gets `CAPABILITY_UNAVAILABLE`.

**Host hooks** (`src/hosts.ts`, `RUNNER_HOSTS`): what the runner installs in place of the desktop's hosts.

| Hook | Runner | Note |
|---|---|---|
| `updateBadgeCount` | installed | No-op: a runner has no dock badge. |
| `threadsFocus` | installed | Returns `{ focused: false, clientId: null }`, so no notice is dropped; WEB-15 avoids double alerts in the browser. |
| `captureException` | installed | The platform's `captureError` (a log line) until RUN-12. |
| `keepThreadsAwake` | installed | `null`: the setting says "Not available on this computer"; RUN-08 keeps a working runner awake. |
| `onSessionStarted`, `onSessionStopped` | RUN-08 | The activity tracker for idle stop. |
| `notifyThreads` | RUN-08 | Runner events to PLT-15, turned into notifications by PLT-12 and shown by WEB-15. |
| `setBrowserPaneManager`, `setProjectFolderResolver` | RUN-06 | The agent's browser on headless Chromium. |
| `setChromeBrowserBridge`, `setBrowserPaneFnsOverride`, `setComputerUseHost`, `setArtifactWebHost` | not installed | The person's Chrome, computer use and the desktop's artifact web host are not offered. |
| `setPageThumbnailer`, `setArtifactThumbnailer`, `setArtifactVisualExporter`, `setArtifactRenderChecker` | RUN-15 | Until then thumbnails are missing and the render check and visual exports answer unavailable. |
| `setOsSecretProtector` | RUN-04 | The cloud secret protector. |

## Health

On `NEXGILE_HEALTH_HOST`:`NEXGILE_HEALTH_PORT`, started before the engine loads:

- `GET /health`: 200 `{ "status": "ok", "uptimeMs": 1234 }` while the event loop answers.
- `GET /ready`: 200 `{ "status": "ok" }` when bootstrap has finished, the session manager is initialized, the config
  folder is writable, every registered check passes and the runner is not stopping; otherwise 503
  `{ "status": "not_ready", "failing": ["bootstrap", "session_manager", "config_dir", "stopping", "jwks", ...] }`.
  Later issues add checks with `registerReadinessCheck(name, check)` (RUN-03, RUN-04).
- Anything else: 404. No paths, ids or secrets in any body.

While the runner is not ready, WebSocket upgrades are refused with HTTP 403 (the listener starts during bootstrap).

## Processes

What the runner starts for an agent, a hook or an MCP server runs at nice 10, with `oom_score_adj` 1000 and at
most the container's PID limit minus 256 processes (`RLIMIT_NPROC`), through `bin/limit-run`
(`/opt/nexgile/bin/limit-run` in the image; `src/process-limits.ts`). The engine spawns the Pi agent's
subprocess (so the agent's commands), command hooks and MCP servers over stdio through it, with the cap as an
argument (`limit-run --nproc=<n>`). A checkout without the file gets the same chain inline (`prlimit`, `nice`,
`sh`). At start the runner logs `runner.process_limits` once: the PID limit and where it was read, the cap, how
the limits are applied (`limit-run`, `inline`, or `false` with the reason) and the runner's own nice, OOM score
and cap. It is an error when the container has no PID limit (`pids.max` is `max`, or unreadable): commands then
get 768. Where the limits cannot be applied at all (not Linux, or no `prlimit`), `development` and `test` start
with a warning and `staging` and `production` exit 1. infra/runner/security/README.md, "Processes", has the
rules and what a command cannot undo.

## Disk

Every 30 s the runner reads how full the volume (`NEXGILE_RUNNER_DATA_DIR`) and `/tmp` are (`src/disk-watch.ts`).
From 95% used on the volume, `sessions:create` and `sessions:import` answer
`DISK_FULL` ("This cloud workspace is out of disk space. Delete files or ask an admin for more space.", en.json `cloud.errors.diskFull` for clients), and so
do thread starts; every client gets the push `cloud-workspace:status-changed` with `{ "diskFull": true }`, and
the log `runner.disk` at error. Below 90% the refusal is lifted (`{ "diskFull": false }`, `runner.disk` at
info); in between nothing changes. Existing sessions keep working, so the agent or the person can delete files.

## Exit codes

| Code | When |
|---|---|
| 0 | Stopped on SIGTERM or SIGINT within `NEXGILE_RUNNER_SHUTDOWN_MS` |
| 1 | The engine did not start, the health port could not be opened, a stop step hung past the limit (the step is logged), or in `staging` and `production` the process limits cannot be applied (`runner.process_limits`) |
| 78 | Configuration problem (`EX_CONFIG`): a missing or invalid variable, a folder that cannot be created, an unreadable or invalid token file, or `platform` mode as root |
| 130 | A second SIGTERM or SIGINT during the stop |

## Logs

One line per event, `<time> <LEVEL> <event> <json>`: `runner.start`, `runner.config_warning`, `runner.handshake`,
`runner.ready_changed`, `runner.jwks_fetch`, `runner.shutdown_step`, `runner.platform_call`,
`runner.platform_request`, `runner.platform_skipped`, `runner.credential`, `runner.tool_env`,
`runner.events_outbox`, `runner.upgrade_refused`, `runner.uv_cache`, `runner.override_unused`, `runner.trash`,
`runner.engine_workspace`, `runner.process_limits`, `runner.disk`, `rpc.refused` and `rpc.path_refused`. The engine's own lines are interleaved. RUN-12 turns them into JSON
lines and metrics.

The egress gateway (`bun run src/egress-gateway.ts`, the same image) logs `egress.listening`, `egress.decision`,
`egress.closed`, `egress.relay` and `egress.stopping` the same way.

## Tests

```bash
bun test apps/cloud-runner packages/server-core/src/transport
```

`channel-guard.test.ts`, `overrides.test.ts`, `platform.test.ts` and `channel-coverage.test.ts` check the guard, the
overrides, the trash and hooks, and that the runner's handlers and the cloud table agree. `runner-channels.test.ts` runs
the real runner in `platform` mode with a token per role (refusals, uploads, the confinement, the trash, capabilities),
and `namespace-smoke.test.ts` makes one read and one write in every area the table offers (`namespace-smoke-calls.ts`;
an issue that makes a `planned` area available adds its calls there).

`runner-boot.test.ts` spawns the real runner in both modes (about a minute: it waits out the JWKS cooldown and retry).
`platform` mode cannot run as root, so when the tests run as root it runs the runner as uid 65534 with `setpriv`, and
skips those tests without it.
