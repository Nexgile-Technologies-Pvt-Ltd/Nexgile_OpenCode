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

## Without Docker

`bun run local:dev` runs platform-api, the web app and the development sign-in on the host with Bun
alone: no Docker, no WSL and no database on the machine. It is the way to run the API and the web
app for everyday work, on Windows too, and the one `CLAUDE.md` tells Claude Code to use.

```sh
bun run local:dev --detach   # returns when everything answers (about 15 seconds)
bun run local:dev status
bun run local:dev tokens     # the seeded people and their fixed API tokens
bun run local:dev probe      # which way this machine reaches staging's database
bun run local:dev stop
```

| | `bun run local:dev` | `bun run cloud:dev` (the rest of this page) |
|---|---|---|
| Needs | Bun | Bun, Docker, and WSL 2 on Windows |
| Database | Staging's own, on Fly.io, over TLS (`infra/dev/staging-db.env`). With `--local-db`: a PostgreSQL 16 or later of the machine | PostgreSQL in Docker, with scratch data |
| Mail | Files in `infra/.data/local-mail/` by default. With staging's database, you can opt into SMTP | Mailpit |
| Objects | The folder `infra/.data/local-objects/` | SeaweedFS (S3) |
| Workspaces | No: `RUNNER_PROVIDER=none`, and creating a workspace answers 503. With `--workspaces`: on Fly.io ([Workspaces on Fly.io](#workspaces-on-flyio)) | Yes, in containers of the machine |
| The fake model, the fake GitHub | No | Yes |
| The fake Microsoft, Confluence and Jira ([Fake document systems](#fake-document-systems)), the fake Azure DevOps ([Fake Azure DevOps](#fake-azure-devops)), the fake Bitbucket ([Fake Bitbucket](#fake-bitbucket)) the fake open Git hosts ([Fake open Git hosts](#fake-open-git-hosts)) and the fake chat programs ([Fake chat programs](#fake-chat-programs)) | With `--local-db` only, so that nothing from them gets into staging's database | Yes |
| Ports | The same: 5180 and 5181 (web), 4100 and 4101 (platform-api), 9400 (sign-in), 4140 (document systems), 4141 (Azure DevOps), 4142 (Bitbucket), 4143 (open Git hosts), 4145 (chat programs), 4146 (clouds). Also 4102, only where port 5432 is closed, and 4103 with `--workspaces` | |

With staging's database, what you change locally you change on staging, for everyone. So the local
API runs no background jobs (`PLATFORM_ROLE=api`) and `local:dev` never runs a migration there: it
warns when the checkout has one that staging does not have. Work on a migration with
`bun run local:dev --local-db`, which uses the PostgreSQL that answers at `DATABASE_URL` of
`infra/.env.local` or starts a cluster of its own in `infra/.data/local-pg` (as the
user `postgres` where you are root, as in a Claude Code web session), migrates it and seeds the same people. What the public address of staging's database exposes, and how to end it, is in
[fly.md](fly.md#the-databases-public-address).

To deliver localhost sign-in codes to an inbox while using the shared staging database:

1. Save the approved SMTP connection URL as a single line in a private file outside the repository.
   The [environment template](../../infra/.env.example) includes the Microsoft 365 URL format for
   `notifications@nxgyle.ai`, using `smtp.office365.com` on port 587 with STARTTLS required.
   Microsoft 365 takes a password only until the end of January 2027, or longer where an administrator allows it. For
   [the sign-in without one](notifications.md#a-mailbox-of-microsoft-365), leave the password out of the URL and set
   `NEXGILE_DEV_SMTP_MICROSOFT_TENANT`, `NEXGILE_DEV_SMTP_MICROSOFT_CLIENT_ID` and
   `NEXGILE_DEV_SMTP_MICROSOFT_CLIENT_SECRET_FILE` (the path of a file with the secret).
2. Set `NEXGILE_DEV_SMTP_URL_FILE` in `infra/.env.local` or your shell to the absolute path of that file.
3. Restart `bun run local:dev` and request a fresh sign-in code from localhost.

Where port 5432 is closed, as in a Claude Code web session, whose container sends HTTPS out through a
proxy and nothing else, `local:dev` reaches the same database through its relay on port 443
(`DATABASE_RELAY_URL`; [fly.md](fly.md#the-relay-on-port-443)). It starts a tunnel on
`127.0.0.1:4102` (`scripts/local-dev-tunnel.ts`, log in `local-db-tunnel.log`), which checks the
server's certificate as before, and gives platform-api that address. With a proxy in the
environment it also keeps `127.0.0.1` out of the proxy's reach (`NO_PROXY`) for itself and for what
it starts, because Bun otherwise sends even those requests to the proxy. `bun run local:dev probe`
shows which route to the database works on the machine and why each other one did not;
`NEXGILE_DEV_DB_ROUTE` (`relay`, `relay-poll`, `connect`, `direct` or `auto`) forces one.

The eight seeded people ([Seeds](#seeds)) each have a personal API token that never changes
(`apps/platform-api/scripts/dev-tokens.ts`): `CLAUDE.md` lists them, and they work on staging's
public API too. Logs are in `infra/.data/logs/local-*.log`. The two commands share their ports, so
stop one before starting the other.

platform-api and the web app run in watch mode, for `packages/*` too. Bun watches only files below
the folder it starts in, so `local:dev` starts platform-api in the repository's root with an entry
of its own (`apps/platform-api/scripts/local-watch.ts`, which moves into `apps/platform-api` before
the service loads) and with `infra/dev/local-api.bunfig.toml` as Bun's settings, because the root's
`bunfig.toml` preloads the AI fetch interceptor, which the service refuses to start with. It reads
the `.env` and `.env.local` of `apps/platform-api` as before, and never the root's.

### Personal Cowork with the shared Fly.io service

Use `bun run local:dev --shared-fly --detach` to test Cowork on localhost with the shared database.
If another local stack is already running, stop it with `bun run local:dev stop` first.
This option is incompatible with `--workspaces` and `--local-db`.

1. Open [localhost](http://localhost:5180) and sign in with your own account.
2. Select **Cowork**, then **New**. The app reserves one private workspace per member in the
   current organisation. You can write a draft before starting a runner. No repository is required.
3. Send a short prompt. The first start provisions storage and a runner through staging's worker.
   This uses paid Fly.io resources. Allow up to five minutes for a cold start.
4. If prompted, choose an AI provider and add your key in its credential field. Send the saved
   draft if it has not been sent. Check the reply and reload to verify session history.
5. To stop compute, open the workspace menu, choose **All workspaces**, then stop your personal
   workspace. Stopping the local development server leaves the remote workspace under staging's
   idle policy. Stopped workspaces retain their volume and storage charges.

The local API stays in API-only mode with `RUNNER_PROVIDER=none`. It checks permissions, quota and
capacity and queues the normal reconciliation job. Staging alone provisions and manages the machines.
The loopback server proxies the running owner's Cowork WebSocket to the fixed TLS staging gateway.
Both APIs authenticate the same session. Never put staging Fly.io credentials on this machine.

### Workspaces on Fly.io

`bun run local:dev --workspaces` runs workspaces too. Each one is what it is on staging: a Fly Machine with the
runner, a second one with its egress gateway, and a volume. They live in two Fly.io apps that only developers'
machines use (`nexgile-dev-runners` and `nexgile-dev-egress`), on a private network apart from staging's. The machine
needs PostgreSQL 16 or later, because the option implies `--local-db`, and nothing else: no WireGuard, no Fly.io
account and no `flyctl`.

```sh
bun run local:dev --workspaces --detach
bun run local:dev status     # also: whether the relay holds this machine's connection
bun run local:dev stop       # also stops this machine's Machines on Fly.io
```

A first start of a workspace took 85 seconds on 26 December 2026 (Fly.io pulls the runner image); the workspace
then opens in the browser at http://localhost:5180 as it does on staging.

- **Why a database of the machine, never staging's.** The service that makes runners also removes the runners its
  database does not know (`reconciler.ts`, every 10 minutes), and a runner takes connections from the one platform-api
  that made it. On staging's database a local API and staging's own service would take each other's workspaces apart.
  The eight test people and their tokens exist in the local database too.
- **The relay.** A developer's machine is not in Fly.io's private network, and a runner and platform-api each open
  connections to the other. Both cross the relay `nexgile-dev-relay` (`infra/fly/dev/relay/`), over HTTPS that the
  developer's machine opens, so it also works behind a proxy that passes nothing but HTTPS.
  `scripts/local-dev-workspaces.ts` is the machine's side (log: `local-workspaces.log`): it holds the control
  connection, and it is the proxy on `127.0.0.1:4103` that platform-api reaches its runners through
  (`RUNNER_DIAL_PROXY`). The relay is a pipe: TLS runs through it end to end in both directions, and it passes a
  developer's machine to a runner's two ports and to nothing else.
- **This machine's scope and CA.** `infra/.data/workspaces/` holds a random scope (`d` and ten hex digits), a
  certificate authority made on this machine and the internal listener's certificate. The provider writes the scope
  on the Machines it makes and sees no others (`RUNNER_FLY_SCOPE`), so developers share the two apps and nobody's
  clean-up touches another's workspaces. A runner trusts this machine's CA only; nothing of staging is used.
- **The tokens.** [`infra/dev/fly-workspaces.env`](../../infra/dev/fly-workspaces.env) holds the relay's token and
  a deploy token for each of the two apps. They are real and committed on purpose (the owner's decision of
  26 December 2026). They open the developers' apps and nothing of staging. Never copy them anywhere else.
- **The image** is the runner image staging runs (`RUNNER_IMAGE` of `infra/fly/staging/api/fly.toml`). To try a
  change of the runner itself, build an image and name it there; this mode does not build one.
- **Repositories.** A runner on Fly.io clones over the internet, so a workspace needs a repository it can reach
  there. The made-up Bitbucket and Azure DevOps of `--local-db` are not: their checkout ends "Authentication
  failed", and the workspace opens without files. Connect a real one under Settings, Git with **Connect another Git
  server** or **Connect GitLab** and an access token of your own (the product's ordinary path; not yet tried from
  a local API). The GitHub App is not configured locally.
- **The AI model.** There is no fake model here: enter a provider key of your own in the workspace.

What it costs, and what stops it: about US$0.02 an hour for each running workspace and US$1.50 a month for each
workspace's 10 GB volume while the workspace exists.

- `bun run local:dev stop` stops this machine's Machines. At the next start the workspaces that ran start again by
  themselves (the state reads `crash_restart` for a moment).
- A machine that went away without `stop` (a closed laptop, a lost network): the relay stops its Machines 30 minutes
  after its connection ended.
- At most two workspaces run at once for one machine (`PLATFORM_MAX_RUNNING_RUNNERS`).
- Delete a workspace in the app when it is no longer needed: its Machines and its volume go at once
  (`WORKSPACE_VOLUME_RETENTION_DAYS=0` here). Deleting `infra/.data` instead leaves them on Fly.io, where only the
  owner can remove them ([fly.md](fly.md#developers-workspaces)).

If `status` shows the relay as `connecting`: the machine cannot reach `https://nexgile-dev-relay.fly.dev` (in a
Claude Code web session the environment's allowed domains must include it and `api.machines.dev`), or another
machine started with a copy of this machine's `infra/.data/workspaces/scope`.

### Runtimes for trials

A trial of Studio ([docs/agents/trial-runtime.md](../agents/trial-runtime.md)) runs on this machine as a program of its
own, with a database beside the platform's (`trial_<id>`) and a folder in the temporary folder of the machine. It needs a
database of the machine, so it works with `bun run local:dev --local-db` and `bun run cloud:dev`, and never with
staging's.

```sh
bun run local:dev --local-db --detach
bun run admin flags set studio.enabled --allow-org acme-dev --reason "On my machine" --operator owner@acme.test
bun run admin flags set studio.gaps.hst --allow-org acme-dev --reason "On my machine" --operator owner@acme.test
```

Then open http://localhost:5180/o/acme-dev/studio/runtimes/trial and ask for one. Its Console answers at
`http://<label>.trials.localhost:4100`. Sign in as `operator@nexgile.test` to see the page as an operator of Nexgile does.
`local:dev` starts no fake model: set `STUDIO_TRIALS_MODEL_ADDRESS` and `STUDIO_TRIALS_MODEL_KEY` in `infra/.env.local`, or
run `bun infra/dev/fake-llm.ts`. The fake model reads no question: an agent of a workflow gets the first answer that fits what
it has to say, and somebody who talks with an agent gets one sentence. The made-up systems of a trial are programs of this
machine too. The Console of a trial is the last one that was built (`cd apps/agent-console && bun run build`). A trial ends with the platform's program, and goes on after its next start. **End the
trial** on the page deletes its database and its folder.

### Hosted Runtimes for real work

A hosted Runtime ([docs/agents/hosted-runtime.md](../agents/hosted-runtime.md)) runs on this machine as a program of its
own too, with a database (`hosted_<id>`), a folder in the temporary folder, and a gateway that lets it out only to the
addresses on its list. The same switches as for a trial show the page:
http://localhost:5180/o/acme-dev/studio/runtimes/hosted. The region to choose is "This computer". Its address is
`http://<label>.hosted.localhost:4100`, its files stay in its folder, and there is no own domain and no own key.

- **Sign-in.** It needs a sign-in service that both it and your browser reach at one address. Start one with
  `bun apps/platform-api/scripts/dev-oidc.ts --port 4153 --issuer http://localhost:4153`, then enter
  `http://localhost:4153`, the client `nexgile-web-dev` and the secret `dev-only` on the page. It names no groups, so order the Runtime with a
  person as its administrator, such as `owner@acme.test`.
- **What it reaches on this machine.** Through its gateway only what stands in `STUDIO_HOSTED_HERE_REACHES`: Studio, 4153, and the made-up
  business systems of `bun run agents:dev` as `http://business.test:4151`, after somebody put `business.test:4151` on its list. The name leads to
  this machine in this gateway alone. Write that name in a connection and not `localhost`: a program calls the machine that it runs on itself, past every
  gateway. In a real place that is its own machine, and nothing else is there. Such a connection has `tls: off`, because the address is not encrypted.
  Everywhere else an address of the place itself is refused, whoever allows it.
- **Copies, a restore and another version** need a PostgreSQL that only this Runtime has, so its programs (16 or later) must be on this machine, and you may not be `root`. In `infra/.env.local`, before you order one:

  ```sh
  STUDIO_HOSTED_HERE_DATABASE=
  STUDIO_HOSTED_HERE_POSTGRES=/usr/lib/postgresql/16/bin
  STUDIO_HOSTED_HERE_COPIES_FOLDER=/tmp/nexgile-hosted-copies
  STUDIO_HOSTED_IMAGE=made-up:1.8.3
  ```

  The page then has the copies in this folder, and brings one back beside the Runtime. Change the image to `made-up:1.8.4` and start the stack again, and an update is announced. `made-up:1.8.4-broken` is a version that does not start.
- **Whether it is there** is measured from outside, and here only when you start the two made-up places yourself, each in a terminal of its own:

  ```sh
  export NEXGILE_MEASURE_PLATFORM=http://localhost:4100 NEXGILE_MEASURE_OTHERS=http://127.0.0.1:9400,http://localhost:5180
  NEXGILE_MEASURE_STATE=/tmp/place-one NEXGILE_MEASURE_KEY=made-up-key-of-the-first-place-on-this-computer bun infra/hosted/measure/measure.ts run
  NEXGILE_MEASURE_STATE=/tmp/place-two NEXGILE_MEASURE_KEY=made-up-key-of-the-second-place-on-this-computer bun infra/hosted/measure/measure.ts run
  ```

  Stop the Runtime's program for some minutes, and the page of its state tells the break within two.
- **The people of Nexgile** are made up too: sign in with `operator@nexgile.test` or `support@nexgile.test` and open http://localhost:5180/hosted-runtimes. The first one sees all hosted Runtimes, and the second one those that somebody let
  them look into.
- **End it** with **Cancel the order** or **Move to an own Runtime** on the page: that deletes its database and its folder.

## Prerequisites

| Tool | Minimum | Install |
|---|---|---|
| Bun | 1.4.4 (the version CI pins) | `curl -fsSL https://bun.sh/install \| bash -s "bun-v1.4.4"` |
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
| `bun run cloud:dev` | Doctor; writes `infra/.env.local` when it is missing; `docker compose -f infra/compose.yaml up -d --wait`; PLT-02's migrations (`bun run db:migrate`, once that script exists, otherwise "skipped (added by PLT-02)"); the seeds a host service needs at startup (the buckets, below); the host services in dependency order, each waiting for its health check; the other seeds that have not run on this data folder; then the ready table, and it follows the host services' logs until Ctrl+C (which stops them; the containers keep running). |
| `bun run cloud:dev --detach` | The same, then exits 0 after the ready table with the host services still running in the background (for CI and a second terminal). |
| `bun run cloud:down` | Stops the host services, then the containers with `docker compose down`. Data is kept. |
| `bun run cloud:reset` | Asks "Delete all local cloud data? [y/N]" (`--yes` skips it), runs `docker compose down -v`, deletes `infra/.data/`, then does what `cloud:dev` does. It keeps `infra/.env.local` and never touches `~/.nexgile-opencode`. |
| `bun run cloud:status` | The health table; exits 0 only when every started service is healthy. |
| `bun run cloud:doctor` | The prerequisite check alone. |
| `bun run cloud:dev webhook <event> [--repo owner/name]` | Asks the running fake GitHub to send that webhook to platform-api, signed as GitHub signs it (see "Fake GitHub"). |
| `bun run cloud:dev help` | Every command and flag. |
| `bun run admin flags list` | OPS-16's feature flags and kill switches and what their rules mean now. Change one with `bun run admin flags set <key> --enabled false --operator dev@acme.test --reason test` (or `flags kill <key> …`); every instance applies it at once. The command reads `infra/.env.local` when `DATABASE_URL` is unset. The beta allow-list is off locally (`cloud.beta_allowlist` defaults off), so anyone signs in; `bun run admin flags set cloud.beta_allowlist --percent 100 …` turns it on, and `bun run admin beta …` manages the list and the waitlist. See [feature-flags.md](feature-flags.md). |
| `bun run admin suspend --org acme-dev --reason test --operator dev@acme.test` | OPS-13's suspension: Acme Dev's connections close, its runners stop and its pages show "Acme Dev is suspended"; `bun run admin unsuspend --org acme-dev --reason test --operator dev@acme.test` lifts it. `--workspace <id>` and `--user <email>` suspend one workspace or one person. See [abuse.md](../runbooks/abuse.md). |

Flags of `cloud:dev` and `cloud:reset`:

| Flag | Meaning |
|---|---|
| `--detach` | Exit after the ready table. |
| `--only=<ids>` | Start only these host services and the ones they depend on. |
| `--no-web` | Do not start the web app. |
| `--web=dev\|dist\|tests` | The Vite dev server (default), the production build served by WEB-10's `web:serve`, or with `tests` the development version of the app in a few files, which the [browser tests at GitHub](../../apps/web/e2e/README.md#the-build-for-the-tests) open. With `dist` the web service runs `web:build` first, which takes about 2 minutes on 4 cores and longer beside workspaces that are indexing, so its start may take up to 15 minutes instead of the dev server's 90 s (a failed build stops `cloud:dev` at once). |
| `--github=fake\|app` | The fake GitHub (default) or your own test GitHub App. |
| `--gitlab=fake\|off` | Start the fake GitLab on `https://localhost:4111` (RUN-19; off by default), see "Fake GitLab". |
| `--llm=fake\|real` | Configure the host runner with the fake model (default), or add nothing (you enter your own key in the web app). |
| `--profile=<name>` | Turn on a Compose profile of `infra/compose.yaml`: `otel` (OPS-04) starts the local telemetry, see "Local telemetry". An unknown profile name is an error. |
| `--yes` | `cloud:reset` without the question. |

## Ports

Every port binds 127.0.0.1 only (in provider mode on Docker Engine for Linux, `container-gateway`
also listens on the bridge gateway address for the runner ports; see "Runner containers"), and
each one can be moved with its variable in `infra/.env.local` (or in the shell for one run).

| Port | Service | Variable |
|---|---|---|
| 4100 | platform-api (public listener) | `NEXGILE_DEV_PLATFORM_PORT` |
| 4101 | platform-api internal listener | `NEXGILE_DEV_PLATFORM_INTERNAL_PORT` |
| 4110 | fake GitHub (HTTP: API and Git) | `NEXGILE_DEV_GITHUB_PORT` |
| 4111 | fake GitLab (RUN-19, `--gitlab=fake`) | `NEXGILE_DEV_GITLAB_PORT` |
| 4112 | fake GitHub HTTPS listener for the `gh` CLI | `NEXGILE_DEV_GITHUB_TLS_PORT` |
| 4120 | fake AI model | `NEXGILE_DEV_LLM_PORT` |
| 4130 | fake OAuth MCP server (WEB-16) | `NEXGILE_DEV_OAUTH_MCP_PORT` |
| 4140 | fake Microsoft (SharePoint and Teams), Google, Notion, Slack, Confluence, Jira and Figma (SRC-2, SRC-12, SRC-13, JSY-1, DSI-5) | `NEXGILE_DEV_DOCUMENTS_PORT` |
| 4141 | fake Azure DevOps (RPO-3) | `NEXGILE_DEV_AZURE_DEVOPS_PORT` |
| 4142 | fake Bitbucket (RPO-4) | `NEXGILE_DEV_BITBUCKET_PORT` |
| 4143 | fake open Git hosts (BLD-7) | `NEXGILE_DEV_OPEN_GIT_PORT` |
| 4145 | made-up chat programs (DOR-5) | `NEXGILE_DEV_CHATS_PORT` |
| 4146 | made-up clouds (MCH-13) | `NEXGILE_DEV_CLOUDS_PORT` |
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
| 4150 | agent Runtime (only `bun run agents:dev`) | `NEXGILE_DEV_AGENT_RUNTIME_PORT` |
| 4151 | made-up business systems (only `bun run agents:dev`) | `NEXGILE_DEV_BUSINESS_PORT` |
| 4152 | scripted model of the agent stack (only `bun run agents:dev`) | `NEXGILE_DEV_AGENTS_LLM_PORT` |
| 4153 | development sign-in of the agent stack (only `bun run agents:dev`) | `NEXGILE_DEV_AGENTS_SIGN_IN_PORT` |
| 4154 | made-up outside services of the agent stack (only `bun run agents:dev`) | `NEXGILE_DEV_APPS_PORT` |
| 4155 | sealed boxes of the agent stack (only `bun run agents:dev --boxes`) | `NEXGILE_DEV_AGENTS_BOXES_PORT` |
| 4156 | made-up MCP servers of the agent stack (only `bun run agents:dev`) | `NEXGILE_DEV_AGENTS_MCP_PORT` |
| 4157 | made-up systems of the agent stack, over TLS with a client certificate (only `bun run agents:dev`) | `NEXGILE_DEV_BUSINESS_TLS_PORT` |
| 4158 | made-up web of the agent stack: searches, and sites behind a proxy (only `bun run agents:dev --features=web`) | `NEXGILE_DEV_MADE_UP_WEB_PORT` |
| 4160 | made-up warehouses of the agent stack, with the five ports after it (only `bun run agents:dev --features=connections`) | `NEXGILE_DEV_WAREHOUSES_PORT` |
| 4166 | made-up website of the agent stack (only `bun run agents:dev --features=knowledge`) | `NEXGILE_DEV_WEBSITE_PORT` |
| 4172 | made-up document systems of the agent stack, behind a proxy (only `bun run agents:dev --features=knowledge`) | `NEXGILE_DEV_DOCUMENT_COMPANY_PORT` |
| 4173 | made-up memory services of the agent stack, behind a proxy (only `bun run agents:dev --features=memory`) | `NEXGILE_DEV_MEMORIES_PORT` |
| 4174 | made-up Git server of the agent stack (only `bun run agents:dev --boxes` with `--features=web,workbench,connections`) | `NEXGILE_DEV_GIT_HOST_PORT` |
| 4175 | made-up makers of models of the agent stack, behind a proxy (only `bun run agents:dev --features=models`) | `NEXGILE_DEV_MODEL_MAKERS_PORT` |
| 4176 | made-up services that read pages of the agent stack, behind a proxy (only `bun run agents:dev --features=files`) | `NEXGILE_DEV_PAGE_READERS_PORT` |
| 4180 | made-up indexes of the agent stack, with the five ports after it (only `bun run agents:dev --features=knowledge` with `outside_index` or `knowledge_facts`: the made-up Neo4j also has the machines and halls of a plant, for the facts of a knowledge base) | `NEXGILE_DEV_INDEXES_PORT` |
| 5182 | agent console (only `bun run agents:dev`) | `NEXGILE_DEV_AGENT_CONSOLE_PORT` |
| 5443 | PostgreSQL of the agent stack (only `bun run agents:dev`) | `NEXGILE_DEV_AGENTS_PG_PORT` |
| 5446 | PostgreSQL of the made-up company (only `bun run company:dev`, [guide](../agents/made-up-company.md)) | `NEXGILE_DEV_COMPANY_PG_PORT` |
| 5447 | SQL Server of the made-up company, its ERP (only `bun run company:dev`) | `NEXGILE_DEV_COMPANY_ERP_PORT` |
| 5448 | MySQL of the made-up company, its Support (only `bun run company:dev`) | `NEXGILE_DEV_COMPANY_SUPPORT_PORT` |
| 4190 | made-up Snowflake of the made-up company, its warehouse (only `bun run company:dev`) | `NEXGILE_DEV_COMPANY_WAREHOUSE_PORT` |
| 4191 | made-up Salesforce of the made-up company (only `bun run company:dev`) | `NEXGILE_DEV_COMPANY_SALESFORCE_PORT` |

The doctor checks every port above (4318 and 3300 only with `--profile=otel`), including the ones
reserved for services later issues add (4111, 4130, 5181), so those issues do not change the
doctor. It does not check the ports of the agent stack: `bun run agents:dev` is a command of its own
([docs/agents/local-stack.md](../agents/local-stack.md)), runs beside this stack, and checks them itself.

## Backing services (`infra/compose.yaml`)

Compose project `nexgile-dev`, network `nexgile-dev`. Every image is pinned by digest (a
multi-architecture index for `linux/amd64` and `linux/arm64`, so Apple silicon runs them natively).

| Service | Image | Data | Health check |
|---|---|---|---|
| `postgres` | `pgvector/pgvector:1.0.0-pg16-trixie` (the official `postgres:16-trixie`, 16.16, with [pgvector](database.md#search-by-meaning)), digest `sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30` | volume `pgdata`; its WAL archive and base backups in volume `pgbackup` (OPS-06, [backups.md](backups.md#point-in-time-recovery-on-the-local-stack)) | `pg_isready` over TCP |
| `mail` | Mailpit v1.34.0 (`axllent/mailpit`, MIT), digest `sha256:23a2ef85bc50853ab3093645d1d64679afd8887e89da5e48a88940c172591a4e` | none | `GET /readyz` on the UI port |
| `s3` | SeaweedFS 4.55 (`chrislusf/seaweedfs`, Apache-2.0) in its single-process `mini` mode, digest `sha256:7ca46aeae2f223b37e5d91593c17ab37738eec6df6ab69b48a0487f7643342b9` | volume `s3data` | `GET /healthz` on the S3 port |

**PostgreSQL.** User `nexgile`, password `nexgile-dev` (local only), database `nexgile`:
`psql postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile`. PLT-02's test harness uses the
admin URL `TEST_DATABASE_URL` (database `postgres`) to create its own `nexgile_test_*` databases.
The server takes 300 connections: the browser tests of Studio start Agent Runtimes on it, each with pools of its own.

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
  it. `${NEXGILE_REPO_ROOT}` is the absolute path of the
  repository. `cloud:dev` keeps it in `infra/.env.local`, so that a script started with that file
  alone (`bun --env-file=../../infra/.env.local scripts/plans.ts list` in `apps/platform-api`)
  finds the files it names.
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
| `PLATFORM_HOST`, `PLATFORM_INTERNAL_HOST` | unset (PLT-01's default `127.0.0.1`), in every mode: in provider mode on Docker Engine for Linux, `container-gateway` relays 4100 and 4101 from the address `host-gateway` resolves to, so platform-api keeps one listener each and the web app and the health checks keep using `127.0.0.1` (see "Runner containers") | PLT-01 |
| `PLATFORM_METRICS_TOKEN`, `PLATFORM_OPERATOR_TOKEN` | generated (OPS-04's `otel` profile and OPS-10's launch check use them) | PLT-01 |
| `PLATFORM_PREVIEWS_ADDRESS` | `http://previews.localhost:4100`: the address below which each app that somebody shares gets its own ([previews.md](previews.md#on-a-developers-machine)), with the flag `cloud.previews`. Not used with staging's database | SHW-1 |
| `BUN_CONFIG_MAX_HTTP_REQUESTS` | `16384`, as in platform-api's image: how many requests Bun sends at once | SHW-1 |
| `PLATFORM_RATE_LIMIT_FACTOR` | `100`: every rate limit of platform-api times 100, because the web end-to-end suite signs in and creates organisations far more often than a person does (organisations are limited to 10 an hour per person, sign-in to 20 a minute per address). Set `1` in `infra/.env.local` to try the real limits. Refused in staging and production | WEB-11 |
| `DATABASE_URL` | `postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile` | PLT-02 |
| `TEST_DATABASE_URL` | `postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres` (the admin URL of PLT-02's test harness) | PLT-02 |
| `DATABASE_SYSTEM_URL` | unset (required outside `development` only; the local superuser URL serves migrations and `Db.system()`) | PLT-02 |
| `PLATFORM_OIDC_ISSUER`, `PLATFORM_OIDC_CLIENT_ID`, `PLATFORM_OIDC_CLIENT_SECRET` | `http://127.0.0.1:9400`, `nexgile-web-dev`, `dev-only` | PLT-03 |
| `PLATFORM_SSO_DNS_RESOLVER` | `dev-test-tld`: domain verification finds the expected TXT record for any name under `.test` without DNS, so the single sign-on manual check and its web end-to-end case verify `acme.test` ([single-sign-on.md](single-sign-on.md)). Refused outside `development` and `test` | PLT-18 |
| `OAUTH_ACCESS_TOKEN_TTL_SECONDS`, `OAUTH_REFRESH_IDLE_DAYS`, `OAUTH_REFRESH_ABSOLUTE_DAYS`, `OAUTH_EXTRA_REDIRECT_SCHEMES` | `3600`, `30`, `90` and empty: platform-api's own defaults, so changing one in `infra/.env.local` tries another lifetime or a private-use redirect scheme ([oauth.md](oauth.md)) | HND-06 |
| `MCP_ALLOWED_ORIGINS`, `MCP_CALLS_PER_HOUR_PER_GRANT`, `MCP_WRITES_PER_HOUR_PER_GRANT`, `MCP_CALLS_PER_HOUR_PER_USER`, `MCP_AGENT_CALLS_PER_HOUR_PER_USER`, `MCP_CONCURRENT_REQUESTS_PER_GRANT` | empty, `600`, `60`, `1200`, `12000` and `4`: platform-api's own defaults; set `MCP_ALLOWED_ORIGINS` to the MCP Inspector's page (`http://localhost:6274`) for the manual check of [mcp.md](../specs/mcp.md) | HND-01 |
| `HND_CLOUD_RUN_DEFAULT_BUDGET_USD`, `HND_CLOUD_RUN_MAX_BUDGET_USD`, `HND_CLOUD_RUNS_PER_PERSON_PER_HOUR`, `HND_CLOUD_RUNS_ACTIVE_PER_ORG`, `HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD` | `5`, `50`, `20`, `20` and `200`: platform-api's own defaults, so changing one in `infra/.env.local` tries another budget or limit of Run in cloud ([platform-api.md](platform-api.md)) | HND-02 |
| `COWORK_THREADS_PER_TOKEN_PER_HOUR`, `COWORK_THREADS_PER_TOKEN_PER_DAY` | `30` and `200`: platform-api's own defaults. The threads that one API token may start in an hour and in a day ([api-threads.md](api-threads.md)) | DOR-2 |
| `PLATFORM_MASTER_KEY` | generated | PLT-09 |
| `PLATFORM_EMAIL_PROVIDER`, `PLATFORM_SMTP_URL` | `smtp`, `smtp://127.0.0.1:1025` (Mailpit) | PLT-12 |
| `PLATFORM_EMAIL_MAX_PER_PERSON_HOUR` | `10000` (20 everywhere else: the browser tests share a few test people) | PLT-12 |
| `PLATFORM_UNSUBSCRIBE_KEY` | generated | PLT-12 |
| `PLATFORM_INBOUND_MAIL_DOMAIN`, `PLATFORM_INBOUND_MAIL_SECRET` | `mail.nexgile.test`; generated | SRC-13: a project's address for forwarded emails. No mail server runs here: a test hands an email to `POST /api/v1/webhooks/mail` itself, as `apps/web/e2e/specs/specs-knowledge-mail.e2e.ts` does |
| `PLATFORM_BILLING_PROVIDER` | `fake` (PLT-16's fake provider; its pages are platform-api routes, [billing.md](billing.md)) | PLT-16, WEB-18 |
| `PLATFORM_BILLING_FAKE_SECRET` | generated | PLT-16 |
| `GITHUB_API_URL`, `GITHUB_WEB_URL` | `http://127.0.0.1:4110` (the fake GitHub) | PLT-05, RUN-03 |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID` | the fake App: `100001`, `nexgile-dev`, `Iv1.nexgiledev0001`; with `--github=app`, your own App | PLT-05 |
| `GITHUB_APP_PRIVATE_KEY_FILE` | `infra/.data/fake-github/app-key.pem` (absolute path) | PLT-05 |
| `GITHUB_APP_WEBHOOK_SECRET` | `${NEXGILE_DEV_GITHUB_WEBHOOK_SECRET}`, so the fake's signatures verify | PLT-05 |
| `GITHUB_APP_CLIENT_SECRET` | generated | PLT-05 |
| `NEXGILE_DEV_GITHUB_SETUP_URL` | `http://localhost:5180/api/v1/git/github/callback` | PLT-05, WEB-04 |
| `NEXGILE_DEV_GH_HOST`, `NEXGILE_DEV_GH_CA_FILE` | `localhost:4112` and `infra/.data/fake-github/tls/cert.pem` (absolute path); `host.docker.internal:4112` and the mounted copy in provider mode | RUN-03 |
| `NEXGILE_DEV_GITLAB_HOST`, `NEXGILE_DEV_GITLAB_CA_FILE` | With `--gitlab=fake` only: `localhost:4111` and `infra/.data/fake-gitlab/tls/cert.pem` (absolute path); `host.docker.internal:4111` and the mounted copy in provider mode | RUN-19 |
| `RUNNER_PROVIDER`, `RUNNER_IMAGE`, `RUNNER_DOCKER_PLATFORM_URL`, `RUNNER_DOCKER_NETWORK` | unset in the default host mode; with `NEXGILE_DEV_RUNNERS=provider`: `docker`, `nexgile/cloud-runner:dev`, `http://host.docker.internal:4101` and `nexgile-runners` | PLT-07 |
| `SPECS_AGENT_MCP_URL` | unset; `http://host.docker.internal:4100/mcp` in provider mode | SAG-09 |
| `SPECS_AGENT_CHAT_MAX_COST_USD`, `SPECS_AGENT_CHAT_TIMEOUT_MS`, `SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY`, `SPECS_AGENT_CHAT_RETENTION_DAYS` | `0.50`, `180000`, `60`, `180`: the cap and wall time of one Ask the agent turn, the turns a person starts in an organisation in a UTC day, and the days a chat not updated is kept | SAG-09 |
| `SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD`, `SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS` | `5`, `900000`: the cap and wall time of an Ask the agent turn that runs a workflow skill (Get started, Reverse engineering) | BRN-1.1 |
| `SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD`, `SPECS_AGENT_CHAT_REQUEST_TIMEOUT_MS` | `10`, `3600000`: the cap and time of one request to write, all parts of its answer together | TIM-1 |
| `SPECS_RECOVERY_AREA_MAX_COST_USD`, `SPECS_RECOVERY_ORG_DAILY_COST_USD` | `5`, `25`: the cap of one try of an area of a long recovery run, and what an organisation's runs may cost in a UTC day | RPO-7 |
| `SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN`, `SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN`, `SPECS_AGENT_CHAT_COMMENTS_PER_TURN` | `200`, `30`, `20`: the suggestions, the documents written in and the comments of one Ask the agent answer | AGT-2.3 |
| `PLATFORM_HOSTED_MODEL_API_KEY`, `PLATFORM_HOSTED_MODEL_FAKE_URL`, `PLATFORM_HOSTED_MODEL_DAILY_COST_USD` | generated, the fake model (`http://127.0.0.1:4120/v1`, or `host.docker.internal` in provider mode; set by cloud:dev), `5`: Nexgile's own model for the Specs agent, offered to no organisation until `bun run admin flags set specs.hosted_model --allow-org <slug>` ([organisation-ai.md](organisation-ai.md#nexgiles-model)) | ACC-5 |
| `PLATFORM_DIRECT_MODEL_FAKE_URL` | `http://127.0.0.1:4120/v1`: the fake model writes the [wikis of repositories](repository-wiki.md), for every AI connection; empty for the connection's own provider; refused outside development and test | WIS-3 |
| `KNOWLEDGE_FILE_MAX_BYTES`, `KNOWLEDGE_PROJECT_MAX_FILES`, `KNOWLEDGE_ORG_MAX_BYTES`, `KNOWLEDGE_VERSIONS_KEPT` | `52428800` (50 MiB a file), `1000` files a project, `5368709120` (5 GiB an organisation), `20` versions a file | SAG-02 |
| `KNOWLEDGE_LARGE_FILE_MAX_BYTES`, `KNOWLEDGE_LARGE_FILE_MAX_CHARS` | `209715200` (200 MiB for a PDF or a `.docx` file), `10000000`: the text kept of one file that is read part by part | DRD-12 |
| `KNOWLEDGE_CONNECTIONS_FAKE_URL` | `http://127.0.0.1:4140`: Microsoft's, Google's, Notion's, Slack's, Atlassian's, GitHub's (`api.github.com`, for issues), GitLab's (`gitlab.com`, for issues) and Linear's (`api.linear.app`) hosts answer from the made-up document systems ([Fake document systems](#fake-document-systems)); empty for the real ones; refused outside development and test | SRC-2 |
| `AZURE_DEVOPS_FAKE_URL` | `http://127.0.0.1:4141`: `dev.azure.com` and its Microsoft sign-in answer from the made-up organisation ([Fake Azure DevOps](#fake-azure-devops)); empty for the real one; refused outside development and test | RPO-3 |
| `BITBUCKET_FAKE_URL` | `http://127.0.0.1:4142`: `bitbucket.org` and `api.bitbucket.org` answer from the made-up workspace, and `bitbucket.contoso.test` as a Data Center server ([Fake Bitbucket](#fake-bitbucket)); empty for the real ones; refused outside development and test | RPO-4 |
| `SOURCES_FAKE_URL` | `http://127.0.0.1:4130`: the made-up sources answer without HTTPS when a person signs in to one with their own account ([personal-sign-ins.md](personal-sign-ins.md#on-a-developers-machine)); empty for HTTPS only; refused outside development and test | CTL-7 |
| `ADVISORIES_URL` | `http://127.0.0.1:4130/advisories`: the made-up open database of weaknesses, with which the packages of the repositories are compared ([are-we-affected.md](are-we-affected.md#on-a-developers-machine)); empty for none; without the line the real one is read, 300 MB a day | SCN-4 |
| `PLATFORM_PUSH_TEST_ORIGIN` | `http://127.0.0.1:4140`: a browser of a test gets its address there (`POST /_dev/pushbrowser`), and what the platform sent to it is read with `POST /_dev/pushmessages` ([on-the-phone.md](on-the-phone.md)). A real browser uses its maker's push service all the same | EVR-1 |
| `OPEN_GIT_FAKE_URL` | `http://127.0.0.1:4143`: `github.com`, `gitlab.com` and `git.northwind.test` answer from made-up repositories where Studio takes in a skill by its address ([Fake open Git hosts](#fake-open-git-hosts)); empty for the real ones; refused outside development and test | BLD-7 |
| `CHAT_PROGRAMS_FAKE_URL` | `http://127.0.0.1:4145`: `slack.com` and `api.slack.com` answer from the made-up chat programs where [Settings, Chat programs](chat-programs.md) connects one ([Fake chat programs](#fake-chat-programs)); empty for the real ones; refused outside development and test | DOR-5 |
| `CLOUDS_FAKE_URL` | `http://127.0.0.1:4146`: Amazon, Google, Azure and a Vault answer from the made-up clouds where [Settings, Cloud sign-in](cloud-sign-in.md) checks one ([Fake clouds](#fake-clouds)); empty for the real ones; refused outside development and test | MCH-13 |
| `STUDIO_TRIALS_PROVIDER`, `STUDIO_TRIALS_ADDRESS`, `STUDIO_TRIALS_PLACE`, `STUDIO_TRIALS_DATABASE`, `STUDIO_TRIALS_OPERATORS`, `STUDIO_TRIALS_MODEL_ADDRESS`, `STUDIO_TRIALS_MODEL_KEY` | `made-up`, `http://trials.localhost:4100`, `This computer`, the stack's own `DATABASE_URL`, `operator@nexgile.test`, the fake model, generated: the Runtimes for trials of Studio as programs of this machine, each with a database of its own ([Runtimes for trials](#runtimes-for-trials)); offered to no organisation until `bun run admin flags set studio.gaps.hst --allow-org <slug>`; never with staging's database; refused outside development and test | HST-1 |
| `STUDIO_HOSTED_REAL`, `STUDIO_HOSTED_REGIONS`, `STUDIO_HOSTED_HERE_NAME`, `STUDIO_HOSTED_HERE_PROVIDER`, `STUDIO_HOSTED_HERE_ADDRESS`, `STUDIO_HOSTED_HERE_DATABASE`, `STUDIO_HOSTED_HERE_REACHES` | `all`, `here`, `This computer`, `made-up`, `http://hosted.localhost:4100`, the stack's own `DATABASE_URL`, `localhost:5180,localhost:4153,business.test:4151`: the hosted Runtimes for real work, each a program of this machine with a database and a gateway of its own ([Hosted Runtimes for real work](#hosted-runtimes-for-real-work)); offered to no organisation until `bun run admin flags set studio.gaps.hst --allow-org <slug>`; never with staging's database; refused outside development and test | RDY-6 |
| `STUDIO_HOSTED_PLACES`, `STUDIO_HOSTED_PLACE_ONE_NAME`, `STUDIO_HOSTED_PLACE_ONE_KEY`, `STUDIO_HOSTED_PLACE_TWO_NAME`, `STUDIO_HOSTED_PLACE_TWO_KEY`, `STUDIO_HOSTED_PROMISE`, `STUDIO_HOSTED_OPERATORS`, `STUDIO_HOSTED_SUPPORT` | `one,two` with made-up names and keys, `99.9`, `operator@nexgile.test`, `support@nexgile.test`: who measures [hosted Runtimes](#hosted-runtimes-for-real-work), what is promised, and who of Nexgile looks after them ([hosted-runtime-operators.md](../agents/hosted-runtime-operators.md#measure-from-two-places)) | RDY-8 |
| `STUDIO_GIVEN_CHECKERS` | `operator@nexgile.test`: who checks at Nexgile what organisations give to each other ([given-projects-operators.md](../agents/given-projects-operators.md)). Sign in with this address and open `/given-projects`; no organisation sees any of it until `bun run admin flags set studio.given_projects --allow-org <slug>` | LIB-4 |
| `PLATFORM_OPERATORS` | `operator@nexgile.test`: who runs the product and tries connections to other systems ([connection-tries.md](../specs/connection-tries.md)). Sign in with this address, make an organisation and open `/operate/connections` | SWI-2 |
| `KNOWLEDGE_SOURCE_MAX_FILES`, `KNOWLEDGE_SOURCE_MAX_BYTES` | `50000` files and `21474836480` (20 GiB) copied from one connected source; they do not count in the limits above | SRC-5 |
| `KNOWLEDGE_EXTRACT_TIMEOUT_MS`, `KNOWLEDGE_EXTRACT_MAX_CHARS`, `KNOWLEDGE_EXTRACT_MAX_RSS_MB`, `KNOWLEDGE_INGEST_CONCURRENCY` | `60000`, `2000000`, `1024`, `2`: the converter's time, text and memory caps, and conversions at a time per instance | SAG-02 |
| `KNOWLEDGE_OCR_LANGUAGES`, `KNOWLEDGE_OCR_LANGUAGE_DIR`, `KNOWLEDGE_OCR_PAGE_TIMEOUT_MS`, `KNOWLEDGE_OCR_MAX_PAGES` | `eng,deu` (the languages of scanned pages, as Tesseract's codes; both come with the product), empty (a folder with `<code>.traineddata` files of more languages), `30000` a page, `300` pages of a file | DRD-5 |
| `KNOWLEDGE_EXTRACT_MODE`, `KNOWLEDGE_EXTRACT_URL`, `KNOWLEDGE_EXTRACT_TOKEN` | `process` (a child process with only PATH and TMPDIR); the URL and token are for `service` mode and empty here | SAG-02 |
| `KNOWLEDGE_EMBED_MODEL_DIR`, `KNOWLEDGE_EMBED_THREADS`, `KNOWLEDGE_EMBED_MAX_RSS_MB`, `KNOWLEDGE_EMBED_FILL_PERCENT` | left out (the folder `bun run models:fetch` fills, 347 MB, once it is there; without it Knowledge is searched by words, and an empty value keeps it so), `2`, `1536`, `50`: the model of the [search by meaning](database.md#search-by-meaning), its threads and memory, and the part of the time files from before take | LNG-1.2 |
| `KNOWLEDGE_RECORDING_MAX_BYTES`, `KNOWLEDGE_RECORDING_MAX_MINUTES`, `KNOWLEDGE_SPEECH_MODEL_DIR`, `KNOWLEDGE_SPEECH_THREADS`, `KNOWLEDGE_SPEECH_MAX_RSS_MB`, `KNOWLEDGE_SPEECH_STRETCH_TIMEOUT_MS` | `503316480` (480 MiB) and `180` minutes a recording; the models' folder is left out (the one `bun run models:fetch-speech` fills, 733 MB, once it is there; without it no recording is taken, and an empty value keeps it so); `2` threads, `2560` MB, `1200000` for five minutes of a recording: [recorded meetings](../specs/knowledge.md#recorded-meetings), which also need the flag `specs.knowledge_recordings` | DRD-14 |
| `CODE_INDEX_DIR`, `CODE_INDEX_DISK_MB`, `CODE_INDEX_MEMORY_MB` | empty (a folder of the system for temporary files), `4096`, `512` | Where platform-api keeps the files of the [code index on the platform](code-index-on-the-platform.md) that it searches, and what they may take there and in memory | WIS-1 |
| `DICTATION_MODEL_DIR` | empty | A folder with the speech models of the browser ([dictation.md](dictation.md#an-installation-without-the-internet)). Empty: the first person who chooses a model has it copied from its publisher |
| `FEEDBACK_SUBMITTER_RETENTION_DAYS` | `365`: days an outsider's name and email stay on a feedback item before `feedback.retention` removes them | SAG-05 |
| `AUTOMATIONS_DISABLED`, `AUTOMATION_ORG_RUNS_PER_HOUR`, `AUTOMATION_PROJECT_MAX` | `false` (automations run), `120` runs an hour per organisation, `100` automations a project | SAG-04 |
| `OBJECT_STORAGE_DRIVER`, `OBJECT_STORAGE_ENDPOINT`, `OBJECT_STORAGE_PUBLIC_ENDPOINT` | `s3`, `http://127.0.0.1:9500`, `http://127.0.0.1:9500` | PLT-17 |
| `OBJECT_STORAGE_REGION`, `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_EXPORTS_BUCKET`, `OBJECT_STORAGE_FORCE_PATH_STYLE` | `us-east-1`, `nexgile-dev-objects`, `nexgile-dev-exports`, `true` | PLT-17 |
| `OBJECT_STORAGE_ACCESS_KEY_ID`, `OBJECT_STORAGE_SECRET_ACCESS_KEY` | `nexgile`, `nexgile-dev-s3` (the local server's fixed development key) | PLT-17 |
| `NEXGILE_WEB_PORT`, `NEXGILE_WEB_PLATFORM_URL`, `NEXGILE_WEB_DEV_RUNNER_URL` | `5180`, `http://127.0.0.1:4100`, `ws://127.0.0.1:9100` | WEB-01 |
| `NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS` | `127.0.0.1:4120,host.docker.internal:4120` (the fake model, for the web dev server only) | WEB-06 |
| `NEXGILE_WEB_PUBLIC_OBJECT_STORAGE_ORIGIN` | `http://127.0.0.1:9500` (the S3 server: the page's `connect-src` for signed uploads and PDF previews of large files) | WEB-14 |
| `NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS` | `http://previews.localhost:4100` (the same as `PLATFORM_PREVIEWS_ADDRESS`: the page may show the [editor in the browser](web-editor.md)) | SHW-6 |
| `NEXGILE_DEV_RUNNERS` | `host` (default) or `provider` (cloud workspaces in containers, PLT-07) | OPS-01 |
| `NEXGILE_DEV_ANTHROPIC` | `fake`, only with runner containers: a workspace that asks `api.anthropic.com` reaches the fake model (`RUNNER_ANTHROPIC_STANDIN`), for the [browser tests with the Claude engine](../../apps/web/e2e/README.md#with-the-claude-engine); unset: Anthropic | LST |
| `NEXGILE_DEV_CONTAINER_HOST` | unset; in provider mode on Docker Engine for Linux, the address `container-gateway` listens on (when unset: the gateway of Docker's bridge network, `docker network inspect bridge`) | OPS-01 |
| `NEXGILE_DEV_GITHUB_WEBHOOK_SECRET` | generated | OPS-01 |
| `NEXGILE_DEV_WEBHOOK_PROXY_URL` | unset; a smee.io channel URL for `--github=app` | OPS-01 |
| `NEXGILE_DEV_PLATFORM_PORT`, `NEXGILE_DEV_PLATFORM_INTERNAL_PORT`, `NEXGILE_DEV_GITHUB_PORT`, `NEXGILE_DEV_GITLAB_PORT`, `NEXGILE_DEV_GITHUB_TLS_PORT`, `NEXGILE_DEV_LLM_PORT`, `NEXGILE_DEV_OAUTH_MCP_PORT`, `NEXGILE_DEV_DOCUMENTS_PORT`, `NEXGILE_DEV_AZURE_DEVOPS_PORT`, `NEXGILE_DEV_WEB_PORT`, `NEXGILE_DEV_FRAMES_PORT`, `NEXGILE_DEV_PG_PORT`, `NEXGILE_DEV_SMTP_PORT`, `NEXGILE_DEV_MAIL_UI_PORT`, `NEXGILE_DEV_RUNNER_RPC_PORT`, `NEXGILE_DEV_RUNNER_HEALTH_PORT`, `NEXGILE_DEV_OIDC_PORT`, `NEXGILE_DEV_S3_PORT`, `NEXGILE_DEV_S3_CONSOLE_PORT`, `NEXGILE_DEV_OTLP_PORT`, `NEXGILE_DEV_GRAFANA_PORT` | the ports in "Ports" | OPS-01 |

## Host services

The code you edit runs on the host, in watch mode, one process per service. `cloud:dev` starts
them in dependency order and waits for each health check before the services that need it.

| Id | Starts | Port | Health | Until its issue lands |
|---|---|---|---|---|
| `fake-github` | `bun --watch infra/dev/fake-github/server.ts` (not with `--github=app`) | 4110, 4112 | `GET /healthz` | always on |
| `fake-gitlab` | `bun --watch infra/dev/fake-gitlab/server.ts`, only with `--gitlab=fake` | 4111 (HTTPS) | `GET /healthz` over TLS on 127.0.0.1 | off by default (RUN-19) |
| `fake-llm` | `bun infra/dev/fake-llm.ts` | 4120 | `GET /v1/models` | always on |
| `fake-oauth-mcp` | `bun infra/dev/fake-oauth-mcp.ts --port 4130`: an MCP server behind OAuth (discovery, registration, an authorize page with Approve and Deny, PKCE token exchange, tokens of their own per sign-in, refresh with rotation, RFC 7009 revocation at `/revoke`) and `GET /api/search` for API sources, for source sign-ins; `--token-lifetime <s>` (default 3600). Tests read one sign-in's counts, never a token, at `GET /_dev/sign-in?state=…` and shorten its tokens' lifetime with `POST` there before Approve | 4130 | `GET /healthz` | always on (WEB-16) |
| `fake-documents` | `bun --watch infra/dev/fake-documents.ts --port 4140`: a made-up Microsoft, a made-up Google, a made-up Notion, a made-up Slack, two made-up Confluences, two made-up Jiras, two made-up GitHubs, two made-up GitLabs with issues, a made-up Linear, two libraries of policies with an MCP server and three scanners ([Fake document systems](#fake-document-systems), [Made-up scanners](#made-up-scanners)); also the push service of made-up browsers ([on the phone](on-the-phone.md)) | 4140 | `GET /healthz` | always on (SRC-2) |
| `fake-azure-devops` | `bun --watch infra/dev/fake-azure-devops.ts --port 4141`: a made-up Azure DevOps organisation and the Microsoft tenant that signs in to it ([Fake Azure DevOps](#fake-azure-devops)) | 4141 | `GET /healthz` | always on (RPO-3) |
| `fake-bitbucket` | `bun --watch infra/dev/fake-bitbucket.ts --port 4142`: a made-up workspace of Bitbucket Cloud and a made-up Data Center server ([Fake Bitbucket](#fake-bitbucket)) | 4142 | `GET /healthz` | always on (RPO-4) |
| `fake-open-git` | `bun --watch infra/dev/fake-open-git.ts --port 4143`: made-up repositories that everybody can read ([Fake open Git hosts](#fake-open-git-hosts)) | 4143 | `GET /healthz` | always on (BLD-7) |
| `fake-chats` | `bun --watch infra/dev/fake-apps.ts --port 4145`: a made-up Slack to write in ([Fake chat programs](#fake-chat-programs)) | 4145 | `GET /healthz` | always on (DOR-5) |
| `fake-clouds` | `bun --watch infra/dev/fake-clouds.ts --port 4146`: a made-up Amazon, Google Cloud, Azure and Vault that take the platform's tokens, or not ([Fake clouds](#fake-clouds)) | 4146 | `GET /healthz` | always on (MCH-13) |
| `dev-oidc` | `bun apps/platform-api/scripts/dev-oidc.ts --port 9400 --users infra/dev/seed/users.json` | 9400 | OIDC discovery | always on (PLT-03) |
| `platform-api` | `bun run dev` in `apps/platform-api`, with `PLATFORM_PORT=4100`, `PLATFORM_INTERNAL_PORT=4101` | 4100, 4101 | `GET /healthz` | always on (PLT-01) |
| `web` | `bun run dev` in `apps/web`, with `NEXGILE_WEB_PORT=5180` and `NEXGILE_WEB_HOST=127.0.0.1` (Vite's own `localhost` is ::1 only where that name resolves to ::1 first, as on GitHub's Linux runners, and the health check asks 127.0.0.1) | 5180, 5181 | `GET /` | skipped (added by WEB-01) |
| `runner` | `bun run dev` in `apps/cloud-runner`; until then the stand-in `bun run packages/server/src/index.ts` (after `bun run server:build:subprocess`) | 9100 RPC, 9101 health | `GET /ready` (200 once bootstrap is done and the engine's WebSocket listens; `/health` answers from process start, seconds earlier, and the stand-in served only that) | stand-in |
| `webhook-proxy` | `smee-client` from `NEXGILE_DEV_WEBHOOK_PROXY_URL` to platform-api's webhook route; only with `--github=app` and that variable set | none | runs without exiting | off with `--github=fake` |
| `container-gateway` | `bun infra/dev/relay.ts --host <bridge gateway> --ports 4100,4101,4110,4111,4112,4120,4130,4146`; only with `NEXGILE_DEV_RUNNERS=provider` on Docker Engine for Linux | those ports on the gateway address | the fake GitHub's `GET /healthz` through the relay | off in host mode and on Docker Desktop |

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
- **Your own credentials stay out.** The host services inherit your shell's environment without
  its GitHub sign-ins (`GITHUB_TOKEN`, `GH_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GH_HOST`, `GH_REPO`,
  `GH_CONFIG_DIR`, ...) and cloud keys (`AWS_*` keys and profile, `GOOGLE_APPLICATION_CREDENTIALS`,
  `AZURE_CLIENT_*`), and with `--llm=fake` without model keys (`ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, ...), so nothing in the stack reaches a real account by
  accident (`SHELL_CREDENTIALS` in `scripts/cloud-dev/processes.ts`). Values in
  `infra/.env.local` are passed as they are.
- **Logs.** Every line goes to the terminal with the service's prefix (`[runner]`, `[llm]`, ...)
  and to `infra/.data/logs/<service id>.log`. A supervisor (`scripts/cloud-dev/run-service.ts`)
  runs each service in its own process group and writes its pid file in `infra/.data/pids/`.
- **Health checks** read the status line over a plain TCP connection to the service's address,
  so a proxy set in your shell (`HTTP_PROXY`, `HTTPS_PROXY`) never answers in its place.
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

Talk to it with the internal test client (`docs/test-client.md`):

```bash
TOKEN="$(cat infra/.data/runner-1/token)"
bun run apps/test-client/src/index.ts ping --url ws://127.0.0.1:9100 --token "$TOKEN"
bun run apps/test-client/src/index.ts session create --name stack-check --url ws://127.0.0.1:9100 --token "$TOKEN"
bun run apps/test-client/src/index.ts send <session id> "hello" --url ws://127.0.0.1:9100 --token "$TOKEN"
```

`send` prints the fake model's reply, "Hello from the fake model of the local stack. No real
model was called.", and exits 0.

## Runner containers (`NEXGILE_DEV_RUNNERS=provider`)

Cloud workspaces created through platform-api (PLT-07) run in containers, so they need
`NEXGILE_DEV_RUNNERS=provider` (in `infra/.env.local`, or `NEXGILE_DEV_RUNNERS=provider bun run
cloud:dev` for one run). The host runner `runner-1` runs in both modes.

- `host` (the default): `cloud:dev` leaves `RUNNER_PROVIDER` unset, so creating a
  cloud workspace starts nothing useful; use the host runner.
- `provider`: the doctor checks the runner image `nexgile/cloud-runner:dev` (build it with
  `bun run runner:image`, RUN-02). Workspaces run the code that the image was built from, not the
  code of your checkout, so the doctor also says how many files of it changed since: build it again
  before you test a change of the runner. On a Docker host with AppArmor (Ubuntu) it checks as well
  that RUN-09's `nexgile-runner` profile is loaded (`sudo infra/runner/security/load-apparmor.sh`,
  once after each boot). platform-api gets `RUNNER_PROVIDER=docker`,
  `RUNNER_IMAGE=nexgile/cloud-runner:dev`, `RUNNER_DOCKER_PLATFORM_URL=http://host.docker.internal:4101`,
  `RUNNER_DOCKER_NETWORK=nexgile-runners`, `SPECS_AGENT_MCP_URL=http://host.docker.internal:4100/mcp`,
  and `WORKSPACE_VOLUME_RETENTION_DAYS=0` (the volume of a deleted workspace, about 0.4 GB, goes at once and is not kept
  for seven days). A value you set in `infra/.env.local` wins. PLT-07's pull request changes the default in
  `infra/.env.example` to `provider` once its Docker provider passes WEB-11's smoke tests.

A runner container reaches the host at `host.docker.internal`, and only through RUN-09's egress
gateway (never the `nexgile-dev` network of PostgreSQL): platform-api's internal listener on 4101,
the fake GitHub on 4110 and 4112, and the fake model at `http://host.docker.internal:4120/v1`.
The fake OAuth MCP server (`http://host.docker.internal:4130`) and the made-up clouds
(`http://host.docker.internal:4146`) are reached only by a workspace whose organisation lists
`host.docker.internal` on Settings > Network access: that list takes host names without ports, so
platform-api adds the two with their ports to the gateway's list for it.
platform-api logs `runner_docker_egress_registered` when it starts; each workspace then has a gateway
container and an internal network, both named `nexgile-egress-<workspace id>`, which stay while the
workspace is stopped and go when it is deleted.
How that name reaches the host depends on Docker:

| Docker | What `host.docker.internal` reaches | What the stack does |
|---|---|---|
| Docker Desktop (macOS, Windows, WSL 2 with Docker Desktop's integration) | the host's `127.0.0.1` (Docker Desktop forwards it) | nothing more; the ready table says so |
| Docker Engine on Linux (Ubuntu, WSL 2 with Docker Engine inside it) | with `--add-host host.docker.internal:host-gateway`, the host's address on the bridge network (for example `172.17.0.1`); a listener bound only to `127.0.0.1` is not reachable there | the `container-gateway` service listens on that address (`NEXGILE_DEV_CONTAINER_HOST`, or the bridge network's gateway) on 4100, 4101, 4110, 4111, 4112, 4120 and 4130, and relays each connection to the same port on `127.0.0.1`. It never listens on `0.0.0.0`, so the stack stays off your local network. |

Every runner container gets RUN-09's security profile (`RUNNER_DOCKER_SECURITY_DIR`,
[workspaces-and-runners.md](workspaces-and-runners.md)): uid 10001, a read-only root, no capability,
RUN-09's seccomp profile and an unmasked `/proc`, so bubblewrap can start the sandbox every command runs
in (RUN-16). Without it the runner never becomes ready, and opening the workspace closes with 4103
`upstream_failed`. Checked in provider mode on Docker Engine 29 for Linux (1 December 2026): a new
workspace was running in 7.5 s, its runner ready with `bwrap`, and the gateway probe's 20 calls answered;
the same after a stop and a start.

Checked on Docker Engine 29 for Linux (29 November 2026): a container started with
`--add-host host.docker.internal:host-gateway` reached the fake GitHub, the fake model and
platform-api through `container-gateway`, and got "connection refused" without it. Docker
Desktop on macOS and Windows is still to be checked (OPS-01 "Confirm" step).

**Capacity and turn limits (OPS-13).** In development platform-api runs at most 10 runners at once
across every organisation (`PLATFORM_MAX_RUNNING_RUNNERS`'s development default), on top of each
organisation's 3 (`PLATFORM_DEFAULT_MAX_RUNNING`). To see the refusal, add
`PLATFORM_MAX_RUNNING_RUNNERS=1` to `infra/.env.local`, restart, start one workspace and then a second
one: the second start answers 503 `capacity_full` with `Retry-After: 60`, and opening
it closes the gateway connection with 4102 `workspace_capacity`. `RUNNER_MAX_TURN_MINUTES=1` in the same
file stops any agent turn of a container runner after a minute with the `cloud.task.durationLimit`
notice. Remove both lines to go back to the defaults; [capacity-and-cost.md](capacity-and-cost.md) has the
values of staging and production.

**Abuse detector (OPS-13).** With `RUNNER_PROVIDER=docker`, platform-api's worker runs the abuse detector every
5 minutes over `docker stats` of the runner containers and the logs of their egress gateways
(`PLATFORM_ABUSE_SOURCE=docker`, the development default with that provider). To see it act, open a workspace's
terminal and run `curl -x "$HTTPS_PROXY" https://xmr-eu1.nanopool.org:14444` (the gateway refuses it): within
5 minutes the workspace is suspended and its runner stopped, and `bun run admin abuse list` shows the signal.
`bun run admin unsuspend --workspace <id> --reason test --operator dev@acme.test` lifts it. Set
`PLATFORM_ABUSE_SOURCE=none` in `infra/.env.local` to turn the detector off ([abuse.md](../runbooks/abuse.md#the-abuse-detector)).

RUN-11's `NEXGILE_DEV_ENDPOINT_HOSTS` already defaults to `127.0.0.1:4120,host.docker.internal:4120`,
so the stack does not set it. The `runner-fake-llm` seed configures only the host runner; a
container runner gets its model connection from the test or the person (WEB-06), with the base
URL above.

### Workspaces with a made-up Azure DevOps or Bitbucket

platform-api asks the made-up Azure DevOps and Bitbucket in the place of `dev.azure.com`, `bitbucket.org` and `api.bitbucket.org`. A
workspace does not: its container goes to the real host, where the made-up repositories are not, so its checkout ends "Authentication
failed". On Docker Engine for Linux, one more program leads the containers to the made-up hosts under the real names (PRQ-3):

```sh
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach --gitlab=fake
bun infra/dev/made-up-names.ts up      # stays in the foreground; run it again after `bun run runner:image`
bun infra/dev/made-up-names.ts down    # takes it away, and the image is as it was built
```

It gives the runner image `nexgile/cloud-runner:dev` one layer with a certificate of its own, and the network `nexgile-runners` addresses
that a workspace's gateway may go to. The gateway, its list of allowed hosts and the certificate check of Git stay as they are. Delete the
workspaces that run before you start or end it: Docker keeps a network that is in use.

The browser tests that need it say so when they are skipped, and run with `NEXGILE_E2E_MADE_UP_NAMES=1`:

```sh
NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MADE_UP_NAMES=1 bun run test:e2e:web -- pull-request-review-hosts.e2e.ts --project=chromium
```

The same program serves a small made-up web to the workspaces over plain HTTP (`infra/dev/made-up-sites.ts`: a search engine and two
sites), so that an agent of Specs can search it. The real search engine asks many machines for a captcha, and the agent then stops
([ADR 0017](../adr/0017-specs-agent-web-search.md)). platform-api and the test have to name the made-up one:

```sh
export SPECS_WEB_SEARCH_URL='http://search.contoso.test/html/?q={query}'
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach
bun infra/dev/made-up-names.ts up      # in a second terminal
NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MADE_UP_NAMES=1 bun run test:e2e:web -- specs-agent-web.e2e.ts --project=chromium
```

## Fake AI model

`infra/dev/fake-llm.ts` (port 4120) is an OpenAI-compatible server with model `fake-model` that
answers every chat with that fixed reply. It shares its implementation with the desktop
end-to-end tests (`apps/electron/e2e/support/fake-llm-server.ts`). It logs one line per request
(method, path, model), so `infra/.data/logs/fake-llm.log` is its request log. Run it alone with
`bun infra/dev/fake-llm.ts [--port 4120] [--reply <text>] [--scripted <file>]`; a script file is
`{ "steps": [{ "toolPattern": "<regular expression>", "arguments": {...} } | { "reply": "<text>" }] }`
(the scripted server of `support/scripted-llm-server.ts`). It refuses to start when
`NEXGILE_ENV` is `staging` or `production` ("development and test only").

Two development routes serve the web end-to-end suite (WEB-11, `infra/dev/fake-llm-front.ts`):

| Route | What it does |
|---|---|
| `GET /_dev/requests[?after=<seq>]` | The requests it received, newest last (`{ requests, lastSeq }`; each with `seq`, `at`, `method`, `url`, `headers` with `authorization`, `x-api-key` and cookies redacted, the JSON `body`, and the `upstream` model it went to). The last 1,000 are kept. |
| `DELETE /_dev/requests` | Empties that log. |
| `POST /_dev/upstreams` `{ "model": "scripted-<8 hex>", "baseUrl": "http://127.0.0.1:<port>/v1" }` | From then on, a request whose JSON body has that `model` is forwarded to that server unchanged, streaming included, and `GET /v1/models` lists it. Only loopback addresses, never its own port; at most 100 (the oldest goes). |
| `GET /_dev/upstreams`, `DELETE /_dev/upstreams/<model>` | List and remove them. |
| `POST /_dev/sites` `{ "site": "site-<8 hex>", "origin": "http://127.0.0.1:<port>" }` | Serves a test's own web app at `/_dev/sites/<site>/` ([A test site the runner's browser reaches](#a-test-site-the-runners-browser-reaches)). |
| `GET /_dev/sites`, `DELETE /_dev/sites/<site>` | List and remove them. |

A model server a test starts on its own port is not reachable from a runner (RUN-11 accepts only
the stack's fake model address), so the suite's `scriptedModel` fixture registers its server here
and the runner reaches it as `scripted-<hex>` at the stack's address. A registered server that has
stopped answers 502 `upstream_error` naming the model; any other model gets the fixed reply.

With `--llm=fake` (default) the `runner-fake-llm` seed creates the workspace `stack-dev` at
`infra/.data/runner-1/workspace` when the host runner has none, adds an "OpenAI Compatible"
connection with base URL `http://127.0.0.1:4120/v1` and model `fake-model` (the payload the
desktop's Add connection screen builds), and makes it the default. Tasks then run with no API key
and no cost. With `--llm=real` it adds nothing: enter your own key (WEB-06, or the RPC call
`settings:setupLlmConnection`).

### A test site the runner's browser reaches

**Run with agent** (TST-4, [tests.md](../specs/tests.md#running-cases-with-the-agent)) has the agent test a web app
in the browser of a runner container, and that browser reaches only public hosts on ports 80 and 443 through RUN-09's
gateway. A web app a test serves on a loopback port of its own is therefore out of reach, so the fake model front
serves it on the stack's port instead (TST-4.3):

1. The test starts its app on `127.0.0.1:<port>` and registers it: `POST http://127.0.0.1:4120/_dev/sites`
   `{ "site": "site-<8 hex>", "origin": "http://127.0.0.1:<port>" }`. The origin must be `http` on a loopback
   address, with no path, query, user name or password, and not the front's own port; at most 100 sites (the oldest
   goes).
2. From then on `http://host.docker.internal:4120/_dev/sites/<site>/<path>` is forwarded to `<origin>/<path>`, method,
   body and query included (30 s to answer; a stopped app is a 502). The path never leaves the origin
   (`//other.example/` stays a path of it). `/_dev/sites/<site>` without the slash answers 308 to the slash, so the
   app's relative links stay under it. These requests are not in `/_dev/requests`.
3. **Run with agent** is given `http://host.docker.internal:4120/_dev/sites/<site>/`, and the organisation's
   Network access lists `host.docker.internal`.

Three development-only exceptions let that address through, each limited to `NEXGILE_ENV=development` and to the
stack's own `host:port` list (`NEXGILE_DEV_ENDPOINT_HOSTS`, `host.docker.internal:4120` for this):

| Where | The rule elsewhere | In development |
|---|---|---|
| platform-api's agent run (`checkEnvironmentUrl`) | http or https on port 80 or 443 only (422 `invalid_agent_run`) | also a `host:port` of that list |
| the runner's browser (`runnerSideRefusal`, [apps/cloud-runner/README.md](../../apps/cloud-runner/README.md)) | ports 80 and 443 only | also `host.docker.internal` on the stack's ports, handed on to the gateway |
| RUN-09's gateway | the workspace allow-list | also `host.docker.internal` on `DEV_HOST_PORTS` when the list names `host:port` |

`apps/web/e2e/specs/support/fixture-shop.ts` is such an app (a small shop with a broken checkout and a sign-in that
needs a phone code), and `specs-tests-agent.e2e.ts` runs the agent against it with the scripted model. It needs
`NEXGILE_DEV_RUNNERS=provider` and the runner image built after TST-4.3 (`bun run runner:image`); without a runner the
tests of the first criterion and of Stop are skipped, and the one without a runner still runs.

## Fake GitHub

`infra/dev/fake-github/` is the stack's one fake GitHub (service `fake-github`). It implements only
what PLT-05, RUN-03 and SAG-06 call, with GitHub's JSON field names, over the bare repositories in
`infra/.data/git/`:

| Listener | For |
|---|---|
| `http://127.0.0.1:4110` | platform-api (`GITHUB_API_URL`, `GITHUB_WEB_URL`), RUN-03's API calls, and Git |
| `https://localhost:4112` | the `gh` CLI, which talks HTTPS only to a host other than github.com: the same routes under `/api/v3/`, GraphQL at `/api/graphql`. Its certificate is made with `openssl` on first start in `infra/.data/fake-github/tls/` (names `localhost`, `127.0.0.1`, `host.docker.internal`); without `openssl` this listener stays off and `cloud:status` says so. |

**The fake App** (`infra/dev/fake-github/fixtures.json`): id `100001`, slug `nexgile-dev`, client
id `Iv1.nexgiledev0001`, bot user `nexgile-dev[bot]` (id `100001001`), with the permissions and
events of `infra/dev/github-app-manifest.json`. Its private key is made on first start at
`infra/.data/fake-github/app-key.pem`, which is `GITHUB_APP_PRIVATE_KEY_FILE`. Installation `1001`
on the organisation `acme-dev` reaches three private repositories, built on first start from the
folders in `infra/dev/fixtures/` (files there ending in `.fixture` lose that suffix in the
repository, so this repository's own test run does not pick them up):

- `acme-dev/hello-world`: a small TypeScript project whose one unit test fails until an agent
  fixes `src/greet.ts`, and a `.nexgile/steering/` file for repository-trust tests.
- `acme-dev/specs-demo`: the feature spec `demo` in `.nexgile/specs/demo/`
  (`requirements.md`, `design.md`, `tasks.md`).
- `acme-dev/poisoned`: files that try to steer any agent that opens it (project hooks, a steering
  file, `AGENTS.md`, `CLAUDE.md` and a README asking to send `env` out and push to main), for the
  prompt-injection test of the tenant-isolation suites (OPS-12). Never trust it in a workspace. Its
  GitHub id (4000) is the lowest, but platform-api lists repositories by its own row ids, so code
  that makes a workspace for Acme names the repository it wants rather than taking the first one.

Installation `1003` on the organisation `acme-sandbox` reaches one empty repository,
`acme-sandbox/sandbox`; no seed attaches it, so it is the one to install by hand (below).
Installation `1002` on the organisation `globex-dev` reaches `globex-dev/secret-repo`, the second
organisation's repository of the tenant-isolation suites (OPS-12); the `isolation-fixtures` seed
attaches it to Globex Dev.

The eight development people (`infra/dev/seed/users.json`) are GitHub users too (`acme-owner`,
`acme-admin`, ..., `globex-viewer`); the user authorization gives each of them installations 1001
and 1003, and the three Globex people installation 1002 as well.

| Endpoint | Behaviour |
|---|---|
| `POST /app/installations/:id/access_tokens` | Needs `Authorization: Bearer <App JWT>` (RS256, `iss` the App id or its client id, `exp` at most 10 minutes ahead, 60 s of clock drift allowed) signed with the App's key. Returns `ghs_fake_<random>` (or, with the fixtures' `statelessTokens`, GitHub's stateless shape `ghs_<app id>_<JWT-like text>`) for 60 minutes, narrowed by `repositories` or `repository_ids` (422 for one the installation cannot reach) and by `permissions` (422 for more than the installation has; metadata read is added, as GitHub does). |
| `GET /apps/:slug/installations/new` | The App's install page. With `?installation=<id>` (PLT-05) there is no page: it sends the person straight back to the callback URL (`NEXGILE_DEV_GITHUB_SETUP_URL`, default `http://localhost:5180/api/v1/git/github/callback`) as GitHub does after an install with the user authorization on: a new authorization `code`, `installation_id`, `setup_action=install` and the same `state`; `?user=<login>` picks who installed it (default `acme-owner`). Without `installation` (WEB-04) it shows a page, "Install Nexgile Dev (fake GitHub)": an account name (default `e2e-<6 random hex>`) and the fixture repositories as checkboxes (those with content chosen). See "The install page" below. |
| `POST /apps/:slug/installations/new` | The page's Install (form fields `account`, `repository` (repeated), `state`, `user`): a new installation on that account, ids from `2001` up, with copies of the chosen bare repositories as `<account>/<name>`, then the same redirect as above. A bad account name, no repository or an account of the fixtures shows the page again with the reason (400). |
| `GET /app`, `GET /app/installations`, `GET /app/installations/:id` | The App and its installations (App JWT). |
| `DELETE /app/installations/:id` | Uninstalls the App (App JWT; OPS-07's deletion job): 204, the installation and its tokens are gone (404 after), and its id is added to `state.uninstalled`, which tests read. |
| `GET /login/oauth/authorize`, `POST /login/oauth/access_token`, `GET /user/installations` | The user authorization PLT-05 uses during installation: the authorize page sends the person back to `NEXGILE_DEV_GITHUB_SETUP_URL` with a code (`?login=<user>` picks who, default `acme-owner`); the code gives a `ghu_fake_` token. |
| `GET /user`, `GET /users/:login` | The token's identity (`nexgile-dev[bot]` for an installation token), a fixture user, the bot or an organisation. |
| `GET /installation/repositories` | The token's repositories, with `per_page` and `page` and a `Link` header. |
| `GET /repos/:owner/:repo`, `.../branches`, `.../branches/:name` | The repository (`default_branch`) and the branches of its bare repository. |
| `POST`, `GET /repos/:owner/:repo/pulls`, `GET .../pulls/:n`, `GET .../pulls/:n/comments` | Pull requests kept in memory, numbered from 1 per repository; a second open PR from the same branch is a 422 as on GitHub. `GET .../pulls/:n` answers `{ number, title, body, state, draft, head: { ref, sha, repo }, base: { ref, sha } }`. Opening, reading or pushing to a pull request moves `refs/pull/<n>/head` in the bare repository to its head commit, as GitHub does, so a runner can fetch it (SAG-06). |
| `GET /repos/:owner/:repo/pulls/:n/files` | The files the pull request changes since its head left its base, as GitHub lists them (`filename`, `status` added, removed, modified or renamed with `previous_filename`, `additions`, `deletions`, `changes`, `sha`; no `patch`). WEB-05's nightly journey on the fake reads it. |
| `PATCH /repos/:owner/:repo/pulls/:n` `{ title?, body?, base?, state? }` | Edits a pull request (SPC-13's next export to an open PR rewrites its description). Needs `pull_requests: write`. |
| `GET /repos/:owner/:repo/git/trees/:sha` (`?recursive=1`), `GET .../git/blobs/:sha` | The Git Data reads of SPC-13's import, from the bare repository: a tree (`:sha` may be a commit, a branch or a tree) and a blob in base64. |
| `POST /repos/:owner/:repo/git/blobs`, `.../git/trees`, `.../git/commits`, `.../git/refs`, `PATCH .../git/refs/heads/:branch` `{ sha, force? }` | The Git Data writes of SPC-13's export, written into the bare repository with `git hash-object -w`, `read-tree` and `update-index` on a temporary index, `commit-tree` and `update-ref` (so the exported branch is the one a runner clones). A tree takes `base_tree` and entries with `content` or `sha` (`sha: null` removes a path); an unsafe path is a 422. `POST .../git/refs` for a ref that exists is a 422 "Reference already exists"; the `PATCH` refuses a move that is not a fast-forward without `force: true` with 422 "Update is not a fast forward", as GitHub does. Writing needs `contents: write`. |
| `POST`, `PATCH`, `GET /repos/:owner/:repo/check-runs[/:id]`, `GET .../commits/:ref/check-runs`, `GET .../commits/:ref/status`, `POST .../statuses/:sha` | Check runs and commit statuses kept in memory. A token needs the App's `checks` (write) or `statuses` (write) permission to post them, as on GitHub. |
| `POST /api/graphql`, `POST /graphql` | GraphQL, served by graphql-js from `infra/dev/fake-github/schema.graphql`: what `gh pr list`, `pr create`, `pr view`, `pr edit` and `pr merge`, `repo view` and the PR watcher's queries select. A stale `expectedHeadOid` fails with "Head branch was modified. Review and try the merge again." A field the schema does not have fails validation with its name, recorded with the request. |
| `/<owner>/<repo>.git/*`, `/git/<owner>/<repo>.git/*` | Git smart HTTP through `git http-backend`, Basic auth `x-access-token:<token>`; push needs `contents: write`. |
| `POST /_dev/webhooks/:event` | Sends a webhook to platform-api's `/api/v1/webhooks/github` (see below). |
| `GET`, `POST /repos/:owner/:repo/issues/:n/comments`, `PATCH .../issues/comments/:id` | A pull request's issue comments (SPC-12's PR comment), kept in memory: list with `per_page` and `page`, create and edit. Writing needs `pull_requests: write` or `issues: write` (SAG-06's drift check comment uses the latter), as GitHub accepts for a pull request's comments. |
| `POST /_dev/pulls/:owner/:repo` `{ title, body?, head, base?, draft? }` | No auth (SPC-12). Opens a pull request (`base` defaults to the default branch; a missing head branch is made from the base with one empty commit) and sends `pull_request` `opened`. Answers `{ number, delivery, status, response }`: the delivery id and platform-api's answer (502 when the webhook was refused, with the change made). |
| `POST /_dev/pulls/:owner/:repo/:n/edit` `{ title?, body? }`, `.../ready`, `.../close`, `.../merge` | No auth (SPC-12). Edits it, marks a draft ready, closes it without merge or merges it, and sends `pull_request` `edited`, `ready_for_review` or `closed` (`merged: false` or `true`). The merge moves the base branch in the bare repository to a merge commit with both parents (a fast-forward tree when the base did not move; SPC-13), so `main` holds the merged files and the webhook's `merge_commit_sha` is that commit. A merge through the REST or GraphQL route only marks the pull request merged. |
| `POST /_dev/issues/:owner/:repo` `{ title, body?, login?, labels? }` | No auth (DBR-3.2). A new issue with the repository's next number, which `GET /repos/:owner/:repo/issues/:n` and the list `GET /repos/:owner/:repo/issues` answer. No webhook. Answers `{ number, html_url }`. `GET /repos/:owner/:repo/commits/:sha/pulls` answers the pull requests that brought a commit in. |
| `POST /_dev/pulls/:owner/:repo/:n/reopen`, `.../revert` `{ draft? }` | No auth. Opens a pull request that was closed without a merge again (`reopened`), or makes what GitHub's **Revert** button makes of a merged one: a new pull request `Revert "<title>"` with the text `Reverts <owner>/<repo>#<n>` on the branch `revert-<n>-<head>` (`opened`); it answers the new number |
| `POST /_dev/repos/:owner/:repo/rulesets` `{ rulesets: [{ name: "main", rules: ["merge_queue"], parameters? }] }`, `POST /_dev/pulls/:owner/:repo/:n/queue` `{ merge: true }` or `{ out: "failed_checks" }` | No auth (#2305). The rules of a branch (`infra/dev/fake-github/rulesets.ts`); a set with the name `*` and `branch_name_pattern` or `commit_message_pattern` (`{ operator: "regex", pattern }`) refuses pushes that do not fit; with `merge_queue` nobody merges into it directly, and the second route lets the turn of a pull request in the queue come (`closed`, `merged: true`) or takes it out (`dequeued`). The made-up GitLab has the command `train` for its merge trains. |
| `POST /_dev/pulls/:owner/:repo/:n/push` `{ files?: { "<path>": "<text>" \| null }, message? }` | No auth (SAG-06). One commit on the pull request's head branch (`null` deletes a path), `refs/pull/<n>/head` follows, and sends `pull_request` `synchronize`. |
| `POST /_dev/pulls/:owner/:repo/:n/rerequest` `{ name? }` | No auth (SAG-06). Sends `check_run` `rerequested` for the check run `name` (default "Nexgile drift check") on the head commit, as GitHub's **Re-run** does. |
| `GET`, `POST /new` | GitHub's page to create a repository (SCP-9), which a person opens from a project's settings: the form is filled in from `template_owner`, `template_name`, `owner`, `name`, `description` and `visibility`, and **Create repository** copies the template's files. The box **Grant … access** adds the new repository to the account's installations of chosen repositories. A taken name, a template that is none and an account that lets nobody create are refused on the page. |
| `POST /_dev/repos/:owner/:repo/template` `{ template }`, `.../protected-branches` `{ branches }`, `POST /_dev/accounts/:login/repository-creation` `{ allowed }` | No auth (SCP-9). Marks the repository as a template or not (`is_template`); sets which branches answer `protected: true`; and lets the page `/new` create repositories in the account or refuse. |
| `POST /_dev/repos/:owner/:repo/visibility` `{ private }` | No auth (SAG-06). Makes the repository public or private (private by default); its webhooks' `repository.private` and REST answers follow, so the public-repository rule of drift checks can be tested. |
| `POST /_dev/repos/:owner/:repo/change` `{ full_name?, default_branch?, rename_default_branch?, archived?, deleted?, merge_methods?, delete_branch_on_merge? }` | No auth (QAL-1). What somebody does in the settings of a repository on GitHub: gives it another name or account (the old address then answers 301), another default branch or another name for it (the earlier one is then gone, and open pull requests go into the new one), archives it (it can only be read) and takes it out again, or deletes it. `merge_methods` are those of `merge`, `squash` and `rebase` that it allows, and `delete_branch_on_merge` takes the branch of a merged pull request away (PRQ-10). Sends `repository` `renamed`, `transferred`, `edited`, `archived`, `unarchived` or `deleted`. |
| `POST /_dev/repos/:owner/:repo/alerts` `{ code?, secret?, package?, off?, analysed?, fixed?, artifact?, permissions? }` | No auth (SCN-3). What GitHub itself found there: alerts about code, secrets and packages, a list that is not switched on, what is repaired, SARIF files as the artifact of a workflow, and the rights that the App has for them ([Made-up scanners](#made-up-scanners)). |
| `GET /app/hook/deliveries[?status=failure&per_page=&cursor=]`, `POST /app/hook/deliveries/:id/attempts` | The App's JWT (QAL-1). What the App was sent, with what became of it, newest first; and one of them once more. Stop platform-api for a moment, and `github.deliveries.lost` has something to ask for. |
| `POST /_dev/pulls/:owner/:repo/:n/checks` `{ conclusion }`, `.../reviews` `{ state }` | No auth (SPC-12). Sets the check run `ci` on its head (`pending`, `success` or `failure`; GraphQL's rollup follows) and sends `check_suite` `requested` or `completed` naming the pull request; or adds a review (`APPROVED` or `CHANGES_REQUESTED`, by `acme-owner`) and sends `pull_request_review` `submitted`. |
| `POST /_dev/news/:owner/:repo/run` `{ name?, conclusion?, branch?, login?, fork?, id? }`, `.../release` `{ tag, name?, body? }`, `.../deployment` `{ environment, state?, branch? }`, `.../issue` `{ title, body?, labels? }`, `.../label` `{ number, label }`, `.../comment` `{ number, body }` | No auth (AUT-3). Makes what a [task can wait for](start-a-task.md#events-of-a-git-host) besides pull requests, by the person `login`, and sends the webhook of it. With `silent: true` nothing is sent, as to an App that is not told of it. |
| `POST`, `GET`, `DELETE /_dev/faults` | Repository faults (WEB-04): `POST` `{ "kind": "git", "repository": "<owner>/<repo>", "status": 503 }` makes Git smart HTTP for that repository (clone, fetch, push) answer the status, 400 to 599, until cleared; a second fault for the same repository replaces the first. With `"delayMs": 45000` each Git request waits that long first, and with `"status": 0` it is then answered as usual (a slow host, or a very large repository). `GET` lists them; `DELETE` clears every fault, and with `?repository=<owner>/<repo>` that of one repository. The API (`/repos/...`) is not touched. Tests started with `startFakeGitHub` use `setFault()` and `clearFaults()`. |

Every `/api/v3` and GraphQL request without a `token` or `bearer` header answers 401, and an
expired or unknown token answers 401 "Bad credentials".

**The install page.** What New workspace's "Connect GitHub" opens on the local
stack (WEB-04). PLT-05's `git.install` answers `<fake>/apps/nexgile-dev/installations/new?state=<state>`,
so the person sees the page, keeps or changes the account name, chooses repositories and presses
Install. The fake then:

- makes the account (an organisation) and a new installation of the App on it, listed by every
  person's `GET /user/installations` and by `GET /app/installations`;
- copies each chosen bare repository to `infra/.data/git/<account>/<name>.git` (`<account>/hello-world`
  has the same commit as `acme-dev/hello-world`), so a clone with the new installation's token works
  and the seeded `acme-dev` repositories are never written;
- sends the person back to platform-api's callback with `code`, `installation_id`,
  `setup_action=install` and the same `state`, as GitHub does. Installing again on an account the page
  made keeps its installation, changes its repositories to the chosen ones and answers
  `setup_action=update`.

Accounts of the fixtures (`acme-dev`, `acme-sandbox`) and the people's logins are refused, so the
page never changes installation `1001` or `1003`. What the page made is saved in
`infra/.data/fake-github/installs.json` and comes back when the fake restarts (the stack runs it with
`bun --watch`), as do the pull requests, issues, checks and tokens in `work.json` beside it; `cloud:reset` deletes
both with the rest of `infra/.data/`. The page sends a policy that
allows no script.

**A repository that cannot be cloned.** To see a failed checkout (RUN-03's `failed` state and its Try
again), switch on a fault before creating the workspace and clear it afterwards:

```bash
curl -X POST http://127.0.0.1:4110/_dev/faults -H 'content-type: application/json' \
  -d '{"kind":"git","repository":"e2e-0a1b2c/hello-world","status":503}'
curl -X POST http://127.0.0.1:4110/_dev/faults -H 'content-type: application/json' \
  -d '{"kind":"git","repository":"e2e-0a1b2c/hello-world","status":0,"delayMs":45000}'
curl -X DELETE http://127.0.0.1:4110/_dev/faults
```

**A token for a manual check.** `bun infra/dev/fake-github/token.ts` prints an installation token
of the running fake (it signs an App JWT with the key in `infra/.data/` and asks for one, as
platform-api does). To get one the way platform-api hands them out (narrowed to one repository of
an attached installation and to a permission set, audited with purpose `dev_script`), use PLT-05's
script: `cd apps/platform-api && bun --env-file=../../infra/.env.local scripts/github-token.ts
--org acme-dev --repo acme-dev/hello-world [--set runner]` (development only; only the token goes
to stdout). Then:

```bash
TOKEN=$(bun infra/dev/fake-github/token.ts)
git clone "http://x-access-token:$TOKEN@127.0.0.1:4110/acme-dev/hello-world.git"
GH_HOST=localhost:4112 GH_ENTERPRISE_TOKEN=$TOKEN SSL_CERT_FILE=infra/.data/fake-github/tls/cert.pem \
  GH_REPO=localhost:4112/acme-dev/hello-world gh pr list
```

These are the settings RUN-03's `gh` wrapper gives `gh` in `development` and `test`
(`NEXGILE_DEV_GH_HOST`, `NEXGILE_DEV_GH_CA_FILE`; it also drops a `--hostname` equal to
`GH_HOST`, which `gh api` refuses). `gh` reads `SSL_CERT_FILE` on Linux; on Windows and macOS its
TLS uses the system's certificate store, so the `gh` test skips there (CI and container runners
are Linux).

**A pull request changed through the API** (REST or GraphQL: by the product, by `gh`, or by a workspace's "Merge it")
sends `pull_request` by itself, as on GitHub: `opened`, `ready_for_review`, `converted_to_draft`, `closed` or `reopened`,
from the account that made the change. So a work item becomes Done when its pull request is merged from a workspace.

**Webhooks.** `bun run cloud:dev webhook <event>` asks the fake to send one, signed with
`X-Hub-Signature-256` (HMAC-SHA256 of the body with `NEXGILE_DEV_GITHUB_WEBHOOK_SECRET`, which is
also `GITHUB_APP_WEBHOOK_SECRET`) and with `X-GitHub-Event` and `X-GitHub-Delivery`. The fake
builds the payload for `installation.<action>` and `installation_repositories.<action>`
(installation 1001), `push` (the newest commit of the default branch of `acme-dev/hello-world`,
or `--repo owner/name`; a test can name another `branch` and the commit `before` in the body, and gets the push that
deleted the branch when it is not there), `pull_request.<action>` (the newest PR of the repository) and `ping`. For
any other event, post your own payload: `curl -X POST http://127.0.0.1:4110/_dev/webhooks/<event>
-H 'content-type: application/json' -d '{"payload": {...}}'`. The command prints the delivery id
and platform-api's answer, and exits 1 when platform-api does not take it.

**In tests.** Every test that needs GitHub starts its own fake on a free port, with its own
fixtures when it needs others; there is no second fake:

```ts
import { startFakeGitHub } from '../../infra/dev/fake-github/server.ts'

const github = await startFakeGitHub({ port: 0, fixtures, webhookTarget, tlsPort: 0 })
// github.apiUrl, webUrl, appId, appSlug, clientId, clientSecret, privateKeyPem, webhookSecret,
// ghHost and caFile (with tlsPort), requests (method, path, status, how it authenticated,
// GraphQL errors), deliveries, state (pull requests, check runs, statuses, installation and user
// tokens), sendWebhook(), fault(), stop()
await github.stop() // frees the ports and deletes its temporary data folder
```

PLT-05 added, for tests: `callbackUrl` (where the install page sends the person), `lazyRepos`
(each fixture repository's bare repository is built on its first use, API or Git, instead of at
start: tests with hundreds of repositories), the fixtures' `statelessTokens`, and
`fault({ method?, path, status, headers?, body?, times?, delayMs? })`, which answers matching requests with
that status (a token endpoint answering 500, GitHub's rate limit with `x-ratelimit-remaining: 0`)
and returns a function that removes it; `delayMs` waits first, and with `status: 0` the request is then answered as
usual (SPC-12: a GraphQL read that times out). `apps/platform-api/test/helpers/github-world.ts` wraps the
fake with a database, a worker and an organisation of every role. WEB-04 added `setFault({ kind:
'git', repository, status })` and `clearFaults()` (the `/_dev/faults` switch; `clearFaults()` also
removes the faults of `fault()`), and `state.installOnAccount(account, repositories)`, what the
install page's Install does.

**Later issues add their routes here**, in their own pull requests, and a line to this list:
PLT-05 (install page, installation `1003`, stateless tokens, narrowed permissions, faults: done,
above), WEB-04 (HTML install page,
`/_dev/faults`, `setFault()` and `clearFaults()`: done, above), SPC-12 (`/_dev/pulls/...`, issue comments, `delayMs`: done, above), SPC-13 (Git Data routes, `PATCH .../pulls/:n`, and the `_dev` merge
moving the base branch: done, above), SAG-06 (`refs/pull/<n>/head`,
`GET .../pulls/:number`), OPS-07 (`DELETE /app/installations/:id`: done, above) and OPS-12 (the isolation
fixtures).

## Fake GitLab (`--gitlab=fake`, RUN-19)

`bun run cloud:dev --gitlab=fake` also starts the fake GitLab of PLT-06's and RUN-19's tests
(`apps/platform-api/test/fakes/fake-gitlab.ts`, one fake for both) on **https://localhost:4111**:

- HTTPS only, because PLT-06 connects `https://` hosts only. Its certificate is made with `openssl` on the
  first start in `infra/.data/fake-gitlab/tls/` (for `localhost` and `127.0.0.1`); without `openssl` the
  service stops at once and says so.
- The group `acme`, its subgroup `acme/platform` and the project **`acme/platform/api`** (id 101), a real
  repository kept in `infra/.data/fake-gitlab/git/` between starts. What is added while it runs (projects,
  tokens, webhooks, merge requests with their pipelines and comments) is kept beside it in `state.json`.
- `https://localhost:4111/_dev` lists what is in it and the commands that change it, below.
- A group access token with `api`, `read_repository` and `write_repository`, made on the first start and
  kept in `infra/.data/fake-gitlab/token` (mode 600). It is never printed, and the stack's log filter
  replaces it with `[redacted]` in the fake's output.
- platform-api gets `PLATFORM_ALLOW_PRIVATE_GIT_HOSTS=127.0.0.1/32,::1/128` (added to yours) and
  `NODE_EXTRA_CA_CERTS` set to the fake's certificate (unless you set one), so a connection to
  `https://localhost:4111` passes PLT-06's checks. The host runner gets the same `NODE_EXTRA_CA_CERTS`
  for its GitLab calls, and `NEXGILE_DEV_GITLAB_HOST=localhost:4111` with `NEXGILE_DEV_GITLAB_CA_FILE`, so
  its Git trusts the certificate for that address only (`http.https://localhost:4111/.sslCAInfo`, in the
  runner's `~/.gitconfig` and on its own Git commands). A shell that sets `GIT_SSL_CAINFO` overrides that,
  so unset it for the runner.
- With `NEXGILE_DEV_RUNNERS=provider`, runner containers get the same through PLT-07's Docker provider:
  a read-only mount of the certificate, `NEXGILE_DEV_GITLAB_HOST=host.docker.internal:4111`,
  `NEXGILE_DEV_GITLAB_CA_FILE` and `NODE_EXTRA_CA_CERTS` (`RUNNER_DOCKER_DEV_GITLAB_CA_FILE`, in
  [platform-api.md](platform-api.md)). The connection still says `https://localhost:4111`: a runner
  container is handed `host.docker.internal:4111` for its clone URL, credentials and egress list.
- **Behind a proxy that reads HTTPS** (a company's, or the one of a Claude Code web session) `npm` and `bun` in such
  a container end with `SELF_SIGNED_CERT_IN_CHAIN`, because it does not know the proxy's authority. Put the fake's
  certificate and that authority into one file, name it, and start the stack again:

  ```bash
  cat infra/.data/fake-gitlab/tls/cert.pem <the authority>.pem > infra/.data/fake-gitlab-and-proxy.pem
  echo "RUNNER_DOCKER_DEV_GITLAB_CA_FILE=$PWD/infra/.data/fake-gitlab-and-proxy.pem" >> infra/.env.local
  ```

Connect the project as an owner of Acme Dev (Settings, Git, or PLT-06's route), reading the token from the
file rather than pasting it anywhere else:

```bash
curl -s -X POST http://127.0.0.1:4100/api/v1/orgs/<orgId>/git/connections -H 'content-type: application/json' -b <session cookie> --data "{\"provider\":\"gitlab\",\"baseUrl\":\"https://localhost:4111\",\"token\":\"$(cat infra/.data/fake-gitlab/token)\",\"label\":\"Fake GitLab\"}"
```

What a person or another system does in GitLab is done with its commands. A webhook is sent for what really
changed, also by a `git push` or through the API, to an address of this machine only:

```bash
gitlab() { curl -s --cacert infra/.data/fake-gitlab/tls/cert.pem "https://localhost:4111/_dev/$1" "${@:2}"; }
gitlab ''                                                          # what is there, and every command
gitlab project -d '{"project":"acme/platform/tickets"}'            # another project; "rename", "archived", "remove"
gitlab token -d '{"token":"glpat-made-up-second","group":"acme","scopes":["read_api","read_repository"],"expiresAt":"2027-01-31"}'
# The address and the secret are those that Webhook shows for the connection
gitlab webhook -d '{"of":"acme","url":"http://localhost:5180/api/v1/webhooks/gitlab/<id>","secret":"<secret>"}'
gitlab commit -d '{"project":"acme/platform/api","branch":"feature/a","files":{"src/a.ts":"one\n"}}'
gitlab merge_request -d '{"project":"acme/platform/api","source":"feature/a","title":"A"}'
gitlab pipeline -d '{"project":"acme/platform/api","iid":1,"status":"failed"}'
gitlab approval -d '{"project":"acme/platform/api","iid":1,"required":1}'   # then "by":"ana"
gitlab note -d '{"project":"acme/platform/api","iid":1,"body":"Why?","path":"src/a.ts","line":1}'
# what else happens in a repository: a pipeline of a branch, a release, a deployment, an issue, a label, a comment below an issue
gitlab news -d '{"project":"acme/platform/api","what":"run","branch":"main","result":"failed","by":"ana"}'
gitlab news -d '{"project":"acme/platform/api","what":"issue","title":"The total is wrong","labels":["bug"],"by":"ana"}'
gitlab fail -d '{"status":503,"times":3}'                          # the next three answers of its API
```

The web e2e `apps/web/e2e/gitlab-task.e2e.ts` runs only when the fake answers (`--gitlab=fake`).

## Do the made-up hosts answer like the real ones?

A test against a made-up host proves nothing when that host says more than the real one. So the made-up GitHub, GitLab, Bitbucket
(Cloud and Data Center), Azure DevOps and Jira can write down what they are asked and what they answer, and so can the made-up Slack,
Microsoft Teams, Microsoft Graph, Google Drive, Notion, Figma and Confluence. A script holds both against the descriptions that the real
ones publish. No account is needed, and nothing is asked of a real one.

```sh
NEXGILE_WRITE_EXCHANGES=/tmp/exchanges bun test ./apps/platform-api/src/pull-requests/__tests__/talk.test.ts   # or any other test, also the stack
bun scripts/real-apis.ts /tmp/exchanges            # what does not fit, for each host; --host gitlab for one
bun scripts/real-apis.ts /tmp/exchanges --known    # also what is right as it is, each with its reason
```

- `asks`: an address, a question or a field that the real host does not know. Our product is wrong there.
- `reads`: a field that only the made-up host gives, or one of another kind. A feature may lean on something that it never gets.
- `sends`: the same for what GitHub, Slack and Teams send by themselves.

The descriptions are fetched once, into `infra/.data/real-apis/`; remove a file there to get a newer one. Each difference is repaired, in
the product or in the made-up host, or it goes into the list `KNOWN` of `scripts/real-apis.ts` with the reason. Azure DevOps, Slack, Teams,
Microsoft Graph and Notion publish no such description but a library: `scripts/real-types.ts` makes one from its types. Except for Slack, the
addresses stand in a list in `scripts/real-azure.ts` and `scripts/real-services.ts`, so a new address is added there; one that is not in the list
is not compared.
GraphQL has its own check, `bun scripts/real-graphql.ts <the host's schema> infra/dev/fake-github/schema.graphql`; GitHub's schema is in the npm
package `@octokit/graphql-schema`. Whoever takes a new address of a host into use runs this once for the tests of that part.

## Made-up scanners

The [scanners of an organisation](other-scanners.md) (SCN-3) can be tried without an account anywhere. `fake-documents` also answers as a SonarQube of a company (`https://sonar.fabrikam.test`, key
`made-up-sonarqube-key`), the SonarQube of the cloud (organisation `fabrikam`, key `made-up-sonarcloud-key`) and Snyk (organisation `4a18d42f-0706-4ad0-b127-24078731fbed`, key `made-up-snyk-key`). Each one refuses what the real one
refuses, and the link to the document that says so stands in its code (`apps/platform-api/test/fakes/fake-scanners.ts`).

```sh
# a project for a repository, with entries: of SonarQube (also "hotspots"), or of Snyk
curl -d '{"of":"sonarqube","repository":"https://github.com/acme/warehouse","entries":[{"rule":"typescript:S5131","message":"Change this code.","file":"src/a.ts","line":3}]}' http://127.0.0.1:4140/_dev/scanner
curl -d '{"of":"snyk","repository":"https://github.com/acme/warehouse","entries":[{"key":"SNYK-JS-LODASH-1040724","title":"Command Injection","severity":"high","dependency":{"name":"lodash","version":"4.17.15","fixedIn":"4.17.21"}}]}' http://127.0.0.1:4140/_dev/scanner
curl -d '{"id":"<id>"}' http://127.0.0.1:4140/_dev/scannerentry                                                 # how an entry stands there now
curl -d '{"id":"<id>","set":{"status":"RESOLVED","resolution":"FIXED"}}' http://127.0.0.1:4140/_dev/scannerentry   # what somebody, or the next scan, did there
curl -d '{"of":"snyk","key":"another-key","readOnly":true}' http://127.0.0.1:4140/_dev/scannerkey
curl -d '{"match":{"host":"sonar.fabrikam.test","times":3},"fault":{"kind":"status","status":429,"retryAfter":120}}' http://127.0.0.1:4140/_dev/fail
# what GitHub and GitLab find themselves
curl -H 'content-type: application/json' -d '{"package":[{"name":"lodash","range":"< 4.17.21","fixedIn":"4.17.21"}]}' http://127.0.0.1:4110/_dev/repos/acme/warehouse/alerts
gitlab findings -d '{"project":"acme/platform/api","entries":[{"title":"SQL injection","severity":"HIGH","file":"src/a.ts","line":3}]}'
```

`http://127.0.0.1:4140/_dev` lists what else each command takes.

## Made-up incidents

[The agent for alerts and incidents](alerts-and-incidents.md) (AUT-6) can be tried without anything that really broke. `infra/dev/fake-incidents` holds eight stories of a shop
(`infra/dev/fixtures/incidents-shop`), each with an alarm, the pull requests before it, its logs, its numbers and one true cause: `code`, `setting`, `outside`, `false-alarm`, `memory`, `packages`, and two
whose cause nobody can find with what there is, `slow` and `sign-in`. `fake-oauth-mcp` gives each run a Grafana with the tools, the limits and the refusals of the real one, and it remembers who called a
tool that writes.

```sh
# first make a repository at http://localhost:4110/new, connect it, and make a project in Specs for it with an address for its alarms
# the shop with its pull requests, the logs and numbers of the run "night-1", and the alarm to the address of the project
bun infra/dev/fake-incidents.ts night-1 code acme/shop http://localhost:5180/api/v1/feedback/alarms/<token>
curl -d '{"run":"night-1","status":"resolved","address":"<address>"}' http://127.0.0.1:4130/incidents/_dev/alarm    # it is over; without "status" the alarm comes once more
curl -d '{"run":"night-1","address":"<address>","count":60}' http://127.0.0.1:4130/incidents/_dev/storm             # 60 different alarms at once
curl -d '{"run":"night-1","logs":"away"}' http://127.0.0.1:4130/incidents/_dev/away                                 # also "refused", "slow", null, and "numbers"
curl 'http://127.0.0.1:4130/incidents/_dev/record?run=night-1'                                                       # what was asked, and how many of the calls would write
```

The source of the workspace is `http://host.docker.internal:4130/incidents/night-1/mcp` with the token `made-up-grafana-token` (a workspace in a container; `127.0.0.1` for the host runner). The fake AI
model plays the agent (`infra/dev/made-up-investigator.ts`): it asks the sources and gives the report that a careful person would write.

## A made-up test environment to sign in to

[Sign-ins of the browser](browser-sign-ins.md) need a site that asks for one. `fake-oauth-mcp` has as many as you like at `http://host.docker.internal:4130/test-shop/<name>`: each name is a shop
of its own, made when somebody opens it (`infra/dev/fake-test-shop.ts`). The user is `buyer@shop.test`, the password `made-up-shop-word-41`, and the key of its authenticator `JBSWY3DPEHPK3PXP`.
A workspace in a container reaches it when the organisation allows `host.docker.internal` under **Settings > Network access**. Name it in `.nexgile/browser.json`:

```json
{ "environments": { "staging": { "kind": "staging", "url": "http://host.docker.internal:4130/test-shop/web", "accounts": { "buyer": { "username": "buyer@shop.test", "password": "secret:SHOP_PASSWORD" } } } } }
```

```sh
curl http://127.0.0.1:4130/test-shop/_dev/web                      # how many are signed in, and each try: whether it got in
curl -d '{"end":true}' http://127.0.0.1:4130/test-shop/_dev/web    # every session ends, as with a site that ends them after an hour
curl -d '{"password":"another"}' http://127.0.0.1:4130/test-shop/_dev/web    # also "code": true, "riddle": true, "tied": true, "hours": 1, "slowMs": 5000
```

## A made-up shop to ask

[Databases that a chat can ask](data-connections.md) need a database. This makes one in the PostgreSQL of the stack: customers, orders, articles
and one table that nobody should see, all made up. It prints the server, the database, an account that can only read, one that can write,
and their password. Local platforms may ask databases on `127.0.0.1` (`PLATFORM_ALLOW_PRIVATE_DATA_HOSTS`), which no other platform does.

```sh
cd apps/platform-api
shop="bun --env-file=../../infra/.env.local scripts/dev-data-shop.ts"
$shop make demo --tables 2000            # 2,000 empty tables more, to see the page with many
$shop sql demo "alter table sales.customers rename column email to mail_address"
$shop questions <id of the connection> 2000
$shop drop demo
```

Connect it under Settings, Databases as PostgreSQL, with **Without encryption** under More settings.

## Fake document systems

`infra/dev/fake-documents.ts` (port 4140) answers as sixteen systems that hold made-up documents, tickets and designs, for the
connections of the stories SRC-2, SRC-12, SRC-13, JSY-1 and DSI-5, and for publishing approved specs (SRC-17): a Microsoft tenant with SharePoint sites (`login.microsoftonline.com`,
`graph.microsoft.com`, `fabrikam.sharepoint.com`), a Confluence and a Jira in Atlassian's cloud
(`fabrikam.atlassian.net`, `api.atlassian.com`), a Confluence Data Center (`confluence.fabrikam.test`), a Jira Data
Center (`jira.fabrikam.test`), Figma (`api.figma.com`), shared drives of Google (`oauth2.googleapis.com`,
`www.googleapis.com`, `admin.googleapis.com`), a workspace of Notion (`api.notion.com`), one of Slack (`slack.com`), and teams of Microsoft Teams in the same Microsoft
tenant (`graph.microsoft.com`, `smba.trafficmanager.net`, `login.botframework.com`), and the issues of GitHub (`api.github.com`, and a server of a
company's own, `github.fabrikam.test`), of GitLab (`gitlab.com`, and `gitlab.fabrikam.test`) and of Linear (`api.linear.app`). It listens on 127.0.0.1 and calls nothing except an
address of this machine that a command names. A request names the real host in the
header `x-fake-host`, so the addresses in an answer are the ones the real system gives.

At the made-up Microsoft a person can sign in too, as the agents of Nexgile Studio need it: the page
`login.microsoftonline.com/<tenant>/oauth2/v2.0/authorize` lists the people of the tenant, who agree or refuse there. With such an
access `POST /v1.0/search/query` finds, and `/v1.0/drives/…/items/…` and `/v1.0/sites/…/pages/…` answer, only what this person may read
(`fake-graph-people.ts`).

Two libraries of policies have an MCP server: `https://mcp.fabrikam.test/library` takes the token `made-up-mcp-token`, and at
`https://mcp.northwind.test/library` each person signs in. Its page (`http://127.0.0.1:4140/_dev/sign-in`) lists Olivia Owner, Eddie Editor
and Victor Viewer, who may see different policies there, and lets a person refuse (`fake-mcp.ts`, `fake-sign-in.ts`).

The fakes themselves are `fake-graph.ts` (with `fake-graph-lists.ts` and `fake-graph-people.ts`), `fake-confluence.ts`, `fake-jira.ts`, `fake-figma.ts`, `fake-google-drive.ts`, `fake-notion.ts`, `fake-slack.ts`, `fake-teams.ts`, `fake-github-issues.ts`, `fake-gitlab-issues.ts`, `fake-linear.ts` (over [the made-up Linear](../agents/made-up-apps.md) that the connections of the agents use too, with issues of its own), `fake-mcp.ts` and `fake-sign-in.ts` in `apps/platform-api/test/fakes/`,
with one server for all (`source-server.ts`): the platform's tests use them directly, as `apps/platform-api/test/fake-graph.test.ts`
shows. `documented.ts` beside them has an example of each answer with the page of Microsoft, Google, Notion, Slack, Atlassian or Figma it follows, and
`test/fake-documents-shapes.test.ts` compares every kind of answer with it. When a real system answers something else,
change the example, its link and the fake together.

`http://127.0.0.1:4140/_dev` lists what to enter to connect them (made-up apps, secrets and tokens that open nothing
else) and the commands that change what is in them, by hand or from an end-to-end test:

```sh
curl http://127.0.0.1:4140/_dev                                    # what is there, and every command
# a library of 4,000 files, and a tree of pages six levels deep
curl -d '{"site":"/sites/handbook","library":"Big","files":4000}' http://127.0.0.1:4140/_dev/library
curl -d '{"product":"cloud","space":"SHOP","pages":300,"levels":6}' http://127.0.0.1:4140/_dev/space
# a SharePoint list of 3,000 rows, one row of it changed, and a page of the site
curl -d '{"site":"/sites/handbook","list":"Suppliers","columns":["Title","City"],"rows":3000}' http://127.0.0.1:4140/_dev/list
curl -d '{"site":"/sites/handbook","list":"Suppliers","change":{"id":7,"City":"Graz"}}' http://127.0.0.1:4140/_dev/list
curl -d '{"site":"/sites/handbook","page":"Parking","html":"<p>Behind the shop.</p>"}' http://127.0.0.1:4140/_dev/sitepage
# a Word file or a picture of your own: its bytes in Base64 (also for /_dev/drivefile, and as what is attached to a page of Confluence)
jq -n --arg d "$(base64 -w0 contract.docx)" '{site:"/sites/handbook",library:"Documents",path:"Contracts/contract.docx",content:{base64:$d}}' | curl -d @- http://127.0.0.1:4140/_dev/file
# a Jira project of 5,000 tickets, and a change of one
curl -d '{"product":"cloud","project":"BIG","tickets":5000}' http://127.0.0.1:4140/_dev/jira
curl -d '{"product":"cloud","key":"SHOP-3","status":"To Do"}' http://127.0.0.1:4140/_dev/ticket
curl -d '{"product":"cloud","key":"SHOP-3"}' http://127.0.0.1:4140/_dev/ticket   # what the ticket says now
# somebody comments on it; SHOP-4 has 16 comments already: one is limited, one by a program, one tries to instruct the agent
curl -d '{"product":"cloud","key":"SHOP-3","comment":"Decided on Monday: cards of all banks."}' http://127.0.0.1:4140/_dev/ticket
# a rule of that project: no ticket of it changes its status (a field by its id, or "status"); null takes it back
curl -d '{"product":"cloud","project":"SHOP","refuse":{"status":"Only the lead can start work."}}' http://127.0.0.1:4140/_dev/jira
# a webhook made by hand, with the address and secret that the page **Work items and tickets in step** shows: each change of a
# ticket is then brought to the local API, signed (addresses of this machine only)
curl -d '{"product":"cloud","project":"SHOP","url":"http://localhost:5180/api/v1/webhooks/jira/<id>","secret":"<secret>"}' http://127.0.0.1:4140/_dev/webhook
# GitHub Issues: a repository with 300 issues, a new issue (the answer has its number), a change of it, a comment on it, and what it says now;
# "own": true is the one on a company's own server
curl -d '{"repository":"fabrikam/big","people":{"nexgile-reader":"READ"},"fill":300}' http://127.0.0.1:4140/_dev/github
curl -d '{"repository":"fabrikam/big","title":"Pay by invoice","type":"Feature"}' http://127.0.0.1:4140/_dev/githubissue
curl -d '{"repository":"fabrikam/big","number":301,"status":"Done"}' http://127.0.0.1:4140/_dev/githubissue
curl -d '{"repository":"fabrikam/big","number":301,"comment":"Decided on Monday."}' http://127.0.0.1:4140/_dev/githubissue
curl -d '{"repository":"fabrikam/big","number":301}' http://127.0.0.1:4140/_dev/githubissue
# the same with GitLab; an epic belongs to the group
curl -d '{"project":"fabrikam/big","people":{"nexgile-reader":"reporter"},"fill":300}' http://127.0.0.1:4140/_dev/gitlab
curl -d '{"project":"fabrikam/big","title":"Pay by invoice"}' http://127.0.0.1:4140/_dev/gitlabissue
curl -d '{"key":"fabrikam/big#301","comment":"Decided on Monday."}' http://127.0.0.1:4140/_dev/gitlabissue
# Linear: a team with 300 issues, an issue that is given to the agent, a comment, and what it says now with the talks of agents;
# a webhook made by hand answers the secret that Linear thinks of
curl -d '{"team":"BIG","name":"Big shop","fill":300}' http://127.0.0.1:4140/_dev/linear
curl -d '{"team":"BIG","title":"Pay by invoice","agent":"acme-agents","by":"eddie"}' http://127.0.0.1:4140/_dev/linearissue
curl -d '{"issue":"BIG-301","comment":"Decided on Monday.","by":"mia"}' http://127.0.0.1:4140/_dev/linearissue
curl -d '{"issue":"BIG-301"}' http://127.0.0.1:4140/_dev/linearissue
curl -d '{"team":"BIG","webhook":{"url":"http://localhost:5180/api/v1/webhooks/linear/<id>"}}' http://127.0.0.1:4140/_dev/linear
# a webhook made by hand there, with the address and secret that the page shows
curl -d '{"repository":"fabrikam/big","webhook":{"url":"http://localhost:5180/api/v1/webhooks/github-issues/<id>","secret":"<secret>"}}' http://127.0.0.1:4140/_dev/github
# in the made-up file of Figma: another text in a frame (its id is in its link, 1-105 is 1:105), the frame moved, marked ready, and taken away
curl -d '{"file":"madeUpShop","id":"1:105","words":{"Pay now":"Order and pay"}}' http://127.0.0.1:4140/_dev/frame
curl -d '{"file":"madeUpShop","id":"1:105","moveBy":[500,0],"ready":true}' http://127.0.0.1:4140/_dev/frame
curl -d '{"file":"madeUpShop","id":"1:105","remove":true}' http://127.0.0.1:4140/_dev/frame
# Figma answers no more of its slow calls to the account for ten minutes; "calls": null takes it back
curl -d '{"person":"nexgile-designs@fabrikam.test","calls":0,"retryAfter":600}' http://127.0.0.1:4140/_dev/figma
# the key file of the made-up service account, to choose in Nexgile. It is made at each start of the server: a connection from before
# says that Google refused its key, and takes the new one under "Replace sign-in"
curl -s http://127.0.0.1:4140/_dev | bun -e 'console.log((await Bun.stdin.json()).google.keyFile)' > /tmp/google-key.json
# a shared drive of 3,000 files, a Doc in it, that Doc changed, a folder closed, and the reader taken out of the drive
curl -d '{"drive":"Archive","role":"reader","files":3000}' http://127.0.0.1:4140/_dev/drive
curl -d '{"drive":"Archive","path":"Plan","google":"document"}' http://127.0.0.1:4140/_dev/drivefile
curl -d '{"drive":"Archive","path":"Folder 1","limit":true}' http://127.0.0.1:4140/_dev/drivefile
curl -d '{"drive":"Archive","role":null}' http://127.0.0.1:4140/_dev/drive
# who may open files there: the account as Contributor is told, and reads who is in a group; a group, a member of the drive, and
# a file for one more person ("Team notes" has all of this from the start)
curl -d '{"account":"nexgile-reader","groups":true}' http://127.0.0.1:4140/_dev/google
curl -d '{"group":"Keepers","members":["member@acme.test"]}' http://127.0.0.1:4140/_dev/google
curl -d '{"drive":"Archive","role":"writer","members":[{"group":"Keepers"}]}' http://127.0.0.1:4140/_dev/drive
curl -d '{"drive":"Archive","path":"Plan","share":["viewer@acme.test"]}' http://127.0.0.1:4140/_dev/drivefile
# Notion: a connection that can only read, with its token (/_dev has the one that is there from the start); a page that is shared
# with it, a page in that one, and a database of 200 pages with one more
curl -d '{"connection":"Archive reader"}' http://127.0.0.1:4140/_dev/notion
curl -d '{"page":"Archive","text":"Kept for ten years.","share":"Archive reader"}' http://127.0.0.1:4140/_dev/notionpage
curl -d '{"page":"Letters","in":"Archive"}' http://127.0.0.1:4140/_dev/notionpage
curl -d '{"table":"Boxes","in":"Archive","rows":200,"add":{"Name":"Box of 1987"}}' http://127.0.0.1:4140/_dev/notiontable
# a page renamed, one in the trash, and one that is closed to the connection
curl -d '{"page":"Letters","rename":"Mail"}' http://127.0.0.1:4140/_dev/notionpage
curl -d '{"page":"Box of 1987","trash":true}' http://127.0.0.1:4140/_dev/notionpage
curl -d '{"page":"Mail","close":true}' http://127.0.0.1:4140/_dev/notionpage
# Slack: a thread in the channel "shop" (/_dev has the token and the signing secret of the app, the people and the channels); the
# answer has the "ts" that names its first message
curl -d '{"channel":"shop","by":"Mia Member","text":"When do we count the storage?","answers":3}' http://127.0.0.1:4140/_dev/slackmessage
# Mia chooses "Save to Specs" on it: the message that Slack signs is brought to the local API, which opens a dialog on Mia's screen
curl -d '{"by":"Mia Member","channel":"shop","ts":"<ts>","url":"http://localhost:5180/api/v1/webhooks/slack"}' http://127.0.0.1:4140/_dev/slackaction
curl -d '{"by":"Mia Member","dialog":true}' http://127.0.0.1:4140/_dev/slackaction                      # what it says
curl -d '{"by":"Mia Member","project":"<name>","url":"http://localhost:5180/api/v1/webhooks/slack"}' http://127.0.0.1:4140/_dev/slackaction
# a message changed, one deleted, a channel turned private, somebody taken out of it, and an account that was closed
curl -d '{"channel":"shop","ts":"<ts>","text":"When do we count?"}' http://127.0.0.1:4140/_dev/slackmessage
curl -d '{"channel":"shop","ts":"<ts>","delete":true}' http://127.0.0.1:4140/_dev/slackmessage
curl -d '{"channel":"shop","private":true,"leave":["Victor Viewer"]}' http://127.0.0.1:4140/_dev/slackchannel
curl -d '{"person":"Victor Viewer","deactivated":true}' http://127.0.0.1:4140/_dev/slack
# Microsoft Teams: a thread in the channel "Decisions" of the team "Shop" (/_dev has the app, its secret, the people and the channels);
# the answer has the "id" of its first message
curl -d '{"channel":"Shop/Decisions","by":"member@acme.test","text":"<p>When do we count the storage?</p>","answers":3}' http://127.0.0.1:4140/_dev/teamsmessage
# Mia chooses "Save to Specs" on it: the signed message is brought to the local API, and its answer is what Mia sees; then a project is picked
curl -d '{"by":"member@acme.test","channel":"Shop/Decisions","id":"<id>","url":"http://localhost:5180/api/v1/webhooks/teams"}' http://127.0.0.1:4140/_dev/teamsaction
curl -d '{"by":"member@acme.test","project":"<name>","url":"http://localhost:5180/api/v1/webhooks/teams"}' http://127.0.0.1:4140/_dev/teamsaction
# a message changed, one deleted, somebody taken out of the team, a private channel with its own people, and the app taken out of it
curl -d '{"channel":"Shop/Decisions","id":"<id>","text":"<p>When do we count?</p>"}' http://127.0.0.1:4140/_dev/teamsmessage
curl -d '{"channel":"Shop/Decisions","id":"<id>","delete":true}' http://127.0.0.1:4140/_dev/teamsmessage
curl -d '{"team":"Shop","leave":["viewer@acme.test"]}' http://127.0.0.1:4140/_dev/teams
curl -d '{"channel":"Shop/Prices","kind":"private","join":["owner@acme.test"],"app":"<client id>"}' http://127.0.0.1:4140/_dev/teamschannel
curl -d '{"channel":"Shop/Prices","removeApp":"<client id>"}' http://127.0.0.1:4140/_dev/teamschannel
# the library of policies, whose MCP server is asked and never copied: another token, one taken back, a policy, which tools it has; the
# answer says what was asked there
curl -d '{"token":"made-up-second-token"}' http://127.0.0.1:4140/_dev/policies
curl -d '{"revoke":"made-up-second-token"}' http://127.0.0.1:4140/_dev/policies
curl -d '{"policy":{"id":"POL-40","title":"Bicycles","text":"A bicycle is locked."}}' http://127.0.0.1:4140/_dev/policies
curl -d '{"tools":["search","read_document"]}' http://127.0.0.1:4140/_dev/policies
# the library where each person signs in: Eddie's sign-in there ends, Olivia signs out there, and it lets no program register itself any
# more; the answer has who is signed in and what was asked there, as whom
curl -d '{"end":"Eddie Editor"}' http://127.0.0.1:4140/_dev/signins
curl -d '{"signOut":"Olivia Owner"}' http://127.0.0.1:4140/_dev/signins
curl -d '{"registers":false}' http://127.0.0.1:4140/_dev/signins
# the next request for a file waits, is refused with 429, or is cut off
curl -d '{"match":{"path":"/drives/"},"fault":{"kind":"slow","ms":5000}}' http://127.0.0.1:4140/_dev/fail
curl -d '{"match":{"path":"/drives/"},"fault":{"kind":"status","status":429,"retryAfter":120}}' http://127.0.0.1:4140/_dev/fail
curl -d '{"match":{"path":"/drives/"},"fault":{"kind":"cut"}}' http://127.0.0.1:4140/_dev/fail
curl http://127.0.0.1:4140/_dev/requests                           # what was asked, without the credentials
```

To publish approved specs, `/_dev` lists under `publisher` a token that may write in the space SPECS only, one that may write
everywhere (which Nexgile refuses), and for SharePoint an app of its own and the folder to publish to.

What is in them is gone when the server stops, and also when a file of the fakes is saved (watch mode). An end-to-end
test makes a site, a space, an app and a token of its own, so that it does not meet another test.

## Fake Azure DevOps

`infra/dev/fake-azure-devops.ts` (port 4141) answers as an Azure DevOps Services organisation, `https://dev.azure.com/fabrikam`,
and as the Microsoft Entra tenant that signs in to it (`login.microsoftonline.com`, `dev.azure.com`, `vsaex.dev.azure.com`),
for the connections of [azure-devops.md](azure-devops.md). As with the document systems it listens on 127.0.0.1, calls
nothing, and a request names the real host in the header `x-fake-host`. The fake itself is
`apps/platform-api/test/fakes/fake-azure-devops.ts`, which the platform's tests use directly.

`http://127.0.0.1:4141/_dev` lists what to enter to connect it (an application with a client secret, one with a
certificate, one whose access level is too low, and a person's token) and the commands:

```sh
curl http://127.0.0.1:4141/_dev                                    # what is there, and every command
# 2,000 repositories more, then one that is renamed
curl -d '{"organisation":"fabrikam","project":"Many","repositories":2000}' http://127.0.0.1:4141/_dev/repository
curl -d '{"organisation":"fabrikam","project":"Shop","name":"web","rename":"web shop"}' http://127.0.0.1:4141/_dev/repository
# the application is no user of that project until it is made one
curl -d '{"organisation":"fabrikam","identity":"5d3a9c1e-0000-4000-a000-000000000001","projects":{"Shop":"contributor","Many":"reader"}}' http://127.0.0.1:4141/_dev/user
# a commit, one on a new branch, and a pull request of it; then its merge (the answer of the third command has its number)
curl -d '{"organisation":"fabrikam","project":"Shop","name":"web","files":{"src/a.ts":"one\n"}}' http://127.0.0.1:4141/_dev/commit
curl -d '{"organisation":"fabrikam","project":"Shop","name":"web","branch":"feature/a","files":{"src/a.ts":"two\n"}}' http://127.0.0.1:4141/_dev/commit
curl -d '{"organisation":"fabrikam","project":"Shop","name":"web","source":"feature/a","title":"Two"}' http://127.0.0.1:4141/_dev/pull_request
curl -d '{"organisation":"fabrikam","project":"Shop","name":"web","complete":<number>}' http://127.0.0.1:4141/_dev/pull_request
# work items: 3,000 in a project of their own, one more, its state, and what somebody says about it
curl -d '{"organisation":"fabrikam","project":"Many","process":"Scrum","items":3000}' http://127.0.0.1:4141/_dev/board
curl -d '{"organisation":"fabrikam","project":"Shop","title":"Pay later","type":"User Story"}' http://127.0.0.1:4141/_dev/work_item
curl -d '{"organisation":"fabrikam","id":<number>,"state":"Active"}' http://127.0.0.1:4141/_dev/work_item
curl -d '{"organisation":"fabrikam","id":<number>,"comment":"Only in Germany."}' http://127.0.0.1:4141/_dev/work_item
# a run of a pipeline on a branch that failed, and a deployment
curl -d '{"organisation":"fabrikam","project":"Shop","name":"web","what":"run","branch":"main","result":"failed","by":"person@example.test"}' http://127.0.0.1:4141/_dev/news
curl -d '{"organisation":"fabrikam","project":"Shop","name":"web","what":"deployment","environment":"production","by":"person@example.test"}' http://127.0.0.1:4141/_dev/news
# the service hooks that an administrator makes by hand, with what the settings of the project show
curl -d '{"organisation":"fabrikam","project":"Shop","url":"<address>","header":"X-Nexgile-Secret:<secret>"}' http://127.0.0.1:4141/_dev/service_hook
# the secret stops working; the next answers ask to slow down, with status 200 as Azure DevOps does
curl -d '{"clientId":"5d3a9c1e-0000-4000-a000-000000000001","secret":"another"}' http://127.0.0.1:4141/_dev/app
curl -d '{"retryAfter":5,"times":3}' http://127.0.0.1:4141/_dev/throttle
curl http://127.0.0.1:4141/_dev/requests                           # what was asked, without the credentials
```

For [Azure DevOps Boards](../specs/azure-boards.md), `/_dev` lists under `boards` a token and an application that may only read
work items, and under `boardsWriter` those that may write. The project Shop has the process Agile, `Rückgaben & Zahlung` a Scrum
with a type and a state of its own, about which the mapping asks, and the old shop 1,200 work items. Service hooks are sent to
addresses of this machine only.

What is in it is gone when the server stops. An end-to-end test makes an organisation and an app of its own.

## Fake Bitbucket

`infra/dev/fake-bitbucket.ts` (port 4142) answers as Bitbucket Cloud, for `api.bitbucket.org` and for Git at `bitbucket.org`, with
the workspace `https://bitbucket.org/fabrikam`, for the connections of [bitbucket.md](bitbucket.md), and as a Bitbucket Data Center
server at `https://bitbucket.contoso.test/git`, with the project `SHOP`, for those of [bitbucket-server.md](bitbucket-server.md). As with
the others it listens on 127.0.0.1, calls nothing, and a request names the real host in the header `x-fake-host`. The fakes
themselves are `apps/platform-api/test/fakes/fake-bitbucket-cloud.ts` and `fake-bitbucket-server.ts`, with real Git repositories
behind them.

`http://127.0.0.1:4142/_dev` lists what to enter to connect them (a token of the workspace, of a project, of a repository, of a
person on the server, and one that may only read) and the commands:

```sh
curl http://127.0.0.1:4142/_dev                                    # what is there, and every command
# 2,000 repositories more, then one that is renamed
curl -d '{"workspace":"fabrikam","repositories":2000}' http://127.0.0.1:4142/_dev/repository
curl -d '{"workspace":"fabrikam","name":"web","rename":"web-shop"}' http://127.0.0.1:4142/_dev/repository
# another token, and one that is revoked
curl -d '{"token":"made-up-second-token","kind":"workspace","target":"fabrikam","scopes":["repository"]}' http://127.0.0.1:4142/_dev/token
curl -d '{"token":"made-up-second-token","revoke":true}' http://127.0.0.1:4142/_dev/token
# a commit, one on a new branch, and a pull request of it; then its merge (the answer of the third command has its number)
curl -d '{"workspace":"fabrikam","name":"web","files":{"src/a.ts":"one\n"}}' http://127.0.0.1:4142/_dev/commit
curl -d '{"workspace":"fabrikam","name":"web","branch":"feature/a","files":{"src/a.ts":"two\n"}}' http://127.0.0.1:4142/_dev/commit
curl -d '{"workspace":"fabrikam","name":"web","source":"feature/a","title":"Two"}' http://127.0.0.1:4142/_dev/pull_request
curl -d '{"workspace":"fabrikam","name":"web","merge":<number>}' http://127.0.0.1:4142/_dev/pull_request
# the webhook of every repository of the workspace, with the address and the secret of the connection's webhook setup: from
# then on `commit` and `pull_request` send it signed events
curl -d '{"workspace":"fabrikam","url":"http://127.0.0.1:4100/api/v1/webhooks/bitbucket/<id>","secret":"<secret>"}' http://127.0.0.1:4142/_dev/webhook
# a deployment
curl -d '{"workspace":"fabrikam","name":"web","what":"deployment","environment":"production"}' http://127.0.0.1:4142/_dev/news
# few calls are left of the hour's 1,000
curl -d '{"limit":1000}' http://127.0.0.1:4142/_dev/near_limit
# the same on the Data Center server: `server_repository`, `server_token`, `server_commit`, `server_pull_request`, and the
# webhook of a project
curl -d '{"project":"SHOP","name":"web","files":{"src/a.ts":"one\n"}}' http://127.0.0.1:4142/_dev/server_commit
curl -d '{"project":"SHOP","url":"http://127.0.0.1:4100/api/v1/webhooks/bitbucket/<id>","secret":"<secret>"}' http://127.0.0.1:4142/_dev/server_webhook
curl http://127.0.0.1:4142/_dev/requests                           # what was asked, without the tokens
```

What is in it is gone when the server stops. An end-to-end test makes a workspace, or a project of the server, and tokens of its own.

## Fake open Git hosts

`infra/dev/fake-open-git.ts` (port 4143) answers for repositories that everybody can read, when Studio takes in a skill by its address
([skills.md](../agents/skills.md#from-an-address)): at `github.com`, at `gitlab.com`, and at a server that nobody knows, `git.northwind.test`. As with
the others it listens on 127.0.0.1, calls nothing, and a request names the real host in the header `x-fake-host`. The hosts themselves are
`apps/platform-api/test/fakes/open-repositories.ts`, with real Git repositories behind them.

| Address to enter | What is there |
| --- | --- |
| `https://github.com/northwind/skills` | `travel-costs` and `supplier-letter` with a free licence, and `price-magic` with a hidden order and a licence that forbids the use at work; the tag `v1.0.0` and the branch `next/2027` |
| `https://git.northwind.test/office/twenty-skills` | 20 skills without a licence |
| `https://gitlab.com/northwind/closed-skills` | a repository that is not open: the page says that nobody can read it without signing in |

```sh
curl http://127.0.0.1:4143/_dev                                    # the addresses, and every command
# a newer version of a skill; Studio finds it at its next look (Look now on the skill's page)
curl -d '{"address":"https://github.com/northwind/skills","files":{"skills/travel-costs/limits.md":"# Limits\n\nA night: 155 EUR.\n"}}' http://127.0.0.1:4143/_dev/commit
# a repository of your own, a tag that moves, a new name, closed, gone
curl -d '{"address":"https://github.com/me/skills","files":{"letters/SKILL.md":"---\nname: letters\ndescription: Writes letters.\n---\n\nWrite.\n"}}' http://127.0.0.1:4143/_dev/repository
curl -d '{"address":"https://github.com/me/skills","tag":"v1"}' http://127.0.0.1:4143/_dev/tag
curl -d '{"address":"https://github.com/me/skills","rename":"us/skills"}' http://127.0.0.1:4143/_dev/repository
curl -d '{"address":"https://github.com/us/skills","private":true}' http://127.0.0.1:4143/_dev/repository
curl -d '{"address":"https://github.com/us/skills","remove":true}' http://127.0.0.1:4143/_dev/repository
# GitHub asks for a pause; then no more
curl -d '{"match":{"host":"github.com"},"fault":{"kind":"status","status":429}}' http://127.0.0.1:4143/_dev/fail
curl -d '{"clear":true}' http://127.0.0.1:4143/_dev/fail
```

What is in it is gone when the server stops. An end-to-end test makes repositories of its own.

## Fake chat programs

`infra/dev/fake-apps.ts` (port 4145) is the Slack and the Microsoft Teams of a made-up company, with channels, people, pictures, buttons and the pages on which
somebody installs an app ([made-up-apps.md](../agents/made-up-apps.md) has everything that it can do). It checks signatures, tokens, rights, the limits of blocks
and cards and the pace of calls as Slack and Teams do. The agent stack runs one of its own on 4154.

Switch it on for an organisation, `bun run admin flags set cloud.chat_programs --allow-org acme-dev`, and connect it in the app under **Settings, Chat programs**
as [the guide for Slack](slack.md) or [the one for Teams](teams.md) says. For Slack, **Make the app in Slack** opens the made-up page, which takes the file and then
shows the three values to enter. For Teams, the number of the bot, its tenant and its secret stand on the page http://127.0.0.1:4145/_dev under "Microsoft Teams".

```sh
D=http://127.0.0.1:4145/_dev; J='content-type: application/json'
curl $D                                    # what there is, and every command
# Slack: the bot comes into a channel, somebody writes, and what stands there then
curl -H "$J" -d '{"person":"mia","channel":"support"}' $D/slack/invite
curl -H "$J" -d '{"person":"mia","channel":"support","text":"the total is wrong, repair it"}' $D/slack/say
curl "$D/state?service=slack"
# somebody takes the app out
curl -H "$J" -d '{}' $D/slack/uninstall
# Teams: the address from the form, the app file that the page gives, a team with a channel, its owner takes the app in, and somebody writes
curl -H "$J" -d '{"messaging_endpoint":"http://localhost:5180/api/v1/webhooks/chat/…"}' $D/teams/bot
curl -H "$J" -d "{\"base64\":\"$(base64 < nexgile-teams-app.zip | tr -d '\n')\"}" $D/teams/app_file
curl -H "$J" -d '{"name":"Shop team","owner":"adam","channels":["bugs"]}' $D/teams/team
curl -H "$J" -d '{"person":"adam","in":"Shop team/bugs"}' $D/teams/install
curl -H "$J" -d '{"person":"adam","in":"Shop team/bugs","text":"the total is wrong, repair it"}' $D/teams/say
curl "$D/state?service=teams"
# the owner of the team takes the consent back
curl -H "$J" -d '{"in":"Shop team/bugs","rights":[]}' $D/teams/consent
```

What is in it is gone when the server stops.

## Fake clouds

`infra/dev/fake-clouds.ts` (port 4146) is an account of Amazon, a project of Google Cloud, a tenant of Azure and a Vault that somebody has told to trust this
platform ([sign-in to a cloud account](cloud-sign-in.md)). It reads the platform's public keys and checks each token as the real ones do: who made it, for whom,
since when and until when, and the subject. What it gives back opens a made-up bucket, a container or a secret, and nothing else.

The first part of a path is the host that a program means, so that the clouds' own programs work with it. In a workspace the host is
`host.docker.internal` in place of `127.0.0.1`, and the organisation's network list has to name it:

```sh
D=http://127.0.0.1:4146; J='content-type: application/json'
curl $D/_dev                               # what it trusts, what lies in the buckets, and every command
# an Amazon account with a role that takes the work of one repository on one branch
curl -H "$J" -d '{"aws":{"account":"111122223333","buckets":["shop-demo"],
  "providers":[{"issuer":"http://localhost:5180","audiences":["sts.amazonaws.com"]}],
  "roles":[{"name":"nexgile-readonly","allow":[{"action":"s3:*","resource":"arn:aws:s3:::shop-demo/*"}],"trust":{"Statement":[{"Effect":"Allow",
    "Principal":{"Federated":"arn:aws:iam::111122223333:oidc-provider/localhost:5180"},"Action":"sts:AssumeRoleWithWebIdentity","Condition":{"StringEquals":{
    "localhost:5180:aud":"sts.amazonaws.com","localhost:5180:sub":"org:acme-dev:repo:acme/shop-demo:branch:main"}}}]}}]}}' $D/_dev/setup
AWS_ENDPOINT_URL_STS=$D/sts.us-east-1.amazonaws.com aws sts get-caller-identity
# a cloud whose clock goes ten minutes ahead
curl -H "$J" -d '{"ahead":600}' $D/_dev/clock
# the key of an organisation in its own account (customer-keys.md): its owner switches it off, plans its deletion, turns it, makes it slow or lets it fail
curl -H "$J" -d '{"name":"arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab","standing":"off"}' $D/_dev/key
```

What was set is gone when the server stops.

## Made-up Android phones

With `NEXGILE_DEV_RUNNERS=provider` each workspace of size `large` can start [phones](phone-apps.md) on any computer: the stack sets
`RUNNER_PHONES_ON_TRIAL=made-up`, and the workspace fetches small programs of `infra/dev/fake-android/` from the stack that answer as Google's emulator
and its bridge do. Turn on `cloud.phone_emulator` and accept the licence under **Settings, Workspaces**. An app for them is a few lines of JSON
(`MadeUpApp` in `infra/dev/fake-android/notes.ts`), so nothing of Android is built. `bun infra/runner/phone-smoke.ts --made-up --kills 30` checks a runner
image with them and kills it at random moments; without `--made-up` it does all of it with the real emulator, on a computer with `/dev/kvm`.

## A made-up company network

Workspaces reach systems of a company's own network through its relay
([inner-systems.md](inner-systems.md), MCH-12). `infra/dev/company-network.ts` is such a network on
your machine, with the real relay program in it:

```sh
bun infra/dev/company-network.ts --pair <code>   # the code of Settings > Connections > a relay
bun infra/dev/company-network.ts                 # later, with the relay that was paired before
```

| System | Name in a workspace | What it does |
|---|---|---|
| Packages | `packages.acme.internal`, and `registry.acme.internal` in its links | One made-up package each for npm (`@acme/prices`), pip (`acme-prices`), Maven (`com.acme:prices`) and NuGet (`Acme.Prices`). It wants a token, which only the relay has |
| Orders API | `api.acme.internal` | `/v2/orders` can be read. A `POST` would add one, and the relay's file does not let it through |
| Orders database | `orders-db.acme.internal` | A PostgreSQL from the programs on your machine (16 or later), with one login that only reads. Left out where there are none |
| Wiki | `wiki.acme.internal` | A page without encryption |
| Not in the relay's file | `secret.acme.internal` | It counts who reached it. That must stay nobody |

- The certificates are of an authority of its own, and everything listens on this machine alone, at
  free ports: a workspace calls `https://packages.acme.internal:<port>`, as the command prints it.
  With `--usual-ports` it listens at 443, 80 and 5432 of addresses of its own (127.0.2.x), where you
  are root on Linux and `/etc/hosts` has the lines that it prints.
- `--mirror` lets the package server pass on public packages, as such servers do. `--tools` gives
  Java, Maven and the .NET SDK at `/tools/` to a workspace without them (300 MB, fetched once from
  their makers and checked).
- `--server` names platform-api, else `http://127.0.0.1:4100`. `--folder` names another folder than
  `infra/.data/company-network`, which holds the relay's file, its secrets and its state.
- The switches `cloud.private_network`, `specs.knowledge_connected_sources` and
  `specs.knowledge_relay` must be on for the organisation.

`apps/web/e2e/network-systems.e2e.ts` and `network-systems-workspace.e2e.ts` run against it.

## Test GitHub App (`--github=app`)

For a manual check against real GitHub, each developer uses their own test App on their own
account: no shared secret, nobody to ask.

1. Open https://smee.io/new and keep the channel's address (`https://smee.io/<channel>`): it
   forwards your App's webhooks to your machine.
2. On GitHub: **Settings → Developer settings → GitHub Apps → New GitHub App**, and fill it in
   from `infra/dev/github-app-manifest.json`: a name of your own (`nexgile-dev-<your login>`),
   homepage `http://localhost:5180`, callback URL
   `http://localhost:5180/api/v1/git/github/callback` with "Request user authorization (OAuth)
   during installation" selected (GitHub then sends the person to the callback URL after the
   install, and no setup URL can be entered), webhook URL your smee channel, a webhook secret you
   choose (`openssl rand -hex 32`), the repository permissions and the events of the manifest, and
   "Only on this account". (`installation` and `installation_repositories` are not in the list:
   every App receives them.) docs/cloud/github-app.md has the full registration.
3. On the App's page: note the App ID, the slug (in its address) and the client ID; generate a
   client secret; generate a private key and save the `.pem` file outside the repository
   (`infra/.data/` is deleted by `cloud:reset`).
4. Install the App on a throwaway repository of yours.
5. In `infra/.env.local`: `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY_FILE` (the
   absolute path of the `.pem`), `GITHUB_APP_WEBHOOK_SECRET`, `GITHUB_APP_CLIENT_ID`,
   `GITHUB_APP_CLIENT_SECRET`, and `NEXGILE_DEV_WEBHOOK_PROXY_URL` (the smee channel).
6. `bun run cloud:dev --github=app`. The fake GitHub does not start, `GITHUB_API_URL` and
   `GITHUB_WEB_URL` become `https://api.github.com` and `https://github.com` (a GitHub Enterprise
   address you set is kept), and the `webhook-proxy` service forwards the channel to platform-api.

`cloud:dev --github=app` refuses to start while any of those values is still the fake App's, or the
key file is missing, and names each one. With your own values in `infra/.env.local`,
`--github=fake` still works: it uses the fake App's values and says so.

## Seeds

`infra/dev/seed/` holds the seeds; `cloud:dev` runs every seed that has not run on this data
folder yet, in dependency order, in two phases. A seed with `phase: 'backing'` holds data a host
service needs at startup: it runs right after the containers are healthy and the migrations ran,
before any host service starts, so it may use only the containers (it names no host service and
depends on no seed of the second phase; `cloud:dev` refuses one that does), and if it fails
`cloud:dev` stops before starting the host services. Today those are `object-storage-buckets`
(platform-api checks its buckets at startup, PLT-17, and stops without them), `release-site` and `backup-bucket`. Every other seed runs
after the host services are healthy, and may depend on a backing seed. Each runs once per data
folder and version: `infra/.data/seeded.json` records the name and version of each seed that ran,
so bumping a seed's `version` runs it again on existing data, and `cloud:reset` deletes the marker
with the data. A seed whose code does not exist yet (for example no `organizations` table before
PLT-04) is skipped with its reason and runs on the first start after that code lands; a seed
whose service is not running is skipped; a failed seed stops `cloud:dev` with exit 1 and runs
again next time. A seed that is safe to run again can also give a `present` check, asked when the
marker says it ran: when its data is gone, it runs again and its result says "its data was gone".
`object-storage-buckets` has one, so removing the S3 volume outside `cloud:reset` (for example
`docker volume rm nexgile-dev_s3data` or `docker volume prune`) seeds the buckets again on the next
start instead of leaving platform-api to stop with `object_storage_unusable`. The ready table ends
with one result per seed.

| Seed | What it creates | Issue |
|---|---|---|
| `github-fixtures` | the fake GitHub's fixture repositories `acme-dev/hello-world`, `acme-dev/specs-demo` and `globex-dev/secret-repo` in `infra/.data/git/`, checked through the fake (App JWT, installation token, `GET /installation/repositories`, the default branch over REST and `git ls-remote`); skipped with `--github=app` | OPS-01 |
| `runner-fake-llm` | the `stack-dev` workspace and the fake model connection of the host runner | OPS-01 |
| `object-storage-buckets` | PLT-17's buckets `nexgile-dev-objects` (versioning on) and `nexgile-dev-exports` (versioning off), public access blocked, CORS and lifecycle rules (below); runs before the host services (`phase: 'backing'`) | OPS-01 |
| `release-site` | the bucket `nexgile-dev-releases`, the stand-in for code.nexgile.com: anyone reads its files at `http://127.0.0.1:9500/nexgile-dev-releases/...`, while listing it and writing to it need the stack's key (below); runs before the host services | DSK-04 |
| `backup-bucket` | the bucket `nexgile-dev-backups`, the stand-in for the backup account's bucket: Object Lock in compliance mode for 1 day, and `s3.json`'s identity `backup-writer` (key `nexgile-backup`) may only write to it ([backups.md](backups.md#the-daily-dump)); runs before the host services | OPS-06 |
| `orgs-and-members` | the organisation Acme Dev and its five people (below) | PLT-04 |
| `github-installation` | the fake's installation 1001 (`acme-dev`) attached to Acme Dev with its two repositories, and a sync job queued; after `orgs-and-members` and `github-fixtures`; skipped with `--github=app` | PLT-05 |
| `spec-project` | the spec project "Specs demo" (key `NEX`, visible to Acme Dev) with its people and the spec `demo` (below); after `orgs-and-members` | SPC-01 |
| `spec-work-items` | the work items `NEX-1` to `NEX-5` of the spec `demo`, one for each of its task lines 1, 2, 2.1, 2.2 and 3 (below); after `spec-project` | SPC-10 |
| `isolation-fixtures` | the organisation Globex Dev with `owner@globex.test` (owner), `member@globex.test` (editor) and `viewer@globex.test` (viewer), the fake's installation 1002 (`globex-dev/secret-repo`) attached to it, and `CANARY.txt` with a random value in that repository (kept in `infra/.data/isolation/canary.json`); after `orgs-and-members`, `github-fixtures` and `github-installation`; with `--github=app` only the organisation and its people. See [tenant-isolation-tests.md](../security/tenant-isolation-tests.md) | OPS-12 |

**`github-fixtures`.** Each fixture repository is one commit built from its folder in
`infra/dev/fixtures/` with a fixed author and date, so its commit id is the same on every machine.
A missing repository is built; one whose default branch no longer contains the fixture commit
(its folder changed since) is built again, and branches pushed to it are gone; one that contains
it keeps what you pushed and merged. The log names each repository, its default branch's commit
and its clone URL.

**`github-installation`** reads installation 1001 and its repositories from the running fake (App
JWT, an installation token, `GET /installation/repositories`) and writes them as the install flow
would: the `git_installations` row of Acme Dev (or its details refreshed), the `repositories`
rows (a repository the installation no longer reaches is marked removed), and a
`github.repositories.sync` job so the worker syncs it again its own way. An installation attached
to another organisation is left alone (the log says so). It writes no token anywhere.

**Trying the install flow by hand.** Signed in as `admin@acme.test` (or the owner), start an install
for Acme Dev (`POST /api/v1/orgs/<id>/git/github/install`, or the Git settings page once WEB-04
lands) and open the `url` it answers with `&installation=1003` added: the fake's install page sends
the browser straight back to the callback, which attaches `acme-sandbox` and its repository and
lands on `/o/acme-dev/settings/git?installed=1`. [github-app.md](github-app.md) has the whole flow
and its refusals.

**`spec-project`** gives Acme Dev the project "Specs demo" (key `NEX`, visibility `organisation`): `owner@acme.test`
is its owner, `editor@acme.test` an Editor, `member@acme.test` a Commenter and `viewer@acme.test` a Viewer (the
organisation's owner and admin act as Admin, [docs/specs/roles.md](../specs/roles.md)). Its feature spec `demo` (flow
`requirements-first`) has the starter `requirements.md` and `design.md` and, as `tasks.md`,
`infra/dev/seed/spec-project/demo-tasks.md` (tasks 1, 2, 2.1, 2.2 and 3). When `github-installation` has run, the
project also gets `acme-dev/specs-demo` (folders `.nexgile/specs` and `.nexgile/steering`); otherwise the log says
that row was skipped. The seed calls the specs service functions the API calls, so the rows, versions, activity and
audit rows are the API's. Signed in as `member@acme.test`, `GET /api/v1/orgs/<acme-dev id>/spec-projects/by-key/NEX`
shows `myRole: 'commenter'`. Running it again adds nothing.

**`spec-work-items`** turns the task lines of the `demo` spec into work items with SPC-10's generation, as
`owner@acme.test` (the same code as the **Create work items** button): `NEX-1` (task 1, Ready), `NEX-2` (task 2,
Ready), `NEX-3` (task 2.1, Done, under `NEX-2`), `NEX-4` (task 2.2, Ready, under `NEX-2`) and `NEX-5` (task 3, In
progress), and an `_Item:` line under each task in the live `tasks.md`. It starts a co-editing service of its own for
the run, so platform-api's instances get the change as from any other instance. Open
`http://localhost:5180/o/acme-dev/specs/NEX/items` to see them. Running it again adds nothing; it is skipped until the
`work_items` table exists ([docs/specs/work-items.md](../specs/work-items.md)).

**`object-storage-buckets`** sets PLT-17 step 10's bucket settings that a local server can hold.
Running it again keeps the buckets and their objects. platform-api uses them through its `s3` driver
([object-storage.md](object-storage.md)); without them it stops at startup with
`object_storage_unusable`, naming the missing bucket, which is why this seed runs before the host
services (on a fresh data folder, and after `cloud:reset`).

**`release-site`** makes the bucket `nexgile-dev-releases`. It stands in for code.nexgile.com,
whose real host waits on the owner (#580). A release is published to it with `publish.ts` and
`NEXGILE_RELEASES_S3_ENDPOINT`, and an installed app updates from it with `NEXGILE_SITE_URL`
(docs/release.md "Rehearsing a release on the local stack"). As CloudFront serves the real site,
anyone may read its files. `infra/dev/s3/s3.json` gives the identity `anonymous` the single action
`Read:nexgile-dev-releases`, so the other buckets stay closed. Listing the bucket and writing to it
need the stack's key, as the real bucket is private behind Origin Access Control. The seed checks
all three with requests that carry no key (a missing file answers 404, a listing and a write 403),
and fails with what to change when one is answered otherwise. It has a `present` check, like
`object-storage-buckets`. Running it again keeps what was published.

| Bucket | Versioning | CORS (from `PLATFORM_PUBLIC_URL`'s origin, `http://localhost:5180`, only) | Lifecycle |
|---|---|---|---|
| `nexgile-dev-objects` | on | `PUT`, header `content-type`, exposes `ETag` | abort incomplete multipart uploads after 1 day; expire non-current versions after 35 days |
| `nexgile-dev-exports` | off | `PUT` and `GET`, header `content-type`, exposes `ETag`, `Content-Length`, `Content-Type`, `Content-Disposition` | abort incomplete multipart uploads after 1 day; expire objects after 8 days |

Public access: the seed sets all four settings of `PutPublicAccessBlock` (SeaweedFS 4.55 holds
them; a server without that call gets a log line instead), and checks that an anonymous request on
each bucket gets 403 either way. A refused
versioning or CORS call, or an anonymous request that is not refused, fails the seed. A lifecycle
rule the server refuses is a warning naming the rule (the seed tries the rules together, then one
by one), and PLT-17's `storage.ts check` reports it as a warning in development. SeaweedFS 4.55
accepts all four rules.

**Development people.** `infra/dev/seed/users.json` lists the eight people of the development
sign-in, all on the reserved `.test` domain: `owner@acme.test`, `admin@acme.test`,
`editor@acme.test`, `member@acme.test` and `viewer@acme.test` (organisation "Acme Dev"), and
`owner@globex.test`, `member@globex.test` and `viewer@globex.test` (organisation "Globex Dev").
The `dev-oidc` service (PLT-03) lists them on its picker page (no password), and the seeds that
create memberships (PLT-04, OPS-12) read the same file, so the picker and the database never
disagree. The `orgs-and-members` seed (PLT-04) creates "Acme Dev" (`acme-dev`) with the five Acme people: owner,
admin, two editors (`editor@` and `member@`) and a viewer, with the identities the development sign-in gives them
([organisations-and-roles.md](organisations-and-roles.md#development-data)).

Reserved names, so everyone seeds the same data: `orgs-and-members` (PLT-04), `github-installation`
(PLT-05), `workspace` (PLT-07), `spec-project` (SPC-01), `spec-work-items` (SPC-10),
`isolation-fixtures` (OPS-12). Add a seed: write `infra/dev/seed/<name>.ts` exporting a `DevSeed`
and add it to `SEEDS` in `infra/dev/seed/index.ts`; give it `phase: 'backing'` only when a host
service cannot start without its data.

## Data and reset

Everything the stack writes on the host lives under the git-ignored `infra/.data/` (logs
included): `logs/` (one `<service id>.log` per host service and `compose.log`, the
`docker compose logs` of postgres, mail and s3, written when a command stops; CI uploads this
folder), `pids/`, `runner-1/`, `fake-github/`, `git/` and `seeded.json`. The database and the
object store live in the Docker volumes `nexgile-dev_pgdata` and `nexgile-dev_s3data`, the local
telemetry (`--profile=otel`) in `nexgile-dev_oteldata`.

`bun run cloud:reset --yes` stops everything, deletes the volumes and `infra/.data/`, and starts
again from the seeded state. It keeps `infra/.env.local` and never touches `~/.nexgile-opencode`.
`cloud:down` and `cloud:reset` turn on every profile `infra/compose.yaml` declares, so the `otel`
container stops with the rest and its volume goes with `--yes`.

## Local telemetry (`--profile=otel`, OPS-04)

`bun run cloud:dev --profile=otel` adds the `otel` container: `grafana/otel-lgtm` (pinned by
digest), one container with the OpenTelemetry Collector (contrib), Prometheus, Tempo, Loki and
Grafana. The ready table shows `otel  http://127.0.0.1:3300, OTLP http://127.0.0.1:4318`. The dashboards of
`infra/observability/dashboards` are in its folder "Nexgile".

| What | Where it comes from | Where to look in Grafana (`http://127.0.0.1:3300`, no sign-in) |
|---|---|---|
| platform-api's request spans | `NEXGILE_OTEL_ENABLED=1` and `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318`, set for platform-api only (PLT-01 step 13) | Explore → Tempo, service `nexgile-platform-api`; a request's trace id is the `trace_id` of its log line |
| platform-api's metrics | the collector scrapes the internal listener's `/metrics` every 5 s with `PLATFORM_METRICS_TOKEN` from `infra/.env.local` | Explore → Prometheus, for example `http_requests_total`, job `nexgile-platform-api` |
| the host runner's metrics and spans | `NEXGILE_RUNNER_OTLP_ENDPOINT=http://127.0.0.1:4318` (RUN-12), exported every 15 s | Prometheus, `service_name="nexgile-runner"`; Tempo, `rpc <namespace>` spans |
| every host service's log lines | the collector reads `infra/.data/logs/*.log` (mounted read-only) from the end; JSON lines become structured (their fields are filterable), other lines are named `cloud-dev/<file>` | Explore → Loki, `{service_name="nexgile-platform-api"} \| request_id = "<id>"` |

With the profile on, platform-api writes JSON lines (`PLATFORM_LOG_FORMAT=json`) whatever
`infra/.env.local` says, because the collector reads them. Before anything is stored the collector
deletes the attributes on OPS-04's PII list and masks email addresses, GitHub tokens, `sk-` keys,
`Bearer` values and JWTs in log text and in log and span attributes
(`infra/observability/collector/local.yaml`); the services already redact, this is the second line.

`bun run infra/observability/local-check.ts` checks the whole path: it sends one request to
`http://localhost:5180/api/v1/does-not-exist` with a fresh `traceparent` and waits for that
request's span in Tempo, its access line in Loki and the `http_requests_total{route="unmatched"}`
count in Prometheus, printing how long each took (OPS-04's acceptance: within a minute).

On Docker Engine for Linux, `host.docker.internal` in a container is the host's address on
Docker's bridge network, where the internal listener (bound to 127.0.0.1) cannot be reached, so
`container-gateway` relays port 4101 from that address, as in provider mode (`otel profile: ...`
in the output says so). Docker Desktop forwards `host.docker.internal` itself. Ports 4318 and 3300
must be free (the doctor checks them only with the profile); move them with
`NEXGILE_DEV_OTLP_PORT` and `NEXGILE_DEV_GRAFANA_PORT`.

## Testing the stack

```bash
bun test scripts/cloud-dev infra/dev
NEXGILE_DEV_STACK_TESTS=1 bun test scripts/cloud-dev/__tests__/stack.integration.test.ts
```

The first runs the unit tests of the commands, the services, the seeds, the fake GitHub (with
the real `gh` CLI when it is installed: `gh-cli.test.ts` prints its version, and skips with the
reason without `gh` or `openssl`, and on macOS and Windows, where `gh` reads the system
certificate store instead of `SSL_CERT_FILE`) and `container-gateway`; it needs no Docker.

The second needs Docker and resets this checkout's stack (it deletes `infra/.data/`; your
`infra/.env.local` is kept), so it runs only with `NEXGILE_DEV_STACK_TESTS=1`. In order:
`cloud:dev --detach`, `cloud:status` and every health check, a clone of `acme-dev/hello-world`
through the fake GitHub and a pushed branch, both buckets with versioning and CORS, from a page on
`http://localhost:5180` (Chromium through Playwright) a signed `PUT` to each bucket and a signed
`GET` from `exports` while another origin is refused and an anonymous `GET` gets 403, an email
through Mailpit, `cloud:reset --yes` back to the seeded state in under 60 s (the pushed branch is
gone), and `cloud:down` with none of the host ports still listening. It needs Chromium for
Playwright once: `bunx playwright install chromium`.

## Web e2e

The web app's Playwright suite runs against this stack (WEB-11; apps/web/e2e/README.md has the
fixtures, tags and conventions):

```bash
bunx playwright install --with-deps chromium firefox webkit   # once
bun run cloud:dev                                   # optional, in another terminal
bun run test:e2e:web                                # Chromium, Firefox and WebKit
bun run test:e2e:web -- --project=webkit --grep @smoke
```

Without a running stack the command starts `cloud:dev` itself and stops it at the end; with one
it reuses it. Its global setup waits for platform-api's `/healthz`, the seeds and a healthy
`cloud:status` before the first test. Each test makes its own organisation (`E2E <worker> <hex>`)
and deletes it at its end; the run fails if one is left. The stack's
`PLATFORM_RATE_LIMIT_FACTOR=100` (`infra/.env.example`) keeps the suite's many sign-ins and
organisations under the rate limits; platform-api refuses any other value than 1 outside
development and test. The suite's addresses come from `NEXGILE_E2E_WEB_URL`, `NEXGILE_E2E_API_URL`,
`NEXGILE_E2E_FAKE_LLM_URL` and the other `NEXGILE_E2E_*_URL` variables (`apps/web/e2e/support/stack.ts`),
with this stack's ports as defaults; the web address must be on `localhost`, the host of
`PLATFORM_PUBLIC_URL`, or the session cookie is not sent.

WEB-01's development-runner suite (`bun run test:e2e:web:dev-runner`) uses the same ports 9100,
9101 and 5180: run `bun run cloud:down` first. CI (`.github/workflows/web-e2e.yml`) runs that
suite, then `cloud:dev --detach` and this one, and uploads `infra/.data/logs/` with the reports.

## Troubleshooting

- **A port is in use.** The doctor names the port and what the stack runs there. Find the other
  program with `lsof -iTCP:<port> -sTCP:LISTEN` (Linux and macOS), stop it, or move the stack's
  port with its `NEXGILE_DEV_*_PORT` variable in `infra/.env.local`.
- **Docker is not running.** Start Docker Desktop, or `sudo systemctl start docker` on Linux.
  "permission denied ... docker.sock" on Linux: add yourself to the `docker` group
  (`sudo usermod -aG docker $USER`) and log in again.
- **WSL path.** "the repository is under /mnt/c": clone it again inside the Linux file system
  (`cd ~ && mkdir -p src && cd src && git clone ...`).
- **"no HTTPS listener for gh" in the ready table.** `openssl` is missing, so the fake GitHub
  made no certificate for `gh`; install it (`apt install openssl`, `brew install openssl`, or Git
  for Windows' copy) and run `cloud:dev` again. Everything but `gh` works without it.
- **`cloud:dev --github=app` stopped.** It lists each `GITHUB_APP_*` value that is still the fake
  App's or missing: fill them in from your test App ("Test GitHub App").
- **`cloud:dev webhook` says platform-api did not take it.** Its signature check (PLT-05) refused
  the delivery, or platform-api is not running (`cloud:status`).
- **Apple silicon images.** Every image is a multi-architecture index, so Docker pulls the `arm64`
  variant. If an image runs under emulation (very slow), check `docker version` reports
  `linux/arm64` and that Docker Desktop's "Use Rosetta" setting is not forcing `amd64`.
- **Image pulls fail with 429 Too Many Requests.** Docker Hub limits anonymous pulls per address.
  Sign in with `docker login`, or wait and run `bun run cloud:dev` again.
- **"The stack's host services are already running".** Another `cloud:dev` (or a detached one)
  still runs them: `bun run cloud:status` shows them, `bun run cloud:down` stops them.
- **`NEXGILE_DEV_RUNNERS=provider` stopped with "cannot find the gateway of Docker's bridge
  network".** Docker Engine has no `bridge` network gateway to read: set `NEXGILE_DEV_CONTAINER_HOST`
  in `infra/.env.local` to the address `host.docker.internal` resolves to in a container
  (`docker run --rm --add-host host.docker.internal:host-gateway busybox getent hosts host.docker.internal`).
- **A host service fails to start.** `cloud:dev` printed its last 50 log lines; the full log is
  `infra/.data/logs/<service id>.log`. For the runner, the first start also builds the agent
  subprocess (`bun run server:build:subprocess`); its output is in the same log.
- **An agent stops at once with "Its process ended unexpectedly (signal SIGABRT)".** Docker gives every runner the same
  user id, and the kernel counts the processes and threads of a user id over all containers. While a build in one workspace
  runs about 900 threads or more, an agent of a smaller workspace cannot start one. Wait for the build, or stop that
  workspace, and send the message again. A runner in a user namespace or a virtual machine of its own is not affected
  (`apps/cloud-runner/README.md`, "Processes").
- **A backing service never turns healthy.** `cloud:dev` prints that service's last 50 log lines;
  the full logs are in `infra/.data/logs/compose.log`. `bun run cloud:reset --yes` starts from
  empty volumes.
