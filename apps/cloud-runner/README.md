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
engine's host hooks. RUN-04 (#438) claims the volume (its identity file and lease), registers with the platform, fetches
the data keys and encrypts the credential store with them (the cloud secret protector, locked instead of reset when a key
is missing), hands the workspace secrets to agent commands, and sends RUN-04's part of the heartbeat (see "The volume",
"Keys and the credential store" and "Workspace secrets" below). RUN-03 (#423) gives Git, `gh` and the engine the platform's
GitHub App installation tokens through a credential socket (never a file, a remote URL or an agent's environment),
clones the connected repositories, makes one project per repository, and keeps every working folder inside the
checkouts folder (see "Git and GitHub" below). RUN-05 (#449) lets the workspace owner trust a checkout after reading
what trusting would load, records who did and at which commit, flags the trusted files that change, and sends each
change as an audit event (see "Repository trust" below). RUN-06 (#466) gives the agent a browser: headless Chromium
from `packages/browser-host`, reaching only what the workspace's network rules allow (see "The agent's browser"
below). RUN-08 (#492) knows when the runner is busy and reports it
in the heartbeat so PLT-07 can stop an idle runner, starts every project's background work without a browser, lets
every member's client act on a project, resumes threads a runner stop cut off, counts scheduled times it missed,
sends thread notifications to the platform, drains on the platform's request, follows OPS-16's switched-off features
and runs in the workspace's time zone (see "Idle, wake and durable work" below).

## Run it

Always from this folder (see "Working folder" below): `bun run --cwd apps/cloud-runner dev` or `... start`.

### `dev` mode (your machine, no platform)

A client cannot create a workspace in the cloud (`workspaces:create` is not offered there), so the runner makes its one
engine workspace at start, rooted at `NEXGILE_WORKSPACE_ROOT`, when its config folder lists none
(`runner.engine_workspace` in the log; `src/engine-workspace.ts`). A restart keeps it. With a platform
(`NEXGILE_PLATFORM_URL`) the runner makes the workspace and its projects from the platform's connected repositories
instead (RUN-03, "Git and GitHub" below). Tests that need the workspace's id before the start make it with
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
bun run apps/test-client/src/index.ts --validate-server --url ws://127.0.0.1:9100 --token "$(cat /tmp/runner-dev-token)"
bun run apps/test-client/src/index.ts run --url ws://127.0.0.1:9100 --token "$(cat /tmp/runner-dev-token)" \
  --provider deepseek --api-key "$DEEPSEEK_API_KEY" --model deepseek-chat "hello"
```

Ctrl+C prints `Shutting down (SIGINT)...` and exits within 25 s; the sessions are still there on the next start.

Without `NEXGILE_RUNNER_DATA_DIR`, `dev` mode claims no volume (no `.nexgile-volume.json` or `.lease`) and saved
credentials use the machine key, as on a desktop without a keychain (`data_key.fetch` `skipped` in the log). To try the
volume and the cloud secret protector without a platform, keep every folder on one volume and give a key file:

```bash
mkdir -p /tmp/runner-data && openssl rand -hex 24 > /tmp/runner-dev-token && openssl rand -base64 32 > /tmp/runner-data-key
NEXGILE_RUNNER_DATA_DIR=/tmp/runner-data NEXGILE_CONFIG_DIR=/tmp/runner-data/config HOME=/tmp/runner-data/home \
  NEXGILE_WORKSPACE_ROOT=/tmp/runner-data/workspace NEXGILE_RUNNER_DEV_TOKEN_FILE=/tmp/runner-dev-token \
  NEXGILE_RUNNER_DEV_DATA_KEY_FILE=/tmp/runner-data-key bun run --cwd apps/cloud-runner dev
xxd /tmp/runner-data/config/credentials.enc | head -5   # after saving a key: CRAFT01, flag 01, then 01 and the key id
```

Reset with `rm -rf /tmp/runner-data /tmp/runner-dev-token /tmp/runner-data-key`.

### `platform` mode against the fake platform

```bash
bun run apps/cloud-runner/scripts/dev-platform.ts serve --dir /tmp/fake-platform     # leave it running
set -a; . /tmp/fake-platform/runner.env; set +a
NEXGILE_RUNNER_MODE=platform NEXGILE_ENV=development NEXGILE_RUNNER_DATA_DIR=/tmp/runner-data \
  NEXGILE_CONFIG_DIR=/tmp/runner-data/config HOME=/tmp/runner-data/home \
  NEXGILE_WORKSPACE_ROOT=/tmp/runner-data/workspace bun run --cwd apps/cloud-runner start
bun run apps/test-client/src/index.ts ping --url ws://127.0.0.1:9100 \
  --token "$(bun run apps/cloud-runner/scripts/dev-platform.ts mint --dir /tmp/fake-platform --role editor)"
```

`platform` mode refuses to run as root (exit 78) and keeps every folder on its volume. `serve` writes a fresh
single-use credential when it starts and again after each `register` (as PLT-07 does for each start); the runner
deletes it after reading it, so the next start finds a new one.

### With OPS-01's fake GitHub (RUN-03)

```bash
bun run cloud:dev --only=fake-github          # Git and REST on 127.0.0.1:4110, HTTPS for gh on 4112; leave it running
bun run apps/cloud-runner/scripts/dev-platform.ts serve --dir /tmp/fake-platform --github http://127.0.0.1:4110 \
  --mount-root /tmp/runner-data/workspace     # runner.env now also sets GITHUB_API_URL and GITHUB_WEB_URL
set -a; . /tmp/fake-platform/runner.env; set +a
NEXGILE_RUNNER_MODE=platform NEXGILE_ENV=development NEXGILE_RUNNER_DATA_DIR=/tmp/runner-data \
  NEXGILE_CONFIG_DIR=/tmp/runner-data/config HOME=/tmp/runner-data/home NEXGILE_WORKSPACE_ROOT=/tmp/runner-data/workspace \
  NEXGILE_DEV_GH_HOST=localhost:4112 NEXGILE_DEV_GH_CA_FILE="$PWD/infra/.data/fake-github/tls/cert.pem" \
  NEXGILE_GIT_CREDENTIAL_SOCKET=/tmp/runner-data/git.sock bun run --cwd apps/cloud-runner start
bun run apps/test-client/src/index.ts invoke cloud-workspace:get-status --url ws://127.0.0.1:9100 \
  --token "$(bun run apps/cloud-runner/scripts/dev-platform.ts mint --dir /tmp/fake-platform --role viewer)"
```

`get-status` lists `acme-dev/hello-world` as `ready`, `/tmp/runner-data/workspace/acme-dev/hello-world/.git/config`
names `http://127.0.0.1:4110/acme-dev/hello-world.git` and no token, and the runner made a project for it. `dev` mode
works the same with RUN-01's `dev` variables plus `NEXGILE_PLATFORM_URL` and `NEXGILE_RUNNER_CREDENTIAL_FILE` from
`runner.env`. `--repos owner/name,...` connects more of the fake's repositories (`acme-dev/specs-demo`), and
`--token-ttl 360` makes tokens that expire after 6 minutes. With a test App on GitHub itself, pass
`--github https://api.github.com --github-web https://github.com` and the App's `--app-id`, `--app-slug`, `--bot-user-id`,
`--installation` and `--github-key` (what `infra/runner/github-smoke.sh` does).

## The fake platform

`src/__tests__/helpers/fake-platform.ts` is the one fake platform every runner issue's tests and manual checks use: a
`Bun.serve` on `127.0.0.1` that signs tokens as PLT-08 and PLT-15 would (Ed25519, PLT-09's claims and `typ` values),
serves PLT-09's JWKS at `GET /internal/v1/jwks.json`, and answers every other `/internal/v1/runner/*` path with 404
`{ "error": "not_faked" }` until a route is set (`route(method, path, handler)`). It records every request without its
`Authorization` header. Each later issue adds the default answers of the routes it uses, in PLT-15's shapes, and
`fake-platform.test.ts` parses them with the schemas of `@nexgile/platform-client/internal`. RUN-04's defaults: `register`
takes the bootstrap token once (401 `token_used` after; `onBootstrapReissued` makes a new one for each start) and gives a
session token (`nrs_`) every other route needs (401 `token_invalid` otherwise); `protector-key` answers `TEST_DATA_KEY`
until `rotateDataKey()` or `setDataKeys()`; `secrets` answers `setSecrets()`'s set (empty, version `1` at first);
`heartbeat` records each body (`heartbeats()`) and answers both versions and `desiredState: 'running'`. `route()` replaces a
default (a `protector-key` that answers 500) and `unroute()` brings it back. RUN-03's defaults, with the `github` option
(OPS-01's fake GitHub, `startFakeGitHub()`): `register` and `GET workspace` list `setRepositories()`'s repositories
(`repositoryEntry()`: `cloneUrl` on the fake's web URL, `mountPath` under `mountRoot`) and raise `repositoriesVersion`, which
the heartbeat answer carries; `git-credentials` mints a real installation token from the fake (an App JWT signed with its
key, `POST /app/installations/<id>/access_tokens`), answered in PLT-15's shape with `expiresAt` at most `tokenTtlSeconds`
away (`onToken` lets a test expire it at the fake too) and recorded in `gitTokens()`. Without `github`, `register` lists
no repository and `git-credentials` answers `{ credentials: [] }`. RUN-05's default: `events` (with the session token)
records each event (`runnerEvents()`) and answers `{ accepted: <n>, rejected: [] }`. WEB-16's default:
`source-sign-ins` (with the session token) parses the body with `SourceSignInRecordRequest` as platform-api does (400
`invalid_request` otherwise), records it (`sourceSignIns()`) and answers 201 `{ recorded: true }`. WEB-17's default:
`ai-settings` (with the session token, `no-store`) answers `setAiSettings()`'s answer (`emptyRunnerAiSettings()`:
version 0, no connection, workspace connections allowed), and the heartbeat answer carries its version as
`aiSettingsVersion`; a test routes `ai-settings` to a 503 for the platform down.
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
- `serve ... --github <api url>` (RUN-03) turns on the `github` option above with the fake GitHub's App key
  (`infra/.data/fake-github/app-key.pem`, or `--github-key`), `--repos`, `--mount-root`, `--installation`, `--token-ttl`,
  and for a real test App `--github-web`, `--app-id`, `--app-slug` and `--bot-user-id`; see "With OPS-01's fake GitHub".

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
| `NEXGILE_RUNNER_ENDED_IDS` | (none) | Earlier runner instances of the workspace whose process platform-api saw end (uuids, comma-separated; #591). Their volume lease does not hold ("The volume" below) |
| `NEXGILE_RUNNER_COPY_OF` | (none) | The workspace whose volume this one is a copy of (uuid), for the machine of a thread (MCH-1). The runner cleans such a volume and makes it its own ("The volume of a thread" below) |
| `NEXGILE_RUNNER_VOLUME_FROM` | (none) | Only `platform` mode: the build of an environment whose copy this volume began as, and the workspace that made it (`<build id>/<workspace id>`, both uuids; MCH-3, [Environments](#environments-that-are-built-ahead-mch-3)). Said at every start; it counts at the first one only |
| `NEXGILE_PLATFORM_URL` | (required in `platform`) | Base URL of platform-api for the internal calls |
| `NEXGILE_RUNNER_CREDENTIAL_FILE` | `/run/nexgile/runner-credential` | File with PLT-15's single-use bootstrap token (`nrb_...`): read once, then deleted when the mount allows it. PLT-07's Docker provider mounts it read-only at `/run/nexgile-bootstrap/runner-credential` and sets this variable |
| `NEXGILE_RUNNER_TOKEN_ISSUER` | (required in `platform`) | Expected `iss` of client tokens |
| `NEXGILE_RUNNER_JWKS_URL` | `${NEXGILE_PLATFORM_URL}/internal/v1/jwks.json` | Public keys for client tokens (PLT-09's JWKS, served by PLT-15) |
| `NEXGILE_RUNNER_DATA_DIR` | `/data` | Root of the persistent volume (RUN-04). The runner claims it (identity file and lease, "The volume" below) in `platform` mode, and in `dev` mode only when it is set; then the three folders below must be folders inside it, never the folder itself |
| `NEXGILE_CONFIG_DIR` | `/data/config` | Engine config folder (required in `dev`) |
| `HOME` | `/data/home` | Home folder (Claude Code keeps `~/.claude` here); use a scratch folder in `dev` |
| `NEXGILE_WORKSPACE_ROOT` | `/data/workspace` | Repository checkouts (RUN-03; required in `dev`); not inside `NEXGILE_CONFIG_DIR`, nor the other way round |
| `GITHUB_API_URL`, `GITHUB_WEB_URL` | `https://api.github.com`, `https://github.com` | The GitHub host for Git, `gh` and the engine (RUN-03); OPS-01's fake GitHub is `http://127.0.0.1:4110` for both, `http://host.docker.internal:4110` from a container. `https:` only (`http:` too in `development` and `test`), no user, query or fragment, no path on the web URL (the API URL may have GitHub Enterprise Server's `/api/v3`); exit 78 naming the variable otherwise |
| `NEXGILE_DEV_GH_HOST`, `NEXGILE_DEV_GH_CA_FILE` | none | `development` and `test` only (exit 78 `NEXGILE_DEV_GH_* is allowed only in development and test` otherwise): the fake GitHub's HTTPS listener for `gh` (`localhost:4112`) and its certificate (`infra/.data/fake-github/tls/cert.pem`; `/etc/nexgile-dev/fake-github-ca.pem` in a container), at a path agent commands can read |
| `NEXGILE_DEV_GITLAB_HOST`, `NEXGILE_DEV_GITLAB_CA_FILE` | none | RUN-19, `development` and `test` only (exit 78 `NEXGILE_DEV_GITLAB_* is allowed only in development and test` otherwise; both or neither): the fake GitLab's address (`localhost:4111` on the host, `host.docker.internal:4111` in a container) and its certificate. Git trusts that certificate for that address only: `http.https://<host>/.sslCAInfo` in `~/.gitconfig` and on the runner's own Git commands. The runner's GitLab calls trust it through `NODE_EXTRA_CA_CERTS`, set beside these |
| `NEXGILE_GIT_CREDENTIAL_SOCKET` | `/run/nexgile/git-credentials.sock`, else `$HOME/.nexgile/git-credentials.sock` | The credential socket (RUN-03); at most 100 bytes (a Unix socket path). Agent commands get it in their environment |
| `NEXGILE_GIT_HELPERS_DIR` | `/opt/nexgile/bin` in the image, else `infra/runner/bin` of this checkout | Folder of `git-credential-nexgile` and the `gh` wrapper, put first on agent commands' `PATH` |
| `NEXGILE_REAL_GH` | the next `gh` on `PATH`, else `/usr/bin/gh` | The GitHub CLI the wrapper runs (`/usr/bin/gh` in the image) |
| `NEXGILE_GIT_CLONE_TIMEOUT_MS` | `600000` | Clone and fetch timeout (1,000 to 3,600,000) |
| `NEXGILE_READING_CACHE_BYTES` | 30% of the volume, at most 10 GB | The most that the repositories opened on demand may use together (RPO-5.1; 1,048,576 to 1,099,511,627,776). See [Repositories opened on demand](#repositories-opened-on-demand) |
| `NEXGILE_RPC_HOST`, `NEXGILE_RPC_PORT` | `127.0.0.1`, `9100` | WebSocket listener; RUN-02's image sets `NEXGILE_RPC_HOST=0.0.0.0` |
| `NEXGILE_RPC_TLS_CERT`, `NEXGILE_RPC_TLS_KEY`, `NEXGILE_RPC_TLS_CA` | none | Required in `platform` mode unless `NEXGILE_ENV` is `development` or `test`; cert and key go together |
| `NEXGILE_HEALTH_HOST` | `127.0.0.1` | Address of the health listener; RUN-02's image sets `0.0.0.0` for the provider's probes |
| `NEXGILE_HEALTH_PORT` | `9101` | `/health` and `/ready`; must differ from `NEXGILE_RPC_PORT` |
| `NEXGILE_RUNNER_DEV_TOKEN_FILE` | none | `dev` mode only, and required there: one token of at least 32 characters (at least 8 different ones); read at start and left in place |
| `NEXGILE_RUNNER_DEV_DATA_KEY_FILE` | none | `dev` mode only (refused in `platform` mode, ignored with a warning when `NEXGILE_PLATFORM_URL` gives the keys): 32 bytes in base64 (`openssl rand -base64 32`), the data key of the cloud secret protector, key id `dev_<8 hex of its SHA-256>`. A file that is not 32 bytes exits 78 without printing it |
| `NEXGILE_RUNNER_TEST_TIME_SCALE` | `1` | Development and test only (refused on `staging` and `production`): 0.001 to 1, multiplies the volume's lease times, the 60 s key and secrets deadline, its 2 s pause, the platform calls' retry backoff, the heartbeat interval (at least 200 ms), the person's 60 s hold (at least 1 s) and the activity tracker's 2 s look (at least 200 ms), so tests do not wait minutes |
| `TZ` | the process's zone (UTC in a container) | The workspace's time zone, an IANA name such as `Europe/Berlin` or `Asia/Kolkata` (PLT-07 passes `workspaces.time_zone`). Scheduled tasks, the agent's `schedule_task`, the system prompt's date line and the coordinator's times follow it. A name `Intl.DateTimeFormat` refuses exits 78 (`TZ must be an IANA time zone name such as Europe/Berlin or Asia/Kolkata`); the zone is logged at start (`runner.time_zone`) |
| `NEXGILE_RUNNER_ALLOWED_ORIGINS` | empty | Comma-separated Origins accepted on the upgrade; empty refuses any upgrade that carries an `Origin` header (HTTP 403) |
| `NEXGILE_RUNNER_SHUTDOWN_MS` | `25000` | Hard limit for a graceful stop (1,000 to 600,000) |
| `NEXGILE_RUNNER_MAX_CLIENTS` | `50` | Concurrent WebSocket clients (1 to 10,000); one more is closed with 4008 |
| `NEXGILE_RUNNER_MAX_TURN_MINUTES` | `240` | OPS-13: the longest one turn (one task's run from a message to its answer) may run, 1 to 1,440 minutes; PLT-07 passes platform-api's `RUNNER_MAX_TURN_MINUTES`. A longer turn gets the `cloud.task.durationLimit` notice ("This task was stopped at the N-minute limit…") and is stopped as the person's Stop stops it: what the agent wrote stays and the next message continues the chat. Logged at start (`runner.turn_time_limit`); any other value exits 78 |
| `NEXGILE_RUNNER_LAYERS_URL` | their publishers | SHW-6: a mirror of the programs that a workspace fetches only when somebody asks for them, an `https` address with the archives under their own names; what comes is checked against the size and the SHA-256 in the code |
| `NEXGILE_RUNNER_SHARES_MACHINE` | none | MCH-9: `1` where other workspaces run beside this one with the same user id, on a connected machine and in the local stack: each sandbox gets a process cap of its own ([Processes](../../infra/runner/security/README.md#processes)) |
| `NEXGILE_RUNNER_PHONES_ON_TRIAL` | none | MCH-8, development and test only: `made-up` (needs `NEXGILE_RUNNER_LAYERS_URL`) or `without-kvm`, phones where the machine has no `/dev/kvm` ([phone-apps.md](../../docs/cloud/phone-apps.md#operating-it)). |
| `NEXGILE_RUNNER_EXTENSION_STORE_URL` | `https://open-vsx.org` | SHW-6: another store for the extensions of the editor in the browser, an `https` address that answers as Open VSX does |
| `NEXGILE_RUNNER_TEST_HANDLERS` | `0` | `1` registers `test:echo`, `test:whoami`, `test:pushBoth`, `test:childEnvNames`, `test:timeContext` (RUN-08: the date line, the zone `schedule_task` stores, a plain time and a 09:00 task's next run) and RUN-12's hooks (`test:crash`, `test:reject`, `test:logError`, `test:logFlood`, `test:metrics`) for tests and manual checks; refused on `staging` and `production` (exit 78) |
| `NEXGILE_RUNNER_TEST_HOOKS` | `0` | RUN-12's name for the same switch: either one turns the test handlers on, and either is refused on `staging` and `production` |
| `NEXGILE_RUNNER_TEST_USAGE_KILL_AT` | none | Tests only, with the test handlers: `noted`, `session_saved`, `marks_written`, `queued` or `sent` kills the runner (SIGKILL) at that point of a turn's usage event ("Telemetry") |
| `NEXGILE_RUNNER_OTLP_ENDPOINT` | none | The platform's OpenTelemetry collector for runners (PLT-07 sets it per environment, OPS-04 runs it): operator metrics and traces over OTLP/HTTP. Unset: no export, no timer, no network. `http(s)` without user, password, query or fragment; exit 78 otherwise. Reached without the egress gateway, like platform-api: PLT-07 puts its host in `NO_PROXY` (a warning at start says when it is missing) |
| `NEXGILE_RUNNER_OTLP_HEADERS` | none | `name=value,name2=value2` (values URL-decoded) on every export, for example the collector's credential. Removed from the environment before any agent command starts, registered with the redaction, never logged |
| `NEXGILE_RUNNER_OTLP_INTERVAL_MS` | `15000` | Export interval, 1,000 to 300,000 |
| `NEXGILE_RUNNER_OTLP_PROTOCOL` | `http/protobuf` | Or `http/json` |
| `NEXGILE_BUNDLED_ASSETS_ROOT` | `packages/agent-resources` of this checkout | Folder whose `resources/` holds the agent files (docs, skills, permission defaults, the document tools' scripts); `/app/apps/electron/dist` in RUN-02's image. The tool wrappers (`resources/bin`) and the bundled uv come from this folder when it has them (a built `dist`), else from `apps/electron` of this checkout |
| `UV_CACHE_DIR`, `NEXGILE_UV_CACHE_SEED` | none | Both set: on start the runner copies the seed (the image's cached Python packages for the document tools, `/opt/uv/cache`) to the cache folder (`/data/home/.cache/uv` in RUN-02's image) when that folder is missing or empty, or holds an older image's seed (`runner.uv_cache` in the log). Never fatal |
| `NEXGILE_VERSION` | the root `package.json` version | Reported in the handshake and to the agent |
| `NEXGILE_DEBUG` | unset | `1` or `true` turns on debug lines (the runner's and the engine's) |
| `NEXGILE_EGRESS_ALLOWED_DOMAINS` | empty | The gateway's extra allow-list entries (infra/runner/security/README.md, "Network"), checked at start with the gateway's rules: an IP address, a path or a name that is not a host refuses to start, and so does `host.docker.internal` unless `NEXGILE_ENV` is `development`. In `dev` mode without a gateway it is also the browser's allow-list (RUN-09's starting list when unset) |
| `NEXGILE_DEV_ENDPOINT_HOSTS` | `127.0.0.1:4120,host.docker.internal:4120` in `development`, none in `test` | Exact `host:port` entries (lower case, port required, no `*`) whose provider addresses the AI provider setup accepts although they are local or private and not `https:`: the local stack's fake model ("AI providers"). Only in `development` and `test`; set in `staging` or `production`, or not in that form, it exits 78 |
| `NEXGILE_SOURCE_OAUTH_CALLBACK_URL` | none | WEB-16: platform-api's hosted callback for source sign-ins (`<PLATFORM_PUBLIC_URL>/api/v1/oauth/source-callback`, PLT-07 sets it). `oauth:start` accepts no other callback; unset, or not an `http(s)` address without a query, fragment or user (a `runner.config_warning` says so), every source sign-in is refused ("Source sign-ins") |
| `NEXGILE_OAUTH_DIRECT_CALLBACK_URL` | the hosted callback | WEB-16: the callback shared `prepareOAuth` sends to the provider as it is, without the relay page's envelope. Unset, the runner sets it to `NEXGILE_SOURCE_OAUTH_CALLBACK_URL` at start; an operator who needs the relay fallback sets it to an empty string (a `runner.config_warning` says sign-ins then go through the relay page) |
| `NEXGILE_TEST_ENABLED_SIGNINS` | none | Tests only, with `NEXGILE_ENV=test`: a comma list of `claude`, `chatgpt` and `copilot` that the runner offers whatever the terms review says ("AI providers"); in any other environment, or with another name, it exits 78 |
| `NEXGILE_TEST_PROVIDER_STANDINS` | none | Tests only, with `NEXGILE_ENV=test` (RUN-23): a comma list of `<provider host>=127.0.0.1:<port>`, or with `development`, where the local stack sets it ([both engines](../web/e2e/README.md#with-the-claude-engine)), `<provider host>=host.docker.internal:<port>`; the key proxy and the runner's token requests reach that host at the local stand-in. In any other environment, or in another form, it exits 78 |
| `HTTPS_PROXY` (or `https_proxy`) | none | RUN-09's egress gateway, `http://host:port` (PLT-07 sets it). The agent's browser goes through it ("The agent's browser"); any other form exits 78 without printing it |
| `NEXGILE_EGRESS_BROWSE_MODE` | `allowlist` | What the agent's browser reaches: `allowlist` (the workspace allow-list, as agent commands) or `public` (public hosts on ports 80 and 443, through the gateway's `browse` listener). `public` exits 78 unless `NEXGILE_EGRESS_BROWSE_APPROVED` is `D12` |
| `NEXGILE_EGRESS_BROWSE_APPROVED` | none | `D12` once a security owner has approved decision D12 (FND-01); any other value exits 78 |
| `NEXGILE_EGRESS_BROWSE_SECRET` | none | `public` mode, or `NEXGILE_SPECS_WEB_SEARCH=on`, with a gateway: the gateway's `browse` listener secret (at least 32 characters, one random value; exits 78 otherwise), read only then, removed from the environment before any agent command starts and never logged |
| `NEXGILE_SPECS_WEB_SEARCH` | `off` | `on` in a Specs agent workspace (platform-api sets it, with the two variables above): the Specs agent's web reader (AGT-8, below). Exits 78 unless `NEXGILE_EGRESS_BROWSE_APPROVED` is `D12`, or with a gateway and no browse secret. The agent's own browser keeps `NEXGILE_EGRESS_BROWSE_MODE` |
| `NEXGILE_EGRESS_BROWSE_PORT` | `3129` | The gateway's `browse` listener port, on the gateway's host |
| `PLAYWRIGHT_BROWSERS_PATH` | Playwright's cache | Where Playwright's Chromium is (`/opt/ms-playwright` in RUN-02's image). A command gets `~/.cache/ms-playwright` instead, which it can write; the runner links the image's browsers into it at start (`linkImageBrowsers`) |
| `UV_PYTHON_INSTALL_DIR` | uv's folder | Where uv's Python is (`/opt/uv/python` in RUN-02's image). A command gets `~/.local/share/uv/python` instead, which it can write; the runner links the image's Python into it at start (`linkImagePythons`) |
| `NEXGILE_CHROMIUM_EXECUTABLE_FILE` | `/opt/ms-playwright/chromium-executable` | For the Chromium wrapper (`bin/chromium`) and `run_journeys`: the file whose first line is the real Chromium |
| `NEXGILE_PLAYWRIGHT_DIR` | none (`/opt/nexgile/playwright` in the image) | The folder of the Playwright Test that `run_journeys` uses in a project without its own; with it, a project whose Playwright has no Chromium reruns in the image's |
| `NEXGILE_SANDBOX_REQUIRED` | `1` in the image | `1`: every command runs in bubblewrap and the sandbox settings are locked ("Commands in the cloud"). Any other value in `platform` mode on `staging` or `production` exits 78 (`NEXGILE_SANDBOX_REQUIRED: must be 1 in staging and production`); elsewhere the start logs a `runner.config_warning` and commands run as the sandbox settings say, as on a desktop |
| `NEXGILE_SANDBOX_EXTRA_HIDDEN`, `NEXGILE_SANDBOX_EXTRA_BINDS` | set by the runner | Not for you to set: with the forced mode the runner writes its own paths here at start (hidden in every sandbox, and the credential socket bound back in), so the Pi subprocess's sandboxes hide the same |
| `NEXGILE_PIDS_LIMIT` | set by the runner host | Not for you to set: the runner's PID limit where its container's cgroup does not show it (Kubernetes, whose limit is the pod's: the binding sets the resource class's), which the process caps are worked out from (see "Processes"); a value that is not a whole number from 1 is ignored |
| `NEXGILE_COMMAND_NPROC` | set by the runner | Not for you to set: the runner writes the process cap for commands here at start, for `limit-run` (see "Processes") |
| `NEXGILE_SANDBOX_NPROC` | set by the runner | Not for you to set: the same cap, which every session sandbox of the runner's process tree puts in front of bubblewrap with `prlimit` (see "Processes") |
| `NEXGILE_SANDBOX_BRIDGE_RUNTIME` | Node.js (`NEXGILE_PTY_NODE`, else `/usr/local/bin/node`, else `node` on PATH that answers as Node.js) | The runtime of the sandbox's network bridge (see "Processes"). Set it only to choose another runtime: an absolute path to an executable file; anything else leaves the bridge on Bun, logged in `runner.sandbox_bridge` (an error in `staging` and `production`) |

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
folder at start (`runner.start`, `workingFolder`). The folder has a `bunfig.toml` of its own, which turns off Bun's
installing of a missing package while a program runs: a lookup in a person's checkout never downloads one.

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
and `flushRunnerEvents(api, sessionToken)` posts them in order, at most 100 per call and under PLT-15's 1 MiB body
limit, once RUN-04's session token exists. A call answered 413 (a proxy in front of the platform may take less) is
halved by count and bytes and sent again; a single event that still gets 413 is dropped (`runner.events_outbox`
`too_large`), so one oversized event never stops the ones behind it (#391).
`startEventsFlusher` (RUN-05) runs it at start, at once after `kick()`, every 30 s and a last time at shutdown.

### Secrets

The credential, dev token and dev data key files are read once and kept in memory. In `platform` mode the credential file is deleted
right after reading; on a read-only mount the runner logs `credential file is read-only; left in place` once and goes
on (the token is single use). In `dev` mode both files stay. Every `NEXGILE_RUNNER_*` variable whose name contains
`TOKEN` or `CREDENTIAL`, and `NEXGILE_SERVER_TOKEN`, is removed from the environment before any agent command can
start. No log line holds a token: anything that looks like one (`eyJ...`, `nrb_...`, `nrs_...`) is replaced, and so is
every workspace secret's value (`registerSecretValue`, values of at least 4 characters).

## The volume (RUN-04)

Everything a workspace keeps lives on its volume, `NEXGILE_RUNNER_DATA_DIR` (`/data` in RUN-02's image):

| Path | What |
|---|---|
| `/data/.nexgile-volume.json` | `{ "formatVersion": 1, "workspaceId": "<uuid>", "createdAt": "<ISO>" }` (0600), written on the first start |
| `/data/.lease` | `{ "runnerId": "<id>", "heartbeatAt": "<ISO>" }` (0600), rewritten in place every 30 s (a rename would undo the mount that hides it from commands), removed on a stop |
| `/data/config` | `NEXGILE_CONFIG_DIR`: config, chats, threads, projects, settings and the encrypted `credentials.enc` |
| `/data/home` | `HOME`: Claude Code's own state, the terminal's shell history (RUN-07), the uv cache |
| `/data/workspace` | `NEXGILE_WORKSPACE_ROOT`: repository checkouts (RUN-03) |

Before anything is written to it (step 4 of the start, `src/volume.ts`):

- No identity file and an empty config folder: a first start; the identity file is written once the lease is taken.
- An identity file of another workspace: exit 78 within a second, nothing written (`volume belongs to another workspace
  (volume <id>, runner <id>)`). The provider must not retry; OPS-04 alerts on it.
- The identity file of the workspace that `NEXGILE_RUNNER_VOLUME_FROM` names, or none, on a volume that is the copy of a
  build's: taken over once ([Environments](#environments-that-are-built-ahead-mch-3)).
- No identity file but a config folder with files, or an identity file that does not parse: exit 78 (`volume has data but
  no identity file (.nexgile-volume.json)`); a person decides what the volume is.
- A lease of another runner id younger than 90 s: wait for it to expire, checking every 10 s, at most 120 s, then exit
  75 (`volume in use by runner <id>`); the provider starts the runner again later. An older lease (a runner killed with
  `kill -9`) is taken over, so a new runner starts within 100 s of the old one's last refresh. A lease of the same runner
  id (the same instance started again) is taken at once, and so is that of a runner whose process platform-api saw end
  (`NEXGILE_RUNNER_ENDED_IDS`): after a crash the workspace is back in seconds. A runner that is only gone from sight (a
  node that stopped answering) may still write, so its lease is waited out.
- The first lease is created with `O_EXCL`, an expired one is renamed away before the new one is created the same way, so
  of two runners started together exactly one gets it. Every write is atomic (a `.tmp-<pid>` file, fsync, rename, fsync
  of the folder). A runner that finds another runner's id in the lease when it refreshes stops with 75, so two runners
  never write one volume. `/ready` fails with `volume` while the lease is not held.
- The engine's own `config/.server.lock` (one server per config folder on one machine) stays as it is. A container
  killed with `docker rm -f` leaves it behind, and in the next container another process, often a `bun`, can hold the
  PID it names, since each container numbers its PIDs from 1. The engine overwrites a lock whose live PID started after
  the lock was written (Linux, from `/proc`; `packages/server-core/src/bootstrap/lock-identity.ts` `startedAfterLock`),
  so such a start no longer stops with `Another server instance is already running`.

### The volume of a thread (MCH-1)

The machine of a thread starts on a copy of its workspace's volume. platform-api names that workspace in
`NEXGILE_RUNNER_COPY_OF`, and the first start makes the copy its own (`src/volume-copy.ts`) before anything else reads it:

- The identity file still names the workspace. The lease beside it is that of the workspace's runner, which writes another
  volume, so it does not hold here.
- Everything goes that is not on the list of what a thread gets (`THREAD_COPY_KEEPS` in
  `packages/platform-client/src/internal/thread-copy.ts`): the checkouts with the packages in them, and the folders of the
  home folder in which programs and caches live. So `/data/config` with the chats, the other threads, their worktrees and
  `credentials.enc` goes, as do `~/.ssh`, `~/.config`, the shell's history and the files in which package managers keep a
  sign-in.
- The databases beside the workspace ([guide](../../docs/cloud/databases-in-a-workspace.md)) stay with their data. Their servers stood still while the volume was copied, so each opens
  its files as after a crash. Before that they get new passwords, and after it the databases of the other threads go (`strangers` in `src/side-services/one-service.ts`). A workspace that
  begins with a build of an environment gets them in the same way. `bun infra/runner/databases-smoke.ts --copy` tries it with real servers that are written to meanwhile.
- What Git ignores in a checkout gets a second name in the worktree of the thread (`withIgnored` in `packages/server-core/src/threads/worktrees.ts`): hard links, so that
  a large `node_modules` is there at once.
- In each repository go the records and branches of the other threads' worktrees, and every credential in a remote's
  address or in Git's settings. A rebase that somebody had begun in the checkout stays as it is.
- The identity of this machine is written last. A start that was cut off cleans again, and
  `/data/.nexgile-copy.json` says meanwhile that a lease beside it is one of this machine's own runners.
- An empty volume is refused: exit 78, `no_copy`. A thread never starts without its code.

**The workspace stands still for a moment** while its volume is copied (`src/volume-hold.ts`). `machine:hold` stops every
program of the container beside the runner itself (SIGSTOP), after which no Git command and no database is in the middle of a
write, and `machine:release` lets them go on. Both take calls of platform-api's `thread-machines` service only. A hold ends by
itself after the time that the request names, at most 15 seconds, and says so afterwards: platform-api throws that copy away.
Meanwhile the runner answers heartbeats and health checks, and what a person asks for waits until the end. The log line
`volume.hold` names how long it took.

**What a copied volume reveals.** Everything but the provider keys: chats, files, settings and shell history are in the
clear on the volume (encryption at rest is the provider's disk encryption, OPS-02), while `credentials.enc` needs the
workspace's data key, which only the platform holds (PLT-09) and destroys with the workspace; the file is also bound to its
workspace id. `bun run apps/cloud-runner/scripts/scan-volume.ts <folder> [--value <key>] [--all-rules]` lists any secret in
the clear (the artifact secret rules plus literal values; `credentials.enc` skipped, files over 10 MB listed, exit 1 on a
hit). Package folders (`site-packages`, `node_modules`, the uv, pip, npm and Bun caches) are searched for the literal values
only: other projects' code matches the rules (the uv cache the image seeds holds cryptography's `ssh.py`, which names a
private key header, and pandas' tests, which hold a URL with a password); `--all-rules` checks them too.

## Register, keys and the credential store (RUN-04)

**Register.** In `platform` mode (and `dev` mode with `NEXGILE_PLATFORM_URL`) the runner calls `register` once with the
bootstrap token, before the engine loads (`src/platform-session.ts`). A failure exits 75 (the provider starts it again
with a new token); an answer for another workspace, an audience other than `nexgile-runner:<workspace>` or another issuer
exits 78. The session token (`nrs_...`) stays in memory and is refreshed 2 hours before it expires (every 5 minutes after a
failed refresh). The token verifier uses `register`'s issuer and JWKS URL.

**Data keys.** Then `GET protector-key` (`src/data-key.ts`): `{ keyId, key, previous: [{ keyId, key }] }`, each key 32
bytes in canonical base64, each in a buffer of its own, zeroed on a stop or when a rotation replaces them. 5xx and network
failures are retried every 2 s for 60 s, then exit 75; a 4xx or a bad answer exits 75 at once. `/ready` is never 200
without them. In `dev` mode `NEXGILE_RUNNER_DEV_DATA_KEY_FILE` gives the one key.

**The cloud secret protector** (`src/secret-protector.ts`, store name `nexgile-cloud`, which Settings shows as Nexgile
Cloud): the credential store's header keeps the desktop's format with `FLAG_OS_PROTECTED`, and the payload after the
64-byte header is `version (1) | key id length | key id (ASCII) | IV (12) | AES-256-GCM ciphertext | tag (16)`, with the
workspace id as additional data. Every failure to read (unknown key id, another workspace's file, a cut file, a flipped
byte) is `OsProtectorKeyUnavailableError`, and the protector is fail-closed: the store is **locked**, never moved aside or
reset. Locked means nothing is read, every write is refused, the file is kept byte for byte, `/ready` fails with
`credentials` and the log says `credentials.locked` once (with the file's key id and the key ids the runner has); the same
file reads again once the right key is back. A machine-key file (a dev start before) is moved under the protector.

**Rotation.** When the platform's current key is new and the file's key is in `previous`, the runner re-encrypts the file
with the current key at start (`credentials.reencrypted` `{ from, to }`, "credentials re-encrypted from <old> to <new>").
While it runs, a heartbeat answer whose `protectorKeyId` differs makes it fetch the keys once and do the same. The
heartbeat reports the file's key id as `credentialKeyId`, so the platform knows when the old key can go. Writes of the
store are atomic: a killed save or a full disk leaves the previous file whole, and a leftover `credentials.enc.tmp-<pid>`
of a process that no longer runs is deleted at the next load.

## Workspace secrets (RUN-04)

`GET secrets` (`{ env, platformEnv, version }`, PLT-15) is fetched at start (retried for 60 s, else exit 75) and again whenever the
heartbeat answer's `secretsVersion` differs (`src/workspace-secrets.ts`). The secrets reach the processes agents run, never
the runner's own environment: `setExtraCommandEnv` (`@nexgile/shared/agent/extra-env`) is read by
`buildClaudeSubprocessEnv` and the Pi subprocess when they start an agent process, after the proxy variables and before
the session's own overrides and the connection's variables, so a session's `envOverrides` and the AI connection always
win. Names the AI connection sets (`ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL`, the Bedrock and Vertex variables, ...) are
skipped (`secrets.name_skipped`, once per name and version). Names are kept in order up to 1 MiB of `NAME=value` and a
terminator each; once one does not fit, it and every later name are skipped (`secrets.env_too_large`, once per version).
A changed set changes the agent's restart signature (server-core `runtime-config.ts`), so a session's agent is started
again before its next message: a command running when the set changed keeps the old values, the next one gets the new set.
A failed refetch keeps the old set. The values are registered for log redaction and cleared on a stop.

The answer's `platformEnv` (the platform's own OAuth client values, PLT-15) is kept apart: its values are registered for
redaction and offered to the engine through `platformEnv()`, never to `setExtraCommandEnv`, so no agent command can
read them. A workspace secret with the same name is the customer's own and reaches commands as usual. WEB-16 hands the
five built-in OAuth client names (`GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `MICROSOFT_OAUTH_CLIENT_ID`,
`SLACK_OAUTH_CLIENT_ID`, `SLACK_OAUTH_CLIENT_SECRET`) to the engine after each fetch with shared
`setBuiltInOAuthClients` (`onPlatformEnv`, cleared with `{}` on a stop), which the Google, Microsoft and Slack sign-ins
read before their environment: they never go into `process.env`, so no command or MCP server the engine starts sees
them ("Source sign-ins").

## Idle, wake and durable work (RUN-08)

One runner per workspace is affordable only if idle runners stop, and a person who closes the tab must come back to
finished work. The runner says when it is busy and when it must be woken; PLT-07 stops and wakes it.

**Busy reasons** (`src/activity.ts`, looked at every 2 s and at once on a session or client event):

| Reason | Holds while |
|---|---|
| `session_processing` | a session's turn runs (server-core's `onSessionStarted` and `onSessionStopped`) and does not only wait for somebody, or an agent goes on in the background after its chat's turn |
| `thread_working` | a thread's turn runs (its record says running) or a thread keeps the computer awake (`keepThreadsAwake`). A thread that waits on the person (Needs you) is `waits_for_answer` |
| `waits_for_answer` | a turn of a chat or a thread, or of a sub-task that it waits for, asked somebody and waits: for 16 hours (`WAITS_FOR_ANSWER_MS`) |
| `coordinator_turn` | a project coordinator's turn runs |
| `clone` | RUN-03's sync clones or fetches a connected repository for somebody: at a start, when a person asks, when a repository was just connected. The refresh every 10 minutes runs in the background and is not work, or an idle stop of 10 minutes or more would never come |
| `terminal` | somebody typed into a shell in the last 15 minutes, or a program in an open one still works (see below), for a day |
| `dev_server` | a dev server that runs, for 2 hours (`FORGOTTEN_AFTER_MS`), and for a day as long as it still works |
| `debug_session` | a debug session that has not ended (RUN-13), for 2 hours: a program paused at a breakpoint waits for the person. Open language servers do not hold the runner |
| `spec_tasks` | a spec's task run (the Specs panel's Run all Tasks) |
| `workflow_run` | a Conductor workflow run on the Tasks board: it waits between its steps, which run as sessions, and an idle stop must not cut it off |
| `environment_build` | the build of an environment runs (MCH-3) |
| `person_active` | 60 s after the last request of a person (the channel guard calls it after a request passes). A platform service's request never counts: it starts work that is busy by its own reasons |
| `scheduled_run` | the last 60 s before a scheduled task or a thread's retry (`src/status-reporter.ts`): the time the runner asked to be woken for has come, so an idle stop must not take it away before that work starts |

**What only stands there** (a dev server, a debug session, a question) counts from when one more came or from the last request of a
person, whichever is later. Work elsewhere in the workspace does not renew it. That a program in a terminal still works is seen by what it
writes, and by the processors: `src/job-signs.ts` looks each minute whether the programs of the workspace used at least a quarter of one
processor. A sign holds for 15 minutes.

**The idle rule.** The runner keeps no idle timer of its own. PLT-07 stops a running workspace when no gateway
connection is open, the runner reports `busy: false` and `last_active_at` is older than the workspace's
`idle_stop_minutes` (default 30), and after 5 minutes when it woke up by itself and nobody used it since. `register`'s `settings.idleStopMinutes` is logged at start (`runner.idle_settings`,
`appliedBy: platform`) and not applied a second time. `activeClients` counts the open connections whose principal is a
person, so an open tab keeps the workspace running through PLT-07's open-connection rule, not through `busy`, until its
page lets the connection rest after ten minutes without a touch; a page that polls the runner keeps it busy through `person_active`. A stop that begins with nothing busy and no person
connected counts `runner_idle_stop_total`.

**The heartbeat** (`src/heartbeat.ts`, `src/status-reporter.ts`). Every `register`'s `heartbeatSeconds` (30 s), at once
when busy or idle, the clients or the disk state change, and once more at the stop, PLT-15's `RunnerHeartbeat`: `state`
(`stopping` once the stop began, `draining` during a drain, `busy`, else `ready`), `busy`, `busyReasons`, `idleSince`,
`activeClients`, `busySessions`, `lastActivityAt`, `uptimeSeconds`, `nextWakeAt` (the earliest next run of an enabled
scheduled task of the workspace, each in its own time zone, or of a thread's retry wait, minus 60 s; in the last 60 s
before a run it names the run after it, if there is one, so a runner that is stopped then still has a wake), the
pull requests
Threads watch (`watchedPullRequests`) and the repositories and events of GitHub-triggered tasks (`githubTriggers`),
`diskFull` (RUN-09), `credentialKeyId` (RUN-04) and `version`. The body is built when it is sent. A failed beat is
retried with jittered backoff from 1 s up to the period and never stops work (`runner.heartbeat` `failed`, then `ok`
with `after`; `runner_heartbeat_failures_total`); the first one that succeeds carries the state as it is then, and
events wait in RUN-01's outbox. The answer's `secretsVersion` and `protectorKeyId` start RUN-04's refetches,
`repositoriesVersion` RUN-03's sync.

**A drain.** An answer with `desiredState: 'stopped'` (`drain.started`): the next beat reports `draining`, `/ready`
fails with `draining`, a new WebSocket upgrade is refused with HTTP 403, scheduled work and automatic resumes stop
starting, and RUN-01's stop runs so that it ends by `stopBy` (it starts `NEXGILE_RUNNER_SHUTDOWN_MS` before it), or 1 s
after the draining beat without one. Open connections stay until the stop closes them.

**Switched-off features** (`src/disabled-features.ts`). The answer's `disabledFeatures` are the OPS-16 flag keys that
are off for the workspace's organisation (none until a first answer, none in `dev` mode without a platform; each change
is a `runner.features` line). `isFeatureDisabled(key)` is what RUN-06 and RUN-07 read. While `cloud.tasks.start` is
off, the scheduler is paused, automatic resumes wait and each scheduled time is counted missed (`schedule.missed`,
reason `switched_off`); work already running goes on, and when it is on again the next scheduled time runs and the
resumes that waited start. Runs started by a GitHub event are not held by it (they come from the event watcher, not the
scheduler): OPS-16's gate on GitHub events is PLT-05's.

**Features that wait to be opened** (the same file). The answer's `enabledFeatures` are the keys that are on of those a runner
keeps off otherwise (`isFeatureEnabled(key)`; the [screen](../../docs/cloud/screen.md) is the first). Without an answer the
last list counts, kept in `<config folder>/enabled-features.json`; in `dev` mode without a platform all are on. Each
change is a `runner.features` line with `enabled`.

**Background work at start** (`src/background-start.ts`, before `/ready` turns 200). For every project of the workspace
what `threads:openProject` does without a window: watch its pull requests and GitHub event triggers, schedule its
Queued threads (a thread marked running that no session runs is marked `app_closed` first) and let its coordinator go
on. Then the schedule watch starts, every watched pull request is read once at once, instead of after `prPollMinutes`,
and the automatic resumes run (`runner.background_start`). With Threads off only the schedule watch starts.

**Every member acts on a project.** The runner starts Threads with `singleWindowOwner: false`: no window owns a
project, so two members' clients both send messages, pause, resume and archive (roles are RUN-10's checks), and no one
sees `runningElsewhere`. The desktop keeps its one-window rule.

**What resumes by itself** (`src/auto-resume.ts`). At each start, and when `cloud.tasks.start` is switched on again,
threads stopped `app_closed` less than 24 hours ago (a runner stop, a kill or a drain cut them off) are resumed, told
"The cloud runner stopped while you were working, before you reported, and started again by itself.", and the
thread's record keeps the time in `autoResumes`. Each resume is written to `<config>/cloud-auto-resume.json`
(atomically) before it starts, so a runner killed during it still counts it; one that did not start is taken off
again. After 3 within 24 hours a thread waits for the person's **Resume**, as on the desktop, and the platform gets
one `thread.resume_limit` event (`{ resumes: 3, limit: 3 }`; `runner_auto_resume_total{result}`: `resumed`, `limit`,
`not_started`). Delete the
file to reset the counts. **A thread that had asked somebody** when the runner stopped (`stopped.waited`, state Needs you) would only ask
again, so it goes on once a person is there: one opens the workspace, or answers from a phone, a channel or the list of all
work (`onAnswer` of the channel guard). That holds for 14 days. **What does not:** a thread stopped by the person, the coordinator, its budget
(`cost_limit`), a pause or an archive; chats outside threads, the Specs panel's Run all Tasks and Conductor workflow
runs, which keep the engine's interrupted state for the person to continue. A chat that had asked somebody repeats the question
(`packages/server-core/src/sessions/session-manager/unfinished-turn.ts`).

**Scheduled times that passed** (`src/schedules.ts`). PLT-07 wakes the runner 60 s before a task (`nextWakeAt`), and a
start can take longer. The latest time of each task that passed while the runner was stopped, no longer than an hour ago
and nearer than the next one, runs at the start (`schedule.late`, `matcherId`, `due`, `lateMs`): one run for each task, so
a stopped runner never fires a burst of old runs. `SessionManager.runLate` starts it as it would have run at its time,
unless the task's history or its latest run says that it began since. All other times, and each one while
`cloud.tasks.start` was off, are missed: they are logged (`schedule.missed`, `matcherId`, `due`, `count`, `reason`
`stopped` or `switched_off`), added to `runner_schedule_missed_total` and, after a stop, written into the task's history.
A miss means that a wake failed. The scheduler waits until the watch has looked, and then takes the minutes after that one.
`<config>/cloud-schedule-state.json` keeps the last minute the scheduler worked, written 1.5 s after each minute's tick
and at the stop. A runner that drains starts nothing and writes none, so what comes due until it ends is the next one's.

**Notifications** (`src/notifications.ts`). Each thread notice is one runner event through the outbox (kept across
restarts, sent in order, retried with the same `id`): `thread.finished`, `thread.needs_you`, `thread.failed`,
`thread.turn_finished`, `thread.coordinator_posted` and `thread.reminder`, with the thread (`threadId`) and its title
(plain text, at most 200 characters) in the envelope and `data` as PLT-15's schema for the type has it
([runner-control-channel.md](../../docs/cloud/runner-control-channel.md), "The registry"): `thread.needs_you` says why
(`reason` `permission`, `question` or `other`), the others send `{}`. Never the notice's text. `threadsFocus`
answers `{ focused: false }`, so no notice is dropped for a tab nobody sees; PLT-12 delivers them and WEB-15 shows them.

**Time zone.** With `TZ` set (see "Variables"), `schedule_task` stores the workspace's zone, the system prompt's date
line names it (for `Asia/Kolkata`: `GMT+5:30`) and a task at 09:00 runs at 03:30 UTC. Members in other zones see
times in the workspace's zone ([docs/cloud/scheduled-tasks.md](../../docs/cloud/scheduled-tasks.md)).

**Wake time.** `runner.start` (`listening`) carries `wakeSeconds`, the time from the process start to the engine
listening with its background work started (`runner_wake_seconds`). `infra/runner/wake-bench.sh` measures, through
PLT-07's local Docker provider and RUN-02's image, wakes to the first answered RPC (`--runs`), recoveries after a
`docker kill` mid-turn (`--crash-runs`: the replacement's `/ready` and the resumed thread's report) and scheduled
wakes (`--schedule-runs`: stopped, woken at `nextWakeAt`, the task's run); it writes `wake-bench.json`.

The counters and gauges (`runner_busy`, `runner_idle_stop_total`, `runner_auto_resume_total{result}`,
`runner_schedule_missed_total`, `runner_wake_seconds`, `runner_heartbeat_failures_total`) are kept in
`src/runner-metrics.ts` and in the log line of the event that changed them, and RUN-12 exports them ("Telemetry").

## Git and GitHub (RUN-03)

With a platform, the runner gets Git and GitHub access right after `register` (`src/github/access.ts`). In `dev`
mode without a platform none of this starts and the cloud-workspace channels answer an empty status.

**The token.** One broker (`src/github/token-broker.ts`) asks PLT-15's `POST git-credentials` for the GitHub App's
installation token (PLT-05 mints it) and keeps it in memory only: refreshed when less than 5 minutes remain, one request
at a time, and on a failure the cached token is used while it is valid and the next try waits a jittered 1 to 60 s.
With no valid token, Git and `gh` print "GitHub access is not available right now (the platform could not be reached).
Try again in a minute." An installation token covers the repositories it was minted for, so a connected list that names
a repository the token does not cover makes the next request ask for a new one. A workspace's repositories can be of
several GitHub accounts (RPO-5.1): the platform answers one token for each installation of the App, the broker keeps all of
them, and Git gets the one of the repository it asks for; `gh` and the pull request watcher, which name no repository, get
the first. Every token is registered with the log
redaction as it arrives, and the log rules also mask the stateless `ghs_<app id>_<JWT>` shape; no length is assumed.

**The credential socket** (`src/github/credential-socket.ts`): a Unix socket, mode 0600, at
`NEXGILE_GIT_CREDENTIAL_SOCKET`, else `/run/nexgile/git-credentials.sock` when that folder is writable, else
`$HOME/.nexgile/git-credentials.sock`. One JSON line in, one out. `{"op":"git","protocol","host","path"}` gets
`{"username":"x-access-token","password":...}` only when the protocol and host (with its port) are those of
`GITHUB_WEB_URL` and the repository is connected (case-insensitive; `protocol=http` only in development and test);
anything else gets `not_connected` with "This repository is not connected to this cloud workspace.". `{"op":"gh"}` gets the
token and the host. A line over 4 KiB, one not read within 2 s, bad JSON or a 33rd connection at once gets `bad_request`.
Each request is one `git.credential_request` line (op, host, repository, result, reason), never the token.

**The helpers** (`infra/runner/bin/`, `/opt/nexgile/bin/` in the image, root-owned, 0755; `NEXGILE_GIT_HELPERS_DIR`):

- `git-credential-nexgile`: Git's credential helper. `get` asks the socket; a refusal prints `quit=1`, so Git neither
  asks another helper nor prompts, and the reason goes to stderr. `erase`, which Git calls when the host refused the
  password, makes the runner ask the platform for a new token before the next `get`, at most once a minute (`github.token_refused`): the
  App was taken off the account and installed again, for example. `store` does nothing.
- `gh`: first on `PATH` (the image and the runner's tool environment), it asks the socket and runs the real `gh`
  (`NEXGILE_REAL_GH`, `/usr/bin/gh` in the image) with the token in that one process's environment: `GH_TOKEN` for
  github.com and `*.ghe.com`, `GH_HOST` and `GH_ENTERPRISE_TOKEN` for GitHub Enterprise Server. In development and test,
  for OPS-01's fake GitHub, `NEXGILE_DEV_GH_HOST` is the `GH_HOST` (the fake's HTTPS listener), `NEXGILE_DEV_GH_CA_FILE`
  the `SSL_CERT_FILE`, `GH_REPO` the origin's owner and name when no `-R` is given, and a `--hostname` equal to
  `GH_HOST` is dropped (gh refuses a host with a port there). Checked with gh 2.89.0 and the image's 2.106.0, whose
  `gh help environment` describes `GH_TOKEN`, `GH_ENTERPRISE_TOKEN` and `GH_HOST` the same way.

**Git settings.** The image's `/etc/gitconfig` (`infra/runner/gitconfig`) names no host: the helper, after an empty
`helper =` that clears any other, and the transport rules `protocol.allow = never` and `protocol.https.allow = always`.
`gc.autoDetach` and `maintenance.autoDetach` are off: Git tidies a repository up before the command ends, since what a
command leaves running ends with its sandbox, and a tidying that is killed leaves `HEAD.lock` behind.
At each start the runner writes `$HOME/.gitconfig` (`src/github/gitconfig.ts`, first line a marker): the helper for
`GITHUB_WEB_URL`, `url.<GITHUB_WEB_URL>/.insteadOf` for `git@<host>:` and `ssh://git@<host>/`, the same transport rules
plus `protocol.http.allow = always` only in development and test (the plain-HTTP fake), and `[user]` = the App's bot from
the token answer (`nexgile-dev[bot]` with the fake). A `.gitconfig` without the marker (your own HOME in `dev` mode) is
left alone (`github.git_home_config` `skipped`); put your own settings in `~/.config/git/config`. A `.gitmodules` or remote
that uses `ext::`, `file://`, `ssh://` or `git://` fails with Git's "transport ... not allowed". The runner itself never runs
`git submodule` ([below](#submodules-and-large-files)).

**Checkouts** (`src/github/checkouts.ts`). Each connected repository is checked out at its `mountPath`
(`<NEXGILE_WORKSPACE_ROOT>/<owner>/<repo>`). An entry is used only when `fullName` is `owner/name`, the `mountPath` is
inside `NEXGILE_WORKSPACE_ROOT` with no symbolic link below it, and the `cloneUrl` has the scheme, host and port of
`GITHUB_WEB_URL` and no user; otherwise it is `failed` with `invalid_repository` and nothing is written. A new repository
is cloned with `--filter=blob:none` into `<path>.partial-<runnerId>` and renamed when done (two at a time, timeout
`NEXGILE_GIT_CLONE_TIMEOUT_MS`, 10 minutes); one with a checkout gets `git fetch --prune origin`. A start first deletes
every leftover `*.partial-*`, so a runner killed during a clone leaves nothing half done, and the lock files Git left in
a checkout (`index.lock` and the like, `src/github/left-locks.ts`), so a commit works after a crash in the middle of one. After a clone, a `.git/config`
holding `x-access-token` or `ghs_` is deleted with the clone. The list is read at start, every 10 minutes, when the
heartbeat answer's `repositoriesVersion` changes (`GET workspace`), and on `cloud-workspace:sync-repositories`; one sync
runs at a time and a call during one gets its result. A repository no longer connected keeps its checkout and shows as
`disconnected` (`<config>/cloud-repositories.json` remembers it; OPS-07 decides retention), and gets no token. A repository
that got another name or place keeps its checkout, whose remotes get the new address, and `src/github/renamed-repositories.ts`
tells the threads, the chats and the code index of the new name
([what follows a new name](../../docs/cloud/github-app.md#in-the-workspaces-that-have-the-repository)). `/ready`
fails with `repositories` until every connected repository has been cloned or has failed with its error.

**Workspace and projects** (`src/github/bootstrap-workspace.ts`). With a platform the runner's engine workspace is
`<config>/workspaces/cloud` (a config folder that already lists one keeps it), its default working folder, where new
chats start, is the checkout when it has one repository and `NEXGILE_WORKSPACE_ROOT` otherwise, and each connected repository gets a project named after it, working in its checkout, with
"Threads open pull requests on GitHub" on. A second start creates nothing (`github.workspace`, `projectsCreated`).

**Working folders.** A session (`sessions:create`, the `updateWorkingDirectory` and `setAdditionalDirectories`
commands), a project (`projects:create`, `projects:update`), a task's `cwd` (`tasks:create`) and the workspace's default
(`workspaceSettings:update`) may name only a folder inside `NEXGILE_WORKSPACE_ROOT` or the temporary folder, by real
path (`WORKING_FOLDER_CHANNELS`, `src/overrides.ts`). Anything else, the config and home folders included, answers
"Access denied: in the cloud, a working folder must be inside the folder where the repositories are checked out" and logs
`rpc.path_refused`. A session with no folder keeps its session folder.

**The engine's own GitHub code** uses the same token through four setters (`@nexgile/server-core/github-host-hooks`;
the desktop calls none of them and keeps the person's `gh` login): `setPlatformGitHubToken` puts the broker first in the
PR watcher's `TokenChain` (its `via` label is "Nexgile Cloud"), `setGitHubRepoLister` makes Coding mode's
`git:listRepos` list the connected repositories and `git:createWorktree` refuse any other with the message above,
`setGitHubApiBase` points GraphQL at `<GITHUB_API_URL>/graphql`, and `setGitHubViewerLogin` makes the App's bot the
threads' viewer.

**Channels** (`src/github/cloud-workspace.ts`, registered only by the runner): `cloud-workspace:get-status` (viewer)
answers `{ repositories: [{ nameWithOwner, path, state, lastFetchedAt, error?, trusted, changedSinceTrust }], tokenExpiresAt }` with `state`
`cloning`, `ready`, `failed` or `disconnected`; `cloud-workspace:sync-repositories` (editor) syncs and answers the same;
the push `cloud-workspace:status-changed` carries it after each change. A failed fetch of an existing checkout keeps it
`ready` with the error.

**What an agent command can do:** clone, fetch and push the connected repositories, and run `gh` (pull requests,
`gh api`) on them as the App's bot. **What it cannot do:** get a token for a repository that is not connected, find a
token in a file, a remote URL or its environment (`GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN` and
`GITHUB_ENTERPRISE_TOKEN` are removed, and a workspace secret of those names is skipped), use a transport other than
HTTPS, or work in a folder outside the checkouts. A checkout starts untrusted: a session there asks before a command
that changes something, and a thread in its project stays Queued, until the owner trusts it (see "Repository trust").

**Accepted risk.** An agent command can ask the helper for the token (that is how `git push` works), so a
prompt-injected agent can call GitHub with the App's permissions on the connected repositories until the token expires
(at most 1 hour), and can send it only to hosts RUN-09's egress rules allow. PLT-05 keeps the App's permissions to what
Threads need; the thread merge guard still applies to `gh pr merge`, and branch protection on GitHub is the real guard
(WEB-04's guide recommends it).

**Troubleshooting a failed clone.** `cloud-workspace:get-status` gives each repository's `error.code` and Git's last
stderr line (tokens redacted); `github.checkout` in the log has the action, code and seconds.

| Code | What to check |
|---|---|
| `not_connected` | The repository is not in the workspace's connected list, or the App's installation does not include it (PLT-05). |
| `invalid_repository` | The platform's entry: `fullName`, a `mountPath` outside `NEXGILE_WORKSPACE_ROOT` or under a link, or a `cloneUrl` for another host than `GITHUB_WEB_URL`. |
| `auth_failed` | GitHub refused the token: the installation lost the repository, or the repository is gone (`Repository not found`). GitLab (RUN-19): GitLab refused the token (`HTTP Basic: Access denied`, or `You are not allowed to push code` without `write_repository`), or PLT-06 marked the connection invalid or its token expired: an owner or admin replaces it. Azure DevOps (RPO-3.3): it did not take the sign-in, or the application may not read the repository (`TF401019`) or push to it. |
| `clone_timeout` | Larger than `NEXGILE_GIT_CLONE_TIMEOUT_MS` allows, or GitHub is slow; the next sync tries again. |
| `disk_full` | The volume is full (OPS-07's quota). |
| `platform_unavailable` | `git-credentials` failed: see `github.token_refresh` and `runner.platform_call` lines. |
| `git_error` | Anything else; the message is Git's own. "The network policy refused <host> (<reason>)" (RUN-19): the network gateway refused the Git host (RUN-09's reason, `not_allowed` for a host not on the allow-list). |

### Submodules and large files

RPO-11, behind the switch `specs.submodules` (heard with the heartbeat). What people see is in
[code-index.md](../../docs/cloud/code-index.md#submodules).

**Submodules** (`src/github/submodules.ts`). `.gitmodules` is text that whoever can push to a repository wrote, so nothing acts on it.
`parseGitmodules` and `locateSubmodule` (`@nexgile/shared/codebase-index/git-pointers`) read which repository an address
means; a local path, a command (`ext::`), an option (`-u…`), another protocol or a user in the address names none. Only a
repository that the platform listed for this workspace is fetched: from the `cloneUrl` of that list, with its connection's token.
Each such repository is cloned once, bare and without files, into `<checkout>/.git/nexgile-modules/<id>.git`; the submodule's folder
is a worktree of it at the pinned commit, and a thread's worktree gets worktrees of the same clone. A folder with files in it is left alone, except
where nobody works (an agent's own checkout), which is moved to the commit that is pinned. Three levels, 100 submodules, and no clone with less than 1 GB of free disk. A submodule
that cannot be read never fails its checkout.

**Large files** (`src/github/large-files.ts`). A pointer of Git LFS is what the checkout has. The tool `fetch_large_file` of a
session asks `<cloneUrl>/info/lfs/objects/batch` with the connection's token for one file; `.lfsconfig` is not read. The
address of the answer must be on the repository's own host, or a public one over HTTPS, and gets the headers of the answer, never
the token. At most 50 MB, of source and documents by their name. The content is written only when its size and SHA-256 are the
pointer's, and the file is marked (`--assume-unchanged`) so that Git goes on seeing the pointer.

The image has Git LFS too (#2305), set up in `/etc/gitconfig` so that a checkout brings no content. A large file that is added goes into the
commit as a pointer, and its content goes up with the push: the hooks of chats and threads (`packages/server-core/src/threads/worktrees.ts`)
run `git lfs pre-push`, because the hook that Git LFS makes for itself lands in a folder that is theirs. In an image without the
program they refuse a commit that would hold such a file whole. `git lfs pull --include <path>` brings a file that is over the 50 MB of the tool.

### Whose name and whose signature a commit has (PRQ-6, PRQ-7)

Where the organisation puts its people's names on commits, or has a key that signs them, each session gets a folder of its own
under `/tmp/.nexgile-git/` (`src/person-git/`, whose `index.ts` says what is in it; `/run/nexgile` is too small for many chats): Git settings that count more than a checkout's own, the
credential socket with the session's rights, GitHub's API for `gh`, and `signing.sock`. What is allowed is the platform's to say each
time ([person-git-tokens.md](../../docs/security/person-git-tokens.md), [signed-commits.md](../../docs/cloud/signed-commits.md)).

**A signature.** Git runs `git-sign-nexgile` in place of `ssh-keygen`, which asks `signing.sock` with the text of the commit; the runner
asks `POST commit-signing/sign`, and the platform signs. No private key comes to a workspace. A platform that does not answer is asked
again for a minute, and then Git makes no commit. Only checkouts of the workspace's repositories are signed. What the runner commits by itself (the merge
of the branches that a thread waited for, **Update from base**) gets the same settings from a folder without a person (`ownEnv`). `git.sign` lines have the
result, the repository's id and the time, never the text.

### The sign-in to the organisation's cloud accounts (MCH-13)

While `cloud.identity_tokens` is on and a sign-in can count in the workspace (`cloudSignInsVersion` of the heartbeat), each chat and thread, and the shells of each,
has a folder under `/tmp/.nexgile-cloud/` (`src/cloud-sign-in/`; `/run/nexgile` is too small for many chats): a token for each sign-in, which `POST identity-tokens` gives and which is renewed in its place at half of its
time, `env.json` with the variables that the clouds' tools read, and `identity.sock` for `nexgile identity` (`infra/runner/bin/nexgile`). A command sees its own folder alone
and cannot write into it. Language servers, scripts that run in every permission mode, the engines and the runner's own Git get none. The folder goes an hour after
the last command of its work. The guide is [cloud-sign-in.md](../../docs/cloud/cloud-sign-in.md).

### A secret that changes while an agent works

An agent's program keeps the environment that it began with, and a thread can work for hours in one turn. So each fetch that brings other workspace secrets
(`workspace-secrets.ts`, `onChange`) does three things ([for people](../../docs/cloud/organisation-settings.md#when-a-workspace-gets-a-change)):

- **The next commands of a program that works** read `env.sh` in a folder of their chat (`NEXGILE_CHANGED_SECRETS`, `src/own-secrets/changed.ts`), which every bash does first
  (`infra/runner/etc/commands.sh`). It replaces a variable only while that still has the old value: what the project, a hook, a person's own secret or the command itself set under
  the name stays. What the rules of the chat keep from it is not in the file, and a program that begins anew finds it empty. The folder lies below `/tmp/.nexgile-own/`, in memory,
  and only the commands of its chat see it.
- **The next message** of a chat whose program waits starts that again, with its MCP servers (`tryRefreshAgentRuntime`; `agentIsMidWork` says when it would cut something off).
- **The old values stay hidden** in results (`noteReplacedSecrets`, and `known.json` for the agent's own process).

A runner without that folder (macOS and Windows on a company's own machine) does the last two.

### The own secrets of people (CTL-8)

While the heartbeat has a `personalSecretsVersion`, the commands of a chat or thread have the secrets of the one person who asked for the work of its turn, and the
shell of a person has theirs (`src/own-secrets/`). They come from `POST personal-secrets`, which names one person, and lie in files below `/tmp/.nexgile-own/`, never in
the environment of an agent's program: one folder for each session and shell, in it one for each person, and only that of the person of now is shown to a command, as
`NEXGILE_OWN_SECRETS`. A bash reads `env.sh` there when it starts (`infra/runner/etc/commands.sh`), a shell at each prompt.

- **Whose it is** says the session (`ownSecretsPersonOf`, `packages/server-core`): nobody's when a schedule, an event, a door or a token of the organisation started the
  work, or as soon as a second person writes into the turn. 20 seconds after a turn the file has no values: a command that was started in the background at its very end still gets them, and
  a program that goes on keeps what it has. With a second person the file is deleted in the step that hands the words to the agent, and the agent's program starts anew with the next turn of
  another person.
- **A terminal of one's own:** while they are on, each person has a shell of their own in a session, which nobody else can open, read or write into, with a history of
  its own (`/data/home/.terminal/people/`). The app names it by the session's id, as before (`terminal.ts`). A shell that everybody used goes on until it ends or somebody restarts it, and has
  nobody's secrets. Neither have dev servers, hooks, setup commands, tool servers and checks.
- **When the platform does not answer,** what is known stays only as long as heartbeats say that nothing changed. After that, or 75 seconds without a heartbeat, the
  commands start without, and say on their standard error which name is missing.
- **In what tools answer** the values are replaced by `[secret NAME]`, in every chat of the workspace: `known.json` in the same folder has everything that was handed out since the start. The app opens no file there for anybody (`isClosedInCloud`).
- **What the engines write down of a command's output:** the one for all models hides the values while the command prints, before it cuts the text or keeps it in a file
  (`hidden-values.ts` in `packages/pi-agent-server`). The Claude engine writes them as they are, so each chat has a folder of its own for that, `/tmp/.nexgile-claude/<session>`, which the
  commands and file tools of other chats do not see; a file tool that reads there, or in `~/.claude/projects`, answers with the values hidden (`showsSecrets`), and no page of the app opens either.

### GitLab and other Git hosts (RUN-19)

A workspace's repositories can also come from a GitLab connection or a generic Git server (PLT-06,
[git-hosts.md](../../docs/cloud/git-hosts.md)). `register` and `GET workspace` list them with `provider: 'gitlab'` or
`'generic'`; `git-credentials` answers one entry per connection beside GitHub's, with the connection's `baseUrl` (its
sub-path when GitLab is installed under one), `username`, `token`, `expiresAt` and `scopes`, and a connection an owner
must fix in its `unavailable` list with PLT-06's message.

**The tokens** (`src/gitlab/host-tokens.ts`). `GitHostTokens` keeps those entries in the runner's memory only, fed by
every `git-credentials` answer (the GitHub broker's included). Each entry serves its host and sub-path only; GitLab's
project paths (`group/sub/project`) are compared case-insensitively, a generic server's repository path exactly; two
connections on one host are told apart by their repositories. The entries are read again after 15 minutes, when a token
expires within 5 minutes (at most once a minute), when the connected list names a new repository, when the heartbeat says that a
connection has another token (`gitTokensVersion`), and when a host refuses a token, to the runner itself or to a command of an agent
(at most every 5 minutes); one request at a time, with a jittered 1 to 60 s backoff after a failure, during which the tokens that have not
expired keep working. A token past its `expiresAt` is never handed out. Every token is registered with the log redaction
as it arrives; `git.host_tokens` lines carry hosts and counts only.

**Git.** The credential socket answers a GitLab or generic host with that connection's `username` and token, only for a
connected repository on its host and sub-path (`http` only in development and test), PLT-06's message for a connection
marked invalid, and `not_connected` otherwise. No socket hands out a token for the GitLab API: any other `op` is
`bad_request`. `~/.gitconfig` gets `[credential "<baseUrl>"]` with the helper for each host, and `url.<baseUrl>/.insteadOf`
for `git@<host>:` and `ssh://git@<host>/` (one per host name), rewritten when the hosts change. `GITLAB_TOKEN`,
`GL_TOKEN`, `GITLAB_PRIVATE_TOKEN` and `GITLAB_ACCESS_TOKEN` are removed from every command's environment.

**Checkouts.** A GitLab entry needs a project path of at least two plain segments, a GitLab or generic `cloneUrl` over
HTTPS (HTTP in development and test) on a host other than `GITHUB_WEB_URL`, with no user, query, `%`, `.` or `..`, ending
with the project path (a generic server's path is the repository's whole path). It is checked out at its `mountPath`:
`<NEXGILE_WORKSPACE_ROOT>/<group>/<subgroup>/<project>`, or `<root>/<host>/<path>` when that path is taken by another
repository (PLT-15 decides). Before each clone or fetch its connection's token is asked for: an invalid connection fails
with PLT-06's message (`auth_failed`) and a repository the platform handed no token for with `not_connected`, without
running Git. When GitLab refuses the token, the tokens are read again and Git runs once more if the platform now hands
out another (an owner replaced it in PLT-06), so a replaced token works without a restart. After a clone or fetch the
checkout commits as the connection's bot: `user.name` and `user.email` in its own `.git/config` from GitLab's
`GET /user` (a no-reply address `<username>@noreply.<host>` when GitLab shows no e-mail), `Nexgile Cloud` for a generic
server. A `.git/config` holding `glpat-` or a URL with a user name is deleted with the clone. When Git fails with a 403
or 503 from the proxy, the runner asks the network gateway itself (a `CONNECT` of its own, `src/github/egress-probe.ts`)
and the status says "The network policy refused <host> (<reason>): it is not on this workspace's network allow-list."
with RUN-09's `X-Nexgile-Egress-Reason`.

**The GitLab API** (`src/gitlab/client.ts`). The runner's own calls (its commit identity and the merge requests below)
use REST v4 over `fetch` with the `PRIVATE-TOKEN` header and the project path encoded once as `:id`; 15 s per call, at
most 4 in flight, and a 429 or 5xx (or no answer) tried at most 3 more times after `Retry-After` (at most 30 s) or a
jittered 1, 2, 4 s. A write (`POST`, `PUT`) is tried again only after a 429, which says GitLab did not do it, so a merge
is never sent twice. Each try is one `gitlab.request` line (op, host, status, seconds, attempt, result: `ok`,
`rate_limited`, `server_error`, `timeout`, `unreachable`, or `refused` for another 4xx) and counted in
`runner_gitlab_requests_total{op,result}` and `runner_gitlab_request_seconds`. GitLab.com's limits are per user (for a
connection, its token's bot) and by plan: see the rate limits under **Merge requests**.

**Merge requests** (`src/gitlab/thread-gitlab.ts`, `map.ts`, `router.ts`). Threads, their PR card and Coding mode reach
a pull request through server-core's `ThreadGitHost`; the runner installs `RunnerThreadGitHost` with
`setThreadGitHost`. It reads the folder's `origin` (or the request's address) and sends the call to `gh` for the
runner's GitHub host, as before, to `ThreadGitLab` for a project of one of the workspace's GitLab connections (its
host and sub-path), and refuses any other host with "Merge requests are not available for this Git host." (Git still
works there). On GitLab:

- **A thread only pushes.** There is no `gh` or `glab` in the sandbox and no API token for the agent, so a thread in a
  GitLab project is told to commit and push its branch and nothing else. When its turn ends and the project's landing
  is a pull request, the runner opens the merge request into the base branch as the connection's bot (title: the
  thread's title; description: its report), once: an open one of the branch is used instead (GitLab's 409 "Another
  open merge request already exists" included). With another landing, the card's **Create PR** opens it the same way.
- **The card** shows `!N` and "Merge request !N" for a merge request address. Its state, checks, review and
  mergeability come from the merge request in `gh pr view`'s shape (`map.ts`), so the watcher and the card are the
  same code as for GitHub:
  - state: `opened` and `locked` are open (draft when `draft`), then `merged`, `closed`;
  - checks: `head_pipeline.status` as one check named "pipeline": `success` and `skipped` pass, `failed` fails,
    `canceled` is done without failing (as a cancelled GitHub check), every other status (`running`, `pending`,
    `manual`, `scheduled`, an unknown one) is pending, and no pipeline is none. The failed jobs of a failed pipeline
    stand in the place of that check, see **Why a check failed**;
  - review: GitLab's "Request changes" is changes requested, approvals still needed are review required, an approval
    is approved;
  - mergeable, from `detailed_merge_status`: `mergeable` can merge, `conflict` conflicts, `need_rebase` is behind,
    `unchecked`, `checking`, `preparing` and `approvals_syncing` are unknown, and every other status (`ci_must_pass`,
    `not_approved`, `discussions_not_resolved`, …) blocks, so Merge when ready waits for GitLab.
- **The watcher** (THR-16's `ThreadPrWatcher`, every 2 minutes or the project's **Check pull requests every**) reads a
  merge request with 3 calls: the merge request (with its pipeline), its approvals and its discussions (all pages);
  the project's settings are read once in 10 minutes, so the first read makes 4, and the jobs of a failed pipeline once
  for each state of it (2 more). With the card's **Tell the thread
  about failing checks and review comments** on, a failed pipeline (with its address) and a new note go to the thread,
  in the same message as for GitHub, which begins with "GitLab:". A note does not say what its author may do in the
  project, so it counts as a member's on a private project, when its author approved the merge request, or when GitLab
  says that they may push (#2305; `GET …/members/all/:id`, once in 10 minutes for each author, for the last 30 of them);
  others are never passed to the thread. Diff notes are inline comments.
- **Comments of a review** (#2305; `packages/shared/src/threads/pr-reviews.ts`,
  `packages/server-core/src/threads/request-reviews.ts`). At the hosts without a command line the agent has two tools:
  `review_comments` lists the open conversations with an id for each comment, and `answer_review` writes the answers where
  the comments stand (`ThreadGitHost.prAnswer`): GitLab `POST …/discussions/:id/notes` or `…/notes`, Azure DevOps
  `…/threads/{id}/comments` or `…/threads` (closed from the start), Bitbucket `…/comments` with its parent. They are
  offered while such a host is connected, to a thread and to a Coding chat, and work on the requests of the own session
  only. The app signs each answer, hides secrets by their form, makes GitLab's orders (`/merge`) and `@all` harmless, and
  does not write again what stands there already. After a refusal the rest is not tried. A comment with our signature is
  no news for the watcher, so that agents do not answer each other. A comment that answers another one comes with that
  one; of a comment of somebody who may not write to the repository only that it is there.
- **Merge it** and **Merge when ready** merge from the runner (`PUT …/merge` with the head that was read and the
  project's method: `squash` when the project requires it, else a merge commit); GitLab's own "merge when pipeline
  succeeds" is never asked for. A push after the read makes GitLab answer 409: "Merge request !N was not merged: its
  branch changed after it was read", nothing is merged, and Merge when ready tries again when the merge request
  changes. A draft (405) and a conflict (406) are said in GitLab's words. After the merge the card reads it again and
  the thread is resolved, as for GitHub.
- **Why a check failed** (PRQ-8, #2322; `packages/shared/src/threads/{failed-jobs,host-jobs,check-logs,read-job-log}.ts`,
  `packages/server-core/src/threads/failed-checks.ts`). `ThreadGitHost.prJobs` and `prJobLog` give the jobs of a
  request's newest commit and the log of one, on every host: GitLab `GET …/pipelines/:id/{jobs,trigger_jobs,test_report}`
  (`bridges` before 19.2) and `…/jobs/:id/trace`; Azure DevOps `_apis/build/builds/{id}/timeline`, `…/logs/{id}` and the
  test runs of the build; Bitbucket Cloud `…/pipelines/{uuid}/steps`, `…/steps/{uuid}/log` and its test report; GitHub
  through `gh api …/actions/jobs/<id>/logs`. For the builds of a Bitbucket server, which run elsewhere, there is the
  address only. Only jobs that failed and may not fail count. A log is read as it comes and never kept: `LogReader`
  holds the places with a sign of a failure and the end, at most 12,000 characters leave it, and secrets are hidden by
  their form first. The agent asks with the tool `failed_checks`, for the requests of its own session only; the text is
  marked as the host's data. **Fix CI** and the watcher's message bring 3,000 characters of the first three jobs. The
  card (`threads:getPrJobLog`) shows 2,500. A connection without the right falls back to the one check of the pipeline,
  and the card and the tool name the right.
- **The chat chip** (`services/pr-watch`): the runner sets `setExtraRemoteHosts` with its GitLab hosts (so
  `group/sub/project` remotes parse) and `setMergeRequestWatchClient`, which reads the branch's merge request with 3
  calls (the branch's merge requests, approvals, discussions). The chip says "GitLab", counts a `canceled` pipeline as
  failed (as GitHub's rollup counts a cancelled check) and uses the same schedule as for GitHub (15 s while a pipeline
  runs, 30 s after a change, 2 minutes when quiet).
- **The picker** (Coding mode's new session) lists the workspace's GitLab projects with their host beside the GitHub
  repositories (`setGitHubRepoLister`, `provider: 'gitlab'`). A project the runner has checked out is listed once, as
  that checkout, and a pick makes a worktree from it; one not on disk yet is cloned with `git clone` from its
  connection's clone URL (the credential helper gives the token). The picker does not list generic Git servers.

Rate limits: GitLab.com counts API, web and Git over HTTPS requests per user (for a connection, its token's bot) and by
plan (docs.gitlab.com/user/gitlab_com/rate_limits, read 2026-12-04): Free 5,000 an hour with bursts of 100 a minute (the
Free limits are in effect), Premium 15,000 an hour (1,250 a minute), Ultimate 25,000 an hour (2,000 a minute); its older
limit of 2,000 API requests a minute per user applies on every plan too. At the default 2 minutes, 50 watched merge
requests make 75 calls a minute (3 each), 4,500 an hour: within Free's 5,000, with little left for Git and the chip.
Merge requests unchanged for an hour are read every 10 minutes (50 make 900 an hour). The chip reads every 15 s while a
pipeline runs (3 calls, and the list of the branch's merge requests every 2 minutes, since a list says nothing of a
pipeline), so 50 chips open on running pipelines make 625 a minute: beyond Free's burst, and kept up,
every plan's hourly limit; GitLab then answers 429 and the client waits its `Retry-After`. A self-managed GitLab's
limits are its administrator's.

What is not done yet: the news lines under the card (`threads.pr.news.*`) still say "Pull request #N", and the thread's
messages start "GitHub:", for a merge request too. Generic Git servers have no merge requests. A token without `api`
clones and pushes, and the card says "This GitLab token cannot open merge requests (needs the api scope)." Specs'
export to a GitLab project is platform-api's ([docs/cloud/git-hosts.md](../../docs/cloud/git-hosts.md#spec-export-as-a-merge-request)).

**What an agent command can do on GitLab:** clone, fetch and push the connected projects as the connection's bot, within
the token's scopes (`write_repository` to push). **What it cannot do:** get a token for another project or host, read
one from a file, remote URL or its environment, or ask the socket for one outside Git (`op: 'api'` is `bad_request`).

**Accepted risk.** As with GitHub, a command can ask the helper for the token, so a prompt-injected agent can use it with
the token's scopes (a project or group access token, chosen by the owner in PLT-06) until it is replaced, and send it
only to hosts RUN-09's egress rules allow. GitLab has one token for Git and the API: with `api` (which opening merge
requests needs) that includes GitLab's API, and the token lives up to a year where GitHub's lasts an hour. Hence
PLT-06's advice of one project token with the Developer role; GitLab's protected branches are the real guard.

**Checked against:** GitLab's documentation of `GET /user`, project access tokens (any non-blank Git user name with the
token; the bot `project_<id>_bot_<random>`), REST conventions (`PRIVATE-TOKEN`, URL-encoded paths, 429 with
`Retry-After`), the GitLab.com rate limits, and (for merge requests) the Merge requests API (`state`, `draft`,
`detailed_merge_status`, `head_pipeline`, `sha` on merge, 405/406/409), the Merge request approvals API, the
Discussions API (diff note `position`), the Projects API (`squash_option`, `default_branch`, `visibility`) and the
pipeline statuses, read 2026-12-04; PLT-06's fake GitLab (`apps/platform-api/test/fakes/
fake-gitlab.ts`) serves Git smart HTTP over real bare repositories for the tests (`src/gitlab/__tests__/`,
`test/gitlab.integration.test.ts`).

### Azure DevOps (RPO-3.3)

A repository of an Azure DevOps connection ([git-hosts.md](../../docs/cloud/git-hosts.md#azure-devops-services); a customer's
administrator reads [azure-devops.md](../../docs/cloud/azure-devops.md)) works as one of GitLab does, through the same parts:
`GitHostTokens`, the credential socket, the checkouts, `RunnerThreadGitHost`, the chat chip and the picker. What differs:

- **Its name** is `organisation/project/repository` with spaces and any letters, 1 to 100 characters each, no slash, no control
  character, and none that is `.` or `..`. The clone URL must be that repository's own, on `dev.azure.com`, once its percent-encoding
  is taken off; a `%2F` or `%5C` in it is refused. The checkout is in `/data/workspace/<organisation>/<project>/<repository>`, with
  the names as they are.
- **The token** is the access token that Microsoft Entra ID gives the connection's application, for about an hour, and is asked for
  again before it ends; the client secret and the certificate never come here. A connection with a personal access token gives that
  one. Git sends either as the password of Basic authentication, a REST call as `Bearer` or `Basic` (the entry's `authScheme`).
  A submodule whose address is the one for SSH (`git@ssh.dev.azure.com:v3/...`) or one from before 2018
  (`https://<organisation>.visualstudio.com/...`) is read as the connected repository that it means, over HTTPS.
- **The only host is `dev.azure.com`**, for Git, Git LFS and the REST API. The runner calls no other host of Microsoft: the sign-in
  is platform-api's. RUN-09's gateway lets it through only for a workspace with such a repository.
- **The client** (`src/azure-devops/client.ts`, REST 7.1) has the timeouts, tries and the limit of 4 calls in flight that GitLab's
  has (`src/host-rest.ts`). Azure DevOps also slows a caller down with `Retry-After` in an answer of status 200: the organisation's
  next call then waits, and one that would wait longer than 30 s fails with the time. A sign-in that is not taken answers 401, 203
  or a redirect to a sign-in page: the entries are read again. Each try is one `azure_devops.request` line, counted in
  `runner_azure_devops_requests_total{op,result}`.
- **Pull requests** (`pull-requests.ts`, `map.ts`; what the hosts share is in `src/host-pull-requests.ts`). The thread commits and pushes its branch; the runner opens the pull request,
  as the application. Its description has at most 4,000 characters. The card shows the statuses, the builds and the status checks that
  branch policies ask for (one that nobody has posted yet is pending), the reviewers' votes, and whether it can be merged. The thread
  hears of a failed check and of new comments; a comment counts as one of somebody who can write only in a private project or when
  its author approved the pull request, because Azure DevOps does not say more.
- **Merge it** completes the pull request at the commit that was read, with the first merge type that the policy **Limit merge types**
  allows, and leaves the source branch. A policy is never overridden: one that is not met is named on the card. When somebody
  pushed since the read, Azure DevOps answers 409 and nothing is merged. A pull request set to complete by itself counts as **Merge
  when ready**.
- **What an agent command can do** is what the application may do in the repositories of the workspace, as for GitLab. The token is for
  the whole application, not for one repository, and ends within the hour: Azure DevOps has no narrower one. So give the application
  only the projects that Nexgile needs, and protect the main branches with policies.

| Call | Documentation (read on 2026-12-22) |
|---|---|
| `GET _apis/connectionData` | the application's own id and name; used by Microsoft's own clients |
| `GET _apis/git/repositories/{repo}` | [Repositories - Get](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/repositories/get-repository?view=azure-devops-rest-7.1) |
| `GET`, `POST .../pullrequests`, `GET`, `PATCH .../pullrequests/{id}` | [Pull Requests](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests?view=azure-devops-rest-7.1) |
| `GET .../pullRequests/{id}/statuses` | [Pull Request Statuses](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-statuses?view=azure-devops-rest-7.1) |
| `GET .../pullRequests/{id}/iterations` | [Pull Request Iterations](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-iterations?view=azure-devops-rest-7.1) |
| `GET .../pullRequests/{id}/threads` | [Pull Request Threads](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-threads?view=azure-devops-rest-7.1) |
| `GET _apis/policy/evaluations` | [Evaluations - List](https://learn.microsoft.com/en-us/rest/api/azure/devops/policy/evaluations/list?view=azure-devops-rest-7.1) |

Tests: `src/azure-devops/__tests__/`, and `test/azure-devops.integration.test.ts` with a whole runner against
`apps/platform-api/test/fakes/fake-azure-devops.ts`, which serves Git over real bare repositories.

### Bitbucket (RPO-4)

A repository of a Bitbucket connection ([git-hosts.md](../../docs/cloud/git-hosts.md#bitbucket); a customer's administrator reads
[bitbucket.md](../../docs/cloud/bitbucket.md) or, for a server, [bitbucket-server.md](../../docs/cloud/bitbucket-server.md)) works as one of
GitLab does, through the same parts. What differs, for Bitbucket Cloud first:

- **Its name** is `workspace/repository`. The checkout is in `/data/workspace/<workspace>/<repository>`.
- **The token** is the access token of a repository, a project or a workspace, or the API token of an account: Git sends it as the
  password of `x-token-auth`, a REST call as `Bearer`. A submodule whose address is the one for SSH
  (`git@bitbucket.org:...`) is read over HTTPS with the connection's token.
- **The hosts** are `bitbucket.org` for Git and `api.bitbucket.org` for the REST API; RUN-09's gateway lets them through only for
  a workspace with such a repository. The content of a file in Git LFS comes from the address that Bitbucket names, which may be
  on another host: a workspace whose network is limited needs that one in its own list too.
- **The client** (`src/bitbucket/client.ts`, for Cloud `cloud-client.ts`, REST 2.0) has the timeouts, tries and the limit of 4 calls
  in flight of `src/host-rest.ts`. Bitbucket Cloud counts the calls of a token (1,000 an hour for repositories) and refuses with a
  429 that names no time: no call goes out with that token for a minute then, and one that is asked for says so. Bitbucket's merge
  checks have a limit of their own. Each try is one `bitbucket.request` line, counted in
  `runner_bitbucket_requests_total{op,result}`.
- **Pull requests** (`pull-requests.ts`, `map.ts`). The thread commits and pushes its branch; the runner opens the pull request, as the
  token's account. The card shows the build statuses of the newest commit, who approved it or asked for changes, and whether
  Bitbucket's merge checks let it be merged. A thread hears of a failed build and of new comments: the comments are read again when
  the pull request changed and every 10 minutes, so a watcher makes three calls a time. A comment counts as one of somebody who can
  write only in a private repository or from a reviewer of the pull request, because Bitbucket does not say more; the account of a
  token never does.
- **Merge it** reads the pull request and merges it only when its newest commit is the one that was read, because Bitbucket takes no
  commit with a merge; what is pushed in the moment between the two is merged too, unless Bitbucket notices it (409). It takes the way
  that the target branch offers first, and leaves the source branch. Merge checks are never overridden: Bitbucket's words are on the
  card. A merge that Bitbucket works on for longer, or that waits in a merge queue, is looked at for 20 seconds, and shows at the
  next read.
- **What an agent command can do** is what the token may do, as for GitLab. The token of one repository is the narrowest.

What is different with **Bitbucket Data Center**, a server at any other host than `bitbucket.org`:

- **Its name** is `PROJECT/repository`, below `<address>/scm/<project>/`. A submodule's address for SSH (`ssh://git@<host>:7999/...`)
  is read over HTTPS.
- **The token** is that of a project, a repository or a person. Git needs a person's token with that person's user name, which the platform
  hands out with it (`username`); the commits then have their name and address, as the server shows them (`serverPerson`).
- **The client** is `server-client.ts` (`<address>/rest/api/latest`), and the server is the only host. A 429 has the seconds to wait.
- **Pull requests** have a version: a merge names the one that was read, so nothing is merged that was pushed after it. A server refuses to
  merge with the token of a project or a repository, and Atlassian says that no token can: the card then says to merge in Bitbucket.
- **Comments** come from the newest 500 activities of the pull request.

| Call | Documentation (read on 2026-12-23) |
|---|---|
| `GET`, `POST .../pullrequests`, `GET`, `PUT .../pullrequests/{id}`, `GET .../comments`, `POST .../merge`, `GET .../merge/task-status/{id}`, `GET .../mergeability/checks` | [Pull requests](https://developer.atlassian.com/cloud/bitbucket/rest/api-group-pullrequests/) |
| `GET .../commit/{id}` | [Commits](https://developer.atlassian.com/cloud/bitbucket/rest/api-group-commits/) |
| `GET .../commit/{id}/statuses` | [Commit statuses](https://developer.atlassian.com/cloud/bitbucket/rest/api-group-commit-statuses/) |
| `GET /repositories/{workspace}/{repository}` | [Repositories](https://developer.atlassian.com/cloud/bitbucket/rest/api-group-repositories/) |
| `GET /user` | [Users](https://developer.atlassian.com/cloud/bitbucket/rest/api-group-users/) |

The calls of a server are in Atlassian's [REST API of Bitbucket Data Center](https://developer.atlassian.com/server/bitbucket/rest/)
(8.19, 9.4 and 10.0): `projects/{key}/repos/{slug}` with `/pull-requests` (`/{id}`, `/activities`, `/merge`), `/commits/{id}/builds`,
`/settings/pull-requests` and `/default-branch`, and `users?filter=`.

Tests: `src/bitbucket/__tests__/`, against `apps/platform-api/test/fakes/fake-bitbucket-cloud.ts` and `fake-bitbucket-server.ts`, and
`test/bitbucket.integration.test.ts` with a whole runner against the made-up server.

## Code index (SAG-07)

With a platform, the runner keeps a code index of each connected repository (`src/code-index.ts`; the work is
`@nexgile/server-core/services/code-index`). platform-api's `code-index` service reads it through
`codebaseIndex:status`, `codebaseIndex:refresh` and `codebaseIndex:search` (platform callers only; registered by
`handlers.ts`, so the desktop has none of them; without GitHub access the status is empty and every refresh or search
is `unknown_repository`). See [docs/cloud/code-index.md](../../docs/cloud/code-index.md) for what platform-api does
with it.

- **Where.** A detached worktree per repository at `${NEXGILE_WORKSPACE_ROOT}/.index/<owner>__<repo>`, made from the
  checkout at `mountPath` with `git worktree add --detach`. Hooks are off for every command the index runs
  (`core.hooksPath=/dev/null`, `core.fsmonitor=false`), which pass the runner's credential helper and transport rules
  on the command line as RUN-03's own do. No session works in it. The persisted index is in `<config>/code-index` on
  the volume, so a restart re-reads only the files that changed while the runner slept (5,000 files, 10 changed: 10
  read).
- **When.** After each sync of the checkouts (the first at start, then every 10 minutes and when the connected list
  changes) every repository moves to `origin/<default>`: pushes made while the runner slept are applied at wake
  without a call from platform-api. A `codebaseIndex:refresh` moves it to a pushed commit, fetched first when the clone
  does not have it yet, and only when the commit is on the default branch. Changed paths come from
  `git diff --name-only --no-renames -z`; more than 1,000, or an old commit that is no longer an ancestor (a force
  push), re-walk the whole tree; `full: true` (Rebuild index) reads every file again. The first job after a start also
  puts back files a runner stopped during a checkout left behind (`checkout --force`, a stale `index.lock` removed).
- **How hard.** One job at a time across repositories, one per repository with the newest commit replacing a queued
  one; `git` runs under `nice -n 10`, and a job waits while the cgroup uses 90% of its memory limit (at most 10
  minutes). The file watcher stays on as a backstop.
- **Input checks.** `repository` must equal a connected `owner/repo` exactly, `commit` must be 40 or 64 lower-case
  hex characters, `paths` (tests only) at most 1,000 relative paths without `.`, `..` or `.git`, `query` 1 to 500
  characters, `maxHits` 1 to 20, `maxChars` 1 to 20,000; anything else is refused (`unknown_repository`,
  `invalid_commit`, `invalid_argument` in the error's message and `data.reason`) before any process starts.
- **Search** waits at most 30 s for the repository's first build or a running refresh, then answers from the index as
  it is with `stale: true`. Each hit's text passes `redactSecretsInText`.
- **Failures** keep the previous index and set `lastError` (`no_checkout`, `worktree_failed`, `fetch_failed`,
  `commit_not_found`, `checkout_failed`, `index_failed`) with a fixed sentence: Git's own message, which names files,
  is never stored or returned. `code_index.refresh` in the log has the repository, short commit, mode (`build`,
  `incremental`, `full`, `rebuild`, `none`), result, code, a short `detail` (`timeout`, `auth_failed`, `permission`, ...),
  files and seconds.

- **Who calls an API** (IMP-4, `codebaseIndex:apiCalls`): platform-api gives the routes and field names of an API contract, and the
  service reads the files of the index's worktree once for them (`@nexgile/shared/codebase-index/api-calls`, rules and no model). The
  answer has routes, files, lines, routines, keys of settings and field names, never a line of code, an address or a value. It answers
  `building` while the first build runs, and says when a repository was too large to read whole.
- **The index and the graph as files** (WIS-1, `src/code-packs.ts`). `codebaseIndex:pack` (`{ repositoryId, kind: index|graph, commit?, ask }`)
  makes one file of a repository, a main one or one that is opened on demand, and answers at once: `making` with its step, `ready` with
  commit, size and SHA-256, or `failed` with a code. The same `ask` again joins the work and never starts it twice. `codebaseIndex:packRead`
  gives a piece of up to 4 MB. The files are in `<config>/code-packs`, one for each repository and kind, gone after 30 minutes without a
  reader and at each start. The runner counts as busy while it makes one. Log line: `code_index.pack`. See
  [docs/cloud/code-index-on-the-platform.md](../../docs/cloud/code-index-on-the-platform.md).

## Repositories opened on demand

RPO-5.1, `src/github/reading.ts`. A Specs agent's workspace checks out at most five repositories; the project's others
come with the connected list as `readingRepositories` and are neither cloned nor indexed until a chat or a job asks. What
platform-api does with it is in [docs/cloud/code-index.md](../../docs/cloud/code-index.md#repositories-opened-on-demand).

- **Channels.** `codeReading:open` (`{ repositoryId, session }`, `session` = `chat:<id>` or `job:<id>`) starts an opening or
  joins the one that runs, and answers at once. `codeReading:status` lists every reading repository with its state, and
  the disk. Both take platform callers only and are not on the desktop. `open` on a failed one tries again, so whoever
  waits asks `status`.
- **Once more** (HLP-4). `codeReading:again` (`{ repositoryId }`) is a person's **Try again**: it fetches one that could not be read
  without a session that holds it, and all the main checkouts when it is one of those. One on its way goes on.
- **Opening.** `git clone --filter=blob:none` at the repository's `mountPath`, under the same credential helper and
  transport rules as the main checkouts, then the code index. Git's own progress gives the per cent. Two clones run at once.
- **Holding.** A repository is held by the sessions that opened it, at most five each; the next one closes the one that
  session used longest ago. A chat lets go when its session ends, a job when it ends. Without a holder the index leaves the
  memory and the clone stays, `kept`.
- **Room.** The clones take at most `NEXGILE_READING_CACHE_BYTES` (30% of the volume, at most 10 GB). Past it the kept
  ones go, the one used longest ago first; one that is held never does (`cache_full`). Below 2 GB of free disk nothing is opened
  once the kept ones are gone (`low_disk`), and a clone that takes the disk below 1 GB is stopped.
- **After a restart** `<config>/cloud-reading.json` says what is on disk, its size and how long it took; nobody holds one. A
  repository that left the list is closed and its clone removed, unless it became a main one.
- **Searching all of them** (RPO-5.2). `codeReading:search` (`{ query, repositoryIds, session, waitMs? }`) finds words in the index
  of every repository it is given, open or not. An open one answers from memory; another from the index file on the disk,
  read in parts and never loaded whole. Searches run one after another. The index file stays when a repository is closed and when
  its clone goes, with the commit it is of; the files of those that are not open take at most 10% of the volume and never more
  than 2 GB. One that was never indexed is read for the first time: one at a time, giving way to an opening that a chat waits for.
- **Logs.** `github.reading` once an opening (repository, result, code, seconds, megabytes) and once a removal. Errors are
  codes with a fixed sentence, never Git's text.

### The code of a release

RPO-10, `src/github/releases.ts` and `release-compare.ts`. A chat can read a repository at the branch, tag or commit that one of the
project's releases names. What it is for is in [docs/cloud/code-index.md](../../docs/cloud/code-index.md#the-code-of-a-release).

- **Channels.** `codeRelease:open` (`{ repositoryId, ref: { type, name }, session }`) starts a checkout or joins the one that
  runs, and answers at once; `codeRelease:status` says how far it is; `codeRelease:search` finds words in the index of an open one;
  `codeRelease:compare` lists what differs between two open ones, or one and the default branch. Platform callers only, not on the desktop.
- **Where.** A detached worktree of the repository's clone at `${NEXGILE_WORKSPACE_ROOT}/.releases/<repository>@<name>`. `.ignore` in the workspace
  root names the folder, so no search of today's code enters it. The ref is kept as `refs/nexgile/releases/<name>`, never as a branch.
- **The index** starts from the one of the default branch (`startFrom`): only the files that differ are read. It is searched on the
  disk. A code graph is built when `nxgraph_*` is asked about the release.
- **Holding.** At most four a chat; while somebody holds one its files do not change. At most eight are on the disk, none is checked out
  with less than 2 GB free, and one that nobody asked about for 7 days goes.
- **Logs.** `github.release` once an opening and once a removal: repository, result, code, seconds. Never a ref, a path or Git's text.

A Specs agent's main checkouts also follow their default branch at each sync, as the index does. Before RPO-5.1 they stayed
at the commit of their first clone.

## Code graph

The agent's `nxgraph_explore`, `nxgraph_callers`, `nxgraph_callees` and `nxgraph_impact` tools read a graph of the
repository's symbols and the links between them (`src/code-graph.ts`; the work is
`@nexgile/server-core/services/code-graph`, the engine `@nexgile/code-graph`).
[docs/cloud/code-graph.md](../../docs/cloud/code-graph.md) describes the whole feature.

- **Where.** One graph per connected repository, of its default branch, built from the code index's worktree into
  `${NEXGILE_WORKSPACE_ROOT}/.code-graph`. Every chat and Specs job on the repository asks that one graph; source is read
  from the chat's own checkout. A chat that works above the repositories (a Specs question) asks the graph of the one
  repository there is, or names one of them.
- **When.** Each time the code index brought the worktree to a commit. The first graph is built at once, later ones only
  while somebody asked within the last 7 days; an older one follows at its next question. A repository that is
  disconnected loses its graph at the next sync.
- **How hard.** A helper process per build, one at a time, `nice` 10, with what the cgroup has free less 384 MB. A build
  waits up to 10 minutes for that memory, ends itself above it, and is stopped when less than 160 MB are left; the kernel
  is told to end it before anything else (`oom_score_adj`). The reading process ends after 2 minutes without a question.
- **For people.** platform-api's `code-index` service asks `codeGraph:uses` what uses a name (DBR-4, the project's Uses
  page): names, files and lines, never source. It answers at once: from the last finished graph, or that one is being
  built (`building`), cannot be (`failed` with the code) or did not answer (`error`). `symbol` is 1 to 300 characters,
  `steps` 1 to 5, `limit` 1 to 200; anything else, or a repository that is not connected, is refused before the graph is
  asked. A question counts as one of the last 7 days. `codeGraph:reach` asks once for everything a change starts from (IMP-1,
  the impact report of a spec): up to 200 names, line ranges and files, answered in the same way. `codeGraph:settingTables` names
  the tables that look like settings (DBR-2, the project's Configuration tables page). `codeGraph:flagReads` says where the code reads
  up to 2,000 feature flags (DBR-5, the page of a list of flags). `codeGraph:unused` names the code that nothing in the repository
  uses (DBR-8, the project's page of code that is probably never used). `codeGraph:jobs` answers the batch jobs of the code with the data
  files that they read and write (DBR-6, the page of a plan of batch jobs), and leaves out files that the agent may not see.
- **Off.** `cloud.code_graph` in the heartbeat's `disabledFeatures`, or the workspace's Settings → App: the tools are not
  offered, `codeGraph:uses`, `codeGraph:reach`, `codeGraph:settingTables`, `codeGraph:flagReads`, `codeGraph:unused` and `codeGraph:jobs` answer `failed` with `off`, and the graphs are deleted.

## History of lines (DBR-3)

The agent's `code_history` says which commits changed some lines (`src/code-history.ts`; the work is in
`@nexgile/server-core/services/code-history`). [docs/cloud/code-history.md](../../docs/cloud/code-history.md) describes it.

- **Where.** The checkout a chat works in, also a thread's worktree. A chat above the repositories names one of them.
- **Old contents** are fetched with the runner's own credentials and transports (`runnerGitTransportArgs`) into a folder of
  `TMPDIR` that is deleted with the answer: the clone does not grow. Every `git` is the shim, so it runs in the Git sandbox.
- **How hard.** One question at a time, 30 seconds, 200 MB of old versions.
- **`codeHistory:lines`** (DBR-3.2, `runnerCodeHistorySource`): the same question from platform-api's `specs-agent` service, for
  **Why?** beside a rule. The repository is one of the workspace's; one that is opened on demand is opened for the
  question's session and given back when it is answered.
- **`codeHistory:merged`** (PAS-1): what was merged into a repository's default branch, some at a time, for the work that is
  already done. Same service, same rules for the repository.
- **Off.** `cloud.code_history` in the heartbeat's `disabledFeatures`: the tool is not offered, and both channels answer `off`.

## Environments that are built ahead (MCH-3)

A repository says in `.nexgile/environment.yaml` or `.devcontainer/devcontainer.json` what its code needs. platform-api
starts a workspace of the kind `environment_build` for each build, asks its runner to do it, stops it and keeps a copy
of its volume; a new workspace of that repository begins with the copy ([guide](../../docs/cloud/environments.md)).
`src/environment/` is the runner's part. Reading the files is
`@nexgile/shared/environments`.

**The machine of a build.** It has no people, no agent, no code index and no refresh of its repositories. Three channels,
for platform-api's `environments` service only (`@nexgile/protocol`'s `environment-build.ts`; any other workspace answers
`not_a_build`):

- `environmentBuild:start` begins the one build of this machine, `environmentBuild:status` answers with its phase, its
  steps, the lines of its log after a number, and why it failed, `environmentBuild:stop` ends what runs.
- Phases: `cloning`, `reading`, `steps`, `check`, `searching`, `sealing`, then `good`, `failed` or `stopped`; `unknown` when
  the runner was started again while it built. A volume that was used before is refused (`used_disk`): what an earlier
  attempt left would be in the copy.
- Steps and the check run where an agent's commands run: the forced sandbox, the workspace's network rules, no Git token.
  They get the variables of the description, and of the workspace's secrets only those that the description names. Limits:
  30 minutes for a step unless it says more (60 at most), 120 for the whole build; a disk that is 97 % full ends it.
- Every line of the log is masked before it is kept: the secrets in each form that a program prints them in, and every Git
  token of this machine.
- `.git` of each checkout is kept aside while the steps run and put back after them, so that a step can leave neither a
  hook nor a setting that a later command of the runner would follow; the branch stands at the cloned commit again.
- Before a build is good, the whole volume is searched for the values of the secrets and the Git tokens: as they are, in
  base64, hexadecimal, URL and JSON form, in compressed files and archives, in file names and links
  (`secret-search.ts`, in the sandbox without a network). One hit, or a search that could not look at everything, fails the
  build.
- `.nexgile-environment.json` is written last. When the runner stops, it deletes everything that belongs to the machine
  (`/data/config`, the identity, what is not a tool's in the home folder).

**The first start with a copy.** `NEXGILE_RUNNER_VOLUME_FROM` names the build. Under the lease the runner deletes the same
things once more (a machine that was killed could not) and writes the identity of its own workspace. A volume without the
file of that build was not finished: everything on it goes, and the workspace begins empty. Each checkout then moves to the
newest commit of its default branch once, as long as nobody worked in it; the libraries that the steps installed stay.
At every start the variables and the folders for the PATH are given to all commands (`setPlainCommandEnv`,
`infra/runner/etc/commands.sh`); a secret of the same name wins.

## Repository trust (RUN-05)

A repository can carry files that make the agent run commands or change its instructions. As on the desktop, the
engine reads them only from a trusted folder (`isFolderTrusted`, `<config>/trusted-folders.json`); in the cloud a
person trusts a checkout explicitly, at the commit they read, and every member sees who did it and what changed since.

**What trust loads** from a checkout, and so what the summary lists: project hooks (`.nexgile/hooks.json`, the older
`.nexgile/hooks/*.json`, and the hooks of `.claude/settings.json` and `.claude/settings.local.json`), custom agents
(`.nexgile/agents`), steering (`.nexgile/steering`), project skills (`.agents/skills`, `.nexgile/skills`, the mode
folders `skills-<mode>`, and those of subfolders), context files (`AGENTS.md` and `CLAUDE.md` in any case, in the folder
and below), and other files trust turns on (`.nexgile/browser.json`, `.nexgilemodes`, `.roomodes`, `.kilocodemodes`,
`.nexgile/rules*`, command files). In a trusted checkout a command in Guarded or Execute mode no longer asks first.
Trust never turns off the sandbox or the egress rules (RUN-09).

**The summary** (`src/trust/summary.ts`): `cloud-workspace:get-trust-summary` (viewer) `(path)` answers
`{ path, nameWithOwner, headSha, trusted, wouldLoad, changedSinceTrust, outsideLinks, truncated }`. It lists files and
reads hook files as JSON; nothing is run and no front matter is parsed. At most 500 entries per list, each hook command
cut at 2,000 characters and the whole answer at most 256 KiB (`truncated: true` when anything was cut). `outsideLinks`
names each listed file that is a link whose real path leaves the checkout: such a repository cannot be trusted until
the links are removed. The values are plain text (WEB-04 shows them as text).

**Who may trust, and what it does** (`src/trust/service.ts`, `src/trust/channels.ts`):

- `cloud-workspace:trust-repository` (owner, D11) `(path, headSha)`. `path` must be exactly a connected repository's
  checkout root, below `NEXGILE_WORKSPACE_ROOT` with no link on the way and no `..`; `headSha` must be the checkout's
  HEAD (`TRUST_STALE_HEAD`: "The repository changed since its summary was read. Review the trust summary again, then
  trust it."); the summary must have no `outsideLinks` (`TRUST_OUTSIDE_LINKS`: "This repository links files from
  outside it. Remove the links before trusting it."). It writes `<config>/cloud-trust.json`
  (`{ version: 1, repositories: { <path>: { by: <principal.sub>, at, commitSha } }, notified }`, mode 0600, written
  atomically), adds the folder to the engine's list, queues `repository.trusted`, pushes
  `cloud-workspace:status-changed` and starts the projects' Queued threads. If the event cannot be queued, the record
  and the list are put back and the call fails, so no trust goes unaudited. Trusting again at the same HEAD changes
  nothing and sends no second event; calls are taken one at a time.
- `cloud-workspace:untrust-repository` (editor) `(path)`: off the list, record deleted, `repository.untrusted`
  (`reason: 'taken_back'`), a status push, and each project working in the folder is paused (Threads' Pause: its working
  threads stop as paused, nothing new starts and its chat takes no message until someone resumes it). Trusting again
  does not resume a paused project.
- Settings' `trust:add` and `trust:remove` (owner) do the same, `trust:add` at the HEAD checked out now; `trust:list` and
  `trust:check` (viewer) are the desktop's. Any other path, `/`, the workspace root and the config folder included, is
  `NOT_OFFERED_IN_CLOUD` with "Only a connected repository can be trusted in the cloud.", and a platform service gets
  `NOT_OFFERED_IN_CLOUD` for every trust channel.

**Thread worktrees follow their checkout.** The engine makes a thread's worktree in `<config>/worktrees/`, inside its
own folder, which `isFolderTrusted` counts as trusted; it makes one only for a project whose folder is trusted. The runner
installs `setConfigFolderTrustRule` (`src/trust/worktree-trust.ts`): a worktree there is trusted only while the checkout
Git links it to (both ways) is. So untrusting reaches the worktrees too, and a thread resumed after an untrust works
untrusted (its commands ask).

**The workspace root follows all of them.** A chat of a workspace with several repositories starts in the folder that
holds them, which cannot be trusted itself. `setHostFolderTrustRule` (`src/trust/workspace-root-trust.ts`) makes that one
folder, not what is below it, trusted while every connected repository is: its commands ask only until the last
repository is trusted, and again once one is not.

**Changes since trust.** After each sync (RUN-03's fetch), for each trusted checkout, the files in the folders above that
differ between the trusted commit and HEAD or the fetched `origin/<default branch>` (`git diff --name-only --no-renames`)
are its `changedSinceTrust`, in the summary and in each repository of the status. A new non-empty list is pushed and
sent once as `repository.trust_files_changed` (at most 100 file names within 8 KiB, with `fileCount` and `truncated`);
`notified` in `cloud-trust.json` keeps a restart from sending the same list again. Trust is not removed (whether it
should be is an open question for Aryan). A trusted commit Git no longer has counts every listed file as changed.

**JavaScript front matter.** gray-matter runs `---js` and `---javascript` front matter as JavaScript. Our own readers of
skills, agents, modes, plugins and command files use `@nexgile/session-tools-core/front-matter`, which refuses it
everywhere. The runner turns that engine off for its whole process as well
(`@nexgile/shared/utils/front-matter-safety`), for a package that brings a reader of its own: this process holds the
runner's credentials.

**At start**, before the engine starts, the two files are reconciled: a folder on the engine's list without a record,
or a record without the folder (a crash between the two writes, or a file changed by hand), is untrusted in both (fail
closed), logged as `trust.record_mismatch` (error) and sent as `repository.untrusted` with `reason: 'record_mismatch'`.
A `cloud-trust.json` that cannot be read untrusts every checkout and is written again empty.

**Audit events** go through RUN-01's outbox (`<config>/cloud-events-outbox.jsonl`) to PLT-15's
`POST /internal/v1/runner/events`: sent at start, at once after a new event, every 30 seconds and a last time at
shutdown (at most 2 s). While the platform is down they wait in the outbox. Their `data` schemas are
`RUNNER_EVENT_TYPES` in `packages/platform-client/src/internal/runner-events.ts`.

**Known limit.** After trust the agent works in the checkout, so it can change the files trust loads; a commit that does
is flagged above, but a link it adds in those folders without committing is followed by the engine's loaders. Making
those loaders refuse links that leave the folder is a follow-up for the engine.

## Channels in the cloud

Every RPC channel has one entry in the cloud table, `packages/protocol/src/cloud-availability.ts`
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
  temporary folder, by real path, and there nothing that is or holds what an agent's file tools may not read either
  (`isClosedInCloud`: what the runner keeps for itself or for one person). Anything else answers `This path is outside the workspace's folders. …` and
  logs `rpc.path_refused` (the channel only). The full list is `CONFINED_PATH_CHANNELS`. A session's, project's
  or task's working folder and the workspace's default are confined to the checkouts folder (RUN-03,
  `WORKING_FOLDER_CHANNELS`, "Working folders" above).
- The composer's `#url` (`chatContext:resolve` with `provider: 'url'`, `src/url-guard.ts`) fetches public web pages
  only. On the desktop it fetches any address, because the person typed the link on their own machine; on a runner the
  fetch comes from the runner's network. The runner resolves `#url` itself and checks every address before it is
  requested, the first one and each redirect (followed by hand, at most 5). It refuses other schemes, `localhost` and
  `metadata.google.internal`, the hosts the runner reaches without its egress gateway (the platform, JWKS and
  OpenTelemetry URLs and every `NO_PROXY` entry), and any typed or resolved address that is not public: loopback,
  RFC 1918, `100.64.0.0/10`, link-local (the metadata address), multicast, reserved and documentation ranges, the IPv6
  ones, and IPv4 inside IPv6 (mapped, NAT64, 6to4). A name that does not resolve is left to the proxy when one applies,
  and refused otherwise. The answer is `{ ok: false, error: "... #url fetches public web pages only (<why>)" }` and
  `rpc.url_refused` is logged. A name whose DNS answer changes between the check and a direct fetch is not caught here:
  RUN-09's gateway is the boundary. `chatContext:resolve` and `chatContext:suggest` need the editor role, because only
  the composer uses them and a viewer cannot send a message.
- `oauth:start` accepts only the hosted callback and records the sign-in with platform-api before it answers
  ("Source sign-ins").
- `sources:create` makes a local folder source only for a folder inside the workspace (its root, by real path); any
  other path answers `Only folders in this cloud workspace can be used` and logs `source.folder_refused` (the caller's
  `sub`, never the path).

**Large files** (`src/file-transfers.ts`, WEB-14). A file larger than one gateway message goes through object storage,
never through the gateway. `file:importTransfer(workspaceId, { transferId })` (editor) takes an upload the browser put in
storage: the runner reads it in 5 MiB pieces from platform-api's internal API (`GET /internal/v1/runner/file-transfers/:id/content?offset=n`),
writes a hidden temporary file in its own `<workspace>/.nexgile/uploads/<uuid>/` folder while hashing it, checks the
size and SHA-256 the platform declares, renames it to its name (WEB-02's rules) and reports `claimed`, after which the
platform deletes the object. With `folder` in place of the uploads (SHW-8) the file goes into that folder of the workspace under its own name,
or `name (2).ext` where the name is taken (`files-place.ts` of server-core); the finished file is linked to its name, so nothing is ever overwritten. An
import is written down in `<config>/file-imports/<id>.json` before it has a name: the same import asked again, also after the
runner was killed in the middle, joins the one that runs or answers the same path, and a start of the runner ends what was left
open. `file:transferRoom(workspaceId)` (editor) answers the bytes that the volume still takes before it counts as full, and the largest file. `file:exportTransfer(workspaceId, { path })` (viewer, its path confined like the channels
above) sends a regular file of at most 2 GiB in 5 MiB parts, each with its SHA-256, then `complete` with the whole
file's; the browser downloads it from a signed URL. `file:exportFolder(workspaceId, { path })` (viewer, `cloud.folder_download`)
sends a folder the same way, as one .zip file that is made while it is sent (`src/folder-zip.ts`), and answers some names of
what is not in it. Two transfers run at a time and eight wait; one more answers
`HANDLER_ERROR` with `data.reason: 'busy'`. A failure answers a `data.reason` (`disk_full` with `DISK_FULL` for
`ENOSPC`, `EDQUOT` or RUN-09's watcher, `checksum_mismatch`, `transfer_not_ready`, `platform_unavailable`, …) and an
import leaves nothing behind. Every platform call is retried on 5xx and network errors (each is idempotent). The log has
one `runner.file_transfer` line per transfer (direction, outcome, transfer id, bytes, reason), never a name or a path.
Without `NEXGILE_PLATFORM_URL` both channels answer `CAPABILITY_UNAVAILABLE`.

**The film of a run's try** (`src/run-films.ts`, CWK-5). When the change of a cloud run was tried out, its video, a picture for each result and what was
done go to the platform (`POST /internal/v1/runner/run-films`, `PUT …/pictures/:place`, `PUT …/parts/:n`, `POST …/complete`), one film at a time and each
request with the SHA-256 of what it carries. The platform says what is still missing, so a film that broke off goes on from there: after 1 s at first,
then up to a minute later, for an hour at the most, and after a restart of the runner. A later try of the same thread takes the place of the one before.
A film that the platform refuses is not sent again. The run never waits for any of it. The log has a `runner.run_film` line for each attempt (outcome,
run id, round, bytes, reason), never a word of the film, a file name or a path.

**Starts of tasks from outside** (`src/task-starts.ts`, AUT-1, [start-a-task.md](../../docs/cloud/start-a-task.md)). The runner tells the platform which
scheduled tasks the workspace has (`POST /internal/v1/runner/tasks`): when it starts, a second after they changed, and every five minutes. Each time all of
them: name, project, on or off, what a run is, and the names of the fields that the instructions ask for, never the instructions. What came in is handed over with
`automations:startTasks` (the platform service `task-starts` only), which answers for each id with its run; the same id starts one run. The answer to the tasks names
runs that the platform has heard nothing of for a while, and each is told again. Nothing of it happens while `cloud.task_starts` is off.
The answer names the tasks with a check before a run begins too (AUT-4, [only when](../../docs/cloud/start-a-task.md#only-when)): an event of GitHub that such a task looks for itself starts nothing here, but goes up as
`task_event.seen` and comes back as a message when the check says yes. The platform asks for the script of a check with `automations:checkStarts` (the same service), which runs it in the sandbox.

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
| `captureException` | installed | The platform's `captureError`: an `error` line with the stack (RUN-12). |
| `keepThreadsAwake` | installed | The activity tracker (RUN-08): a thread that keeps the computer awake keeps the runner busy, so an idle stop waits. |
| `memoryTidy` | installed | The look through the notes of a memory (WIS-7): whether it is on (`cloud.memory_tidy`), and whether whoever turned the weekly look on may still start work here. The desktop installs none: there it is on. |
| `lookBack` | installed | The look back at chats (WIS-6, `look-back.ts`): whether it is on (`cloud.look_back`, and the organisation did not switch it off), whether whoever wrote last may still start work here, what a model costs, the databases beside the workspace, and what people decided, which goes to the platform for the audit log. The desktop installs none: there it is on. |
| `onSessionStarted`, `onSessionStopped` | installed | The activity tracker (RUN-08): a session's turn keeps the runner busy. |
| `notifyThreads` | installed | Runner events to PLT-15 (RUN-08), turned into notifications by PLT-12 and shown by WEB-15. |
| `threadWaitOver` | installed | Runner-only: a thread does not wait on the person any more, as the runner event `thread.wait_over` (EVR-1), which takes the message about it off their phone. The desktop installs none. |
| `workItemThreadChanged` | installed | Runner-only: a work item thread's changes as the runner event `work_item_thread.changed` (HND-02), which moves the item on the platform. The desktop installs none. |
| `workItemThreadStepsChanged` | installed | Runner-only: the steps of a work item thread's run as the runner event `work_item_thread.steps` (CWK-2). The desktop installs none. |
| `workItemThreadTried` | installed | Runner-only: how a work item thread's change was tried out in the running application, as the runner event `work_item_thread.tried` (CWK-4), and the film of it in parts (CWK-5, `run-films.ts`). The desktop installs none. |
| `taskRunChanged` | installed | Runner-only: how the run stands that a message to a task's address started, as the runner event `task_start.changed` (AUT-1, `task-starts.ts`). The desktop installs none. |
| `taskEventSeen` | installed | Runner-only: an event of GitHub that a task with a check looks for itself, as the runner event `task_event.seen` (AUT-4, `task-starts.ts`): the platform asks the check before a run begins. The desktop installs none, and starts the task at once. |
| `taskLimitReached`, `taskLimitsSet`, `taskFullChanged` | installed | Runner-only: the limits of the tasks (AUT-5, `task-starts.ts`): a message for the owners of the workspace (`task_limits.reached`), what a person changed for the audit log (`task_limits.changed`), and which tasks are full now, for the platform (`POST /internal/v1/runner/tasks`). The desktop shows the first one as a notification of the system and installs neither of the others. |
| `stackedPullRequests` | installed | Stacks of pull requests (PRQ-10, `stacked-prs.ts`): whether they are on (`cloud.stacked_prs`). The desktop installs none: there they are on. |
| `workstreamGoals` | installed | Runner-only: goals of workstreams that are a number (AUT-7, `workstream-goals.ts`): whether they are on (`cloud.workstream_goal`), whether whoever set one may still start work here, and what people do with one, as the runner event `workstream_goal.changed`. The desktop installs none. |
| `workstreamTold` | installed | Runner-only: news of a workstream that lives in a channel of a chat program, as the runner event `workstream.news` (AUT-8, `workstream-news.ts`). The desktop installs none. |
| `outsideThreadChanged` | installed | Runner-only: the changes of a thread that somebody started from outside the app, as the runner event `outside_thread.changed` (DOR-1). The desktop installs none. |
| `outsideThreadsOff` | installed | Runner-only: whether the platform switched work from outside the app off (`cloud.start_outside`, DOR-1). The desktop installs none. |
| `platformAddress` | installed | Runner-only: the public address of the platform. A thread from outside the app that calls the platform's own MCP server says which one it is (DOR-3). The desktop installs none. |
| `setBrowserPaneManager`, `setProjectFolderResolver` | installed | The agent's browser on headless Chromium (RUN-06): `browser.ts`, set up by index.ts, with the project folder from the session's workspace. |
| `setChromeBrowserBridge`, `setBrowserPaneFnsOverride`, `setArtifactWebHost` | not installed | The person's Chrome and the desktop's artifact web host are not offered. |
| `setComputerUseHost` | installed | The workspace's own screen (MCH-7): `screen/computer-use-host.ts`, set by index.ts once the switch `cloud.desktop_screen` gives the workspace one. |
| `setPhoneToolHost` | installed | The phones of the workspace (MCH-8): `phone/tool.ts`, set by index.ts; `phone_tool` is offered while the switch `cloud.phone_emulator` and the machine give the workspace one. The desktop has none. |
| `setPageThumbnailer`, `setArtifactThumbnailer`, `setArtifactVisualExporter`, `setArtifactRenderChecker` | installed | Sealed pages on a Chromium of their own (RUN-15): `artifacts.ts` `installRunnerArtifactHosts`, set up by index.ts with the session manager; posters push the same events as on desktop. |
| `setDevServerHost` | installed | The runner's terminals (RUN-07): `terminal.ts`, set by index.ts; the `dev_server` tool, thread apps and a project's Run start their commands in terminals in the sandbox. |
| `setOsSecretProtector` | installed | The cloud secret protector (RUN-04), registered before the engine reads the store. |

## Source sign-ins (WEB-16)

A source's OAuth sign-in in the browser ends at platform-api's hosted callback, never at a loopback port or the relay
page: the provider redirects to `NEXGILE_SOURCE_OAUTH_CALLBACK_URL`, platform-api checks the sign-in it was told about
and hands the code to this runner (`src/sources/`).

- **Start** (`oauth:start`, editor; `oauth-start-guard.ts` wraps the engine's handler). A `callbackPort`, no
  `callbackUrl`, or any address but the hosted callback exactly answers `HANDLER_ERROR` `Unsupported callback URL` before
  the engine prepares anything (`source.signin` `refused`); so does every start when the runner has no hosted callback
  or no platform session. The engine prepares the flow (the hosted callback goes to the provider as it is,
  `NEXGILE_OAUTH_DIRECT_CALLBACK_URL`), then the runner records it with `POST /internal/v1/runner/source-sign-ins`
  (`SourceSignInRecordRequest`: the state's SHA-256 in base64url, never the state; the flow id, the source's slug, the
  person's `sub` and `expiresAt`, at most 10 minutes away) before the tab gets its answer. A refused record (429 for 20
  pending sign-ins in the workspace, 403 for a person without a role, a network error) ends the flow and answers
  `Could not start the sign-in. Try again.`; a second tab that joins the live flow records nothing. The runner remembers
  who started each flow (at most 1,000, each until its expiry) in memory only.
- **Completion** (`oauth:completeHosted`, `callers: 'platform'`, `complete-hosted.ts`). Only platform-api's
  `source-oauth` service acting for a person reaches it, with `{ flowId, state }` and exactly one of `code` or `error`
  (`CompleteHostedArgs`). Its answer is `CompleteHostedResult`: `{ ok: true, sourceSlug }`, or a reason: `expired` (no
  live flow for that state: expired, ended, or a restart since), `state_mismatch` (another flow's id, or another
  workspace), `wrong_account` (someone else started it, or the runner never saw who did; the flow stays live and the
  code is not used), `denied` (the provider's `error`, ending the flow), `token_exchange_failed` (the provider refused
  the code). `providerError` carries the provider's OAuth error code only when it is a standard one, never its body. A
  completed sign-in stores the tokens for the workspace, answers waiting chats and pushes `sources:changed`.
- **The workspace's sources** (`cloud-workspace:list-sources`, viewer): slug, name, type, enabled and connection state,
  never a URL, header, command or credential, for SAG-04's picker.
- **Network checks** (`cloud-workspace:check-egress`, viewer): which of 1 to 20 `host[:port]` entries (port 443 by
  default; no address, scheme or path) the workspace's egress allow-list lets through, with the gateway's own matcher
  (`gatewayAllowList`), as `{ allowed, refused }`.
- **Built-in OAuth clients.** The platform's Google, Microsoft and Slack clients come in `platformEnv` ("Workspace
  secrets") and reach only the engine's sign-ins (`setBuiltInOAuthClients`), never `process.env`.

- **Refresh and sign-out.** The engine refreshes an OAuth source's token before it is used when it is within 5 minutes
  of expiry or past it (`TokenRefreshManager`; an API source's tool asks before each request), keeping a rotated refresh
  token; a refused refresh marks the source `needs_auth`. `oauth:revoke` (owner) revokes the refresh token at the
  source's server first (`SourceCredentialManager.revokeAtServer`: an MCP server's `revocation_endpoint`, the one a
  generic OAuth API source discovers from `baseUrl`, or its `api.oauth.revocationUrl`; best effort), then deletes the
  credential and pushes `sources:changed`.

`source-oauth.integration.test.ts` runs it on a real runner with the fake platform and the local stack's fake OAuth MCP
server (`infra/dev/fake-oauth-mcp.ts`, `docs/cloud/local-stack.md`). `source-oauth-tokens.integration.test.ts` takes an
MCP server, an API source discovered from `baseUrl` and an API source with an `api.oauth` block through the exchange, a
refresh before each use near expiry (rotation checked), an expired token, the owner's revoke at the server (editors and
viewers refused) and a grant revoked at the server behind the runner's back.

### Sign-ins of the browser for the whole organisation (SHW-9)

An Owner or Admin can share a sign-in at a test environment with every workspace ([browser-sign-ins.md](../../docs/cloud/browser-sign-ins.md)).
`src/browser-sign-ins.ts` is the connection to the platform; what a browser does with a sign-in is in `packages/browser-host/src/shared-sign-ins.ts`:

- **The heartbeat** brings `browserSignInsVersion`, another word whenever something changed. Then the runner says which sign-ins its browsers have, and takes those out that
  ended. While the platform is away the browsers keep what they have, and the next heartbeat asks again. No version: it is switched off, and all of them go out.
- **A question of the browser** (what is there for this environment, the test account by its name) is asked three times at most, because a person or an agent waits. What
  this runner made anew is brought to the platform for as long as its turn lasts, 90 seconds.
- **`browser-sign-ins.json`** of the config folder names the sign-ins that the profiles on disk have, by their numbers: so one that ended while the workspace slept is
  taken out when it wakes. No cookie and no password is in it, nor in a line of the log (`browser_sign_ins.*`).

### Sources that each person signs in to themselves (CTL-7)

An Owner or Admin can choose for a source that each person uses their own account there
([personal-sign-ins.md](../../docs/cloud/personal-sign-ins.md)). `src/person-sources/` is the runner's side:

- `report.ts` tells the platform which sources there are: the name, the address and how one signs in, never a secret. The answer says for which addresses
  somebody chose something. It is kept in `person-sources.json` of the config folder, so a runner that starts while the platform is away goes on with it.
- `connection.ts` makes the calls: each goes to the platform, which adds the sign-in and calls the source. No sign-in is ever in the runner. A call that did not
  reach the platform waits up to 45 seconds and goes out once. One whose answer got lost is not repeated when it may have done something; the agent hears that.
- `index.ts` holds what chats wait for, in the same file. It looks every 5 seconds, after ten minutes every 15 seconds and after an hour every minute, and tells
  a chat until the chat's next turn has begun. After seven days it stops looking.
- Where each has their own, the sign-in of the workspace is ended at the source and deleted, and `oauth:start` and `sources:saveCredentials` refuse a new one.

The engine asks for whom a call is at each call (`packages/shared/src/sources/own-sign-ins.ts`), and shows the card in the chat
(`packages/server-core/src/sessions/session-manager/own-sign-ins.ts`).

## AI providers (RUN-11)

The provider setup is the engine's (`settings:setupLlmConnection`, `LLM_Connection:*`), behind the runner's checks in
`src/providers/`. What a person sees and the owner's decisions are in `docs/cloud-providers.md`; the web app's setup
(WEB-06) hides with the same functions the runner refuses with, so the two never disagree.

**Which providers.** `packages/shared/src/config/provider-availability.ts` classifies every preset, catalog id and
sign-in for the cloud: API-key providers with a public endpoint and Vertex AI with a pasted service-account JSON work;
OpenAI-compatible, custom, LiteLLM and LM Studio need a public `https://` address; Qwen Code's credential file, an AWS
profile or environment credentials for Bedrock and the computer's Microsoft Entra ID sign-in for Foundry are refused
("Not available in the cloud; use an API key or access keys."). Foundry with a pasted service principal works (RUN-23).

**Before any request leaves the runner** (`src/providers/setup-checks.ts`, `endpoint-check.ts`), the four channels
that take an address (`settings:setupLlmConnection`, `settings:testLlmConnectionSetup`, `LLM_Connection:save`,
`LLM_Connection:listProviderModels`) and `LLM_Connection:duplicate` check, in this order, and answer
`{ success: false, error, reasonKey? }` with nothing stored:

1. sizes: a key, token or access key at most 4 KiB, a service-account JSON at most 64 KiB, a name at most 100
   characters ("This value is too long."), at most 100 connections ("This workspace has the most connections it can
   hold.");
2. files on the server: `vertex.keyFile` ("Paste the service account JSON instead.", before the path is read) and
   `credentialsPath`; region names (`awsRegion`, Bedrock's and Vertex AI's `region`) and Foundry's resource name;
3. the provider row (above), with the sign-ins offered now;
4. each address field (`baseUrl`, Anthropic's, Codestral's, Bedrock's VPC endpoint, Foundry's endpoint): WEB-06's
   `checkCloudEndpointUrl` (no user name, password, query or fragment, at most 2,048 characters, `https:`, no local
   or private address in any spelling); not a host the runner reaches without the gateway (the platform, JWKS and
   telemetry hosts, `NO_PROXY`); every DNS answer public (a name resolving to `169.254.169.254` is "This address is
   not reachable from the cloud."; a name that does not resolve within 3 s is left to the gateway, which refuses
   private answers on every connection); and on the gateway's allow-list (its starting list,
   `infra/runner/security/provider-hosts.json` and `NEXGILE_EGRESS_ALLOWED_DOMAINS`), else "Ask an organisation
   admin to allow <host> in Settings > Network access."

`NEXGILE_DEV_ENDPOINT_HOSTS` entries (the local stack's fake model) skip the address rules on their exact `host:port`.
`bun run cloud:dev` sets the fake model's; a test that sets up a connection on a local stub passes its `host:port`
(`devEndpointEnv()` in `src/__tests__/helpers/runner-process.ts`), or the runner refuses the address.

**Connection tests** (`settings:testLlmConnectionSetup`, `LLM_Connection:test`) start an agent process for up to 45 s,
so at most 2 run at once on a runner and a person starts at most 20 in 10 minutes ("Too many connection tests. Try
again in a few minutes."; `src/providers/test-limiter.ts`).

**Sign-ins** (Claude Pro or Max, ChatGPT, GitHub Copilot) are each off until the terms review allows them
(`src/providers/signin-policy.ts`, `CLOUD_SIGNIN_POLICY`; a test keeps it and `docs/cloud-providers.md` in agreement).
While one is off, its start and complete channels answer `NOT_OFFERED_IN_CLOUD` with "This sign-in is not available in
the cloud yet. Use an API key.", and the setup channels refuse a new token for it. OPS-16's flag `cloud.signin` (the
heartbeat's `disabledFeatures`) turns every sign-in off without a deploy. A connection that already holds tokens keeps
working, and its status, cancel and sign-out stay. `cloud-workspace:get-provider-policy` (viewer) answers what the web
app reads at run time: `{ enabledSignIns, allowWorkspaceConnections, orgConnectionSlugs, aiSettingsVersion }`.

**Each sign-in belongs to the client that started it** (server-core, so the desktop's local server works the same):
a Claude sign-in waits for its code per client (10 minutes, at most 50 at once), so a code pasted on another client
finds none ("OAuth session expired. Please start again."); a ChatGPT sign-in completes from the address the browser
ended on, pasted by the person (`chatgpt:completeOAuthFromUrl`: the flow by its id, then its client, then the
address's `state`; the browser cannot reach the registered `localhost:1455` redirect from the cloud); each client runs
its own Copilot device flow, cancelled when it disconnects. Pending sign-ins live in memory only, so a restart ends
them ("Unknown or expired ChatGPT OAuth flow" for a pasted ChatGPT address).

**Audit.** A saved, duplicated or deleted connection sends `llm_connection.saved` or `llm_connection.deleted` (the
person, the slug, provider type, auth type and host; never a key, token or address path), which PLT-10 records.

## Organisation AI settings (WEB-17)

An organisation's admins share AI connections (a key, a provider preset, an address, models) with chosen workspaces and
set policies for every cloud workspace in the web app; platform-api delivers what applies to this workspace through
`GET /internal/v1/runner/ai-settings`, keys decrypted for that answer only (`docs/cloud/organisation-ai.md`).
`src/providers/org-ai-settings.ts` applies it; `org-ai-settings-engine.ts` binds it to the engine's storage.

**When.** At start, after the engine is loaded and before `/ready` (a fetch that fails does not hold the start), and
when the heartbeat answer's `aiSettingsVersion` (absent: 0) differs from the version applied. One fetch at a time.

**Connections.** Each listed connection (slug `org-<slug>`) is saved as the setup screen saves its preset (a custom
address or an Anthropic gateway as `pi_compat` with its protocol, Manifest and OpenCode Go at their own address, a
catalog provider through the catalog's routing, Anthropic, a Pi provider with `pi/` model ids, or following the
provider's own list when no model is listed), by `upsertManagedLlmConnection`, which replaces it whole. Its key goes to
`setLlmApiKey` (RUN-04's `credentials.enc`) only when it changed. An `org-` connection no longer listed is removed by
`removeManagedLlmConnection`, with its key, even the workspace's only one (the workspace then has none), and never
through `deleteLlmProfile`, which would hand its key to a connection that borrows it. The organisation's default is set
when the workspace's default, read before the change, was unset, missing or another `org-` connection; a workspace's
own default stays. Open tabs re-read the list at once (`LLM_Connection:changed`). Then, as the setup screen's save
does, open chats on a changed connection get its new routing and re-resolve its key, and the tabs re-read the list
again once that is done (it can wait for a provider's own model list). A chat whose Pi process is already
running keeps the key it started with until that process restarts; new chats use the new key at once.

**Policies.** `allowedModels`, `allowedMcpServers`, `defaultPermissionMode` and `allowBypassPermissions` (only those the
organisation manages; the last one only when it is `false`) are written as JSON to `/run/nexgile/managed-settings.json` (mode 0600, the runner's tmpfs; the config folder's
`managed-settings.json` where `/run/nexgile` is not writable, a development runner), and `NEXGILE_MANAGED_SETTINGS_FILE`
points the engine at it before the engine loads, so it is the engine's only managed source (the image has no
`/etc/nexgile/managed-settings.json`, RUN-02; a different value set from outside is replaced, with
`runner.config_warning`). Each change calls `refreshManagedSettings()`, so `managedSettings:changed` reaches open tabs at
once. `/run/nexgile` is hidden from agent commands and the config folder's top-level JSON files are denied to the
agents' file tools ("Commands in the cloud").

**Kept across a restart.** What was applied (version, policies, the `org-` slugs; never a key) is
`org-ai-settings.json` in the config folder. A start writes its policies again before any fetch; with none, the policy
file is `{}`, never one left by an earlier run.

**Failures.** A fetch or apply that fails keeps what was applied and is tried again after 1 s, doubling to 60 s
(scaled by `NEXGILE_RUNNER_TEST_TIME_SCALE`), until one succeeds; a heartbeat while a retry waits leaves it to the
retry. A runner that never applied anything sends `runner.warning` (`{ code: 'org_ai_settings_unavailable' }`) once
through PLT-15's events.

**Refusals** (`src/providers/channels.ts`, before the provider checks; `FORBIDDEN_ROLE`):
`LLM_Connection:save`, `LLM_Connection:delete` and `settings:setupLlmConnection` on an `org-` slug, and
`LLM_Connection:duplicate` of an `org-` connection or under a name `uniqueProfileSlug` would turn into an `org-` slug
("Org Acme", or "Org" when `org` exists), answer "This connection is managed by your organisation."; with the
organisation's `allowWorkspaceConnections` false, a save of a new slug, a setup of a new slug and a duplicate answer
"Your organisation only allows its shared AI connections." (the workspace's existing connections can still be changed
and deleted). Each is logged as `provider.setup` `refused` with `reason` `org_managed` or `org_policy` (not for a
delete). `LLM_Connection:getApiKey` answers the masked form, as for every connection.
`cloud-workspace:get-provider-policy` answers `allowWorkspaceConnections`, `orgConnectionSlugs` and
`aiSettingsVersion` as applied (`true`, `[]`, 0 without a platform).

**Log and metrics.** `org_ai_settings.fetch` (a failed fetch: `status`, `code`, the version applied),
`org_ai_settings.apply` (`result`, `settings_version`, `previous`, `connections`, `added`, `updated`, `removed`, `keys`
set, `defaultChanged`, the `managed` keys, `allowWorkspaceConnections`; at error with `error` when it failed) and
`org_ai_settings.restore` (`settings_version`, `managed`, `connections`); never a key, which is also registered with the
redaction. `runner_org_ai_settings_apply_total{result}` and the gauge
`runner_org_ai_settings_version` ("Telemetry").

**A shared connection that fails** (`providers/org-ai-connection-errors.ts`). The session event sink hands each session
event to the reporter. A `typed_error` whose code is one of platform-client's `AI_CONNECTION_ERROR_CODES` (a refused
key or credentials, an expired sign-in, billing, a rate limit, a missing model or one without tools, a data policy, the
provider failing, down or out of reach), in a session whose connection (or, without one, the workspace's default) is an
`org-` one, goes to the platform as `runner.warning` `{ code: 'org_ai_connection_error', connectionSlug, errorCode,
settingsVersion }` through the events outbox, the flusher kicked at once. Never the error's text, which can quote the
provider's answer. At most one per connection and code every 10 minutes, and none before the organisation's settings
were first applied (no version). The platform shows it to the organisation's admins as the connection's last error
([docs/cloud/organisation-ai.md](../../docs/cloud/organisation-ai.md), "When a shared connection fails"). Logged as
`org_ai_settings.connection_error` (`slug`, `code`, `sent`: false when held back by the 10 minutes).

## Skills Library (SAG-03)

With a platform, the runner loads its organisation's Skills Library (`src/library-skills.ts`): the newest approved
version of each active skill that is For everyone or installed in this workspace, as organisation skills (`source:
'org'`), in the desktop's layout (`<config>/org-skills/library-<orgId>/`, `@nexgile/shared/skills` `org-skills.ts`).

- **Routes.** `GET /internal/v1/runner/library-skills` (`RunnerLibrarySkillList`, through `createPlatformApi`) lists
  what the workspace loads, with the organisation's name and library page (a path of the web app, never an address);
  `GET /internal/v1/runner/library-skills/:name/versions/:version/bundle` streams one version's tar, read up to 10 MB
  with no redirect followed (60 s an attempt, retried on a 5xx or a network error). Both use the session token; the
  workspace comes from it. A runner never gets a signed address.
- **When.** At start, in the background once the engine runs: one list, the entry configured (any other library
  entry on the volume removed), then a sync from that list. Then core's organisation skills sync every 6 hours, and
  `skills:syncLibrary` (platform-api's `skills` service only, `() → { revision }`), which platform-api calls after an
  approval, a deprecation, a For everyone change or an install in this workspace. A stopped runner is not woken: it
  syncs when it starts.
- **Failures.** A list or a download that fails, a SHA-256 that does not match the list, or a bundle the rules refuse
  keeps the copy in use (nothing that loads changes), and the error shows in Settings, Organisation skills. A start
  whose list fails keeps the entry as the volume held it. While the library's switch is off the list is empty with
  revision `disabled`, so the next sync removes the library skills.
- **Publishing from the workspace.** `skills:exportBundle` (`(workspaceId, { slug, source: 'workspace' | 'project',
  workingDirectory? }) → { name, tarBase64, sha256 }`, platform-api's `skills` service only) packs a workspace skill, or
  a project skill of a folder inside the workspace's folders, as the library's tar; past 10 MB it answers
  `HANDLER_ERROR` with `reason: 'bundle_too_large'` before anything is sent (`skill_not_found` and `bundle_invalid`
  with the rule for the others).
- **Handler deps.** The runner passes `skillsLibrary: 'host'`, so core never starts the desktop's library entries
  (which follow a signed-in cloud account).

Log: `skills.library_sync` (below). platform-api counts the two routes in `skills_library_internal_requests_total`
(`docs/runbooks/specs-skills-library.md`). Publishing, review and installs, as people use them:
[`docs/specs/skills-library.md`](../../docs/specs/skills-library.md).

## Health

On `NEXGILE_HEALTH_HOST`:`NEXGILE_HEALTH_PORT`, started before the engine loads:

- `GET /health`: 200 `{ "status": "ok", "uptimeMs": 1234 }` while the event loop answers.
- `GET /ready`: 200 `{ "status": "ok" }` when bootstrap has finished, the session manager is initialized, the config
  folder is writable, every registered check passes and the runner is not stopping; otherwise 503
  `{ "status": "not_ready", "failing": ["bootstrap", "session_manager", "config_dir", "stopping", "jwks", ...] }`.
  RUN-04 adds `volume` (the lease is held) and `credentials` (the store reads with the data keys), RUN-03
  `repositories` (every connected repository cloned or failed with its error), RUN-08 `draining` (the platform asked
  for a stop); later issues add checks with
  `registerReadinessCheck(name, check)`.
- Anything else: 404. No paths, ids or secrets in any body.

While the runner is not ready, WebSocket upgrades are refused with HTTP 403 (the listener starts during bootstrap).

## The agent's browser (RUN-06)

`src/browser.ts` builds `@nexgile/browser-host`'s `HeadlessBrowserPaneManager` once at start and index.ts gives
it to the engine (`sm.setBrowserPaneManager`), so a cloud session's `browser_tool` runs on headless Chromium in
this container, with the desktop's results, `@eN` references and limits (packages/browser-host/README.md has the
method table, the limits and the counters). Chromium starts on the first browser call, with its own sandbox,
and closes after 10 minutes with no page open; the runner's stop saves every profile and closes it before the
sessions flush. Each member's `main` browser keeps its own profile at
`$NEXGILE_CONFIG_DIR/browser/profiles/<member sub>/main/storage.json` (the member is the session's `startedBy`,
the principal that created it; a session nobody started, such as a scheduled task, uses `profiles/workspace`; the
browser of a test run by the agent starts empty and is kept nowhere),
and a chat sees and drives only its own browsers. The site rules are Settings' lists and the approved rules of
the project's `.nexgile/browser.json` (the project folder from the session's workspace and working directory).

**Network.** Chromium sends every request, loopback included, to a browser proxy in the runner process on
127.0.0.1 (a random port). It answers only Chromium, which alone is given the credential made at start
(`chromium:<48 hex>`; `407` otherwise), so an agent command that finds the port gets nothing (RUN-16 adds the
network namespace). The runner refuses first, in every mode: other schemes, ports other than 80 and 443,
`localhost`, and loopback, private, link-local or metadata addresses typed in, except that `localhost`, `127.0.0.1`
and `[::1]` on any port reach the workspace's dev servers in their sandboxes ("Dev servers and the browser"), and that
with `NEXGILE_ENV=development` `host.docker.internal` on the stack's own ports (`DEV_HOST_PORTS`: 4100, 4101, 4110, 4111,
4112, 4120, 4130, 4146) goes on to the gateway, which lets it out only when its development list names that `host:port`
(TST-4.3: the fake model front serves a test's fixture web app there,
[local-stack.md](../../docs/cloud/local-stack.md#a-test-site-the-runners-browser-reaches)). Then:

| Runner | Where the browser's requests go |
|---|---|
| `HTTPS_PROXY` set, `allowlist` (the default) | RUN-09's gateway, which lets out exactly the workspace allow-list, as for agent commands, and logs each decision |
| `HTTPS_PROXY` set, `public` (with `NEXGILE_EGRESS_BROWSE_APPROVED=D12`) | the gateway's `browse` listener (`NEXGILE_EGRESS_BROWSE_PORT`) with `NEXGILE_EGRESS_BROWSE_SECRET`: public hosts on 80 and 443, the address checked after DNS |
| `dev` mode, no `HTTPS_PROXY` | the browser proxy connects itself to `NEXGILE_EGRESS_ALLOWED_DOMAINS` (RUN-09's starting list when unset; any public host in `public` mode), resolving each name and refusing a private, link-local or metadata answer |
| `platform` mode, no `HTTPS_PROXY` | nowhere: every browser call answers "The browser has no network gateway in this workspace." and the first logs `runner.browser_no_gateway` at error |

When the gateway refuses a host, the navigation's error names the host and the gateway's reason
(`X-Nexgile-Egress-Reason`, kept for a minute), the refusal is counted (`runner_browser_refused_total{reason}`)
and `runner.browser_refused` logs the host and reason, never a path or a query.

**Chromium's processes.** In the image the host starts `/opt/nexgile/libexec/chromium` (this folder's
`bin/chromium`, outside `PATH`), which runs the real Chromium (named by
`/opt/ms-playwright/chromium-executable`) under `limit-run`: nice 10 and the commands' process cap (see
"Processes"; Chromium then sets its own OOM scores, infra/runner/security/README.md says how). Without the
wrapper (a checkout) Playwright's own Chromium starts. Chromium's sandbox runs inside the container: its
zygote and renderers get user, PID and network namespaces of their own, which RUN-09's seccomp profile allows
(`chroot` included, which the zygote needs; "Seccomp" in infra/runner/security/README.md) and the AppArmor
profile's `userns,` rule allows. `infra/runner/browser-smoke.sh` checks it on the image: no Chromium process
has `--no-sandbox`, and every renderer is in a PID namespace of its own.

**Kill switch.** While the heartbeat's `disabledFeatures` (RUN-08) holds `cloud.browser_tool`, every browser call
answers "The browser is switched off for this workspace right now.", and open pages end and Chromium closes as soon
as that answer arrives: browser.ts passes `isFeatureDisabled('cloud.browser_tool')` to the manager as
`isSwitchedOff` and applies it on each change of the list (the manager also checks it every 10 s). Once the key
goes, the next call starts Chromium again.

**The Specs agent's web reader (AGT-8, [ADR 0017](../../docs/adr/0017-specs-agent-web-search.md)).** In a Specs
agent workspace (`NEXGILE_SPECS_WEB_SEARCH=on`) the channel `specs:agentWebOpen` opens one page, a search engine's
results page or a page the agent chose, for platform-api's `search_web` and `read_web_page` (`web-reader.ts`). It is a
Chromium of its own, not the agent's browser, started on the first page and closed after 5 minutes without one, behind
a proxy of its own on 127.0.0.1 whose only way out is the gateway's `browse` listener with the workspace's secret (in
`dev` mode without a gateway, direct, with the address checked after DNS). Before opening, it refuses other schemes,
ports other than 80 and 443, and private, link-local and metadata addresses; the gateway checks each connection after
DNS, redirects included. Each page gets a new browser context (no cookie, sign-in or service worker kept, downloads
refused, images, media and fonts not loaded), at most 3 are open at once, and one takes at most 12 seconds. It answers
the page's title, visible text (60,000 characters) and links, or why it was not read (`blocked`, `refused`, `failed`);
platform-api judges and cuts the answer again. It logs `runner.web_reader` once (how it reaches the web) and
`runner.web_read` per page (`kind`, `host`, `outcome`, `reason`, `status`, `ms`), never a path, a query or the text.

At start the runner logs `runner.browser` once (`network`, `mode`, `chromium`: `wrapper`, `custom` or
`playwright`, `profiles`). The browser host's own lines (`[browser-host] …`) name hosts only and go through the
runner's redaction.

## The screen for programs (MCH-7)

`src/screen/` gives the workspace one X screen for programs that are no web page, behind `cloud.desktop_screen`; what it does
for people and its rules are in [docs/cloud/screen.md](../../docs/cloud/screen.md).

| File | What |
|---|---|
| `screen.ts` | `WorkspaceScreen`, the engine's `IScreenHost`: the state, who drives, the live picture, the ten minutes without use |
| `server.ts` | the X server: `bin/screen` (`/opt/nexgile/libexec/screen`) holds the socket and becomes Xvfb with the first window; blackbox beside it; both in a bubblewrap of their own without network, environment and files |
| `x11.ts`, `keys.ts` | the runner's own connection: X11's protocol, XTEST, RANDR, XFIXES and the window manager's hints, without a native module |
| `driver.ts` | windows, mouse, keyboard, text and clipboard on top of it |
| `picture.ts` | Xvfb's framebuffer file as JPEG and PNG (sharp) |
| `takeover.ts` | who may drive |

A command's sandbox gets the socket's folder read-only and `DISPLAY` only while the socket is there
(`NEXGILE_SANDBOX_SCREEN`, `packages/shared/src/sandbox/settings.ts`): Java and others start without windows when no display is
named, and would fail on one that does not answer. The agent's own Bash gets the same from `infra/runner/etc/commands.sh`.

## Commands in the cloud (RUN-16)

The image sets `NEXGILE_SANDBOX_REQUIRED=1`, so every command the runner starts runs in bubblewrap, with no opt-out;
a `platform` runner on `staging` or `production` without it exits 78.

**What is always sandboxed.** The agent's Bash commands (a Claude session's through the Claude SDK's own sandbox, a Pi
session's through `packages/pi-agent-server/src/sandboxed-bash.ts`), stdio MCP servers (a session's, a server's test
in Settings, and the Settings and pages pools), command hooks (an event's and the Run button's), thread setup
commands, the `!` commands of skills and the scripts of `transform_data` and `script_sandbox` (no network, no workspace
secret, no Git sign-in, and of the workspace only the session's data folder writable; `packages/shared/src/sandbox/script-launch.ts`). A session's own sandbox uses the forced settings (`enabled`, `requireSandbox`
and `mcpServers` on; the network `limited` when the person chose `open`; the allow-list within
`NEXGILE_EGRESS_ALLOWED_DOMAINS`, where a host the list names only as `host:port` is reached on those ports alone,
`egressPortAllowed` in `packages/shared/src/sandbox/settings.ts`, #474), and Settings shows them locked (`sandbox:getSettings` answers `locked: true`;
`sandbox:setSettings` refuses a change to `enabled`, `requireSandbox` or `mcpServers`, `src/handlers/sandbox.ts`). The
runner's own spawns go through its launcher (`src/sandbox-launcher.ts`, RUN-09's `limit-run` in front). When
bubblewrap cannot start, the command does not run: it fails with the sandbox's refusal, logged as
`sandbox.launch_refused` and counted in `runner_sandbox_launch_total{purpose,result}`, and the readiness check
`sandbox` (the bubblewrap probe at start, `runner.sandbox`) keeps the runner out of service. The variables hooks write
for later commands (`CLAUDE_ENV_FILE`) are read as plain assignments and never run outside the sandbox. A command's
bash starts with the image's `/opt/nexgile/etc/commands.sh` (`NEXGILE_SANDBOX_BASH_ENV`, set as `BASH_ENV`), which puts
the workspace's helpers first and the tool folders' `bin` last on `PATH`; `JAVA_TOOL_OPTIONS` names the egress proxy for
Java, which does not read `HTTPS_PROXY`. `GOPROXY` is `https://proxy.golang.org|direct`: Go's proxy hands larger modules out
from `storage.googleapis.com`, which is not on the allow-list, and with `|` Go then takes the module from its repository.
`GOTMPDIR` is `~/.cache/go-tmp`, emptied at each start (`GO_TEMP_FOLDER` in `src/tool-folders.ts`): a large project's
builds do not fit into the 1 GB of `/tmp`.

**What a command sees.** Its working folder writable (for a thread's worktree also the repository's git folders a
commit writes), the caches and tool folders of `$HOME` writable (`src/tool-folders.ts`: `.m2`, `.gradle`, `.npm`,
`.cargo`, `go`, `.local/bin` and the like, made at start, so a package manager keeps what it downloads and a language
can be installed without an administrator), the rest of the file system read-only, its own PID namespace (`ls /proc` lists only its own
processes), its own `/tmp`, and in `limited` mode its own empty network namespace whose only way out is the session's
egress proxy (so no DNS). Hidden: the config folder, the credential folders of `$HOME`, `/run/nexgile` (only the Git
credential socket is bound back into it), `/run/nexgile-bootstrap`, `/run/nexgile-dev`, the volume's identity and
lease files, `$HOME/.claude`, `$HOME/.nexgile` and the runner's token files. Its environment holds no
`NEXGILE_RUNNER_*` variable, no GitHub token and no AI connection's credentials
(`@nexgile/shared/sandbox/command-env`); the workspace's secrets are added for every purpose but language servers.
The runner process itself is not dumpable (`src/harden-process.ts`, `runner.hardened`): `/proc/<runner pid>/environ`
and `mem` are root's, and no process with its user id can attach to it.

**What the agent's own file tools may read.** Read, Write, Edit, MultiEdit, Glob, Grep and NotebookEdit (and Pi's `ls`
and `find`) run in the agent's process, not in bubblewrap. With the forced mode on, a call whose path (after `~`,
symbolic links and patterns) is on the cloud deny list, or a search whose root holds such a path (`/`, `/data`,
`/run`), is refused before any prompt with "This path is not available to the agent in the cloud."
(`packages/shared/src/agent/core/cloud-path-guard.ts`): `/proc`, `/sys`, `/run/nexgile`, `/run/nexgile-bootstrap`,
`/run/nexgile-dev`, the volume's identity and lease, the config folder's top-level `*.json`, `*.jsonl` and
`credentials.enc*` files and its `browser/` folder, `$HOME/.claude/.credentials.json` and the runner's token files. No
permission rule, mode or "Always Allow" turns it off. A refusal is a normal tool result (the agent goes on), logs
`sandbox.file_tool_refused` and counts in `runner_file_tool_refused_total{path_class}` (`proc`, `sys`, `run`,
`config`, `volume`, `home`). The session's own folders and the checkouts stay readable. This is a guard, not a
boundary: the container is the boundary (D2).

**How Git works from inside.** A command's `git` finds `/etc/gitconfig` and the helpers in `/opt/nexgile/bin`
(read-only); the credential helper reaches the runner's credential socket, the one runner endpoint bound into the
sandbox, which answers only for connected repositories ("Git and GitHub"). Over HTTPS, Git goes through the session's
egress proxy, so the GitHub host must be on the allow-list (`github.com` is). A commit in a thread's worktree writes
the repository's git folders and runs the thread commit hooks (`<config>/thread-hooks`, readable only).

**The runner's own Git (RUN-21).** A sandboxed command can write its checkout's `.git/config` and `.git/hooks`
(`core.fsmonitor`, a `filter.<x>.clean` driver, `core.sshCommand`, `diff.<x>.textconv`, hooks), which Git runs as
commands. So every `git` of the runner's own process tree also runs in bubblewrap, through the same launcher
(`purpose: 'other'`, `src/git-sandbox/`):

- **How it is reached.** A shim `git` comes first on `PATH`. In the image it is `/opt/nexgile/git-sandbox/bin/git`,
  written at build time for the runner's Bun and `/run/nexgile/git-sandbox` (`scripts/write-git-shim.ts`), owned by
  root and read-only, because `/run/nexgile` is mounted `noexec` in every deployment; the runner uses it when it is
  the exact file it would write itself (`preinstalledShimDir`). Elsewhere the runner writes it into
  `<sandbox folder>/bin`. The client it starts and the plan socket are in the sandbox folder (`/run/nexgile/git-sandbox`,
  else `~/.nexgile/git-sandbox`), written at start. The shim sends the call to a plan socket
  served by the runner's Git sandbox process (`host.ts`, a child of the runner holding no runner secret) and runs
  what it answers, in the caller's folder with the caller's stdin, stdout, stderr and exit code. That process, not
  the runner's event loop, answers, so the runner's synchronous `spawnSync('git', …)` calls (the developer context
  of each turn, auto mode, the security scan, a thread's cleanup) work too. Bun 1.3.10 looks a synchronous spawn's
  command up in the `PATH` the process started with, so the folder must be on `PATH` from the start: the runner
  checks it with `git --nexgile-shim-probe` (`spawnSync` and `Bun.spawnSync`) and exits 1 when its `git` is not the shim.
- **Which calls run where.**

  | Calls | Where |
  |---|---|
  | RUN-03's clones, fetches and syncs; the web app's source control (status, diff, stage, commit, branches, push, pull); commit trailers; thread worktrees (add, remove, prune) and their commits; PR lookups; the code index; the developer context and auto mode; `git` run by `gh` and by the Pi subprocess | bubblewrap: the folders of the repository the call names writable (`-C`, `--git-dir`, `--work-tree`, `GIT_DIR` and its kin, the clone, init or worktree target), the rest read-only, the runner's paths hidden |
  | Subcommands that never use the network (status, add, commit, branch, config, rev-parse, ls-files, tag, worktree list and prune, …: `OFFLINE_SUBCOMMANDS` in `plan.ts`) | the same, with no network at all |
  | The rest (clone, fetch, pull, push, ls-remote, submodule; also diff, log, show and checkout, which read objects a partial clone fetches on demand; and unknown ones) | the same, with the network `limited`: only through the sandbox's egress proxy, within `NEXGILE_EGRESS_ALLOWED_DOMAINS`; the Git credential socket is bound in |
  | `git --version`, `--exec-path`, `--html-path`, `--man-path`, `--info-path` | directly: they read no repository |
  | The agent's own `git` | already in its command's sandbox; the shim's folder is hidden and dropped from its `PATH`, so it runs the real Git |

  The runner keeps no Git repository outside a checkout (no bare mirror): RUN-03 clones into the workspace. A folder
  derived from a repository's own files (a `.git` file's `gitdir:`, the linked worktree list) is made writable only
  when it overlaps no hidden path; a thread worktree under `<config>/worktrees` stays read-only to a call made
  elsewhere, and one that is taken away between the plan and the start of the sandbox is left out of it.
- **Fail closed.** No socket, no answer within 30 s, an answer it cannot read or a refusal: the shim prints one
  `fatal:` line, exits 128, and Git does not run. When the Git sandbox process dies it is started again (1 s, 2 s, 4 s
  … at most 30 s apart; `runner.git_sandbox` `result: exited`); meanwhile the readiness check `git_sandbox` is false.
  Each call counts in `runner_git_calls_total{result,network}`; a refusal logs `git.sandbox_refused`.
- **Cost.** 40 calls each on a 4-CPU container with Bun 1.4.4, the image's (`src/__tests__/git-sandbox.test.ts`,
  "measures the extra time"): `git status` directly p50 3.0 ms, p95 3.8 ms; through the sandbox with no network p50
  24 ms, p95 25 ms; with the `limited` network (its own namespace and egress bridge) p50 43 ms, p95 46 ms.
- **Tests.** The unit suite plants the settings and hooks above, then runs status, diff, add, commit, log, checkout,
  worktree and push calls through the shim: no marker outside, the markers inside present.
  `test/sandbox-github.integration.test.ts` does the same against a running runner with RUN-03's fake GitHub (the
  web app's status, diff, stage, commit and push, then a sync). Break-out check 38 does it in the image.

### The provider key stays in the runner (RUN-20, `src/key-proxy/`)

No agent process holds a provider key. Wherever commands are sandboxed (`NEXGILE_SANDBOX_REQUIRED=1`: staging and
production; `NEXGILE_KEY_PROXY=1` turns it on in development) the runner starts its key proxy on `127.0.0.1` and sets
the broker the agent backends ask (`@nexgile/shared/agent/key-broker`):

- **Pi.** The init message carries a per-session token (`nxkp_` and 32 random bytes) in place of the key, and the
  subprocess gets `NEXGILE_KEY_PROXY_URL` (`http://127.0.0.1:<port>/k/<route>`) and `NEXGILE_KEY_PROXY_HOSTS`. Its
  network interceptor sends every request for one of those hosts to the proxy (`withKeyProxy`). Its Bash commands
  get neither variable (`NEXGILE_COMMAND_ENV_DENY`). The token dies with the process.
- **Claude.** `ANTHROPIC_BASE_URL` is the proxy's address for the connection's endpoint and `ANTHROPIC_API_KEY` (or
  `ANTHROPIC_AUTH_TOKEN`) the token. A session keeps its grant while its connection and endpoint stay the same, since
  its live CLI started with that token, and the grant ends with the agent. Publish to Claude, connection checks and
  connection tests get one-off grants, revoked when they end. `buildClaudeSubprocessEnv` refuses to start the CLI with
  a provider credential in its environment while the broker is set.
- **What the proxy checks** for each request, `<method> /k/<route>/<host>/<path>`:
  - the route names a live grant (else 404 `unknown_route`);
  - the host is one of the grant's and the path under one of its base paths (else 403 `host_not_allowed` or
    `path_not_allowed`). A Pi grant reaches the hosts Pi calls the provider's models at (`getPiProviderBaseUrls`)
    plus the connection's own base URL. A custom endpoint's grant reaches that endpoint only. A Claude grant reaches
    its endpoint. `http:` only for `NEXGILE_DEV_ENDPOINT_HOSTS`.
  - The token, where the client puts its key (`Authorization: Bearer`, `x-api-key`, `api-key`, `x-goog-api-key`,
    `?key=`), must be the grant's, compared in constant time. Another session's token is 401 `stolen_token`; any
    other wrong token is 401 `bad_token`. A request with no credential at all (the Claude CLI's `HEAD /api/hello`) is
    passed on without one (`forwarded_anonymous`).
  - The connection must come from a process of the runner's own tree that started with the grant's address in its
    environment (`/proc/net/tcp`, then the `fd` folders). A token taken out of the agent and used from anywhere else
    is 401 `wrong_process`. Sandboxed commands have their own network namespace and cannot reach the port at all.
- **Then** the proxy reads the credential from the credential store for each request, so a changed one applies at
  once (502 `no_key` when there is none), puts it in according to the grant's kind (RUN-23) and passes the request
  on, streaming the answer back unbuffered (no redirects followed). It logs only the outcome: never a header, the
  path, a body, the token or the credential.
  - `key`: the key, where the token was. When the provider answers 401 or 403, the proxy reads the key once more, for an organisation's connection (`org-…`) after the
    runner has asked the platform for its settings (at most once in 5 seconds, 5 seconds long): somebody may have replaced it since the last heartbeat. When it is another one, the same
    request goes out again with it (once), so the agent never hears of it.
  - `bearer`: an access token the runner mints or refreshes, as `Authorization: Bearer`; the token's header or `?key=`
    is removed. When the provider answers 401 to a minted token, the proxy drops it and mints once more, and sends the
    same request again with the new token (once): a token revoked or run out early costs the agent nothing.
  - `sigv4`: AWS access keys (`src/key-proxy/sigv4.ts`). The agent signs with the token as its access key id; the
    proxy drops that signature (`authorization`, `x-amz-date`, `x-amz-security-token`) and signs the request again
    with `@smithy/signature-v4` for the target host's region (else the grant's), adding the session token of
    temporary keys. A `key` grant refuses an AWS signature (400 `bad_request`).
- **Amazon Bedrock (RUN-23).** Its AWS SDK does not use `fetch`, so the interceptor cannot reroute it: the runner
  sends the Pi server the proxy's address for the connection's runtime endpoint as the Bedrock VPC endpoint
  (`bedrockRuntimeEndpoint`: the VPC endpoint, else `bedrock-runtime.<region>.amazonaws.com` in the access keys'
  region, else the connection's, else `us-east-1`), and the grant reaches that host alone. Access keys become
  `AWS_ACCESS_KEY_ID` = the token and `AWS_SECRET_ACCESS_KEY` = `nexgile-key-proxy-placeholder` (no session token),
  and get a `sigv4` grant; an API key becomes `AWS_BEARER_TOKEN_BEDROCK` = the token, a `key` grant. With every path
  of a host allowed (`/`), a path may hold encoded slashes (an inference profile ARN as the model id).
- **Vertex AI with a pasted service account key (RUN-23).** The runner mints the access token itself
  (`src/key-proxy/token-sources.ts`: Google's JWT bearer grant, signed with the key, sent only to
  `https://oauth2.googleapis.com/token`; one token per connection and key, minted again 5 minutes before it expires).
  The grant is a `bearer` one on the project's location (`https://<region>-aiplatform.googleapis.com/v1/projects/<p>/
  locations/<region>`, `aiplatform.googleapis.com` for `global`, `aiplatform.us.rep.googleapis.com` and
  `aiplatform.eu.rep.googleapis.com` for `us` and `eu`) alone. Gemini (Pi): the Pi server's `google-vertex`
  provider gets that location as its base URL and the token as its API key (`x-goog-api-key`), which the proxy swaps
  for the access token. Claude: `ANTHROPIC_VERTEX_BASE_URL` is the proxy's address for the host,
  `CLAUDE_CODE_SKIP_VERTEX_AUTH=1`, and `ANTHROPIC_CUSTOM_HEADERS` carries `Authorization: Bearer <token>`. No key file
  is written for the agent and `GOOGLE_APPLICATION_CREDENTIALS` is removed. A key file on a computer or its gcloud
  sign-in is still refused.
- **Microsoft Foundry (RUN-23).** The grant is on the resource's endpoint
  (`https://<resource>.services.ai.azure.com/anthropic`) alone, and `ANTHROPIC_FOUNDRY_BASE_URL` is the proxy's
  address for it. With the resource key (a `key` grant), `ANTHROPIC_FOUNDRY_API_KEY` is the token. With a pasted
  service principal (what `az ad sp create-for-rbac` prints, kept like other cloud secrets as the connection's
  service account file), the runner gets the access token itself with Entra ID's client credentials grant
  (`https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`, scope `https://cognitiveservices.azure.com/.default`;
  `login.microsoftonline.com` is in the gateway's provider hosts), a `bearer` grant: the CLI gets
  `CLAUDE_CODE_SKIP_FOUNDRY_AUTH=1` and `Authorization: Bearer <token>` in `ANTHROPIC_CUSTOM_HEADERS`. The principal
  needs only the Cognitive Services User role on the resource. Entra ID's refusal (an expired or deleted secret) is
  the session's reason, without Entra's trace lines. The computer's own Entra ID sign-in is still refused.
- **Qwen Code (RUN-23, mechanism only).** The connection names the Qwen client's sign-in file (`oauth_creds.json`).
  The runner reads it and refreshes the token itself (`qwenCodeSignInMint`: the file's access token while it is good
  for more than 5 minutes and was not refused, else the Qwen client's refresh grant at
  `https://chat.qwen.ai/api/v1/oauth2/token`, written back to the file whole and owner-only, and kept in memory in
  case that write fails, since Qwen replaces the refresh token). The grant is a `bearer` one on the sign-in's endpoint
  (its `resource_url`, the connection's base URL); the agent's Pi SDK gets an empty key the token replaces and reads
  no file (`getPiAuth`), so the runner is the only refresher. The cloud's setup still offers no Qwen Code connection
  (`cloud.ai.localCredentialFile`): there is no way yet to bring the sign-in there (#580 section E). Any other
  connection that reads a sign-in file is still refused.
- **A Claude Pro or Max sign-in (RUN-23, mechanism only).** The sign-in stays in the runner's credential store, where
  the sign-in channels save it, and the runner refreshes it with the desktop's refresh (`getValidClaudeOAuthToken`:
  5 minutes before it runs out, one refresh per connection at a time; `src/key-proxy/sign-ins.ts`). The grant is a
  `bearer` one on `https://api.anthropic.com` alone, whatever base URL the connection names (another one is refused).
  The CLI gets `CLAUDE_CODE_OAUTH_TOKEN` = the token, `ANTHROPIC_BASE_URL` = the proxy's address for Anthropic's API,
  and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`: signed in, the CLI otherwise also calls Anthropic's own address for
  its account and telemetry, which would bypass the proxy (with the token, and fail). A token Anthropic answers 401 to
  is refreshed before it is due (the `refused` option) and the request sent again. A refused refresh token clears the
  sign-in, as on the desktop: the turn fails with "Anthropic refused the connection's Claude sign-in: it may have been
  revoked or run out. Sign in to Claude again.", the CLI's two quick repeats of the request are answered from memory,
  and a new session shows Session Expired. A sign-in the policy does not offer (`CLOUD_SIGNIN_POLICY`; the test build's
  `NEXGILE_TEST_ENABLED_SIGNINS`) is refused at the grant, whatever the connection holds; the kill switch
  (`cloud.signin`) stops new sign-ins, not this. Every entry of the policy is still off (#580).
- **A ChatGPT sign-in (RUN-23, mechanism only).** Pi's `openai-codex` connection (the `chatgpt-plus` preset). The sign-in
  stays in the runner's credential store, where `chatgpt:completeOAuthFromUrl` saves it; the runner uses the saved
  access token while it has more than 5 minutes left and refreshes it with the desktop's refresh
  (`refreshChatGptTokens`, one refresh per connection at a time, the new refresh token saved back). The grant is a
  `bearer` one on `https://chatgpt.com/backend-api` alone (another base URL is refused). Pi's ChatGPT client reads the
  account from its key, a JWT, so its key is a stand-in JWT that names the account (`chatgpt_account_id`, not a
  secret) with the token as its last part (`keyProxyChatGptKey`); the proxy reads the token there. The client sends
  over HTTP (`transport: 'sse'`, set by the Pi server behind the proxy), never its WebSocket, which would bypass the
  proxy. A token ChatGPT answers 401 to is refreshed and the request sent again. A refused refresh token (OpenAI's
  401 `refresh_token_reused` or `refresh_token_invalidated`) fails the turn with "OpenAI refused the connection's
  ChatGPT sign-in: it may have been revoked or run out. Sign in to ChatGPT again." and a new session the same way; the
  sign-in stays saved for the person to sign in again over it. Pi's ChatGPT client keeps only the message of an error
  answer, so the Pi backend takes the reason from the grant (`refusal()`), as the Claude backend does; that client
  also sends a refused request up to twice more (its provider retries), each answered from memory. A refresh token
  that another refresher of the runner used first (the usage check, `llmConnections:getUsage`) is not a refusal: the
  tokens it saved are used. Off in the policy like the Claude sign-in.
- **A GitHub Copilot sign-in (RUN-23, mechanism only).** Pi's `github-copilot` connection (the `github-copilot`
  preset). `copilot:startOAuth` saves the sign-in in the runner's credential store: a short-lived Copilot token as the
  access token and the GitHub token as the refresh token. The runner uses the saved Copilot token while it has more
  than 5 minutes left and otherwise trades the GitHub token for a new one (`refreshGitHubCopilotToken`, one exchange
  per connection at a time, saved back). The grant is a `bearer` one on the Copilot API host that the Copilot token
  names (`proxy-ep=proxy.<tier>.githubcopilot.com` becomes `https://api.<tier>.githubcopilot.com`; a host that is not
  GitHub Copilot's is refused, and so is another base URL). Pi's Copilot client reads that host from its Copilot
  token, so its token is a stand-in naming the grant's host with the grant's token after it (`keyProxyCopilotToken`,
  never running out, with no GitHub token), and the proxy reads the token there. No other sign-in reaches a Pi
  subprocess in the cloud: the subprocess refuses to start with one. A Copilot token the API answers 401 to is
  replaced and the request sent again. A GitHub token GitHub refuses (401, or 403 or 404 for an account without
  Copilot) fails the turn with "GitHub refused the connection's GitHub Copilot sign-in: it may have been revoked, or
  the account has no Copilot access. Sign in to GitHub Copilot again." and a new session the same way; the sign-in
  stays saved. Off in the policy like the other sign-ins.
- **A credential the provider refuses** (a deleted service account key, an expired secret, a revoked sign-in) fails
  the session with the provider's reason, not a retry loop. The runner mints when the session starts, so a refused
  key stops it then ("Invalid Credentials: Google refused the connection's service account key (invalid_grant: …)").
  In the middle of a session the proxy answers 403 `credential_refused` with the reason as `error.message`, which the
  agent shows the same way (a 403, because the Claude CLI asks again ten times over minutes after a 401). The Claude
  CLI wraps the reason in its own advice and Pi's ChatGPT client drops the answer's body, so both backends take it
  from the grant (`refusal()`) while it stands. A refusal is kept for a minute: retries do not ask the provider again.
- **Refused in the cloud**, because their credential would have to be in the agent:
  - Vertex AI with a key file on a computer or its gcloud sign-in, Microsoft Foundry with the computer's Entra ID
    sign-in;
  - Amazon Bedrock with an AWS profile or the environment's credentials (the runner has none to sign with);
  - a connection that reads another client's sign-in file, other than Qwen Code's.

  The session fails with the reason. These stay refused: each names something on a computer the cloud does not have
  (#584 put every other credential through the proxy).
- **Metrics and log.** `runner_key_proxy_requests_total{result}`, `runner_key_proxy_added_seconds`;
  `runner.key_proxy` at start, `key_proxy.refused` (`result`, `sessionId`) for each refusal.
- **Cost.** Bun 1.4.4, 4-CPU container, `scripts/key-proxy-latency.ts`, 50 turns each, process check on: the proxy
  adds p50 1.7 ms and p95 2.3 ms before a request leaves. First token from a scripted model (30 ms): direct p95
  33.0 ms, proxied p95 35.8 ms (+2.8 ms). From DeepSeek, the provider's own variation is far larger than that: two
  runs gave a p95 difference of +418 ms and −17.5 ms.
- **Tests.**
  - `src/key-proxy/__tests__/` covers the proxy and the broker.
  - `packages/shared/src/agent/__tests__/key-broker.test.ts` covers the agent side.
  - `src/__tests__/key-proxy.integration.test.ts` runs a real runner with Pi and Claude sessions. The key is in
    neither agent's `/proc/<pid>/environ` nor its `gcore` dump. A token taken from the dump is refused. The control
    without the proxy finds the key in the dump. RUN-23 adds Bedrock with access keys and with an API key against a
    local stand-in (`src/__tests__/helpers/fake-bedrock.ts`: LocalStack's Bedrock needs its paid plan and has no
    ConverseStream), which checks the proxy's signature with its own SigV4 verifier
    (`src/__tests__/helpers/sigv4-verify.ts`) and answers in AWS's event-stream encoding. It adds Gemini and Claude
    on Vertex AI against a Google stand-in (`src/__tests__/helpers/fake-google.ts`: the token endpoint checks the JWT
    with the account's public key; the model paths need an access token it issued), then revokes the key. It adds
    Claude on Microsoft Foundry with a service principal against an Entra ID stand-in
    (`src/__tests__/helpers/fake-entra.ts`, answering Entra's AADSTS errors), lets the secret expire (the turn fails
    once with the reason, and a new session is refused with it), then uses the resource key. It adds Qwen Code
    against a Qwen stand-in (`src/__tests__/helpers/fake-qwen.ts`: a rotating refresh grant; the model paths need a
    live access token), with the connection put in the runner's config before it starts: the sign-in is refreshed
    when the session starts, every access token then stops working (the next turn still answers), then the sign-in is
    revoked (the turn fails once with Qwen's reason). It adds a Claude Pro or Max sign-in made through the runner's
    sign-in channels as the web app makes it, against a stand-in for Anthropic's sign-in and API
    (`src/__tests__/helpers/fake-claude-signin.ts`: rotating refresh tokens; the Messages API needs a live access
    token and the OAuth beta): every access token then stops working (the next turn still answers), then the sign-in
    is revoked (the turn fails once with the reason, a new session shows Session Expired). It adds a ChatGPT sign-in
    made the same way (the sign-in page's address, the address it ended on pasted back), against a stand-in for
    OpenAI's sign-in and ChatGPT's Codex backend (`src/__tests__/helpers/fake-chatgpt-signin.ts`: PKCE checked,
    rotating refresh tokens, JWT access tokens naming the account; the backend needs a live access token and its
    account, and reads zstd bodies): the same 401 and revoke turns, and a new session refused with the reason. It adds
    a GitHub Copilot sign-in made through the device flow, against a stand-in for GitHub's device flow, its Copilot
    token exchange and the Copilot API (`src/__tests__/helpers/fake-copilot-signin.ts`: Copilot tokens naming the API
    host; the model APIs need a live Copilot token): no GitHub token or Copilot token in the agent, then the same 401
    and revoke turns, and a new session refused with the reason. A test
    runner (`NEXGILE_ENV=test` only) reaches a provider host at a local stand-in with
    `NEXGILE_TEST_PROVIDER_STANDINS=<host>=127.0.0.1:<port>,…`: the agent and the runner use the real host name, and
    only the proxy's and the token requests' last hop goes to the stand-in.
  - Break-out check 39 checks the same in the image.

## Terminal (RUN-07)

Each session has one shell, and the agent's `dev_server` tool, a thread's app and a project's Run start their long
commands in terminals of their own ("Nexgile: <command>"), as on the desktop. One `TerminalManager` from
`@nexgile/server-core/terminal` (the desktop's code) holds them all; `src/terminal.ts` sets it up and serves the 8
`terminal` channels (`registerTerminalHandlers`, `push: 'attached'`).

**What runs where.** The PTYs live in the pty host (`src/terminal/pty-host.mjs`, under the image's Node.js 24 in
`/opt/node`): node-pty cannot run an interactive shell under Bun 1.3.10 (its read side ends on the first `EAGAIN`), so
the runner starts one Node child process on the first terminal and speaks JSON lines to it
(`src/terminal/pty-host-client.ts`). Every process a terminal starts goes through RUN-16's launcher with purpose
`terminal`: `limit-run --nproc=<n> bwrap ... -- /bin/bash -l` for a shell, `... -- bash -c '<command>'` for a dev
server, with the runner's files hidden as for every command ("Commands in the cloud"). A shell is `interactive`:
bubblewrap leaves out `--new-session`, so it keeps its PTY as its controlling terminal and job control (`jobs`, `fg`,
Ctrl+Z) works; that is safe because the PTY is that shell's alone. A dev server keeps `--new-session`.

**Where and with what.** A shell starts in the session's working directory, else the session folder, else the
workspace root (`/data/workspace`). Its environment is the agent's commands' (no `NEXGILE_RUNNER_*` variable, GitHub
token or AI connection credential; the workspace's secrets added by the launcher) with `HOME=/data/home`,
`TERM=xterm-256color`, `LANG=C.UTF-8` when the runner sets none, and `NEXGILE_SESSION_ID`. `HOME` is read-only inside
the sandbox except its caches, its tool folders and `/data/home/.terminal/`, which holds the history (`HISTFILE=bash_history`,
`HISTSIZE` and `HISTFILESIZE` 5,000; `PROMPT_COMMAND='history -a'` adds each command at the next prompt, so a stop
or a lost pty host keeps it). The history may hold anything a member typed, a pasted secret too; it lives and
is deleted with the workspace's volume (OPS-07's data inventory lists it). The runner keeps no terminal output beyond
each terminal's screen in memory. `git status` and `git push` work as in any command, through the credential socket.

**Who sees what** (but for terminals of one's own, [above](#the-own-secrets-of-people-ctl-8)). `terminal:list`, `terminal:getOutput` and the pushes need `viewer`; `open`, `write`, `resize`,
`restart`, `close` and `stop` need `editor` (RUN-10's rows). A terminal belongs to the workspace, so any editor may
open and type into any terminal; `terminal:data` and `terminal:exit` go only to the clients that opened or restarted
that terminal (a client that disconnects is detached), while `terminal:listChanged` goes to every client. A write
from a member other than the one who opened the terminal (for a dev server the agent started: the member who
started the session) is logged as `terminal.shared_write` with both `sub` values, at most once a minute for each
terminal and writer. Typed input is never logged.

**Ports (RUN-22).** A server the member starts in the shell (`npm run dev &`) opens in the workspace's browser
through the shell's own inbound socket and the port router ("Dev servers and the browser", item 7), and stops with
the shell.

**Limits** (server-core's `CLOUD_TERMINAL_LIMITS`): 16 terminals on the runner (running or ended; the 17th `open` or
start is refused with "This workspace already has 16 terminals open, the most it allows. Close one to open
another."), one shell per session (a second `open` of a session attaches to its shell), 4 running dev servers per
session, 64 KiB per `terminal:write` ("Input too large for one write.", nothing is written), and 1 MB of output a
second per terminal to clients: beyond that the rest of the second is dropped with a notice in the stream, while the
terminal's screen (what `open` returns and `getOutput` reads) keeps everything. Output goes out in batches 8 ms
apart, as on the desktop. A fork bomb typed in a shell meets RUN-09's process limits.

**Kill switch.** While OPS-16 switches `cloud.terminal` off (RUN-08's heartbeat answer), `terminal:open`,
`terminal:restart` and every dev-server start (the `dev_server` tool, thread apps, project Run) are refused with "The
terminal is switched off for this workspace right now.", and every running shell and dev server is stopped when the
answer arrives (`terminal.switched_off`); their screens stay readable.

**Idle and stop.** A running dev server, or a shell with input in the last 15 minutes, keeps the runner busy (RUN-08's
`dev_server` and `terminal` reasons); an open shell without input does not. On the runner's stop the pty host hangs
up every PTY and each terminal's clients get `terminal:exit`, so the panel shows the shell
as ended with its last screen. After a wake nothing is started again; a thread's app starts when the thread asks.

**When it fails.** Without Node.js or node-pty, `open` and a dev-server start answer "The terminal is not available:
…" and the runner keeps serving. When the pty host exits, every open terminal ends within 2 s with the reason in its
output (`pty_host.exited`), and the next `open` starts a new host (`runner_pty_host_restarts_total`). A shell that exits
gets `terminal:exit`, and Restart starts a new one.

**Logs and metrics.** `terminal.opened` (`terminalId`, `sessionId`, `kind`, `sandboxed`, `openedBy`),
`terminal.exited` (`code`, `reason`: `exited`, `stopped`, `closed`, `restarted`, `switched_off`, `pty_host_lost`,
`runner_stopping`), `terminal.shared_write`, `terminal.switched_off`, `dev_server.start` (`result`), `pty_host.started`,
`pty_host.exited` and `pty_host.error`; never a command line, input or output. Metrics: `runner_terminals{kind}`,
`runner_terminal_output_dropped_bytes_total`, `runner_dev_servers_started_total{result}` and
`runner_pty_host_restarts_total`. Proposed alert for OPS-04: `runner_pty_host_restarts_total` up by more than 3 in 10
minutes for one workspace; read that runner's `pty_host.exited` lines for the reason.

**Tests.** `src/__tests__/terminal.test.ts` (fake PTYs and launcher), `terminal.integration.test.ts` (a runner with
the forced sandbox and real PTYs in bubblewrap; it skips with its reason without bubblewrap, Node.js 22 or later, or node-pty),
`pty-host.integration.test.ts`, the image's `infra/runner/terminal-smoke.ts` (`infra/runner/README.md`, "Terminal
smoke") and break-out check 26 (`infra/runner/breakout/checks/26-terminal.sh`: a terminal's `/proc` and environment).

## Dev servers and the browser (RUN-17)

A dev server (the agent's `dev_server` tool, a thread's app, a project's Run) runs in a sandbox with a network of its
own (RUN-16), so its `localhost:5173` is not the runner's. The browser still opens `http://localhost:5173`, as on the
desktop:

1. **Inbound socket.** A dev server's sandbox (bubblewrap with `limited` network) gets a Unix socket of its own,
   `<sandbox folder>/inbound/<12 hex>/in.sock` in a 0700 folder that only that sandbox binds (at
   `/tmp/.nexgile-inbound/in.sock`). Its network bridge (`@nexgile/shared/sandbox` bridge script) listens there:
   each connection starts with `PORT <n>\n` (at most 32 bytes, within 1 s), and the bridge connects to
   `127.0.0.1:<n>`, then `[::1]:<n>`, inside the sandbox and answers `OK\n` (the connection is then the dev
   server's) or `ERR\n`. Any other first line is closed without connecting; at most 64 connections are open at
   once (the 65th is closed at once); a connection idle for 10 minutes is closed. The bridge's own port inside the
   sandbox (its egress proxy, 3128) answers `ERR\n`, so the inbound path never reaches the sandbox's way out
   (RUN-22). The socket goes when its command exits. No other sandbox has the socket or its variable (`NEXGILE_SANDBOX_INBOUND_SOCKET`, unset in every other
   one), and the dev server's own command does not see the variable. The desktop asks for none.
2. **Port router.** The dev-server host keeps each running dev server's socket with its terminal, and
   `@nexgile/server-core/dev-servers/port-router` asks them for a port: the asking chat's own dev servers first,
   newest first, then the workspace's others (so two chats that both serve port 3000 each see their own), 1 s for
   each answer, a socket whose bridge is gone dropped until its dev server starts again, at most 64 streams through
   one socket. It never connects to an address, so the runner's own ports (RPC 9100, health 9101, the browser
   proxy) cannot be reached through it. It looks at each socket's path first (`lstat`) and never follows a link: a
   path that is a link or anything but a socket is dropped as gone (the folder is writable inside its sandbox, so a
   process there could put a link to another Unix socket of the runner in its place), and a path not there yet (a
   bridge still starting) is passed over and asked again next time. Bun 1.3.10 answers a refused Unix socket (a
   killed bridge whose file is left) with `ENOENT`, so only `lstat`'s `ENOENT` means "not there yet".
3. **Browser.** The browser proxy (`src/browser.ts`, `src/dev-server-ports.ts`) gives every request for
   `localhost`, `127.0.0.1` or `[::1]`, on any port, to the router: a plain HTTP request is written onto the
   router's stream and its answer read back (`@nexgile/shared/sandbox/http-relay`: lengths, chunks, bodies to the
   end of the stream, `HEAD`, `204`, `304`), a `CONNECT` (https, WebSockets) is piped through it. Each chat's
   browser context gives the proxy a user name of its own (`s-<18 hex>`, with the proxy's one password), which tells
   the router whose dev servers to try first. `*.localhost`, `127.0.0.2` and `0.0.0.0` are still refused as the
   runner itself.
4. **Nothing listens.** A port no dev server answers gets a page: "Nothing in this workspace's dev servers listens
   on port 5173." (`cloud.devServers.nothingListens`), status 502.
5. **Other origins.** A loopback request that a page on another origin started (an `Origin` or `Referer` that is
   not a loopback address, `null` included) gets the same page and never reaches a dev server: the browser host
   looks at every request it routes (https too), the proxy at every plain HTTP one, and a WebSocket to a loopback
   name is closed unless the browser's page is itself on one. A public page can neither use nor probe the dev
   servers; opening `http://localhost:5173` from the browser tool, or a dev page calling its own API on another
   port, works.
6. **Thread apps.** A thread's app answers, and a port is free, as the router finds them (`threads:runApp`,
   `threads:stopApp` and `threads:getApps` are served): a port another sandbox serves is taken, while the runner's
   own 9100 is free for an app.
7. **Servers started in a terminal (RUN-22).** A member's shell (RUN-07) gets an inbound socket of its own in the
   same way (`inbound/sh-<12 hex>/`, a new one for each start), so `npm run dev &` or
   `bun -e "Bun.serve({ port: 3000, ... })" &` typed in the terminal opens in the Browser panel. The router lists it
   with the shell's chat as its owner, so that chat's agent browser asks it first, as it does its own dev servers;
   a tab the member opens in the panel belongs to no chat and asks the newest first. The
   runner removes its folder as soon as the shell is no longer running: it exits, is restarted or closed, its chat
   is deleted, the kill switch stops it, the pty host is lost or the runner stops; it looks again at every change of
   the terminal list and every time the router asks. Whatever the shell started ends with it (the sandbox's PID
   namespace goes, so `setsid nohup … & disown` too), so the port closes. A process in the shell could answer on
   that socket itself instead of the bridge; it would only get what this workspace's browser sends to `localhost`.
   The agent's `dev_server` tool lists its own servers only and says so (`separateNetworks`), and that its commands reach
   this chat's shell, too (item 9).
8. **Recorded tests.** `run_journeys` runs Playwright Test in the chat's sandbox, whose own `localhost` has nothing, so it
   asks the launcher for the dev servers (`LaunchRequest.devServers`): that sandbox's egress proxy gets
   `commandDevServerRoute`, and the rerun's config sends `localhost` to the proxy too. A server the test starts itself is
   asked first, through the rerun's own inbound socket; then the router, with the chat's dev servers first. The origin
   rule of item 5 holds for plain HTTP. No other command gets the route.
9. **The servers of a chat in its commands** (`src/chat-ports.ts`, `@nexgile/shared/sandbox/chat-ports`). The commands of a chat,
   its dev servers and its shell reach each other at `localhost`. For each chat there is a folder below
   `/tmp/.nexgile-chats-ports` with a file for each open port and a `ports.sock`, as for Docker's and the phones' ports. The
   bridge in a sandbox follows it (`NEXGILE_SANDBOX_CHAT_PORTS`), listens on these ports and passes each connection on with
   `KEEP <n>` through the inbound socket of the sandbox that has the port. The Claude CLI's own sandboxes get it through our
   `bwrap` (`inner-systems/files.ts`), from the first server of the chat on.
   - The runner asks the sockets what listens (`LIST`) every second while one is there, and at once before a dev server or shell
     starts, after a start and after a stop, so the next command finds what it expects.
   - A dev server and a shell have a folder without their own ports: they could not start again on a port that leads to
     themselves. What a bridge listens on for another sandbox is not in its answer to `LIST`, and `PORT` and `KEEP` answer
     `ERR` for it, so no connection goes in a circle.
   - The running app of the chat's workstream is there for its commands, not for its dev servers. The own terminal of a person
     (CTL-8) gets the ports of the others and gives none. Nobody gets those of another chat; a command sees only its own
     folder, read-only, and a chat that is kept apart, a script of the runner and a sandbox without a network get none.
   - `KEEP` connections have a limit of their own (512 for each sandbox), so a load test takes nothing from the browser's 64.

Logs: `port_router.connect` (debug) and `port_router.refused` ("Logs"). Metrics:
`runner_port_router_connects_total{result}` and `runner_port_router_connect_seconds` ("Metrics").

**Tests.** `packages/shared/src/sandbox/__tests__/bridge-inbound.test.ts` (the bridge, with Bun and Node.js, and a
real bubblewrap sandbox), `egress-port-route.test.ts` (the proxy's route and the HTTP relay),
`packages/server-core/src/dev-servers/__tests__/port-router.test.ts`, `src/__tests__/dev-server-ports.test.ts`,
`packages/browser-host/src/__tests__/request-screen.integration.test.ts` (the browser host's second look and each
chat's proxy user, on Chromium) and `src/__tests__/dev-server-ports.integration.test.ts`: real bubblewrap sandboxes
and Chromium, two chats each serving port 3000, a public page's fetch, image and WebSocket to `localhost:3000`
(nothing reaches the server), a bridge killed with `kill -9` (its port stops answering within 2 s) and 100 page loads
through the router against 100 direct ones (about 6 ms added at the 95th percentile on a development machine).
`src/__tests__/terminal-ports.integration.test.ts` (RUN-22) runs a member's shell on a real PTY in its bubblewrap
sandbox with Chromium: a server typed in the shell is reached as `localhost`, `127.0.0.1` and `[::1]` by its chat's
browser and another chat's, never by the runner's own server on the same port or the runner's network; two shells on
one port each reach their own chat; a link planted in place of the socket is never followed; `exit`, closing the
terminal (a `setsid nohup … & disown` server too), Restart and the runner's stop end the server and remove the
socket. Against the image, `infra/runner/dev-server-smoke.ts` runs the agent's `dev_server` and `browser_tool` end to
end (two chats on port 3000, the runner's own ports, a public page, a thread's app, a member's terminal server opened
in the Browser panel; infra/runner/README.md), RUN-09's break-out check 27
(`infra/runner/breakout/checks/27-dev-server-inbound.sh`) shows that a plain Bash command of the same chat finds no
inbound socket, and check 37 (`37-terminal-server.sh`) that a terminal's server is reached by the workspace's browser
only: not by the runner, the gateway, another workspace or the host, and not after the shell's `exit`.

## Visitors of an app (SHW-1, SHW-2)

An app of the workspace can have an address outside of it ([docs/cloud/previews.md](../../docs/cloud/previews.md)). platform-api lets
the visitor in and brings the request to the runner's RPC port (`9100`), where `src/previews.ts` takes it. No other port is opened.

1. **Which requests.** A plain HTTP request or an upgrade below `/preview`; without a valid token in `X-Nexgile-Preview-Token` it is refused. Every
   other plain request on this port gets `426` as before, and every other upgrade is a client's own connection (`WsRpcServer.takeUpgrade`).
2. **Who may ask.** The header is a token of its own kind (`typ`), signed with the platform's keys (PLT-09) for this workspace and this runner. It
   names one preview, one port and whose app it is. No client's token and no service's token opens an app, and this one opens nothing else.
3. **What is reached.** The port in the sandbox of that app's own chat, thread or project, through the port router of "Dev servers and the browser",
   with `onlyOwner`. So the runner's own ports and another chat's app on the same port are out of reach, whatever number the token names.
4. **What the app sees.** `Host: localhost:<port>` and what the visitor's browser sent, less what platform-api left out. A WebSocket's handshake goes
   to the app as it came, then its bytes both ways.
5. **Limits.** Of the 64 streams of a sandbox's bridge, 24 are for plain requests (up to 512 more wait at most 20 seconds) and 36 for WebSockets and
   event streams (more are refused). Four stay free for the agent's browser. An app has 10 seconds to take a connection (others that use the port
   router: 1 second): a small server that got many requests at once lets the next ones wait for their connection.
6. **The end.** While `cloud.previews` is off for the organisation (the heartbeat says so), everything is refused. When the chat of an app is deleted, its app
   is not reached any more, and `session.deleted` tells platform-api, which ends the address. Which chats have one is kept in `preview-chats.json` in the
   configuration folder, so that this also holds after a restart.
7. **Awake.** platform-api keeps a workspace awake while somebody really uses the app; a page that is only left open does not.
8. **What it shows.** Every answer says the branch and the commit of the app's folder (`X-Nexgile-Preview-Branch`, `-Commit`), read from the files of the
   repository without starting Git (`src/git-state.ts`). The visitor's bar shows them.

platform-api's service `previews`, and nobody else, calls these channels:

| Channel | What it does |
| --- | --- |
| `previews:describe` | which app listens on a port: its chat, its title, its branch and the command that started it |
| `previews:apps` | every app that runs now, without databases and debuggers |
| `previews:start` | starts a shared app that does not run, as it was started before (`src/preview-apps.ts`, `src/preview-starters.ts`), and says how far it is. The caller names the app and never a command: those are kept in `preview-apps.json` in the configuration folder |
| `previews:comment` | puts what a visitor wrote into the app's chat, or gives it to its thread, once for each id |
| `previews:link` | the address for the text of the thread's pull request, or that it ended |

The other way round, a thread whose workstream wants it asks for an address itself when its pull request opens: `POST /internal/v1/runner/previews` with the
session token (`threads-previews.ts` in server-core).

Logs: `preview.call`. Metric: `runner_preview_calls_total{kind,result}`.

**Tests.** `src/__tests__/previews.test.ts` (the token, the headers, the limits, WebSockets, the end), `preview-apps.test.ts`, `preview-starters.test.ts`,
`git-state.test.ts`, `packages/server-core/src/handlers/rpc/__tests__/threads-previews.test.ts`,
`packages/shared/src/sandbox/__tests__/http-relay.test.ts`, `packages/server-core/src/transport/__tests__/take-upgrade.test.ts`, and with platform-api
`apps/platform-api/test/previews.integration.ts`.


## The editor in the browser (SHW-6)

A person who may write in the workspace can open an open build of VS Code beside the app
([docs/cloud/web-editor.md](../../docs/cloud/web-editor.md), why this one: [ADR 0051](../../docs/adr/0051-vs-code-in-the-browser.md)). It is not in the image.

1. **The program** is a layer (`src/layers/layer.ts`): an archive of its publisher with a fixed version, size and SHA-256 (`src/web-editor/version.ts`), fetched
   through the workspace's proxy the first time somebody asks, unpacked in `<data>/.nexgile-editor/layers` and read-only for everything in the workspace. A half or a
   changed archive is thrown away. An older version goes when the new one is there and nobody uses the old one.
2. **One for each person** (`src/web-editor/editors.ts`): their own program in a sandbox like a terminal's, with the terminal's variables, Git sign-in and
   network list, their own folder `<data>/.nexgile-editor/people/<id>` and nobody else's. `front.mjs` runs there before the editor: it lets in only who has the
   key of this start, puts the workspace's settings into the page, removes what the page would tell its makers, and stands between the page and the store.
3. **How it is reached.** Through the door of "Visitors of an app": a token with the owner `editor:<person>` and that same person. No port is opened.
4. **Settings and extensions** are the person's: they come with `webEditor:open`, every change goes to platform-api
   (`POST /internal/v1/runner/editor-profile`), and what the person has elsewhere is installed here beside the open window.
5. **Limits.** At most eight at once in a workspace. The memory that one needs is asked for first (`problem: 'memory'`). It ends when the person closes it, when no window was open for
   30 minutes, when `cloud.web_editor` or the terminal is switched off, and with the runner. What was not saved is there again after each of these.

platform-api's service `web-editor`, and nobody else, calls these channels:

| Channel | What it does |
| --- | --- |
| `webEditor:open` | starts the editor of one person, or opens a file in the one that runs |
| `webEditor:state` | how it is: its start, its memory, its windows, its extensions |
| `webEditor:close` | ends it |

**Tests.** `src/web-editor/__tests__/front.test.ts` (the key, the page, the store, the settings), `editors.test.ts` (the start, the limits, the end, two
people), `src/layers/__tests__/layer.test.ts`, and in real containers `apps/web/e2e/web-editor.e2e.ts`.

## Shells and ports over SSH (CLI-4)

A person who may write in the workspace and use its terminal reaches it with the SSH of their own computer, and its ports ([docs/cloud/ssh.md](../../docs/cloud/ssh.md)). Behind
`cloud.tunnels`; with the terminal switched off it is off too.

1. **How it is reached.** platform-api opens a WebSocket with a token for this workspace, this person and what they want: SSH with one public key, or one port
   (`src/tunnels/index.ts`). Nothing else gets in, and no port is opened.
2. **One sandbox for each person** (`src/tunnels/shells.ts`), made like a terminal's: the same user, the workspace's variables, Git sign-in and network list. `door.mjs` is the program it
   starts with. It hands each connection to OpenSSH's own server (`sshd -i`, as the sandbox's user, without root rights), which lets in the key of that connection and no other.
   `session.sh` gives the session the variables of a terminal.
3. **What a person keeps** lies in `<data>/.nexgile-ssh/people/<id>`, which no other command sees: the key by which their programs know the workspace again, the history of their shells, and
   what an editor copies here (`~/.vscode-server` and others).
4. **Ports.** First what listens in the person's own sandbox, where the workspace's databases and containers are too, then the port router of "Dev servers and the browser". Both reach
   sandboxes by their sockets and never connect to an address, so the runner's own ports are out of reach. Ports below 1024 and the door's own one are refused.
5. **The end.** When the platform says that the person may not be there any more, their last connection takes everything that they left running with it. Otherwise it goes on without
   them: 30 minutes when nothing runs, 12 hours with a job in `tmux`. It ends at once when it is switched off, and with the runner. At most 16 people at once.

**Tests.** `src/tunnels/__tests__/` (the token, the lines, the shells; `ssh.test.ts` with the real `ssh`, `scp`, `rsync` and `tmux` in the image),
`apps/platform-api/test/tunnels.integration.ts`, and in real containers `apps/web/e2e/ssh-into-a-workspace.e2e.ts`.

## Language servers and debugger (RUN-13)

The editor's diagnostics (the Problems view and `#problems` in prompts) and Run and Debug come from the runner: the
desktop's `LspManager` and `DebugManager`, moved to `@nexgile/server-core/lsp` and `@nexgile/server-core/debug`,
served by `src/editor-services.ts` on the 8 `lsp` and 12 `debug` runner channels of RUN-10's table (`lsp:getState`
needs `viewer`; the other `lsp` channels need `editor`, because opening a document starts a server, and every `debug`
channel needs `editor`, because it runs code). Pushes go only to the clients that use them (`push: 'attached'`): a
folder's `lsp:diagnostics` and `lsp:status` to the clients with a document of it open, a debug session's `debug:state`
and `debug:output` to the client that started or restarted it and those that asked for its state. A disconnect
closes the client's documents and detaches it from its debug sessions, which run on.

- **Image.** Node.js 24 (RUN-07's, `/usr/local/bin/node`), and in the runner's production install, at exact versions
  (`package.json`): `typescript-language-server` 5.3.0, `typescript` 5.9.3 and `pyright` 1.1.414, whose
  `pyright-langserver` is linked into `/usr/local/bin`, so Python diagnostics work in every workspace without running
  anything from the repository. No Python is on the image's `PATH` (uv keeps its Python 3.12 in `/opt/uv/python` and
  makes a virtual environment per project), so a Python program is debugged with the debugpy of the `.venv` or `venv`
  folder next to it or up to 3 folders above it.
- **Servers.** The image's `typescript-language-server` on `/usr/local/bin/node` (the repository's own `typescript`
  only once RUN-05 trusts it), and the first Python server on the runner's `PATH` (`pyright-langserver`, then
  basedpyright and pylsp, as on the desktop; a repository's `.venv` is never searched). `bun run dev` also finds the
  install's own `pyright-langserver`, because a package script has `node_modules/.bin` on its `PATH`; the image
  starts the runner by its absolute path, which adds none, so it links the server into `/usr/local/bin`. Custom
  servers from `editor-settings.json` do not run in the cloud (RUN-10 marks `editorSettings` as `none`). TypeScript's
  tsserver loads `compilerOptions.plugins` only from its own `node_modules` folder (`/app/node_modules`):
  typescript-language-server never passes `--allowLocalPluginLoads`, and tsserver refuses a plugin name with a path,
  so a repository's plugins never load.
- **Sandbox.** Every server, the debugpy adapter and the interpreter and Node.js probes start through RUN-16's launcher
  (`purpose: 'lsp'` for the servers, which never get the workspace's secrets; `'other'` for the debugger). A Node
  program starts with an inbound socket of its own (RUN-17), and the runner reaches its V8 inspector through that
  socket only (`connectThroughInbound`), never through the port router's search, so another sandbox listening on the
  same port is never asked. A Python program runs inside debugpy's sandbox.
- **Paths.** Every `root` and `path` of the `lsp` channels, `debug:launchConfigs` and `debug:setBreakpoints`, and the
  program, working folder and breakpoint files of `debug:start`, must be absolute, written without `.` or `..` parts,
  and resolve (after `realpath`, or the nearest folder that exists for a file not saved yet) below
  `NEXGILE_WORKSPACE_ROOT`, never the root itself. Anything else is refused with "This path is outside the
  workspace." before a server or program starts, and logged as `rpc.path_refused` (`channel`, `sub`).
- **Questions (`lsp:ask`).** Definition, uses, rename, format and hover come from the servers of the open document. Places
  outside the workspace (the image's own libraries) are left out of the answer, because the editor could not open them,
  and a rename that would change a file there is refused. The runner writes nothing: the editor changes the files.
- **launch.json.** `${env:NAME}` reads the runner's environment without the names RUN-16 keeps from commands (no
  `NEXGILE_RUNNER_*` variable, AI connection key or GitHub token), and the workspace's secrets are not expanded.
- **Limits.** At most 2 debug sessions at once (a third `debug:start` is refused with "Two debug sessions are already
  running. Stop one first."). A language server stops 10 minutes after its folder's last document closes. A document
  sent with `lsp:didOpen` or `lsp:didChange` is at most 5 MiB ("This file is too large for diagnostics."). The
  TypeScript server's heap is 2048 MiB (`maxTsServerMemory`), so a huge repository fails that server, not the runner.
  A session's program output (stdout and stderr) is pushed at most 1 MiB a second; more is dropped, with one
  `[output truncated]` line a second. A session paused for 30 minutes with no client attached is stopped (looked at
  every minute).
- **Activity (RUN-08).** A debug session that has not ended keeps the runner busy (`debug_session`); open language
  servers do not.
- **Stop.** The runner's stop ends every language server and debug session.

Logs: `lsp.server_state` (`language` `typescript`, `python` or `other`, `state`, `reason` a code such as `not_found`,
`unavailable`, `timeout` or `exited_code_1`, `rootHash` (the first 12 hex digits of the folder's SHA-256), `restart`
for a start after a failure) and `debug.session` (`type`, `result` `started`, `failed`, `refused` (`reason: limit`),
`ended` or `stopped_unattended`, `seconds`). Never a path, a document's text, a server's stderr, a program's output
or an evaluated value. Metrics: `runner_language_servers{language}`, `runner_lsp_restarts_total{language}`,
`runner_debug_sessions_total{type,result}` and `runner_debug_sessions`.

**Tests.** `packages/server-core/src/lsp/__tests__/` and `src/debug/__tests__/` (the managers, the launcher,
`cdp-connection`), `packages/server-core/src/handlers/rpc/__tests__/lsp.test.ts` and `debug.test.ts` (attached pushes,
detach on disconnect), `src/__tests__/editor-services.test.ts` (paths, limits, output, the paused stop, logs and
metrics) and `src/__tests__/editor-services.integration.test.ts` (a real runner with bubblewrap and the Node.js of `/usr/local/bin/node`).
`infra/runner/editor-smoke.ts` checks the image (`bun run runner:image && bun run infra/runner/editor-smoke.ts
--verbose`; `--model deepseek` adds `#problems` in a DeepSeek chat) or a running runner (`--url ws://127.0.0.1:9100
--token "$(cat /tmp/runner-dev-token)" --verbose`).

## Processes

What the runner starts for an agent, a hook or an MCP server runs at nice 10, with `oom_score_adj` 1000 (500 for
the Pi agent's own subprocess, so that a command that takes the last memory is ended, and not the agent) and at
most the container's PID limit minus 256 processes (`RLIMIT_NPROC`, which counts per user id: where runners share
the host's user ids they count together, and the start log says so), through `bin/limit-run`
(`/opt/nexgile/bin/limit-run` in the image; `src/process-limits.ts`). The PID limit is the cgroup's `pids.max`, or
the lower of that and `NEXGILE_PIDS_LIMIT` where the runner host sets it: a Kubernetes pod's limit is set on the
pod, above the container's own cgroup, which reads `max` (or systemd's default for the container's unit under the
systemd cgroup driver, 19277 on a kind node whose pods had 4096). The engine spawns command hooks and MCP
servers over stdio through it, with the cap as an argument (`limit-run --nproc=<n>`), and the Pi agent's
subprocess with a higher cap, the PID limit minus 128 (`agentNproc`). Every bubblewrap of the runner's process
tree starts under the commands' cap again (`prlimit --nproc=<n>:<n> bwrap ...`, from `NEXGILE_SANDBOX_NPROC`,
RUN-16), so the agent's commands are held at the commands' cap while the agent keeps room for its own threads: with
one cap for both, a fork bomb in one session's command made every session's Pi subprocess abort (break-out check 12).
The network bridge each `limited` sandbox runs first shares that cap, so the runner runs it on Node.js
(`NEXGILE_SANDBOX_BRIDGE_RUNTIME`, `src/bridge-runtime.ts`): a Bun bridge aborted (exit 134) when it needed a thread
while a bomb in another sandbox held the cap, and the idle command behind it ended too (#474). The runner logs
`runner.sandbox_bridge` once with the runtime it found; without Node.js the bridge stays on Bun, a warning in
development and an error in `staging` and `production`.
When the cgroup has less than 400 MB left as a turn starts, or less than 200 MB at any time (a look every 5 s), the
agents of idle chats are ended, the longest idle first (`watchIdleAgents` and `releaseIdleAgents` in server-core's
`session-manager/idle-agents.ts`): without it the kernel's OOM killer picked the agent that was working.
A checkout without the file gets the same chain inline (`prlimit`, `nice`,
`sh`). At start the runner logs `runner.process_limits` once: the PID limit and where it was read
(`pidsLimitFromHost` when the host set it), the caps, how
the limits are applied (`limit-run`, `inline`, or `false` with the reason) and the runner's own nice, OOM score
and cap. It is an error when the container has no PID limit (`pids.max` is `max`, or unreadable, and no
`NEXGILE_PIDS_LIMIT`): commands then
get 768 above the threads its user id already runs (`userTasks` on the same line), since a host runner in
development shares the developer's user id with their desktop session. Where the limits cannot be applied at all (not Linux, or no `prlimit`), `development` and `test` start
with a warning and `staging` and `production` exit 1. When a session is stopped or deleted, the runner ends what
its commands left running in the background (`src/session-reaper.ts`, logged as `runner.session_reaped`).
infra/runner/security/README.md, "Processes", has the rules and what a command cannot undo.

## Disk

Every 30 s the runner reads how full the volume (`NEXGILE_RUNNER_DATA_DIR`) and `/tmp` are (`src/disk-watch.ts`): the larger share of its bytes
(`df`) and of its places for files (`df -i`). An ext4 volume has one place for each 16 KB, so 10 GB hold 655,360 files: a few threads of a large
repository, or of a project with many packages, take them while most of the bytes are free.
From 95% used on the volume, `sessions:create` and `sessions:import` answer
`DISK_FULL` ("This cloud workspace is out of disk space. Delete files until less than 90% of it is used.", en.json `cloud.errors.diskFull` for clients), and so
do thread starts; every client gets the push `cloud-workspace:status-changed` with `{ "diskFull": true }`
(`cloud-workspace:get-status` answers it too; the web app shows a notice above the workspace, `DiskFullNotice.tsx`), and
the log `runner.disk` at error. Below 90% the refusal is lifted (`{ "diskFull": false }`, `runner.disk` at
info); in between nothing changes. Existing sessions keep working, so the agent or the person can delete files.
The status heartbeat (with a platform) carries `diskFull` from the same watcher, and a change sends one at once.

Before it comes to that the workspace makes room by itself (`src/disk-room.ts`, the log `runner.disk_room`): from 85% used on with less than
8 GiB or 500,000 places for files free, and whenever it is full, until less than 80% is used (or 90% with 10 GiB and 700,000 places free). First the kept copies of search indexes go whose
folders are gone. Then threads that nobody works in give their worktrees back: those of resolved threads, the longest idle first, then those of
open threads that nobody has touched for a day and whose app does not run. Nothing is lost: the branch keeps the commits, a snapshot keeps what
was not committed, and the next message to the thread brings the folder back. What Git ignores, such as installed packages, is made again by the
setup command. Pinned threads, those with a merge in progress and those with more than 100 MB of new files keep theirs. Last, and only once the
disk is full, what package managers keep of their downloads goes (`src/package-caches.ts`), except where something was written in the last half
hour, and then the Claude engine's own records of chats that nobody used for 30 days (`removeOldRecords`), the oldest first. Such a chat goes on
with what the app has of it: what was said, without the tools and their answers (`recoveryContextOf`). When nothing more may go, it is tried again after ten minutes.

`/tmp` is a gigabyte of memory in the container, and every chat and thread of the workspace shares it. The engine writes the whole of a long
command output there and tells the agent where; it never deletes such a file. So two things keep it small (LST-4):

- Of one command at most its first 16 MB and its last 1 MB are kept (`packages/pi-agent-server/src/bounded-output.ts`). The file says how much is
  missing between the two, and the agent still gets the end of the output.
- Every 5 s the runner takes the oldest of these files away until the others are within 256 MB (`src/output-files.ts`, the log
  `runner.output_files`); files of the last 15 s stay. Only in the image: a runner on a developer's machine shares `/tmp` with other programs.

## Exit codes

| Code | When |
|---|---|
| 0 | Stopped on SIGTERM or SIGINT within `NEXGILE_RUNNER_SHUTDOWN_MS` |
| 1 | The engine did not start, the health port could not be opened, a stop step hung past the limit (the step is logged), or in `staging` and `production` the process limits cannot be applied (`runner.process_limits`) |
| 75 | Try again later (`EX_TEMPFAIL`, RUN-04): the volume's lease is held by another runner (after 120 s) or was taken over, `register` failed, or the data keys or workspace secrets could not be fetched in 60 s |
| 78 | Configuration problem (`EX_CONFIG`): a missing or invalid variable, a folder that cannot be created, an unreadable or invalid token file or data key file, `platform` mode as root, another workspace's volume, a volume with data and no identity file, a `register` answer for another workspace or issuer, `NEXGILE_SANDBOX_REQUIRED` not `1` in `platform` mode on `staging` or `production`, or in `platform` mode a runner process that cannot be made non-dumpable (`prctl`) |
| 130 | A second SIGTERM or SIGINT during the stop |

## Telemetry

RUN-12 (#420). Operators see each runner's health, work, failures and timings; nobody sees a customer's prompts, code or
keys. The customer's own OpenTelemetry export (Settings → Enterprise → OpenTelemetry) stays theirs and separate.

### Logs

Every line the process writes is one JSON object on stdout (`src/telemetry/logger.ts`): the runner's named events, the
engine's logger, every `console.*` call and any raw `process.stdout`/`process.stderr` write, so there is one schema.
Fields, in this order (ADR 0010: PLT-01's snake_case names, plus `runner_id` and `component`):

| Field | |
|---|---|
| `ts` | ISO time |
| `level` | `debug` (only with `NEXGILE_DEBUG=true` or `1`), `info`, `warn`, `error`, `fatal` |
| `service`, `env`, `version` | `nexgile-runner`, `NEXGILE_ENV`, the runner's version |
| `msg` | The text; for a named event, its name |
| `event` | A named event's name (`volume.claim`, `github.checkout`, …) |
| `component` | The event's prefix (`runner`, `volume`, `github`, `rpc`, …), `engine` for the engine's logger, `console`, `stdout` or `stderr` |
| `workspace_id`, `runner_id` | On every line (null before the configuration is read) |
| `trace_id`, `span_id` | The operator span the line was written in (an RPC request), when there is one |
| `session_id`, `thread_id` | Copied from an event's `sessionId` / `threadId` |
| `scope` | A leading `[tag]` of an engine or console line (`[SessionManager] …`) |
| `err` | `{ name, message, stack, code?, cause? }` |
| `fields` | A named event's values (so an event's own `version` never meets the line's) |
| `truncated` | `true` when the line was cut to 16 KiB |

Optional fields are left out, never null. An on-call person filters a runner's lines by `workspace_id` and `level`
`error` or `fatal`; `event` and `fields` hold the details. Tests that install writers with `setLogWriters` (in-process)
get the earlier `<time> <LEVEL> <event> <json>` layout of the same redacted values.

**Never logged**: prompt text, model responses, tool inputs and outputs, file contents, file paths inside repositories,
repository names beyond the `nameWithOwner` RUN-03 logs, RPC arguments and results (only channel names, durations and
error codes), names or email addresses (ids only: `sub`, workspace, session and thread ids).

**Redaction** (`src/telemetry/redact.ts`), before a line is written: the exact value of every secret the runner holds
(`registerSecretValue`: workspace secrets, GitHub tokens, every provider key and OAuth value the engine reads from or
saves to its credential store, the dev and bootstrap tokens, the browser proxy's password, the collector's headers;
values of 4 characters or more, at most 2,000) becomes `[redacted:registered]`; the runner's rules (`jwt`, `bearer` (any
`Bearer` token), `platform-token` (`nrb_`, `nrs_`, `ngp_`, `ngs_`), `github-token`, `gitlab-token` (`glpat-` and the
other GitLab prefixes), `google-access-token` (`ya29.`), `url-credentials`, `authorization`, and `email`, any email
address, OPS-04's PII rule; `git@host:owner/repo` is not one), then
`ARTIFACT_SECRET_RULES` (`secret.aws-access-key`, `secret.private-key`, `secret.api-token`, …), then the shared shapes
(`key-value` such as `api_key=…`, `api-key` for short `sk-` keys) become `[redacted:<rule id>]`. A value under a
credential key name (`token`, `apiKey`, `password`, `authorization`, `credential`, `secret`, `cookie`, `privateKey`
and names ending in those, any case) becomes `[redacted:key]`; counters such as `inputTokens` keep their numbers.

**Limits**: a line is at most 16 KiB (the largest texts are cut, then `fields` is dropped, and the line gets `"truncated": true`). At
most 1,000 lines a second: a second's lines past 900 are written only for `warn` and above, past 1,000 only for `error`
and `fatal`, which are never dropped. Each dropped line counts in `runner_log_lines_dropped_total{level}`, and one
`log.dropped` line a minute says how many.

The named events: `runner.start`, `runner.config_warning`, `runner.handshake`, `runner.ready_changed`,
`runner.jwks_fetch`, `runner.shutdown_step`, `runner.platform_call`, `runner.platform_request`,
`runner.platform_skipped`, `runner.credential`, `runner.tool_env`, `runner.events_outbox`, `runner.upgrade_refused`,
`runner.uv_cache`, `runner.tool_folder` (a tool folder of the home folder could not be made), `runner.override_unused`, `runner.trash`, `runner.engine_workspace`, `runner.process_limits`,
`runner.sandbox_bridge`, `runner.disk`, `rpc.refused` and `rpc.path_refused`; RUN-04 adds `runner.register` (`ok`, `failed`, `refused`,
`refreshed`, `refresh_failed`), `runner.heartbeat`, `volume.claim` (`first_start`, `ok`, `other_workspace`, `no_identity`,
`no_copy`, `unreadable_identity`, `in_use`, `lease_taken_over`, `lease_lost`, `lease_refresh_failed`), `volume.lease_wait` (`holder`,
`seconds`), `volume.copy` (`removed`, `branches`, `settings`, `ms`: a thread's machine made a copy its own), `volume.hold`
(`released` or `expired`, `heldMs`, `stopped`), `data_key.fetch` (`ok`, `retry`, `failed`, `skipped`, with `keyId` and `attempt`), `credentials.protector`,
`credentials.reencrypted` (`from`, `to`), `credentials.locked` (`reason`), `secrets.fetch`, `secrets.name_skipped` and
`secrets.env_too_large`; `rpc.url_refused` (`reason`: `scheme`, `local_name`, `direct_host`, `private_address`,
`unresolved`, and `sub`, never the link) is logged for each refused `#url`; RUN-03 adds `github.token_refresh` (`result`,
`expiresAt`, `repositoryCount`), `git.credential_socket`, `git.credential_request` (`op`, `host`, `repository`, `result`,
`reason`), `github.checkout` (`repository`, `action` `clone`, `fetch`, `validate`, `remove_partial` or `remove_lock`, `result`, `code`,
`seconds`), `github.git_home_config` and `github.workspace`; RUN-19 adds `git.host_tokens` (`result`, `hosts`, `entries`,
`refused`, `unavailable`, or `reason`, `failures`, `retryInMs`, `keptEntries`), `gitlab.request` (`op`, `host`, `status`,
`seconds`, `attempt`, `result`; never a path or the token), the same `azure_devops.request` for Azure DevOps (RPO-3.3) and `bitbucket.request` for Bitbucket (RPO-4), and `github.checkout` `action` `identity` and `result`
`retry` (`reason` `token_replaced`); RPO-11 adds `github.submodule` (`repository`, `action`, `result`, `seconds`) and
`github.large_file` (`repository`, `result`, `megabytes`, `seconds`), never a path or an address; SAG-07 adds `code_index.refresh` (`repository`, `commit`
(12 characters), `mode`, `result`, `code`, `detail`, `files`, `truncated`, `worktree`, `seconds`; never a file path); the code graph adds `code_graph.ready`, `code_graph.unavailable`
(`reason`), `code_graph.build` (`repository`, `commit`, `mode`, `result`, `code`, `files`, `symbols`, `links`, `bytes`,
`seconds`, `peak_rss_mb`) and `code_graph.reader` (warn: the reading process ended by itself); DBR-3 adds `code_history.answer`
(`result`, `seconds`, `changes`, `fetched_kb`; never a name, a text or a commit); MCH-3 adds `environment.build` (the
phases of a build) and `environment.disk` (`result` `taken_over`, `unusable`, `ready_to_copy`), never a line of its log;
RUN-05 adds `trust.changed` (`action` trusted or untrusted,
`repository`, `commitSha`, `sub`), `trust.files_changed` (warn: `repository`, `files`), `trust.record_mismatch` (error:
`repository`, `path`, `had`), `trust.reconcile` and `trust.threads`; RUN-06 adds `runner.browser`,
`runner.browser_no_gateway`, `runner.browser_refused` (`host`, `reason`, `by`), `runner.browser_proxy_refused`
(`reason`, `kind`), `runner.browser_counters` (at shutdown: `calls` by method, `refused` by reason, `crashes`,
`liveSessions`; the same counts are metrics now) and `runner.browser_shutdown`; AGT-8 adds `runner.web_reader`
(`network`, `chromium`) and `runner.web_read` (`kind`, `host`, `outcome`, `reason`, `status`, `ms`); RUN-08 adds `activity.changed` (`busy`, `reasons`,
`activeClients`; `stop: idle` with `total`), `heartbeat.sent` (`state`, `busy`, `reasons`, `activeClients`, `nextWakeAt`,
`status`), `drain.started` (`stopBy`, `stopInMs`), `thread.auto_resumed` (`result` `resumed`, `limit`, `not_started`,
`refused`, `unreadable`, `held` or `counts_unreadable`, `threadId`, `count`), `schedule.missed` (`matcherId`, `due`, `count`,
`reason`, `total`), `schedule.late` (`matcherId`, `due`, `lateMs`), `runner.features` (`disabled`, `before`, or `enabled`), `runner.time_zone` (`timeZone`, `from` `TZ` or
`process`), `runner.background_start` and `runner.idle_settings` (`idleStopMinutes`, `appliedBy`, `heartbeatSeconds`);
MCH-7 adds `screen.started` (`ms`, `width`, `height`), `screen.ended` (`result`, `reason`, `how`, `said`), `screen.window_manager`
(`result`, `restarts`), `screen.picture` (`result`, `reason`) and `screen.takeover` (`result`, `holderSub`);
RUN-12 adds `runner.telemetry` (`exporting` with the collector's host, or `off`), `runner.telemetry_export_failed`
(`signal`, `host`, `error`; at most one a minute per signal), `runner.crash` (fatal), `runner.unhandled_rejection`,
`runner.captured_error`, `log.dropped`, `usage.event` (`queued`, `clamped`, `dropped`) and `usage.marks`
(`pending_resent`, `unreadable`).

RUN-11 adds (component `providers`) `provider.setup` (`channel`, `slug`, `provider`, `providerType`, `authType`, `host`,
`result` `ok`, `failed` or `refused`, `reason`, `field`), `provider.test` (`channel`, `providerType`, `host`, `result` `ok`,
`failed`, `error`, `refused` or `limited`, `limit`, `seconds`), `provider.endpoint_refused` (warn: `channel`, `host`,
`reason`, `field`, `sub`) and `provider.signin` (`kind`, `step` `start` or `complete`, `result`, `reason`: a code such as
`not_offered`, `switched_off`, `expired` or `state_mismatch`, never the error's words). None holds a key, token, code,
pasted address or service-account JSON.

OPS-13 adds `runner.turn_time_limit` (`minutes`, `from` `NEXGILE_RUNNER_MAX_TURN_MINUTES` or `default`) at start.

RUN-16 adds `runner.hardened` (`dumpable`, and `reason` when it could not be done), `runner.sandbox` (`backend`; at error with
`reason` when bubblewrap cannot start), `sandbox.launch_refused` (error: `purpose`, `reason`) and `sandbox.file_tool_refused`
(warn: `tool`, `pathClass`, `sessionId`; never the path or the file's text).
RUN-20 adds `runner.key_proxy` (`result: listening`) and `key_proxy.refused` (`result`, and `sessionId` when the route
was known; never a token, header or path), at error, or at warn for `no_key` and `upstream_error`.

RUN-21 adds `runner.git_sandbox` (`result`: `listening`, or at error `exited` with `code`, `signal` and `restartInMs`) and
`git.sandbox_refused` (`result`: `refused` at error with `subcommand`, or `bad_request` at warn; `reason`).

RUN-07 adds `terminal.opened`, `terminal.exited`, `terminal.shared_write`, `terminal.switched_off`,
`terminal.dev_server_host`, `dev_server.start`, `pty_host.started`, `pty_host.exited` and `pty_host.error` ("Terminal").

RUN-17 adds `port_router.connect` (debug: `port`, `result`, `ms`, `asked` for each router attempt; `port` and
`result` `origin` for each refusal for another origin; the metrics below count it) and
`port_router.refused` (`port`, `reason`: `no_listener` at info, `origin` at warn; `sessionId` when the chat's browser
asked; once a minute for the same three), never a path, a header or a request ("Dev servers and the browser").

SHW-1 adds `preview.call` (debug: `kind`, `result`, `ms`, the preview's id, the port and the status of each request of a visitor; error when
something in the runner failed), never a path, a header or a body ("Visitors of an app").

SHW-6 adds `layer.fetch` (`layer`, `version`, `result`, `ms`, the `bytes`), `web_editor.start` (`person`, `result`, `ms`, `readyMs`),
`web_editor.end` (`why`: `closed`, `idle`, `switched_off`, `runner_stopped`, or `ended` at warn when it ended by itself),
`web_editor.settings` (warn: what a person set could not be handed on yet) and `web_editor.extensions` (warn: how many did not come along), never a
file's name, a setting or a text ("The editor in the browser").

RUN-13 adds `lsp.server_state` and `debug.session` ("Language servers and debugger").

WEB-17 adds (component `providers`) `org_ai_settings.fetch`, `org_ai_settings.apply`, `org_ai_settings.restore` and
`org_ai_settings.connection_error` ("Organisation AI settings"), and `provider.setup` refusals with `reason` `org_managed` or `org_policy`.

SAG-03 adds `skills.library_sync` (component `skills`): one line per sync of the organisation's Skills Library whatever
started it (`result` `ok` or `error`, `changed`, `revision`: its first 12 characters or `disabled`, `skills`: how many
load, `code` of a failure; `step: list` for a start whose list failed), never a skill's name, a file or a reason's text
("Skills Library").

WEB-16 adds `source.signin` (`step` `start` or `complete`, `sourceSlug`, `flowId`, `result`: `recorded`, `joined`,
`refused` or `record_failed` for a start, `ok` or a `CompleteHostedResult` reason for a completion; `reason` (`callback_port`,
`callback_url`, `no_hosted_callback`, `invalid_record`, `another_person` or `starter_unknown`), `status` of a refused record, `sub` or `actingFor`) and
`source.folder_refused` (warn: `sub`), never a state, code, token or path ("Source sign-ins"). CTL-7 adds `person_sources.rules` (`result`, and how many
`sources` have a choice), `person_sources.for_all` (the sign-in of the workspace was taken out, or why not) and `person_sources.file` (warn: the file could not be
read or written), never a name, an address or a person.

The egress gateway (`bun run src/egress-gateway.ts`, the same image) writes the same JSON lines (`egress.listening`,
`egress.decision`, `egress.closed`, `egress.relay`, `egress.stopping`), and exports its own metrics with
`nexgile.component=egress-gateway` when it has the OTLP variables.

### Metrics

With `NEXGILE_RUNNER_OTLP_ENDPOINT`, every `NEXGILE_RUNNER_OTLP_INTERVAL_MS` (15 s) over OTLP/HTTP through the
repository's `OtlpExporter` (gauges and histograms were added to its model for this; no OpenTelemetry SDK, ADR 0010).
Counters and histograms are cumulative (a lost export loses no count); durations are in seconds (`_seconds`, unit `s`).
Resource: `service.name=nexgile-runner`, `service.instance.id` (the runner id, `<runner id>:egress-gateway` for the
egress gateway: one `instance` per process, so pushed counters never collide, OPS-04), `service.version`,
`nexgile.workspace_id`, `nexgile.runner_id`, `deployment.environment`. The catalogue is `src/telemetry/metrics.ts` (`METRICS`); a runner issue merged after RUN-12
adds its metrics there and here.

| Metric | Kind | Labels | From |
|---|---|---|---|
| `runner_up` | gauge | | 1 while the process runs |
| `runner_ready` | gauge | | 1 while `/ready` is 200 |
| `runner_start_seconds` | histogram | | process start to the first ready |
| `runner_rpc_requests_total` | counter | `channel_group`, `code` | every RPC request; `channel_group` is the namespace (`sessions`), at most 96, else `other`; `code` is `OK` or the error code the client got |
| `runner_rpc_duration_seconds` | histogram | `channel_group` | arrival to answer |
| `runner_ws_clients` | gauge | | open connections |
| `runner_rpc_refused_total` | counter | `code` | the channel guard's refusals (`rpc.refused`, RUN-10) |
| `runner_handshakes_total` | counter | `result` (`accepted`, `refused`), `reason` (`none`, or RUN-01's refusal: `signature`, `issuer`, `expired`, …) | every `runner.handshake` line (OPS-04's "Runner handshake keys" alert) |
| `runner_trust_record_mismatches_total` | counter | `reason` (`unreadable`, `mismatch`) | every `trust.record_mismatch` line (RUN-05; OPS-04's "Trust record mismatch" alert) |
| `runner_sessions_processing` | gauge | | sessions with a turn running |
| `runner_turns_started_total` | counter | | turns started (OPS-04's task durability, `telemetry/turn-ledger.ts`) |
| `runner_turns_lost_total` | counter | | turns an earlier process left open (killed, a host failure) that no later turn of their session ended within 24 hours; `<config>/cloud-turn-ledger.json` keeps the open and cut turns (session ids and times only) |
| `runner_turns_total` | counter | `backend` (`claude`, `pi`), `outcome` (`ok`, `error`, `interrupted`) | finished turns |
| `runner_turn_seconds` | histogram | `backend` | turn start to its end |
| `runner_threads` | gauge | `state` (THR-01's states) | the projects' `threads.json`, read at each export (the threads service is not started for it) |
| `runner_process_resident_bytes`, `runner_heap_used_bytes` | gauge | | `process.memoryUsage()` |
| `runner_event_loop_lag_seconds` | gauge | | the largest lateness of a 500 ms timer since the last export |
| `runner_cgroup_memory_bytes`, `runner_oom_kills_total` | gauge, counter | | `/sys/fs/cgroup/memory.current`, `memory.events` `oom_kill` (left out on a cgroup v1 host) |
| `runner_disk_used_ratio` | gauge | `mount` (`/data`, `/tmp`) | RUN-09's disk watcher |
| `runner_log_lines_dropped_total` | counter | `level` | the 1,000 lines a second limit |
| `runner_telemetry_dropped_total` | counter | `signal` | spans and metric points not exported (queue full, or 3 failed attempts) |
| `runner_unhandled_rejections_total` | counter | | unhandled promise rejections |
| `runner_usage_events_dropped_total` | counter | `reason` (`rejected`, `too_large`, `outbox_full`, `expired`) | usage events that never reached the platform |
| `runner_spans_sampled_out_total`, `runner_trace_sample_ratio` | counter, gauge | | spans past 10,000 a minute, and the share recorded |
| `runner_github_token_refresh_total` | counter | `result` | RUN-03 (`github.token_refresh`) |
| `runner_git_credential_requests_total` | counter | `result` | RUN-03 (`git.credential_request`) |
| `runner_clone_total`, `runner_clone_seconds` | counter, histogram | `result` | RUN-03 (`github.checkout`, clones) |
| `runner_gitlab_requests_total` | counter | `op`, `result` (`ok`, `rate_limited`, `server_error`, `refused`, `timeout`, `unreachable`) | RUN-19 (`gitlab.request`, each try) |
| `runner_gitlab_request_seconds` | histogram | | RUN-19 (`gitlab.request`, each try) |
| `runner_azure_devops_requests_total` | counter | `op`, `result` (as `runner_gitlab_requests_total`) | RPO-3.3 (`azure_devops.request`, each try) |
| `runner_azure_devops_request_seconds` | histogram | | RPO-3.3 (`azure_devops.request`, each try) |
| `runner_bitbucket_requests_total` | counter | `op`, `result` (as `runner_gitlab_requests_total`) | RPO-4 (`bitbucket.request`, each try) |
| `runner_bitbucket_request_seconds` | histogram | | RPO-4 (`bitbucket.request`, each try) |
| `runner_volume_claim_total` | counter | `result` | RUN-04 (`volume.claim`) |
| `runner_data_key_fetch_seconds` | histogram | | RUN-04 (`data_key.fetch`) |
| `runner_credentials_locked` | gauge | | RUN-04 (`credentials.locked`) |
| `runner_browser_calls_total`, `runner_browser_call_seconds`, `runner_browser_crashes_total`, `runner_browser_live_sessions`, `runner_browser_refused_total` | | `method`, `result`, `reason` | RUN-06 (`BrowserMetrics`) |
| `runner_browser_watchers`, `runner_browser_frames_sent_total`, `runner_browser_frames_dropped_total`, `runner_browser_input_total`, `runner_browser_takeovers_total` | gauge, counters | `result`, `reason` | RUN-14's live view (`BrowserMetrics`) |
| `runner_browser_secret_types_total`, `runner_browser_signin_restores_total` | counters | `result` (`typed`, `not_approved`, `wrong_environment`, `locked`, `unknown`, `no_value`, `not_in_cloud`; `restored`, `failed`) | RUN-18's test accounts typed by name (`browser.secret_typed`) and saved sign-ins (`BrowserMetrics`) |
| `runner_browser_recordings_total` | counter | `format` (`gif`, `webm`), `result` (`saved`, `time_limit`, `size_limit`, `failed`, `discarded`) | RUN-18's recordings that ended (`browser.recording`) |
| `runner_busy`, `runner_idle_stop_total`, `runner_auto_resume_total`, `runner_schedule_missed_total`, `runner_wake_seconds`, `runner_heartbeat_failures_total` | gauge, counters, histogram | `result` | RUN-08 (`src/runner-metrics.ts`) |
| `runner_tasks_start_off` | gauge | | 1 while OPS-16's `cloud.tasks.start` is off for the workspace (`runner.features`); OPS-04's missed-schedule alert waits while it is |
| `runner_egress_decisions_total`, `runner_egress_bytes_total`, `runner_egress_open_tunnels` | counter, counter, gauge | `allowed`, `reason`, `direction` | RUN-09, exported by the egress gateway |
| `runner_sandbox_launch_total` | counter | `purpose` (`hook`, `setup`, `mcp`, `terminal`, `lsp`, `script`, `other`), `result` (`sandboxed`, `unavailable`, `error`) | RUN-16's launcher (`sandbox.launch_refused` when not sandboxed) |
| `runner_key_proxy_requests_total` | counter | `result` (`forwarded`, `forwarded_anonymous`, `unknown_route`, `host_not_allowed`, `path_not_allowed`, `bad_token`, `stolen_token`, `wrong_process`, `no_key`, `credential_refused`, `upstream_error`, `bad_request`) | RUN-20: each request through the key proxy (`key_proxy.refused` when refused) |
| `runner_key_proxy_added_seconds` | histogram | | RUN-20: the time the key proxy adds before a request leaves for the provider |
| `runner_git_calls_total` | counter | `result` (`sandboxed`, `direct`, `refused`, `bad_request`), `network` (`limited`, `blocked`, `none`) | RUN-21: each call of the runner's own Git through the shim (`git.sandbox_refused` when refused) |
| `runner_file_tool_refused_total` | counter | `path_class` (`proc`, `sys`, `run`, `config`, `volume`, `home`) | RUN-16 (`sandbox.file_tool_refused`) |
| `runner_terminals`, `runner_terminal_output_dropped_bytes_total` | gauge, counter | `kind` (`shell`, `task`) | RUN-07, read from the terminal manager at each export |
| `runner_dev_servers_started_total`, `runner_pty_host_restarts_total` | counters | `result` (`started`, `reused`, `refused`, `error`) | RUN-07 (`dev_server.start`, `pty_host.started`) |
| `runner_port_router_connects_total`, `runner_port_router_connect_seconds` | counter, histogram | `result` (`ok`, `no_listener`, `timeout`, `limit`, `origin`) | RUN-17 (`port_router.connect`, logged at debug level for each attempt of the browser's port router and each refusal for another origin, which is not timed) |
| `runner_preview_calls_total` | counter | `kind` (`http`, `socket`), `result` (`app`, `cut`, `refused`, `off`, `no_listener`, `thread_ended`, `busy`, `no_answer`, `error`) | SHW-1 (`preview.call`, logged at debug level for each request of a visitor) |
| `runner_provider_setup_total` | counter | `provider` (the provider row's id), `result` | RUN-11 (`provider.setup`) |
| `runner_signin_total` | counter | `kind` (`claude`, `chatgpt`, `copilot`), `result` | RUN-11 (`provider.signin`) |
| `runner_provider_endpoint_refused_total` | counter | `reason` (`invalid`, `not_https`, `local_address`, `private_address`, `direct_host`, `not_allowed`) | RUN-11 (`provider.endpoint_refused`) |
| `runner_connection_tests_running` | gauge | | RUN-11's connection tests running (at most 2) |
| `runner_artifact_jobs_total`, `runner_artifact_job_seconds` | counter, histogram | `kind` (`render_check`, `export`, `thumbnail`), `result` (`ok`, `error`, `busy`, `refused`, `empty`, `dropped`, `skipped`) | RUN-15 (`artifact.job`) |
| `runner_artifact_blocked_loads_total`, `runner_artifact_queue_length` | counter, gauge | `kind` | RUN-15: loads the sealed pages refused; checks and exports in the sealed queue (running included) and posters waiting or running, read at each export |
| `runner_language_servers`, `runner_lsp_restarts_total` | gauge, counter | `language` (`typescript`, `python`, `other`) | RUN-13: servers starting or running, read at each export; starts after a failure (`lsp.server_state` with `restart`) |
| `runner_debug_sessions_total` | counter | `type` (`node`, `python`), `result` (`started`, `failed`, `refused`, `ended`, `stopped_unattended`) | RUN-13 (`debug.session`) |
| `runner_debug_sessions` | gauge | | RUN-13: debug sessions that have not ended, read at each export |
| `runner_source_oauth_total` | counter | `step` (`start`, `complete`), `result` | WEB-16 (`source.signin`) |
| `runner_org_ai_settings_apply_total`, `runner_org_ai_settings_version` | counter, gauge | `result` (`ok`, `failed`) | WEB-17 (`org_ai_settings.apply`; the gauge is the version applied, or restored at a start) |
| `runner_code_index_build_seconds`, `runner_code_index_refresh_seconds`, `runner_code_index_errors_total` | histograms, counter | `mode` (`incremental`, `full`), `code` | SAG-07 (`code_index.refresh`: builds and rebuilds, moves to a new commit, failed jobs) |
| `runner_code_index_files` | gauge | | SAG-07: files in the code indexes, read at each export |
| `runner_code_graph_build_seconds`, `runner_code_graph_errors_total` | histogram, counter | `mode` (`full`, `update`), `code` | Code graph (`code_graph.build`: graphs built or updated, failed builds) |
| `runner_code_graph_files` | gauge | | Code graph: files in the graphs, read at each export |

No label holds a session, thread, user, workspace or repository id: each metric names its label keys, a value outside a
key's allowed set (or shaped like an id, a path or an address) becomes `other`, and a metric keeps at most 128 label
sets. Those ids go into traces and logs only.

### Traces

One span per RPC request (`rpc <namespace>`, kind server) with `rpc.channel`, `rpc.code`, `nexgile.principal_kind`
(`person`, `platform` or `none`) and `nexgile.principal_id_hash` (SHA-256 of `sub`, first 16 hex characters), the child of
the `traceparent` the gateway (PLT-08) sent on the connection's upgrade request (W3C version `00`; anything else starts a
new trace). Log lines written while a request runs carry its `trace_id` and `span_id`. Each turn gets a `nexgile.turn`
span (backend, outcome, token counts), and clones, fetches, token refreshes and key fetches a span from their log event.
No argument, result, prompt or file content is an attribute. At most 10,000 spans a minute.

### Crashes

`uncaughtException`: one `fatal` line (`runner.crash`, with the stack) and exit 70; the provider starts the runner again
and RUN-08 resumes its threads. `unhandledRejection`: one `error` line, counted in
`runner_unhandled_rejections_total`, and the runner keeps serving. The engine's `captureError` is an `error` line.
Until OPS-04 names a crash service, the `fatal` line is the crash report.

### Usage events

PLT-11 meters AI tokens from PLT-15's `usage.ai_tokens` events (`src/telemetry/usage.ts`). Each finished turn sends one
through the events outbox, with that turn's `inputTokens`, `cacheReadTokens` and `cacheCreationTokens` as the agent
billed them (summed over the turn's requests), its `outputTokens` and `costUsd` (what the session's `tokenUsage` grew
by), `model` (the session's), `connectionKind` `byok` and, when a person's `sessions:sendMessage` started the turn,
`userId` (their `sub`). The session's `tokenUsage.inputTokens` is the last request's context, not a running total, so
the events' input is the turns' billed input; their output and cost add up to the session's exactly. A
`session.turn_finished` (model, top-level tool calls, duration) follows each turn. Neither holds any content.

A request that is no turn (a chat's title, `call_llm`, a prompt hook, a summary) sends a `usage.ai_tokens` of its own, with
the model it went to: both engines report it (`packages/shared/src/agent/side-usage.ts`). It is not in the session's
`tokenUsage`.

Exactly once across crashes: `config/cloud-usage-marks.json` keeps each session's running sums of what was sent; an
event's id is a UUID v5 of `<file epoch>:<sessionId>:<input>:<output>:<cacheRead>:<cacheCreation>` (the sums after the
turn). The meter notes the finished turn as `open` (temporary file, fsync, rename), the engine saves the session with it,
then the meter writes the new sums and the event as `pending`, queues it, and clears `pending`. At start a `pending`
event is queued again with its id, and an `open` turn is counted when the saved session has it in its totals. PLT-15
ignores a repeated id, so a crash at any point after a turn's end neither loses nor doubles it (`telemetry-run.test.ts`
kills the runner at the five points with `NEXGILE_RUNNER_TEST_USAGE_KILL_AT`). A turn that a crash cuts off before its end
is not billed: what its requests had used until then is in no total after the restart. The outbox keeps usage events over other events when full,
drops one the platform would refuse for its size, and drops one that waited 24 hours (`expired`); every such loss counts
in `runner_usage_events_dropped_total{reason}` and is an `error` line.

### The customer's own OpenTelemetry export

The engine's export (`docs/opentelemetry.md`) keeps working in the cloud with the values the owner saves through
`telemetry:setOtelSettings` (`getOtelSettings` and `getOtelStatus` for viewers, `setOtelSettings` and `sendOtelTest` for
owners). Its endpoint must be on the workspace's egress allow-list (RUN-09): it goes through the egress gateway, which
refuses any other host, and Send test event shows that refusal. The operator exporter never reads those settings, and the
customer's exporter never receives operator telemetry.

### A local collector

```bash
docker run --rm -p 4318:4318 -v "$PWD/infra/runner/otel-collector.dev.yaml:/etc/otelcol/config.yaml" otel/opentelemetry-collector:0.165.0
NEXGILE_RUNNER_OTLP_ENDPOINT=http://localhost:4318 NEXGILE_RUNNER_DEV_TOKEN_FILE=/tmp/runner-dev-token NEXGILE_CONFIG_DIR=/tmp/runner-cfg \
  HOME=/tmp/runner-home NEXGILE_WORKSPACE_ROOT=/tmp/runner-ws bun run --cwd apps/cloud-runner dev
```

The collector prints the runner's spans and metrics (debug exporter, `verbosity: detailed`); the runner prints only JSON
lines. `infra/runner/otel-collector.dev.yaml` is a collector configuration (not a Compose file).

## Tests

```bash
bun test apps/cloud-runner packages/server-core/src/transport
```

`channel-guard.test.ts`, `overrides.test.ts`, `platform.test.ts` and `channel-coverage.test.ts` check the guard, the
overrides, the trash and hooks, and that the runner's handlers and the cloud table agree. `runner-channels.test.ts` runs
the real runner in `platform` mode with a token per role (refusals, uploads, the confinement, the trash, capabilities),
and `namespace-smoke.test.ts` makes one read and one write in every area the table offers (`namespace-smoke-calls.ts`;
an issue that makes a `planned` area available adds its calls there).

RUN-04: `volume.test.ts` (identity and lease cases on a temporary folder), `data-key.test.ts`, `secret-protector.test.ts`
(round trip, unknown key id, another workspace, tampered tag, no repeated IV over 10,000 encryptions, 1 MB store timing),
`workspace-secrets.test.ts`, `scan-volume.test.ts`, and `credentials-boot.test.ts`, which runs the real runner in
`platform` mode with `NEXGILE_RUNNER_TEST_TIME_SCALE=0.05` against the fake platform: save and restart, a chat on the
fake OpenAI-compatible model (`apps/electron/e2e/support/fake-llm-server.ts`) whose Bash commands see the workspace
secrets, the wrong key, a rotation at start and while running, a copied file, a cut file and a flipped tag, another
workspace's volume, a held lease, two runners at once, `kill -9`, the key endpoint down, a full 16 MiB tmpfs (as root)
and dev mode (about 90 s). The shared credential store's locked and atomic-save tests are in
`packages/shared/src/credentials/__tests__/os-protected-{locked,atomic}.test.ts`.

MCH-3: `src/environment/__tests__/` (`secret-search.test.ts`: twenty ways to leave a secret on a disk; `build.test.ts`: whole
builds with real clones and commands; `disk.test.ts`: what is taken over and what is deleted), and
`test/environment-build.integration.test.ts`, which runs a build and a workspace from its volume with the real runner in
`platform` mode, in the forced sandbox where bubblewrap starts one.

RUN-03: `src/github/__tests__/` (`host.test.ts`: the URL rules per environment; `token-broker.test.ts`: cache, refresh at
5 minutes, single flight, backoff, a valid token kept on failure, a repository connected later; `credential-socket.test.ts`:
allowed, not connected, wrong host or protocol, oversized and bad lines, no token in logs; `checkouts.test.ts`: the entry
checks, clone, fetch, timeout, partial clones, `disconnected`, one sync at a time; `bootstrap-workspace.test.ts`), the
working folder cases in `overrides.test.ts`, and `test/github-fake.integration.test.ts` (about 20 s), which runs the real
runner in `platform` mode as uid 65534 against the fake platform and OPS-01's fake GitHub with its HTTPS listener: the
clone at start, an agent's Bash command in the project that branches, commits, pushes and runs `gh pr create` (its
environment holds no token), the refusal of a repository that is not connected (Git and `git:createWorktree`), working
folders outside the checkouts, `ext::` and `file://` refused (a submodule too), `ThreadGitHub` reading and merging the pull
request through the wrapper (a stale head refused), the viewer and two syncs at once, a repository connected later, a
second start with a killed clone's leftover, the platform down and back, and `NEXGILE_DEV_GH_HOST` refused in production.

RUN-05: `src/trust/__tests__/` (`summary.test.ts`: the fixture lists exactly its files and runs nothing, JavaScript front
matter, outside links, the 2,000-skill and 256 KiB limits, changes since trust; `service.test.ts`: refused paths, stale
HEAD, the record, one event for retried and concurrent calls, rollback when the event cannot be queued, untrust,
reconcile, changes reported once across a restart; `trust-channels.test.ts`: roles and platform services behind the guard,
`trust:add` and `trust:remove`; `worktree-trust.test.ts`), `packages/shared/src/utils/__tests__/front-matter-safety.test.ts`,
and `src/__tests__/trust-threads.test.ts` (about 60 s), which runs the real runner in `platform` mode as uid 65534 against
the fake platform and OPS-01's fake GitHub: a thread Queued in the untrusted checkout, the summary, roles and refused paths,
the owner's trust starting the thread with `repository.trusted` at the platform, a pushed hook change flagged after a
sync, an editor's untrust pausing the working thread within 5 s (its worktree untrusted too), a Bash command in Execute
mode that asks only while untrusted, and the reconcile after `cloud-trust.json` was deleted.
`scripts/github-push-soak.ts` is the 2-hour push run (`--minutes 120 --every 10 --token-ttl 360 --first-push-after 2`):
one JSON line per push and a summary, exit 1 when a push failed, used a stale token or a token reached the log.
`infra/runner/github-smoke.sh` runs the image against a real test App (`GITHUB_TEST_APP_ID`,
`GITHUB_TEST_APP_PRIVATE_KEY_FILE`, `GITHUB_TEST_INSTALLATION_ID`, `GITHUB_TEST_REPO`, `GITHUB_TEST_UNCONNECTED_REPO`) and
prints `skipped: <the first one missing> is not set` without them. Against OPS-01's fake GitHub on the same host (its
header lists the values) the runner reaches the fake at `host.docker.internal` through the dev relay, as a
provider-mode runner of the local stack does: since RUN-21 the runner's own Git runs in the sandbox, whose network
cannot reach the container's `127.0.0.1`.

RUN-06: `browser.test.ts` (no Chromium: the runner-side refusals, the allow-list of the direct mode, the four
network modes, the browser proxy's credential and the gateway's refusals kept and expired against a fake
gateway), `config.test.ts` and `secrets.test.ts` (the browse variables), and `browser-host.integration.test.ts`
(real Chromium through the browser proxy and a fake gateway, started through `bin/chromium` and `limit-run` where
Linux has `prlimit`; the process controls are checked as a non-root user: nice 10, no `--no-sandbox`). The
browser host's own suites are in `packages/browser-host`. `infra/runner/browser-smoke.sh` runs the image's
browser end to end, and break-out check 25 has the browser open the metadata address.

RUN-12: `src/telemetry/__tests__/` (`logger.test.ts`: the line schema, console and raw-write capture, debug gating, the
16 KiB cut and 1,000 lines a second; `redact.test.ts`: one test per rule, registered values and key names;
`metrics.test.ts`: the catalogue, bounded labels, the cgroup readers and one assertion per metric an earlier issue
named; `operator-otel.test.ts`; `crash.test.ts`, with child processes that really crash; `usage.test.ts`: ids, the
marks file and its crash points, PLT-15's schemas; `credential-values.test.ts`; `telemetry-overhead.test.ts`), the outbox's
size limits in `events-outbox.test.ts`, `packages/server-core/src/transport/__tests__/instrument-request.test.ts`
(`instrumentRequest`, `traceparent`), `packages/shared/src/telemetry/otlp/__tests__/otlp.test.ts` (gauges and
histograms, both encodings), and `src/__tests__/telemetry-run.test.ts` (about 2 minutes; `RUN12_LONG=1` for the 10-minute
closed-collector run), which runs the real runner in `platform` mode against the fake platform, the fake model and two
OTLP receivers: usage events and their sums, SIGKILL at the three usage points, metrics at the interval with clean labels,
the RPC span under the upgrade's `traceparent`, the customer's export kept apart, the redaction and flood hooks, crash
and rejection, and every output line JSON with no token, key or prompt text.

WEB-17: `src/providers/__tests__/org-ai-settings.test.ts` (each preset as the setup screen saves it, the apply's keys,
removal, default and policy file, the retries from 1 s to 60 s, the warning, a failed apply, the restart and the
heartbeat), the WEB-17 cases of `provider-channels.test.ts` (the refusals), `fake-platform.test.ts` (the default
answer), the shared storage cases in `packages/shared/src/config/__tests__/llm-profiles-storage.test.ts`, and
`test/org-ai-settings.integration.test.ts` (about 25 s), which runs the real runner in `platform` mode as uid 65534
against the fake platform and the fake model: applied before `/ready` (the default connection, the masked key, the
policy file and `managedSettings:get`, the key in no file in any form), a chat on the shared key and a model outside the
list refused, the refusals over RPC, a new key and policy at the next heartbeat (`managedSettings:changed`, the old key
gone from the decrypted store), the platform down and back, removal, a restart with the platform down, and a new runner
that never reached the platform.

`runner-boot.test.ts` spawns the real runner in both modes (about a minute: it waits out the JWKS cooldown and retry).
`platform` mode cannot run as root, so when the tests run as root it runs the runner as uid 65534 with `setpriv`, and
skips those tests without it.
