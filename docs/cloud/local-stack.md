# Local development stack for the cloud products

One command runs the cloud and specs products on your own machine: `bun run cloud:dev`. It starts
PostgreSQL, a mail catcher and S3-compatible object storage in Docker, then the services you edit
(platform-api, the web app, a workspace runner and the fakes) on the host in watch mode, with
known test data and no real customer accounts or paid model calls. Issue OPS-01 built it; each
later issue plugs its own service and seed data into it.

The desktop app does not use any of this. `bun run electron:dev` runs at the same time without a
port clash (its Vite server uses 5173).

Only development data belongs here: the seeded people use the reserved `.test` domain, and no
real customer data is ever loaded into the local stack.

## Prerequisites

| Tool | Minimum | Install |
|---|---|---|
| Bun | 1.3.10 (the version CI pins) | `curl -fsSL https://bun.sh/install \| bash -s "bun-v1.3.10"` |
| Git | 2.39 | Ubuntu: `sudo apt-get install -y git`; macOS: `xcode-select --install` or `brew install git` |
| Docker Engine | 24.0 (proposed minimum) | Ubuntu: Docker Engine from Docker's apt repository (https://docs.docker.com/engine/install/ubuntu/), then `sudo usermod -aG docker $USER` and log in again; macOS: Docker Desktop; Windows: Docker Desktop with WSL 2 integration on for the Ubuntu distribution (https://docs.docker.com/desktop/features/wsl/), or Docker Engine installed inside WSL |
| Docker Compose | v2.22 (proposed minimum) | the `docker-compose-plugin` package (Ubuntu) or Docker Desktop |
| Disk | 10 GB free on the repository's volume | |
| Memory for Docker | 4 GB (a 16 GB machine is recommended) | Docker Desktop: Settings > Resources |

`bun run cloud:doctor` checks all of them, and that every port of the stack is free on
127.0.0.1, and exits 1 naming the problem. `cloud:dev` runs the same checks first.

Supported: Ubuntu 24.04, macOS 14 or later (Apple silicon and Intel), and Windows 11 inside
WSL 2 (Ubuntu 24.04). On Windows, clone the repository inside the Linux file system (for example
`~/src`): the doctor refuses a checkout under `/mnt/c` (or any `/mnt/<drive>`), where file
watching and Git are slow. Native Windows (PowerShell) is not supported.

Node 22 and uv are not needed for the stack (only for the desktop end-to-end tests and
`test:doc-tools`).

## First run

```bash
git clone https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode.git
cd Nexgile_OpenCode
bun install --frozen-lockfile
bun run cloud:dev
```

The first run pulls the images (about 1.8 GB on disk) and writes `infra/.env.local` with generated
development secrets. It ends with a ready table: one row per service with its URL and status.

No account and no secret is needed in the default mode, and there is nobody to ask: every
development secret is generated into `infra/.env.local` on first start.

## Commands

| Command | What it does |
|---|---|
| `bun run cloud:dev` | Doctor; writes `infra/.env.local` when it is missing; `docker compose -f infra/compose.yaml up -d --wait`; PLT-02's migrations (`bun run db:migrate`, once that script exists, otherwise "skipped (added by PLT-02)"); the host services in dependency order, each waiting for its health check; the seeds that have not run on this data folder; then the ready table, and it follows the host services' logs until Ctrl+C (which stops them; the containers keep running). |
| `bun run cloud:dev --detach` | The same, then exits 0 after the ready table with the host services still running in the background (for CI and a second terminal). |
| `bun run cloud:down` | Stops the host services, then the containers with `docker compose down`. Data is kept. |
| `bun run cloud:reset` | Asks "Delete all local cloud data? [y/N]" (`--yes` skips it), runs `docker compose down -v`, deletes `infra/.data/`, then does what `cloud:dev` does. It keeps `infra/.env.local` and never touches `~/.nexgile-opencode`. |
| `bun run cloud:status` | The health table; exits 0 only when every started service is healthy. |
| `bun run cloud:doctor` | The prerequisite check alone. |
| `bun run cloud:dev help` | Every command and flag. |

Flags of `cloud:dev` and `cloud:reset`:

| Flag | Meaning |
|---|---|
| `--detach` | Exit after the ready table. |
| `--only=<ids>` | Start only these host services and the ones they depend on. |
| `--no-web` | Do not start the web app. |
| `--web=dev\|dist` | The Vite dev server (default) or the production build served by WEB-10's `web:serve`. |
| `--github=fake\|app` | The fake GitHub (default) or your own test GitHub App. |
| `--llm=fake\|real` | Configure the host runner with the fake model (default), or add nothing (you enter your own key in the web app). |
| `--profile=<name>` | Turn on a Compose profile of `infra/compose.yaml` that a later issue adds (OPS-04's `otel`). An unknown profile name is an error. |
| `--yes` | `cloud:reset` without the question. |

## Ports

Every port binds 127.0.0.1 only, and each one can be moved with its variable in
`infra/.env.local` (or in the shell for one run).

| Port | Service | Variable |
|---|---|---|
| 4100 | platform-api (public listener) | `NEXGILE_DEV_PLATFORM_PORT` |
| 4101 | platform-api internal listener | `NEXGILE_DEV_PLATFORM_INTERNAL_PORT` |
| 4110 | fake GitHub (HTTP: API and Git) | `NEXGILE_DEV_GITHUB_PORT` |
| 4111 | fake GitLab (RUN-19, `--gitlab=fake`) | `NEXGILE_DEV_GITLAB_PORT` |
| 4112 | fake GitHub HTTPS listener for the `gh` CLI | `NEXGILE_DEV_GITHUB_TLS_PORT` |
| 4120 | fake AI model | `NEXGILE_DEV_LLM_PORT` |
| 4130 | fake OAuth MCP server (WEB-16) | `NEXGILE_DEV_OAUTH_MCP_PORT` |
| 5180 | web app | `NEXGILE_DEV_WEB_PORT` |
| 5181 | frames origin (WEB-13) | `NEXGILE_DEV_FRAMES_PORT` |
| 5442 | PostgreSQL | `NEXGILE_DEV_PG_PORT` |
| 1025 | Mailpit SMTP | `NEXGILE_DEV_SMTP_PORT` |
| 8025 | Mailpit web UI and API | `NEXGILE_DEV_MAIL_UI_PORT` |
| 9100 | runner RPC (WebSocket) | `NEXGILE_DEV_RUNNER_RPC_PORT` |
| 9101 | runner health | `NEXGILE_DEV_RUNNER_HEALTH_PORT` |
| 9400 | development sign-in (OIDC, PLT-03) | `NEXGILE_DEV_OIDC_PORT` |
| 9500 | S3 API | `NEXGILE_DEV_S3_PORT` |
| 9501 | S3 console | `NEXGILE_DEV_S3_CONSOLE_PORT` |
| 4318 | OTLP over HTTP (`--profile=otel`, OPS-04) | `NEXGILE_DEV_OTLP_PORT` |
| 3300 | Grafana (`--profile=otel`, OPS-04) | `NEXGILE_DEV_GRAFANA_PORT` |

The doctor checks every port above (4318 and 3300 only with `--profile=otel`), including the ones
reserved for services later issues add (4111, 4130, 5181), so those issues do not change the
doctor.

## Backing services (`infra/compose.yaml`)

Compose project `nexgile-dev`, network `nexgile-dev`. Every image is pinned by digest (a
multi-architecture index for `linux/amd64` and `linux/arm64`, so Apple silicon runs them natively).

| Service | Image | Data | Health check |
|---|---|---|---|
| `postgres` | `postgres:16` (16.16), digest `sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a` | volume `pgdata` | `pg_isready` over TCP |
| `mail` | Mailpit v1.34.0 (`axllent/mailpit`, MIT), digest `sha256:23a2ef85bc50853ab3093645d1d64679afd8887e89da5e48a88940c172591a4e` | none | `GET /readyz` on the UI port |
| `s3` | SeaweedFS 4.55 (`chrislusf/seaweedfs`, Apache-2.0) in its single-process `mini` mode, digest `sha256:7ca46aeae2f223b37e5d91593c17ab37738eec6df6ab69b48a0487f7643342b9` | volume `s3data` | `GET /healthz` on the S3 port |

**PostgreSQL.** User `nexgile`, password `nexgile-dev` (local only), database `nexgile`:
`psql postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile`. PLT-02's test harness uses the
admin URL `TEST_DATABASE_URL` (database `postgres`) to create its own `nexgile_test_*` databases.

**Mailpit** catches every email the stack sends (SMTP on 1025, no authentication needed; any
credentials are accepted). Read them at http://localhost:8025 or through its API
(`GET http://localhost:8025/api/v1/messages`). Its version check is off, so it calls nothing on
the internet.

**S3-compatible object storage: SeaweedFS.** MinIO is no longer usable as the local store (its
repository was archived on 25 April 2026, and Docker Hub and quay.io refused anonymous pulls of
its images on 28 November 2026). SeaweedFS 4.55 was chosen against the criteria of OPS-01 step 2,
checked against the running server on 29 November 2026:

| Criterion | Result |
|---|---|
| Image pullable without signing in, pinned by digest, `linux/amd64` and `linux/arm64` | yes (`chrislusf/seaweedfs:4.55`, index digest above, both platforms) |
| Maintained: a release within the last 6 months | yes (4.55, image built 23 November 2026) |
| `@aws-sdk/client-s3` with path-style addressing and SigV4: `CreateBucket`, `PutBucketVersioning`, `GetBucketVersioning` | yes |
| Presigned `PUT` and `GET` (`@aws-sdk/s3-request-presigner`) | yes, with a client created with `requestChecksumCalculation: 'WHEN_REQUIRED'` (otherwise the SDK signs an empty-body checksum into the URL and the upload fails with `BadDigest`) |
| `PutBucketCors` | yes; the origin is enforced (a preflight from another origin gets 403), but SeaweedFS 4.55 does not refuse a preflight for a method the rule does not list |
| `PutBucketLifecycleConfiguration` | accepted, including `Expiration`, `NoncurrentVersionExpiration` and `AbortIncompleteMultipartUpload`; transition rules are not supported |
| Anonymous requests refused with 403 | yes (`GET` and `PUT`) |

It runs only in the local stack and is never shipped. Access key `nexgile`, secret
`nexgile-dev-s3` (local only, `infra/dev/s3/s3.json`). Its admin console is at
http://localhost:9501 (user `nexgile`, password `nexgile-dev-s3`). Telemetry is turned off
(`-master.telemetry=false`), so nothing leaves the machine.

## Environment

`infra/.env.example` is the one list of every variable the local stack sets; each owner documents
what its variable does. `cloud:dev` writes `infra/.env.local` from it on first start (mode 0600),
filling each value marked `@generated` with 32 random bytes (base64), and passes the file to every
host service and to `docker compose`. Rules:

- Edit `infra/.env.local`, never the example. `cloud:dev` never overwrites a value you changed,
  and `cloud:reset` keeps the file. A variable added to the example later is appended to your
  file on the next start.
- An empty value means the variable is not set.
- `${NAME}` refers to another variable of the file, so moving a port moves every URL that uses
  it. `${NEXGILE_REPO_ROOT}` is the absolute path of the repository.
- A `NEXGILE_DEV_*` variable set in the shell that runs `cloud:dev` wins over its value in
  `infra/.env.local` for that run: `NEXGILE_DEV_RUNNERS=provider bun run cloud:dev` works without
  editing the file. Other variables of the shell do not override the file.
- None of these values is accepted in staging or production: platform-api, the runner and the
  object-storage code refuse local values and loopback endpoints there.
- A later issue that adds a variable the stack must set adds its row here and to
  `infra/.env.example` in the same change (`scripts/cloud-dev/__tests__/env.test.ts` checks that
  every key of the example is in this table and that no generated value is committed).

| Variable | Value in the local stack | Owner |
|---|---|---|
| `NEXGILE_ENV` | `development` | PLT-01 |
| `PLATFORM_PORT`, `PLATFORM_INTERNAL_PORT` | `4100`, `4101` (PLT-01's own defaults are 8080 and 8081) | PLT-01 |
| `PLATFORM_PUBLIC_URL` | `http://localhost:5180` (the web app, which proxies `/api` to platform-api; PLT-03 sets its cookies on this origin) | PLT-01 |
| `PLATFORM_HOST`, `PLATFORM_INTERNAL_HOST` | unset (PLT-01's default `127.0.0.1`); in provider mode on Linux, the address `host-gateway` resolves to, because a runner container cannot reach `127.0.0.1` on the host | PLT-01 |
| `PLATFORM_METRICS_TOKEN`, `PLATFORM_OPERATOR_TOKEN` | generated (OPS-04's `otel` profile and OPS-10's launch check use them) | PLT-01 |
| `DATABASE_URL` | `postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile` | PLT-02 |
| `TEST_DATABASE_URL` | `postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres` (the admin URL of PLT-02's test harness) | PLT-02 |
| `DATABASE_SYSTEM_URL` | unset (required outside `development` only; the local superuser URL serves migrations and `Db.system()`) | PLT-02 |
| `PLATFORM_OIDC_ISSUER`, `PLATFORM_OIDC_CLIENT_ID`, `PLATFORM_OIDC_CLIENT_SECRET` | `http://127.0.0.1:9400`, `nexgile-web-dev`, `dev-only` | PLT-03 |
| `PLATFORM_MASTER_KEY` | generated | PLT-09 |
| `PLATFORM_EMAIL_PROVIDER`, `PLATFORM_SMTP_URL` | `smtp`, `smtp://127.0.0.1:1025` (Mailpit) | PLT-12 |
| `PLATFORM_UNSUBSCRIBE_KEY` | generated | PLT-12 |
| `GITHUB_API_URL`, `GITHUB_WEB_URL` | `http://127.0.0.1:4110` (the fake GitHub) | PLT-05, RUN-03 |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID` | the fake App: `100001`, `nexgile-dev`, `Iv1.nexgiledev0001`; with `--github=app`, your own App | PLT-05 |
| `GITHUB_APP_PRIVATE_KEY_FILE` | `infra/.data/fake-github/app-key.pem` (absolute path) | PLT-05 |
| `GITHUB_APP_WEBHOOK_SECRET` | `${NEXGILE_DEV_GITHUB_WEBHOOK_SECRET}`, so the fake's signatures verify | PLT-05 |
| `GITHUB_APP_CLIENT_SECRET` | generated | PLT-05 |
| `NEXGILE_DEV_GITHUB_SETUP_URL` | `http://localhost:5180/api/v1/git/github/callback` | PLT-05, WEB-04 |
| `NEXGILE_DEV_GH_HOST`, `NEXGILE_DEV_GH_CA_FILE` | `localhost:4112` and `infra/.data/fake-github/tls/cert.pem` (absolute path); `host.docker.internal:4112` and the mounted copy in provider mode | RUN-03 |
| `RUNNER_PROVIDER`, `RUNNER_IMAGE`, `RUNNER_DOCKER_PLATFORM_URL`, `RUNNER_DOCKER_NETWORK` | unset in the default host mode; with `NEXGILE_DEV_RUNNERS=provider`: `docker`, `nexgile/cloud-runner:dev`, `http://host.docker.internal:4101` and `nexgile-runners` | PLT-07 |
| `SPECS_AGENT_MCP_URL` | unset; `http://host.docker.internal:4100/mcp` in provider mode | SAG-09 |
| `OBJECT_STORAGE_DRIVER`, `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_PUBLIC_ENDPOINT` | `s3`, `http://127.0.0.1:9500`, `http://127.0.0.1:9500` | PLT-17 |
| `OBJECT_STORAGE_REGION`, `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_EXPORTS_BUCKET`, `OBJECT_STORAGE_FORCE_PATH_STYLE` | `us-east-1`, `nexgile-dev-objects`, `nexgile-dev-exports`, `true` | PLT-17 |
| `OBJECT_STORAGE_ACCESS_KEY_ID`, `OBJECT_STORAGE_SECRET_ACCESS_KEY` | `nexgile`, `nexgile-dev-s3` (the local server's fixed development key) | PLT-17 |
| `NEXGILE_WEB_PORT`, `NEXGILE_WEB_PLATFORM_URL`, `NEXGILE_WEB_DEV_RUNNER_URL` | `5180`, `http://127.0.0.1:4100`, `ws://127.0.0.1:9100` | WEB-01 |
| `NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS` | `127.0.0.1:4120,host.docker.internal:4120` (the fake model, for the web dev server only) | WEB-06 |
| `NEXGILE_DEV_RUNNERS` | `host` (default) or `provider` (cloud workspaces in containers, PLT-07) | OPS-01 |
| `NEXGILE_DEV_CONTAINER_HOST` | unset; in provider mode on Linux, the host address containers reach (default: the gateway of Docker's bridge network) | OPS-01 |
| `NEXGILE_DEV_GITHUB_WEBHOOK_SECRET` | generated | OPS-01 |
| `NEXGILE_DEV_WEBHOOK_PROXY_URL` | unset; a smee.io channel URL for `--github=app` | OPS-01 |
| `NEXGILE_DEV_PLATFORM_PORT`, `NEXGILE_DEV_PLATFORM_INTERNAL_PORT`, `NEXGILE_DEV_GITHUB_PORT`, `NEXGILE_DEV_GITLAB_PORT`, `NEXGILE_DEV_GITHUB_TLS_PORT`, `NEXGILE_DEV_LLM_PORT`, `NEXGILE_DEV_OAUTH_MCP_PORT`, `NEXGILE_DEV_WEB_PORT`, `NEXGILE_DEV_FRAMES_PORT`, `NEXGILE_DEV_PG_PORT`, `NEXGILE_DEV_SMTP_PORT`, `NEXGILE_DEV_MAIL_UI_PORT`, `NEXGILE_DEV_RUNNER_RPC_PORT`, `NEXGILE_DEV_RUNNER_HEALTH_PORT`, `NEXGILE_DEV_OIDC_PORT`, `NEXGILE_DEV_S3_PORT`, `NEXGILE_DEV_S3_CONSOLE_PORT`, `NEXGILE_DEV_OTLP_PORT`, `NEXGILE_DEV_GRAFANA_PORT` | the ports in "Ports" | OPS-01 |

## Host services

The code you edit runs on the host, in watch mode, one process per service. `cloud:dev` starts
them in dependency order and waits for each health check before the services that need it.

| Id | Starts | Port | Health | Until its issue lands |
|---|---|---|---|---|
| `fake-github` | `bun --watch infra/dev/fake-github/server.ts` | 4110, 4112 | `GET /healthz` | skipped (added by OPS-01 M3) |
| `fake-llm` | `bun infra/dev/fake-llm.ts` | 4120 | `GET /v1/models` | always on |
| `dev-oidc` | `bun apps/platform-api/scripts/dev-oidc.ts --users infra/dev/seed/users.json` | 9400 | OIDC discovery | skipped (added by PLT-03) |
| `platform-api` | `bun run dev` in `apps/platform-api`, with `PLATFORM_PORT=4100`, `PLATFORM_INTERNAL_PORT=4101` | 4100, 4101 | `GET /healthz` | always on (PLT-01) |
| `web` | `bun run dev` in `apps/web`, with `NEXGILE_WEB_PORT=5180` | 5180, 5181 | `GET /` | skipped (added by WEB-01) |
| `runner` | `bun run dev` in `apps/cloud-runner`; until then the stand-in `bun run packages/server/src/index.ts` (after `bun run server:build:subprocess`) | 9100 RPC, 9101 health | `GET /health` | stand-in |

A service whose package has no `dev` script (or whose helper file does not exist) shows
"skipped (added by <ID>)" and does not fail the command; adding the script makes it start, with
no change to `scripts/cloud-dev.ts` beyond its registry entry in `scripts/cloud-dev/services.ts`.
A package's `dev` script runs from the package folder, so the root `bunfig.toml` preload is not
loaded there.

- **platform-api's typo guard.** platform-api stops at startup on a `PLATFORM_*` variable it does
  not read (PLT-01). The stack's environment already holds the ones later issues read (PLT-03's
  OIDC client, PLT-12's mail settings, ...), so `cloud:dev` gives platform-api only the
  `PLATFORM_*` variables its `KNOWN_PLATFORM_VARIABLES` (`apps/platform-api/src/config.ts`) lists
  and prints the others it holds back; an issue that adds one to that list gets it with no change
  to the stack.
- **Logs.** Every line goes to the terminal with the service's prefix (`[runner]`, `[llm]`, ...)
  and to `infra/.data/logs/<service id>.log`. A supervisor (`scripts/cloud-dev/run-service.ts`)
  runs each service in its own process group and writes its pid file in `infra/.data/pids/`.
- **A service that fails to start** (it exits, or its health check does not pass in time) stops
  `cloud:dev` with exit 1: it prints the service's id and its last 50 log lines, and stops the
  host services it had started.
- **Stopping.** Ctrl+C stops the host services within a few seconds (the containers keep
  running; `cloud:down` stops them). If `cloud:dev` itself is killed, each supervisor notices
  within a second and stops its service. A second `cloud:dev` while host services run refuses to
  start and points to `cloud:status` and `cloud:down`.
- **Until RUN-01**, the stand-in runner's health endpoint listens on all interfaces (it serves
  only `/health`); RPC listens on 127.0.0.1. RUN-01's runner binds both to 127.0.0.1.

## The host runner (`runner-1`)

The host runner is the development runner for the CLI, WEB-01's `/__dev/runner` page and the
seeds; it is not a cloud workspace. Its data lives in `infra/.data/runner-1/` (`config/`,
`home/`, `workspace/`), never in your `~/.nexgile-opencode`.

On every start `cloud:dev` writes a fresh token of 48 hexadecimal characters to
`infra/.data/runner-1/token` (mode 0600). The stand-in gets it as `NEXGILE_SERVER_TOKEN`, RUN-01's
runner reads the file (`NEXGILE_RUNNER_DEV_TOKEN_FILE`). The token never reaches the terminal or
a log file: the stand-in's `NEXGILE_SERVER_TOKEN=` line is dropped and the value is replaced by
`[redacted]` wherever else it would appear.

Talk to it with the internal CLI (`docs/cli.md`):

```bash
TOKEN="$(cat infra/.data/runner-1/token)"
bun run apps/cli/src/index.ts ping --url ws://127.0.0.1:9100 --token "$TOKEN"
bun run apps/cli/src/index.ts session create --name stack-check --url ws://127.0.0.1:9100 --token "$TOKEN"
bun run apps/cli/src/index.ts send <session id> "hello" --url ws://127.0.0.1:9100 --token "$TOKEN"
```

`send` prints the fake model's reply, "Hello from the fake model of the local stack. No real
model was called.", and exits 0.

## Fake AI model

`infra/dev/fake-llm.ts` (port 4120) is an OpenAI-compatible server with model `fake-model` that
answers every chat with that fixed reply. It shares its implementation with the desktop
end-to-end tests (`apps/electron/e2e/support/fake-llm-server.ts`). It logs one line per request
(method, path, model), so `infra/.data/logs/fake-llm.log` is its request log. Run it alone with
`bun infra/dev/fake-llm.ts [--port 4120] [--reply <text>] [--scripted <file>]`; a script file is
`{ "steps": [{ "toolPattern": "<regular expression>", "arguments": {...} } | { "reply": "<text>" }] }`
(the scripted server of `support/scripted-llm-server.ts`). It refuses to start when
`NEXGILE_ENV` is `staging` or `production` ("development and test only").

With `--llm=fake` (default) the `runner-fake-llm` seed creates the workspace `stack-dev` at
`infra/.data/runner-1/workspace` when the host runner has none, adds an "OpenAI Compatible"
connection with base URL `http://127.0.0.1:4120/v1` and model `fake-model` (the payload the
desktop's Add connection screen builds), and makes it the default. Tasks then run with no API key
and no cost. With `--llm=real` it adds nothing: enter your own key (WEB-06, or the RPC call
`settings:setupLlmConnection`).

## Seeds

`infra/dev/seed/` holds the seeds; `cloud:dev` runs every seed that has not run on this data
folder yet, after the host services are healthy, in dependency order. Each runs once per data
folder and version: `infra/.data/seeded.json` records the name and version of each seed that ran,
so bumping a seed's `version` runs it again on existing data, and `cloud:reset` deletes the marker
with the data. A seed whose code does not exist yet (for example no `organizations` table before
PLT-04) is skipped with its reason and runs on the first start after that code lands; a seed
whose service is not running is skipped; a failed seed stops `cloud:dev` with exit 1 and runs
again next time. The ready table ends with one result per seed.

| Seed | What it creates | Issue |
|---|---|---|
| `runner-fake-llm` | the `stack-dev` workspace and the fake model connection of the host runner | OPS-01 |

**Development people.** `infra/dev/seed/users.json` lists the eight people of the development
sign-in, all on the reserved `.test` domain: `owner@acme.test`, `admin@acme.test`,
`editor@acme.test`, `member@acme.test` and `viewer@acme.test` (organisation "Acme Dev"), and
`owner@globex.test`, `member@globex.test` and `viewer@globex.test` (organisation "Globex Dev").
The `dev-oidc` service (PLT-03) lists them on its picker page (no password), and the seeds that
create memberships (PLT-04, OPS-12) read the same file, so the picker and the database never
disagree.

Reserved names, so everyone seeds the same data: `orgs-and-members` (PLT-04), `github-installation`
(PLT-05), `workspace` (PLT-07), `spec-project` (SPC-01), `spec-work-items` (SPC-10),
`isolation-fixtures` (OPS-12). Add a seed: write `infra/dev/seed/<name>.ts` exporting a `DevSeed`
and add it to `SEEDS` in `infra/dev/seed/index.ts`.

## Data and reset

Everything the stack writes on the host lives under the git-ignored `infra/.data/` (logs
included): `logs/` (one `<service id>.log` per host service and `compose.log`, the
`docker compose logs` of postgres, mail and s3, written when a command stops; CI uploads this
folder), `pids/`, `runner-1/`, `fake-github/`, `git/` and `seeded.json`. The database and the
object store live in the Docker volumes `nexgile-dev_pgdata` and `nexgile-dev_s3data`.

`bun run cloud:reset --yes` stops everything, deletes the volumes and `infra/.data/`, and starts
again from the seeded state. It keeps `infra/.env.local` and never touches `~/.nexgile-opencode`.

## Troubleshooting

- **A port is in use.** The doctor names the port and what the stack runs there. Find the other
  program with `lsof -iTCP:<port> -sTCP:LISTEN` (Linux and macOS), stop it, or move the stack's
  port with its `NEXGILE_DEV_*_PORT` variable in `infra/.env.local`.
- **Docker is not running.** Start Docker Desktop, or `sudo systemctl start docker` on Linux.
  "permission denied ... docker.sock" on Linux: add yourself to the `docker` group
  (`sudo usermod -aG docker $USER`) and log in again.
- **WSL path.** "the repository is under /mnt/c": clone it again inside the Linux file system
  (`cd ~ && mkdir -p src && cd src && git clone ...`).
- **Apple silicon images.** Every image is a multi-architecture index, so Docker pulls the `arm64`
  variant. If an image runs under emulation (very slow), check `docker version` reports
  `linux/arm64` and that Docker Desktop's "Use Rosetta" setting is not forcing `amd64`.
- **Image pulls fail with 429 Too Many Requests.** Docker Hub limits anonymous pulls per address.
  Sign in with `docker login`, or wait and run `bun run cloud:dev` again.
- **"The stack's host services are already running".** Another `cloud:dev` (or a detached one)
  still runs them: `bun run cloud:status` shows them, `bun run cloud:down` stops them.
- **A host service fails to start.** `cloud:dev` printed its last 50 log lines; the full log is
  `infra/.data/logs/<service id>.log`. For the runner, the first start also builds the agent
  subprocess (`bun run server:build:subprocess`); its output is in the same log.
- **A backing service never turns healthy.** `cloud:dev` prints that service's last 50 log lines;
  the full logs are in `infra/.data/logs/compose.log`. `bun run cloud:reset --yes` starts from
  empty volumes.
