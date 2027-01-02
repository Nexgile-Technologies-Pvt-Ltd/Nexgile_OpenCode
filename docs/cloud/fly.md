# Staging on Fly.io

Staging runs on Fly.io, behind Cloudflare ([ADR 0015](../adr/0015-fly-and-cloudflare-hosting.md), the owner's request of
2026-12-17). This page says what exists there and how to work on it. The four clouds of D2 and their OpenTofu modules
([infrastructure.md](infrastructure.md)) stay in the repository; staging no longer uses them.

Everything is in Fly.io's organisation `personal`, region `iad` (Ashburn, Virginia), and is made with `flyctl` from the
files under `infra/fly/staging`. Nothing here is made by OpenTofu.

Staging moved here from AWS on 17 December 2026; [the record of the move](#the-move-from-aws-17-december-2026) is at
the end of this page.

## What exists

| Fly.io app | What it is | Files | Reachable from |
| --- | --- | --- | --- |
| `nexgile-staging-db` | PostgreSQL 16 on one Machine (2 shared vCPUs, 4 GB) with one 40 GB volume | `infra/fly/staging/db` | The organisation's private network, at `nexgile-staging-db.internal:5432`, and since 18 December 2026 the internet, at `nexgile-staging-db.fly.dev:5432` ([The database's public address](#the-databases-public-address)) |
| `nexgile-staging-db-relay` | The database's public port again, on port 443, for a machine that can only send HTTPS out: one Machine (1 shared vCPU, 256 MB), stopped while nobody is connected | `infra/fly/staging/db-relay` | The internet, at `nexgile-staging-db-relay.fly.dev` ([The relay on port 443](#the-relay-on-port-443)) |
| `nexgile-staging-api` | platform-api (roles `api` and `worker`) on one Machine (2 shared vCPUs, 2 GB), from `infra/Dockerfile.api` | `infra/fly/staging/api/fly.toml` | Cloudflare, at `nexgile-staging-api.fly.dev`, with the edge secret |
| `nexgile-staging-migrate` | The migration task: no Machine of its own, one secret | `infra/fly/staging/migrate/fly.toml` | Nothing |
| `nexgile-staging-runners` | One Machine and one volume for each workspace, made by platform-api ([Runners](#runners) below); the runner image's registry | `infra/fly/staging/runners` | platform-api only, on the private network. No public address |
| `nexgile-staging-egress` | One egress gateway Machine for each running workspace | The same | Its own runner only. No public address |
| `nexgile-dev-runners`, `nexgile-dev-egress`, `nexgile-dev-relay` | Not staging: the workspaces of developers' machines and their relay, on a private network of their own ([Developers' workspaces](#developers-workspaces) below) | `infra/fly/dev/relay`, `infra/dev/fly-workspaces.env` | The relay: the internet, with its token. The other two: the relay only |
| `nexgile-staging-studio-runtime` | Studio's test Runtime, "the sandbox": one Machine (1 shared vCPU, 2 GB) with a 1 GB volume, which holds the Runtime, a PostgreSQL of its own and made-up business systems ([Studio's test Runtime](#studios-test-runtime) below) | `infra/fly/staging/studio-runtime` | Nothing: it has no public address and is on a private network of its own. It calls Studio |

| Cloudflare Worker | What it is | Files | Answers at |
| --- | --- | --- | --- |
| `nexgile-staging-app` | The web app's files, and the API's paths passed to `nexgile-staging-api` | `infra/cloudflare/staging/app/wrangler.jsonc` | `app.staging.nexgileaidynamics.com` |
| `nexgile-staging-frames` | The frames' files, and nothing else | `infra/cloudflare/staging/frames/wrangler.jsonc` | `frames.staging.nexgileaicore.com` |
| `nexgile-staging-previews` | Everything passed to platform-api's previews door; not deployed yet ([Preview addresses](#preview-addresses) below) | `infra/cloudflare/staging/previews/wrangler.jsonc` | every name below a domain of its own |

All run the same code, `infra/cloudflare/worker/site.ts` ([The edge](#the-edge-cloudflare) below).

| Tigris bucket | What it holds | Made with |
| --- | --- | --- |
| `nexgile-staging-objects` | Uploads and attachments | `fly storage create --org personal --name <bucket>` |
| `nexgile-staging-exports` | Exports, for 8 days | The same |

Tigris is Fly.io's S3-compatible object storage, billed through Fly.io ([Object storage](#object-storage) below).

`NEXGILE_CLOUD=fly` names the runner provider `fly-machines`. While none of its settings is given, platform-api starts
without a provider: creating or starting a workspace answers 503 `unavailable` (`runner_provider_not_configured`),
and the startup line shows `runner_provider_pending: "fly-machines"`.

## The database

- **The server.** The Docker official `postgres` image, pinned by tag and digest in `infra/fly/staging/db/Dockerfile`,
  with the extension pgvector copied from the image `pgvector/pgvector` ([below](#search-by-meaning)) and this folder's `postgresql.conf` and `pg_hba.conf`. The settings that change what a query returns
  (`default_text_search_config`, `TimeZone`, `DateStyle`, the `lc_*` settings, `default_toast_compression`) are the
  values RDS had. The database `nexgile` is UTF8 with collation `en_US.UTF-8`, as on RDS, and the cluster has data
  checksums.
- **Who may connect.** Every network connection needs TLS and a SCRAM-SHA-256 password (`hostssl` lines only, which is
  what `rds.force_ssl` did). The superuser `postgres` cannot connect over the network at all: only from inside the
  Machine, as the operating system's `postgres` user (`fly ssh console -a nexgile-staging-db`, then
  `gosu postgres psql`). The service's four roles are accepted from Fly.io's private network only (`fdaa::/16`) and
  refused from anywhere else. From the internet only the two developers' logins are accepted
  ([below](#the-databases-public-address)). `pg_hba.conf` in this folder holds these rules, and
  `scripts/__tests__/local-dev.test.ts` reads them.
- **Roles.** The four roles of [database.md](database.md) are made by `infra/db/bootstrap-roles.sql`, run as the
  superuser. The database is owned by `nexgile_admin`, a role without a login that stands where RDS's admin user stood,
  so ownership and grants are the same as before.
- **TLS.** The server's certificate (`infra/fly/staging/db/server.crt`, good until 17 December 2029) is signed by a
  certificate authority made for this server alone, whose public half is `infra/fly/staging/db/ca.crt`. The
  authority's key was deleted after signing, so a new server certificate needs a new authority; the server's key is an
  app secret. The certificate names `nexgile-staging-db.fly.dev`, `nexgile-staging-db.internal` and
  `nexgile-staging-db.flycast`. Developers connect with `sslmode=verify-full` against `ca.crt`, which checks the
  server's identity. The service still connects with `sslmode=require`, as it did on AWS: encrypted, but the server's
  identity is not checked; its traffic runs inside Fly.io's private network, which is WireGuard between hosts.
- **Copies.** A volume lives on one physical server. Fly.io takes a snapshot of it every day and keeps 5
  (`snapshot_retention` in `fly.toml`). There is no standby and no point-in-time restore: a mistake can be undone to the
  last snapshot at best. Take a dump before anything risky (below).
- **Updates.** A new minor version is a new tag and digest in the Dockerfile and a deploy. A new major version is a dump
  and a restore.

Its secrets (`fly secrets list -a nexgile-staging-db`): `POSTGRES_PASSWORD` (the superuser's, used once by the image
when the volume is empty; nothing connects with it), `NEXGILE_DB_TLS_CERT_B64` and `NEXGILE_DB_TLS_KEY_B64`.

### A dump, and a restore

Inside the Machine, as the superuser (a dump by a role that row-level security applies to would be short):

```sh
fly ssh console -a nexgile-staging-db -C "gosu postgres pg_dump --format=custom --no-sync -d nexgile -f /data/import/nexgile.dump"
fly ssh sftp get /data/import/nexgile.dump ./nexgile.dump -a nexgile-staging-db
```

A restore into an empty server: run `infra/db/bootstrap-roles.sql`, drop the empty database it makes, then
`gosu postgres pg_restore --create --dbname=postgres --exit-on-error <file>`, and set the roles' passwords again.

### Search by meaning

[Search by meaning](database.md#search-by-meaning) needs pgvector in the server's image and in the database. The image
has it since LNG-1. The database gets it once, after the first deploy of that image:

1. Give the service room first. Its Machine has 2 shared processors and 2 GB, and the model takes up to 950 MB for new
   passages and as much again for questions: `fly scale memory 4096 -a nexgile-staging-api`. A shared processor is slowed
   down after hours of full work, so let files from before take little of it: `KNOWLEDGE_EMBED_FILL_PERCENT = '5'` in the
   service's `fly.toml`. Without more memory nothing breaks: the model is not started with less than 800 MB free, and
   Knowledge is searched by words (`knowledge.embed_unavailable` in the log).
2. Take a dump ([above](#a-dump-and-a-restore)), then deploy the database with the command at the top of
   `infra/fly/staging/db/Dockerfile`. The Machine restarts, and the service reconnects by itself.
3. Create the extension as the superuser, inside the Machine:

   ```sh
   fly ssh console -a nexgile-staging-db -C "gosu postgres psql -d nexgile -c 'create extension if not exists vector'"
   ```

4. Deploy the service (its migration task makes the index) and look for `vector_ready` in its log. Vectors follow in the
   background (`knowledge.embedded`).

Until then the service logs `vector_missing` at each start, and Knowledge is searched by words.

### The database's public address

Since 18 December 2026 the database answers on the internet, at `nexgile-staging-db.fly.dev:5432` (a dedicated IPv4
address, US$2 a month, and a dedicated IPv6 address), and two connection strings for it are in the repository, in
`infra/dev/staging-db.env`, with staging's master key. This is the owner's decision of that day, made so that a
developer's machine needs no database of its own: `bun run local:dev` runs platform-api and the web app against
staging's data ([local-stack.md](local-stack.md#without-docker), `CLAUDE.md`). The Machine and its volume were made
larger for it the same day (from 1 shared vCPU, 1 GB and 10 GB).

It sets aside two rules that hold everywhere else in these documents: a database has no public address, and no secret
is in the repository. What that means:

- **Anyone who can read the repository can read and change staging's data**: the accounts of the people who use
  staging, their sessions, and the AI and Git credentials they stored. Those are encrypted with the master key, and the
  master key is in the same file. Keep the repository private, and keep real customer data out of staging.
- **What a developer changes locally changes on staging**, for everyone.

What limits it:

- **Two logins of their own.** `nexgile_dev_app` and `nexgile_dev_system` act as the roles `nexgile_app` and
  `nexgile_system` (`SET ROLE` at login) and are nothing else: no superuser, no `CREATEROLE`, no `CREATEDB`, no right to
  change the schema, 40 connections each. Row-level security applies to them as it does to the service, which means
  the system login reads every organisation's rows, as the service's system role does. The service's
  own roles, the migrator, the backup role and the superuser are refused from the internet, so the service's passwords
  are not in the repository and are worth nothing from outside.
- **TLS with the server's identity checked** (`sslmode=verify-full` against `ca.crt`), and SCRAM-SHA-256 passwords.
  `local:dev` refuses a connection string without `verify-full`.
- **A local API runs no migration and no background job.** It has the role `api` only (`PLATFORM_ROLE`), at most 5
  connections for each of its two pools (`DATABASE_POOL_MAX`), no runner provider and no mail server.

Fly.io passes port 5432 straight to PostgreSQL (`[[services]]` in `fly.toml`, no handler), so TLS ends at the server
itself. Connections from the internet arrive from the proxy's private IPv4 addresses (`172.16.x` and `172.19.x` were
seen), not from `fdaa::/16`, which is how `pg_hba.conf` tells the service from everyone else.

To cut the developers' access without touching the service, as the superuser inside the Machine:

```sql
ALTER ROLE nexgile_dev_app NOLOGIN;
ALTER ROLE nexgile_dev_system NOLOGIN;
```

A new password for each (`ALTER ROLE ... PASSWORD`, sent as a SCRAM-SHA-256 hash) and a new
`infra/dev/staging-db.env` does the same for everyone who has an old checkout. To take the address away altogether,
remove `[[services]]` from `fly.toml`, deploy, and release the two addresses (`fly ips list -a nexgile-staging-db`,
`fly ips release`). If the repository was read by someone who should not have, also rotate the master key
([secrets-and-keys.md](secrets-and-keys.md)) and ask the people who stored credentials on staging to replace them.

The test people the development seeds write (`owner@acme.test` and seven more, in `acme-dev` and `globex-dev`) are in
staging's database since that day, each with a fixed API token that `CLAUDE.md` lists. The tokens work on staging's
public API too. They are for automated tests; `bun run local:dev seed` writes them again.

### The relay on port 443

Some machines cannot open port 5432 at all. A Claude Code web session is one: its container sends HTTPS out through a
proxy and nothing else, and a connection to the database's port is refused there (seen on 18 December 2026). An office
network that closes the port is another. For those, `nexgile-staging-db-relay` answers at
`https://nexgile-staging-db-relay.fly.dev` and passes a stream on to the database's public port. It is one Machine
(1 shared vCPU, 256 MB, about US$2 a month if it never stopped) that stops while nobody is connected and starts at the
next request. The owner decided on it on 18 December 2026, so that a cloud session works on staging's data as a
developer's machine does.

It opens nothing that the public port does not open:

- **One address.** Every stream goes to `nexgile-staging-db.fly.dev:5432`, which `fly.toml` sets. No request can name
  another (`server.ts`; a test holds the file, `fly.toml` and `infra/dev/staging-db.env` together).
- **No secret.** The relay has no password, no key and no Fly.io secret. The client runs PostgreSQL's TLS through it
  and checks the server's certificate against `ca.crt` and the database's name itself, as `sslmode=verify-full` does.
  The relay, and any proxy on the way, passes ciphertext.
- **The same logins.** The relay's connections arrive at the database from the internet side, like anyone's. So
  `pg_hba.conf` refuses the service's own roles, the migrator, the backup role and the superuser there before any
  password, and asks only the two developers' logins for theirs (checked through the relay on 18 December 2026).
- **A network of its own.** The app is on a private network of its own (`--network nexgile-staging-db-relay`), not the
  organisation's, so it reaches nothing of staging but public addresses.
- **Limits.** 160 streams at once and 60 from one address; a polled stream that nobody asks about for 60 seconds is
  closed.

A client reaches it in one of two ways: a WebSocket (`/v1/pg`), or plain HTTPS requests (`/v1/poll/...`) for a proxy
that passes no WebSocket. `bun run local:dev` picks a route by itself (`scripts/local-dev-tunnel.ts`): the database's
own port; then, when the machine names an HTTPS proxy, a tunnel through it to port 5432; then the relay by WebSocket;
then the relay by HTTPS requests. Where it does not use the port, it listens on `127.0.0.1:4102`, runs the TLS with the
database itself and gives platform-api that address. `bun run local:dev probe` shows which route works on a machine
and why each other one did not.

A Claude Code web session reaches a host only when its environment's network access allows it. `fly.dev` is not on
the default list: with **Limited**, add `nexgile-staging-db-relay.fly.dev` (and `app.staging.nexgileaidynamics.com`
for staging itself) under "Allowed domains".

What it does not show: the database's log names Fly.io's proxy as the client of every connection from the internet,
through the relay or not. The relay's own log (`fly logs -a nexgile-staging-db-relay`) has each stream's caller
address and byte counts, never the bytes.

Cutting the developers off, as above, ends the relay's use too: it has no access of its own. To take the relay away,
`fly apps destroy nexgile-staging-db-relay` and remove `DATABASE_RELAY_URL` from `infra/dev/staging-db.env`.

To deploy it, from its folder (the build context):

```sh
cd infra/fly/staging/db-relay && fly deploy --remote-only --ha=false
```

What was run, on 18 December 2026: from a Windows machine behind a proxy of that kind (CONNECT to port 443 only, with
credentials), with the database's own port left out, all of `local:dev` came up through the relay by WebSocket, and
again, forced, by HTTPS requests; an API call took about 0.35 s either way. Not yet run: the same inside a real
Claude Code web session.

## The service

`infra/fly/staging/api/fly.toml` holds every setting that is not a secret. The secrets are app secrets of
`nexgile-staging-api`, given as environment variables (platform-api reads each secret from `<NAME>` or `<NAME>_FILE`):

| Secret | What it is |
| --- | --- |
| `DATABASE_URL`, `DATABASE_SYSTEM_URL` | The URLs of `nexgile_app` and `nexgile_system`, with `sslmode=require` |
| `PLATFORM_MASTER_KEY` | The local key provider's master key. It wraps every organisation's key: losing it loses every stored secret |
| `PLATFORM_UNSUBSCRIBE_KEY` | Signs unsubscribe links, and seals the confirmed rules in exported `sources.json` files ([rule-evidence.md](../specs/rule-evidence.md#in-a-repository)) and [signatures](../specs/signatures.md) |
| `PLATFORM_EDGE_SECRET` | What Cloudflare sends in `X-Nexgile-Edge-Secret` (below) |
| `PLATFORM_INBOUND_MAIL_SECRET` | What the mail Worker sends in `X-Nexgile-Mail-Secret` ([Emails to projects](#emails-to-projects)); not set yet |
| `PLATFORM_METRICS_TOKEN`, `PLATFORM_OPERATOR_TOKEN` | The internal listener's metrics and the operator routes |
| `PLATFORM_SMTP_URL` | The mail server ([Email](#email) below) |
| `OBJECT_STORAGE_ACCESS_KEY_ID`, `OBJECT_STORAGE_SECRET_ACCESS_KEY` | The one Tigris key that may use both buckets ([Object storage](#object-storage) below) |
| `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET`, `GITHUB_APP_CLIENT_SECRET` | The GitHub App `nexgile-staging` |

`nexgile-staging-migrate` holds one secret, `DATABASE_URL`, the URL of `nexgile_migrator`. The service never has it.

A secret is set from a file or from standard input, never on a command line:

```sh
fly secrets import -a nexgile-staging-api < <file of NAME=value lines made under umask 077>
```

### The edge secret

`nexgile-staging-api.fly.dev` is a public address, and Fly.io has no list of allowed callers for it. So Cloudflare sends
`X-Nexgile-Edge-Secret`, and the public listener answers 403 to every request without it, WebSocket upgrades included,
before any route reads the request ([platform-api.md](platform-api.md), `PLATFORM_EDGE_SECRET`). Only `GET /healthz` and
`GET /readyz` pass without it: Fly.io's health check calls the Machine directly.

To rotate it: set the new value as `PLATFORM_EDGE_SECRET` and the old one as `PLATFORM_EDGE_SECRET_PREVIOUS`, change
Cloudflare's copy, then unset `PLATFORM_EDGE_SECRET_PREVIOUS`.

### Deploying

From the repository root, with the commit to deploy checked out:

1. `bun scripts/deploy/open-pages.ts --base-ref <the commit that staging runs>`: whether the pages and workspaces that
   are open can go on asking and reading ([what it looks at](deploy.md#migrations-forward-from-the-previous-release)).
2. Migrations, as `nexgile_migrator`, in a one-off Machine of `nexgile-staging-migrate` (the command is at the top of
   `infra/fly/staging/migrate/fly.toml`).
3. The service: the `fly deploy` command at the top of `infra/fly/staging/api/fly.toml`. Fly.io builds the image on its
   own builder, so no local Docker is needed, and replaces the Machine once `/readyz` answers.

## Runners

Workspaces run as Fly Machines, made by platform-api's `fly-machines` runner provider
(`apps/platform-api/src/modules/runners/providers/fly-machines-host.ts`): a fifth binding of OPS-11's `RunnerHost`,
under the same `HostedRunnerProvider` as the Kubernetes one ([runner-hosting.md](runner-hosting.md)). A Machine is a
Firecracker microVM with a kernel of its own, so a workspace gets no cluster, no node and no pod:

| For each workspace | Where | What it is |
| --- | --- | --- |
| A volume `ws_<base32 of the workspace id>` | `nexgile-staging-runners` | The workspace's `/data`, encrypted by Fly.io. 10, 20 or 40 GB by resource class. It stays when the runner stops |
| A runner Machine `nexgile-runner-<instance id>` | `nexgile-staging-runners` | The runner image, with the volume. 1, 2 or 4 shared vCPUs and 2, 4 or 8 GB by resource class. Made when the workspace starts, removed when the next start replaces it |
| A gateway Machine `nexgile-runner-<instance id>-egress` | `nexgile-staging-egress` | RUN-09's egress gateway for that one runner: the same image in gateway mode, 1 shared vCPU, 256 MB |

A Machine is billed by the second while it runs; a stopped one costs its disk only, and a volume costs by its size
whether or not its workspace runs. `PLATFORM_MAX_RUNNING_RUNNERS` (10 on staging) limits how many workspaces run at once.

### What holds a runner to its gateway

RUN-06 and RUN-09 require that a runner reaches the internet through its own egress gateway and nothing else. On
Kubernetes a NetworkPolicy does that from outside the pod. Fly.io's network policies name ports, never a destination,
and let DNS and ICMPv6 through whatever they say. So three things hold a runner here:

1. **Fly.io's network policy on each app**, enforced outside the Machine, for every Machine of the app
   (`infra/fly/staging/runners/runners-network-policy.json` and `egress-network-policy.json`). A runner's Machine may
   send TCP to ports 3128 (a gateway), 3129 (a gateway's `browse` listener, AGT-8) and 8081 (platform-api's internal
   listener) and receive on 9100 and 9101 (its RPC and health ports). A gateway's Machine may receive on 3128 and 3129.
   Port 3129 is used by a Specs agent workspace's web search only
   ([ADR 0017](../adr/0017-specs-agent-web-search.md)): the firewall of point 2 opens it for that runner and its
   gateway alone, and the gateway listens there only with the workspace's browse secret. A policy without 3129 still
   passes the check; the agent's web search then answers "I could not search the web just now". The provider reads both policies before it makes or
   starts a sandbox and refuses when one is missing, covers only some Machines, or allows more
   (`checkPolicies`): no policy, no workspace.
2. **A firewall inside each Machine.** Each Machine starts as root with `infra/runner/security/fly-init.sh`, which
   loads an nftables ruleset the provider wrote for that Machine, checks that it is in place, and only then starts the
   runner (or the gateway) as the image's user, uid 10001, with no capability, `no_new_privs` and an empty bounding
   set. A Machine whose rules do not load runs nothing (exit 78). The runner's rules allow its own gateway's address
   on 3128 and platform-api's address on 8081 and refuse everything else, DNS and ICMP included. The gateway's rules
   take connections from its own runner's address only, and refuse every private address on the way out except
   Fly.io's resolver, so a gateway cannot reach the database or another Machine either.
3. **No resolver in the runner.** A DNS query is a way out, so the runner's `resolv.conf` points at nothing and its
   two names (its gateway, platform-api) are lines in `/etc/hosts`, as on Kubernetes.

The same init moves the runner's secret files from the Machine's disk into memory (mode 0400, the runner's user),
mounts `/tmp` and `/run/nexgile` in memory, gives `/data` to the runner's user, and makes the root file system
read-only.

**What this does not give, and Kubernetes does.** The firewall of point 2 is inside the runner's own microVM. A
process that became root there could change it. It would then be held by point 1 alone: it could reach other Machines
of the organisation on ports 3128 and 8081 (another workspace's gateway refuses it by address; platform-api's internal
listener needs a runner credential), ask Fly.io's resolver and send ICMPv6 echo, both of which can carry data out. It
could not open a connection to the database (port 5432) or to the internet. Becoming root from uid 10001 with no capability and `no_new_privs` needs a
kernel fault inside the guest. This is the judgement ADR 0015 leaves open; production is not on Fly.io.

Fly.io can move a Machine to another host, which changes its private address. The rules name addresses, so a moved
gateway or platform-api would leave a runner that looks healthy and reaches nothing. The provider compares the
addresses on every status read and answers `failed` (`egress-gateway.moved`, `egress-gateway.peer`,
`network.platform-moved`); the reconciler then replaces the runner, on the same volume.

### What was measured (17 December 2026)

The provider was run against Fly.io itself before it was wired into staging, with the two apps, their policies and the
runner image below. Inside a runner's Machine, as uid 10001:

| Tried | Result |
| --- | --- |
| Its own gateway, port 3128 | Connected |
| Its gateway's ports 22 and 3129; `1.1.1.1:443`; `[2606:4700:4700::1111]:443`; Fly.io's resolver over TCP and UDP; the database, port 5432; platform-api, ports 8080 and 22; `169.254.169.254:80` | Refused |
| Resolving `github.com` | No answer |
| `nft list ruleset`, `nft flush ruleset` | Refused. In a user and network namespace of its own: no route |
| Through the gateway: `github.com`, `api.github.com` | 200 |
| Through the gateway: `example.com`, the database by name and by address, `1.1.1.1` | Refused by the gateway (403) |
| Writing to `/` | Refused (read-only). `/tmp` and `/data` writable |
| The secret files | In memory, mode 0400, owner 10001; gone from the disk beneath |

Both Machines' own processes ran as uid 10001 with no effective and no bounding capability. A runner's Machine without
its secret files, or a gateway's without its rules, ended at once with code 78. Without a network policy on the app the
same Machine reached the internet and the database's port, which is why the provider refuses to work without one.

Also measured, and built on: a Machine made with `skip_launch` is `created`, and Fly.io refuses to start it while it
is (412; 30 starts in 42 seconds were each refused), so the provider sends its configuration once more before the first
start; after an update without a launch a Machine reads `replacing` for a few seconds, then `stopped`, and its event
list starts anew; a second Machine of a name in an app is
refused (409); two volumes may share a name (the provider keeps the older and removes its own); Fly.io drops packets
that do not come from a Machine's own address, so a runner cannot pass for another at a gateway; Fly.io's DNS answers
`<value>.<key>.kv._metadata.<app>.internal` for a started Machine, which is the name platform-api dials
(`<sandbox>.nexgile_sandbox.kv._metadata.nexgile-staging-runners.internal`) and the name in the runner's certificate.

**A host that Fly.io could not ask.** On staging, 5 of about 1,200 list calls were answered after 5 seconds with a record
for a Machine whose host Fly.io could not ask: `host_status` is `unreachable`, there is no `config` and there are no
events, `state` is the last one Fly.io knew, and `incomplete_config` holds what Fly.io keeps itself. The Machines ran
well throughout. The provider's first version took such a runner for gone and such a gateway for missing, and
platform-api replaced two healthy runners within six minutes of its first deploy. The provider now reads such a Machine
again, twice, and then fails the call as `unavailable`: the reconciler leaves the workspace as it is and asks again
later. A list keeps the sandbox, by the metadata in `incomplete_config`.

**On staging's own runners**, once the provider was deployed. A runner registered with platform-api over
`https://nexgile-staging-api.internal:8081` about 80 seconds after its start was asked for, its repositories were
cloned through its gateway, and a browser opened the workspace through Cloudflare. Inside the Machine of one of
staging's runners, as uid 10001:

| Tried | Result |
| --- | --- |
| Its own gateway, port 3128; platform-api's internal listener, port 8081 | Connected |
| The internal listener's certificate | Verified against the internal CA; refused without it |
| Its gateway's ports 22 and 3129; `1.1.1.1:443`; `[2606:4700:4700::1111]:443`; Fly.io's resolver over TCP and UDP; the database, port 5432; platform-api, ports 8080 and 22; `169.254.169.254:80` | Refused |
| Resolving `github.com` | No answer |
| Through the gateway: `github.com` | 200 |
| Through the gateway: `example.com`, the database by address, `1.1.1.1` | Refused by the gateway (403) |

The runner's processes ran as uid 10001 with no effective and no bounding capability and `no_new_privs`, on a
read-only root.

### Setting it up

Once, for an environment (staging's values are in the files named):

1. **Two apps** with no public address: `fly apps create nexgile-staging-runners --org personal`, and the same for
   `nexgile-staging-egress`. They must be two: the runners' policy lets nothing out but two ports, and a gateway under
   it would reach nothing.
2. **The two network policies**, through the Machines API (flyctl has no command for them). The token goes in a
   header file, never on a command line:

   ```sh
   (umask 077; printf 'Authorization: Bearer %s\n' "$(fly auth token)" > "$HOME/.fly-header")
   curl -sS -H @"$HOME/.fly-header" -H 'Content-Type: application/json' -d @infra/fly/staging/runners/runners-network-policy.json https://api.machines.dev/v1/apps/nexgile-staging-runners/network_policies
   curl -sS -H @"$HOME/.fly-header" -H 'Content-Type: application/json' -d @infra/fly/staging/runners/egress-network-policy.json https://api.machines.dev/v1/apps/nexgile-staging-egress/network_policies
   rm "$HOME/.fly-header"
   ```

   A policy applies to a Machine from its next start.
   To change a policy that exists, put its `id` (a `GET` of the same address lists it) in the body: Fly.io then
   changes that policy. A `POST` without the `id` adds a second policy beside the first, also under the same name
   (seen on 21 December 2026, when port 3129 was added). Policies only allow, so the two together allow what the
   wider one allows; the older one is then of no use and can be removed.
3. **The runner image**, built on Fly.io's builder into the runners' app's registry (the command is at the top of
   `infra/fly/staging/runners/fly.toml`; it takes the newest nxgraph first,
   [Updating the engine](code-graph.md#updating-the-engine)). `RUNNER_IMAGE` in `infra/fly/staging/api/fly.toml` names it by digest. The
   gateways run the same image; a Machine of one app pulls another app's image of the same organisation.
4. **The internal CA**, made once and kept out of the repository: the CA's certificate and key (it signs each runner's
   RPC certificate) and a certificate for `nexgile-staging-api.internal` from it, which the internal listener serves
   and every runner trusts through the CA ([runner-hosting.md](runner-hosting.md#the-runner-ca)). Staging's CA is
   valid until 16 December 2031 and the listener's certificate until 18 January 2028: issue the next one from the CA
   before then. Once they are secrets (step 6) the service's Machine holds the only copies.
5. **Two API tokens**, one for each app, which is all platform-api may touch on Fly.io:
   `fly tokens create deploy -a nexgile-staging-runners -x 8760h`, and the same for `nexgile-staging-egress`. A token
   is valid for a year here; platform-api reads its file again when it changes, so a rotation is a new secret and a
   deploy.
6. **Six more secrets of `nexgile-staging-api`**, each the base64 of a file, which Fly.io writes to
   `/run/nexgile-secrets` before the service starts (`[[files]]` in its `fly.toml`), owned by the service's user
   (uid 1000). Set them with `fly secrets import --stage`, so that they take effect with the deploy of step 7:

   | Secret | The file |
   | --- | --- |
   | `PLATFORM_INTERNAL_TLS_CERT_B64`, `PLATFORM_INTERNAL_TLS_KEY_B64` | The internal listener's certificate and key |
   | `RUNNER_TLS_CA_B64`, `RUNNER_TLS_CA_KEY_B64` | The internal CA's certificate and key |
   | `RUNNER_FLY_API_TOKEN_B64`, `RUNNER_FLY_EGRESS_API_TOKEN_B64` | The two tokens |

7. **Deploy the service.** Its settings are the `RUNNER_FLY_*` lines of `infra/fly/staging/api/fly.toml`
   ([platform-api.md](platform-api.md)). The startup line then shows `runner_provider: "fly-machines"`.

### What to know

- **A first start takes about a minute.** Fly.io pulls the runner image (about 1 GB) inside the call that makes each
  Machine: 45 seconds were measured for the two. `RUNNER_START_TIMEOUT_SECONDS` is 300 on staging.
- **Secret files rest in Fly.io's stored configuration of the Machine** (Fly.io has no secret store for one Machine;
  an app's secrets reach every Machine of the app). Only the app's API token reads it. The provider takes the bootstrap
  credential out of the running Machine's memory as soon as the runner has registered, and out of the stored
  configuration when the Machine stops.
- **No named volume snapshots.** Fly.io takes a daily snapshot of every volume by itself and keeps it 5 days;
  `BACKUP_VOLUME_SNAPSHOTS` is refused with this provider.
- **A stopped runner's Machine stays** until the workspace starts again or is deleted, and costs its root disk
  (about 1 GB). Its gateway is stopped with it.
- **A workspace whose row says it runs is started as soon as a provider exists.** The reconciler restarts whatever
  should run and does not. The four workspaces that ran when staging left AWS came up on Fly.io within two minutes of
  the provider's first deploy, each on a new, empty volume with its repositories cloned again; nobody pressed Start.
  Stop the workspaces first when that is not wanted.
- **A host that Fly.io cannot reach for long** leaves its workspaces as they are. The provider answers `unavailable`
  for them (`runner_provider_error` in the log, with `Fly.io cannot reach the host of Machine`), and nothing is started
  elsewhere: a volume lives on one host.
- **To look:** `fly machine list -a nexgile-staging-runners`, `fly logs -a nexgile-staging-runners`. A Machine's
  metadata `nexgile_sandbox` is its sandbox name, and `nexgile_labels` holds the workspace and organisation ids.
  `fly ssh console` does not reach these Machines: their firewalls admit platform-api only.

## Developers' workspaces

`bun run local:dev --workspaces` runs a developer's workspaces as Fly Machines too, in apps of their own
([local-stack.md](local-stack.md#workspaces-on-flyio) says how it works on the machine). Aryan's decision of
26 December 2026: a setup apart from staging, with its tokens in the repository.

| Fly.io app | What it is | Reachable from |
| --- | --- | --- |
| `nexgile-dev-runners` | One Machine and one volume for each workspace of a developer's machine, made by that machine's platform-api | The relay only. No public address |
| `nexgile-dev-egress` | One egress gateway Machine for each of those workspaces | Its own runner only. No public address |
| `nexgile-dev-relay` | The relay between those Machines and the developers' machines: one Machine (1 shared vCPU, 256 MB) that runs all the time. `infra/fly/dev/relay` | The internet, at `https://nexgile-dev-relay.fly.dev`, with its token |

The three are on a private network of their own, `nexgile-dev`: a Machine there reaches nothing of staging but
its public addresses, and nothing of staging reaches it. The first two carry the same two network policies as
staging's runner apps, and the provider checks them before it makes a runner, as on staging.

**Why not staging's apps and tokens.** A runner takes connections from the one platform-api that made it, and a
platform-api removes the runners its database does not know. A developer's platform-api with staging's tokens would
remove staging's runners within ten minutes. So nothing of staging (its two Fly.io tokens, its runner CA, its
listener's certificate) is in the repository, and `infra/dev/fly-workspaces.env` refuses an app whose name holds
`staging` or `prod`.

**Why a relay and not WireGuard.** A developer's machine is outside Fly.io's private network. WireGuard would need
an install with administrator rights on every machine and a peer for each made with a Fly.io sign-in, and it does
not pass a proxy that lets only HTTPS out. The relay needs nothing on the machine. It is a pipe: a runner asks for
`p-<scope>.nexgile-dev.internal:8081`, which its Machine's host entry points at the relay; the relay reads the name
in the TLS hello and hands the stream to the machine that holds that scope's connection. The other way, it passes a
developer's platform-api to ports 9100 and 9101 of a Machine of `nexgile-dev-runners` and to nothing else. TLS runs
through it end to end, each side checked against a CA made on that developer's machine.

**What is in the repository**, in `infra/dev/fly-workspaces.env`: the relay's token and one deploy token for each
of the two apps (made 26 December 2026, valid until 26 December 2027). Whoever reads the repository can make and
remove Machines and volumes in those two apps, which costs money, and can read what another developer's workspace
holds there. They cannot reach staging's apps, database or secrets with them.

**Machines nobody watches.** The relay stops (never removes) the started Machines of a scope that has held no
connection for 30 minutes, every five minutes, with the two apps' tokens as its own secrets. Its log says
`idle_stop` for each, and `idle_stop_ready` once for each app after a start, which shows that the token reads the
app.

Setting it up again:

```sh
fly apps create nexgile-dev-runners --org personal --network nexgile-dev
fly apps create nexgile-dev-egress  --org personal --network nexgile-dev
fly apps create nexgile-dev-relay   --org personal --network nexgile-dev
curl -sS -H @"$HOME/.fly-header" -H 'Content-Type: application/json' -d @infra/fly/staging/runners/runners-network-policy.json https://api.machines.dev/v1/apps/nexgile-dev-runners/network_policies
curl -sS -H @"$HOME/.fly-header" -H 'Content-Type: application/json' -d @infra/fly/staging/runners/egress-network-policy.json https://api.machines.dev/v1/apps/nexgile-dev-egress/network_policies
fly tokens create deploy -a nexgile-dev-runners -x 8760h     # and the same for nexgile-dev-egress
fly secrets import -a nexgile-dev-relay --stage < <file of RELAY_TOKEN=, RELAY_FLY_RUNNERS_TOKEN= and RELAY_FLY_EGRESS_TOKEN= lines, made under umask 077>
cd infra/fly/dev/relay && fly deploy --remote-only --ha=false
```

The three values then go into `infra/dev/fly-workspaces.env`. A new Machine of the relay has a new private address:
each developer's platform-api reads it at its next start and makes its runners again.

What to know:

- **To cut every developer's machine off:** `fly tokens list -a nexgile-dev-runners` and `fly tokens revoke <id>`,
  the same for `nexgile-dev-egress`, and a new `RELAY_TOKEN` on the relay. To end it all: `fly apps destroy` the three
  apps, which removes every Machine and volume in them.
- **To look:** `fly machine list -a nexgile-dev-runners` (the metadata `nexgile_scope` says whose a Machine is) and
  `fly volumes list -a nexgile-dev-runners`; `fly logs -a nexgile-dev-relay`.
- **What can pile up.** A workspace that a developer deletes in the app goes with its volume at once. One whose
  developer deleted `infra/.data` instead, or stopped using the machine, stays: its Machines stopped, its volume
  billed (US$0.15 a GB a month). Nothing removes those; look at the two lists now and then and remove what belongs
  to no one (`fly machine destroy`, `fly volumes destroy`).
- **Cost.** The relay about US$2 a month. Each running workspace about US$0.02 an hour for its two Machines; each
  workspace's 10 GB volume US$1.50 a month.
- **The runner image** is staging's, pulled from `registry.fly.io/nexgile-staging-runners` (a Machine of another app
  of the same organisation can pull it).
- **Measured on 26 December 2026**, from a Windows machine outside Fly.io: a workspace was `running` 85 seconds after
  its creation; the runner registered and the browser opened the workspace through the relay; `local:dev stop`
  stopped the two Machines; the workspace came back by itself after the next start.

## Studio's test Runtime

Studio lets a person try a draft of a business agent before anything is released. A try runs in a Runtime, and an
organisation that has connected none uses **the test Runtime of ours**
([try-a-draft.md](../agents/try-a-draft.md#without-a-runtime-of-your-own)). On staging that is the app
`nexgile-staging-studio-runtime`, since 26 December 2026 (the owner asked for it). It is an ordinary Runtime
([install.md](../agents/install.md)) with one area, `try-out`, which is for tests; it takes tries from Studio and
nothing else.

One Machine runs three programs, which `start.sh` starts and watches. When one of them ends, it stops the other two
and ends itself, and Fly.io starts the Machine again.

| Program | Runs as | Listens on | What it is |
| --- | --- | --- | --- |
| The Runtime | `agents` (uid 10001) | `127.0.0.1:4150` | The image of `infra/Dockerfile.agent-runtime`, with the settings `runtime.yaml` of the folder |
| PostgreSQL 16 | `postgres` | `127.0.0.1:5432` | The Runtime's own database, with the two logins of the install guide. Its data is on the volume, beside the Runtime's files (`/data/pgdata`, `/data/objects`) |
| The made-up business systems | `madeup` (uid 10002) | `127.0.0.1:4151` | `infra/dev/fake-business.ts` as one file: a made-up finance system, Ledgerly. Each try gets a system of its own, so no organisation sees what another did |

What holds it apart from staging:

- **It reaches nothing of staging but its public address.** The app is on a Fly.io private network of its own
  (`nexgile-staging-studio`), so the names of staging's database, service and runners do not resolve in it (tried:
  `getent hosts nexgile-staging-db.internal` answers nothing). Its database is in its own Machine and not on
  staging's server for the same reason, and because a new login on staging's server means a restart of it.
- **Nothing reaches it.** It has no public address and its app has no service, and each of the three programs listens
  on `127.0.0.1` alone. The Runtime calls Studio; Studio never calls it.
- **A draft reaches nothing real.** The only business system of the area is the made-up one. Its program gets an
  empty environment, so it holds no secret, and it runs as a user that is not the Runtime's.
- **The model is paid by us.** Every try of every organisation spends from the sandbox's own DeepSeek key
  ([models.md](../agents/models.md)): `deepseek-flash`, and `deepseek-v4-pro` as the reserve. The key's limit of
  money is the prepaid amount at the vendor. Studio's own limits hold too: 4 open tries and 40 in 24 hours for an
  organisation, 60 minutes a try.
- **Its Console is closed.** The Console needs a sign-in service that speaks OpenID Connect, and staging has none.
  The settings name one that cannot exist (`https://sign-in.invalid`), so nobody signs in. Operators use the command
  line below.

Its secrets are Fly.io app secrets; none is in the repository:

| Secret | What it is |
| --- | --- |
| `AGENTS_OWNER_PASSWORD` | The password of `agents_owner`, the login that owns and migrates the Runtime's database. `start.sh` sets it on the login at every start, so a changed secret holds after a restart |
| `AGENTS_PROGRAM_PASSWORD` | The password of `agents_program`, the login the Runtime works with |
| `AGENTS_ENCRYPTION_KEY` | 32 random bytes in base64. It encrypts what the Runtime's database keeps hidden: **losing it loses that**, so a copy is kept apart from Fly.io |
| `DEEPSEEK_API_KEY` | The model key of the sandbox, with its limit of money at the vendor. Without it the Runtime starts and every agent step fails (`model_key_missing` in the log) |

### Setting it up

1. The app, on a network of its own: `fly apps create nexgile-staging-studio-runtime --network nexgile-staging-studio`.
2. The three secrets that are random values, from a private file: `fly secrets import --stage`. The model key the
   same way, from a file that its owner filled.
3. The two images and the Machine: the three commands at the top of `infra/fly/staging/studio-runtime/fly.toml`. The
   first deploy makes the volume.
4. An organisation of ours on staging, used for nothing else: `nexgile-operators`. In Studio, Runtimes,
   **Connect a Runtime** gives a code that works once, for 15 minutes; the Runtime takes it with
   `sandbox-runtime studio pair --code <code>` (below).
5. The mark that makes it the test Runtime of every organisation, in the service's Machine
   ([try-a-draft.md](../agents/try-a-draft.md#set-it-up)):
   `bun src/admin/cli.ts studio test-runtime --runtime <id> --reason "<text>" --operator <address>`. The command refuses
   a Runtime that has an area for real work. `--off` takes the mark away again.

### Operating it

```sh
fly ssh console -a nexgile-staging-studio-runtime -C "sandbox-ready"                    # do the three programs answer
fly ssh console -a nexgile-staging-studio-runtime -C "sandbox-runtime studio status"    # is it connected, when did Studio answer last
fly ssh console -a nexgile-staging-studio-runtime -C "sandbox-runtime try-models"       # one short question to each model
fly ssh console -a nexgile-staging-studio-runtime -C "sandbox-runtime stops list"       # what is stopped
fly logs -a nexgile-staging-studio-runtime
```

`sandbox-runtime` is the Runtime's own command line ([runtime.md](../agents/runtime.md)) as the Runtime's user and with
its settings.

- **A new version of the Runtime** is the three commands of `fly.toml` again, with the new digest in the `Dockerfile`.
  The Machine restarts; a try that is running then ends with a fault, and the person tries again.
- **To stop offering it,** take the mark away (`studio test-runtime --off`), or stop the Machine: Studio then says
  that the test Runtime does not answer, and nothing else of staging changes.
- **The volume holds the pairing and the Runtime's record.** The Runtime does not start with its database or its
  files emptied alone; a new volume means connecting it again (step 4) and marking the new Runtime (step 5).
- **The made-up systems keep their data in memory.** A restart of the Machine empties them, which ends the tries that
  were open.
- **Cost.** About US$11 a month for the Machine and US$0.15 for the volume, and what the tries spend at the model's
  vendor: US$0.0001 to US$0.002 a try with these models (measured on 26 December 2026).

## Object storage

platform-api's two buckets are on Tigris, reached with the `s3` driver ([object-storage.md](object-storage.md)) at
`https://fly.storage.tigris.dev`, region `auto` (the `OBJECT_STORAGE_*` settings in `infra/fly/staging/api/fly.toml`).
platform-api does not start while either bucket does not answer.

- **One key for both.** `fly storage create` makes one key per bucket, and that key may use that bucket alone. The
  service takes one key, so the key of `nexgile-staging-objects` was given the role Editor on both buckets in the
  Tigris console (Access keys, the key, Bucket roles; the console opens from a bucket's name on Fly.io's Tigris page).
  That key is the app's two `OBJECT_STORAGE_*` secrets. `fly storage create` prints a new key, once: send its output to
  a file made under `umask 077`, never to a terminal or a log.
- **Settings.** CORS is what AWS's buckets had: `objects` allows PUT, and `exports` PUT and GET, from the app's origin
  with the `content-type` header, for an hour. `exports` has a lifecycle rule that deletes an object after 8 days.
  Nothing is public: an anonymous listing answers 403.
- **What `storage.ts check` reports here.** Tigris takes a lifecycle rule only if it expires objects, so no rule
  aborts an incomplete multipart upload after a day and none removes non-current versions. `GetBucketEncryption` and
  `GetPublicAccessBlock` answer `NotImplemented`, so the check cannot read either setting. Versioning is not on for
  `objects`.

## Email

platform-api sends mail through `PLATFORM_SMTP_URL`, and a code by email is staging's only way to sign in.

Staging is configured to send mail as `notifications@nxgyle.ai` through Microsoft 365 at `smtp.office365.com`,
port 587, with STARTTLS. Three things have to hold together:

- `PLATFORM_SMTP_URL` is `smtp://<mailbox>:<password>@smtp.office365.com:587?requireTLS=true`, with the mailbox and the
  password percent-encoded. Build it with a script from a file the mailbox's owner fills, and set it with
  `fly secrets import`: the password is never typed into a terminal, a chat or a log.
- `PLATFORM_EMAIL_FROM` in `fly.toml` is `Nexgile Staging <notifications@nxgyle.ai>`. The mailbox configured in
  `PLATFORM_SMTP_URL` must have permission to send as that address.
- Authenticated SMTP is allowed for the mailbox in Microsoft 365. A changed password, or a tenant policy that
  switches authenticated SMTP off, stops every sign-in code: the secret has to follow a password change at once.

**This password ends.** Microsoft switches it off for every company that does not ask otherwise
[at the end of January 2027](https://techcommunity.microsoft.com/blog/exchange/exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835).
From then on nobody gets a code by email, until an administrator of Microsoft 365 switches it on again, which works for some
months only. The way that stays is [an application that signs in](notifications.md#a-mailbox-of-microsoft-365): an
administrator does steps 1 to 4 there, then `PLATFORM_SMTP_URL` becomes
`smtp://notifications%40nxgyle.ai@smtp.office365.com:587?requireTLS=true`, and `PLATFORM_SMTP_MICROSOFT_TENANT`,
`PLATFORM_SMTP_MICROSOFT_CLIENT_ID` and `PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET` come beside it, all four in one
`fly secrets import`. This was not done yet on 1 January 2027.

Before changing the secret, check that the sign-in works from the Machine without sending mail: nodemailer's `verify()`
with the same URL, inside `nexgile-staging-api`. On 17 December 2026 it was accepted, and a sign-in by emailed code
worked after it. The records Amazon SES used under `staging.nexgileaidynamics.com` went with the Route 53 zone.

## The edge: Cloudflare

Cloudflare is the CDN and the only way in. Each host is a Worker with the build's files as its static assets and the
host as its Custom Domain, so Cloudflare makes the DNS record and a certificate for that one name itself. That matters
here: a name two levels under the zone, like `app.staging.<zone>`, is not covered by the zone's free certificate, and
Cloudflare's documentation says a Custom Domain's certificate covers such a name without a paid certificate plan.
Every request runs the Worker (`run_worker_first`), which alone decides what is served.

### What the Worker answers

It answers a build the way `web:serve` does (`apps/web/scripts/serve-dist.ts`) and the CloudFront Functions of
`cdn-static-site/aws` did. `scripts/__tests__/cloudflare-site-worker.test.ts` compares the three on the same sites.

- `/` is the root document: `index.html` on the app's host, `frame.html` on the frames'.
- On the app's host, a path under `/o/` is a shell route and gets `index.html`, whatever its last part looks like: the page of a
  component may be called `Basket.Service`. So does any other path with no file extension, outside `/assets/` and `/button/`.
  A path with a dot segment never does. The frames' host has no such fallback: what is not a file is a 404.
- Never served, even if a deploy left one in the build: `_headers.json`, `_parts.json`, the bundle report, source
  maps, dot files and folders (except `/.well-known/security.txt`), the parts of a large file, a path with a backslash
  or NUL.
- Every answer carries the headers of the build's own `_headers.json`, matched as `headersForPath` matches them. The
  Worker reads that file from its assets once per isolate; without it the site answers 503, never a document without
  its security headers. `scripts/deploy/web-publish.ts check-headers --url https://<host> --dist <build>` checks a
  live host against a build.
- A file under `/assets/` is kept a year (`public, max-age=31536000, immutable`); anything else is revalidated
  (`no-cache`). A refusal (404, 405, 400) is never kept, whatever the table gives a file at that path.
- The frames' host never sends `Set-Cookie` (WEB-13), and passes nothing on to the API.
- `http://` is redirected to `https://` (301).

On the app's host, `/api/*`, `/mcp` and `/.well-known/*` (except `security.txt`) go to `API_ORIGIN`
(`https://nexgile-staging-api.fly.dev`), never cached, as they came: method, body, cookies, `Origin`, the CSRF token,
a Git host's signature headers, a WebSocket upgrade. A redirect from the API goes back to the browser unfollowed. The
Worker changes two headers and no other:

| Header | What the Worker does | Why |
| --- | --- | --- |
| `X-Nexgile-Edge-Secret` | Sets it to its secret `EDGE_SECRET`, replacing anything the caller sent | platform-api refuses a request without it ([The edge secret](#the-edge-secret)) |
| `X-Forwarded-For` | Sets it to `CF-Connecting-IP`, the one address Cloudflare saw, replacing anything the caller sent | platform-api takes the caller's address from this header (`PLATFORM_TRUST_PROXY_HOPS`); a caller must not be able to write it |

OPS-13's two limits, which AWS's edge held, are the Worker's now: one caller address may ask the API 1,200 times a
minute (429 `rate_limited`, `Retry-After: 60`), so may each session or token behind it, and all of them together 12,000 times
(a company's people share one address), and a request body is at most 50 MB (413 `payload_too_large`). The
rate limit is Cloudflare's rate limit binding (`ratelimits` in the app's `wrangler.jsonc`): it counts per Cloudflare
location and is approximate by design, a guard against a flood and not an exact quota. When platform-api does not
answer (a deploy, a stopped Machine), the caller gets 502 `unavailable` in the API's own error shape.

### A file over 25 MiB

Cloudflare takes no static asset over 25 MiB, and the web build has one: the speech model's runtime, a `.wasm` of
26.9 MB. `scripts/deploy/cloudflare-assets.ts prepare --dist <build>` cuts any such file into parts of 16 MiB under
`__parts/`, writes `_parts.json` (the path, its size, SHA-256 and content type, and its parts in order), and writes
`.assetsignore` so the file itself and what is never served (source maps, the bundle report, Vite's manifest) are not
uploaded. The Worker answers the path with the parts one after another: the same bytes, the file's own
`Content-Type` and `Content-Length`, an `ETag` of its hash. A part is never served by its own name.

### The pages that are open during a deploy

A page loads much of its code only when somebody needs it, also what it takes to send a form, and a deploy replaces all files of a Worker
together. So `scripts/deploy/cloudflare-assets.ts keep --dist <build> --live https://<host>` copies what the last nine releases had under `/assets/` and this build
does not have from the host into the build (`scripts/deploy/kept-assets.ts`). Their names hold a sum of what is in them, so none takes the place of another, and the
host says in `/_releases.json` which files came with which release. It stops before the build has 19,000 files, because Cloudflare
takes [20,000 with one version of a Worker](https://developers.cloudflare.com/workers/platform/limits/) on the free plan; a release brings about 1,800 new ones. When the host does
not answer, the command fails: do not deploy without it. Whoever has a page of an older release than that open reads that the app was updated, and to copy
what is not sent yet and reload.

### Deploying the edge

With `wrangler` signed in to the Cloudflare account that holds the two zones, from the repository root:

```sh
# 1. Build, with the values of the environment (cloud-deploy.yml's web job does the same).
# Vite needs the staging storage origin when it generates the browser security policy.
(
  env_file=$(mktemp) || exit 1
  trap 'rm -f "$env_file"' EXIT
  bun scripts/deploy/web-env.ts staging --release "$(git rev-parse HEAD)" \
    --domain staging.nexgileaidynamics.com --frames-domain staging.nexgileaicore.com > "$env_file" || exit 1
  bun --env-file="$env_file" run web:build
) || exit 1
mkdir -p dist && rm -rf dist/web-staging dist/frames-staging
mv apps/web/dist dist/web-staging && mv apps/web/dist-frames dist/frames-staging

# 2. Take the code of the releases before along, for the pages that are open, and make both builds ready for upload.
bun scripts/deploy/cloudflare-assets.ts keep --dist dist/web-staging --live https://app.staging.nexgileaidynamics.com
bun scripts/deploy/cloudflare-assets.ts keep --dist dist/frames-staging --live https://frames.staging.nexgileaicore.com
bun scripts/deploy/cloudflare-assets.ts prepare --dist dist/web-staging
bun scripts/deploy/cloudflare-assets.ts prepare --dist dist/frames-staging

# 3. Upload. A deploy replaces the files and the Worker together.
wrangler deploy --config infra/cloudflare/staging/frames/wrangler.jsonc
wrangler deploy --config infra/cloudflare/staging/app/wrangler.jsonc

# 4. Check both hosts against the builds.
bun scripts/deploy/web-publish.ts check-headers --url https://app.staging.nexgileaidynamics.com --dist dist/web-staging
bun scripts/deploy/web-publish.ts check-headers --url https://frames.staging.nexgileaicore.com --dist dist/frames-staging --entry frame.html
```

The app's Worker has one secret, `EDGE_SECRET`: the value of platform-api's `PLATFORM_EDGE_SECRET`. It is set from a
file over standard input, never typed and never on a command line, and a deploy keeps it:

```sh
wrangler secret put EDGE_SECRET --config infra/cloudflare/staging/app/wrangler.jsonc < <file with the value and no line end>
```

`wrangler dev --config <one of the two files> --local-protocol https` runs a Worker on this machine in Cloudflare's own
runtime, against the build in `dist/`. Worth doing before a deploy: the runtime refuses things a test under Bun does
not (an entry module that exports anything but the Worker, which is why `index.ts` is separate from `site.ts`).

### Emails to projects

Not set up yet (SRC-13, [ADR 0030](../adr/0030-incoming-mail.md)): until it is, no page shows an address. Cloudflare Email Routing
receives the emails of a domain, checks who sent them (SPF, DKIM, DMARC), and gives each one to the Worker `nexgile-staging-mail`
(`infra/cloudflare/worker/mail.ts`, no web address). It hands the email to platform-api, which takes or refuses it.

1. A domain of its own in the Cloudflare account, with no mailboxes. Not a subdomain: Cloudflare has the catch-all rule for a whole
   domain only, and every project has another address.
2. `openssl rand -hex 32 > <file>` under umask 077, without the line end. Set it as `PLATFORM_INBOUND_MAIL_SECRET` of
   `nexgile-staging-api` (`fly secrets import`), and the domain as `PLATFORM_INBOUND_MAIL_DOMAIN` in `infra/fly/staging/api/fly.toml`.
3. Deploy the Worker, then give it its two secrets from files: `EDGE_SECRET`, as on the app's host, and `MAIL_SECRET`.

   ```sh
   wrangler deploy --config infra/cloudflare/staging/mail/wrangler.jsonc
   wrangler secret put EDGE_SECRET --config infra/cloudflare/staging/mail/wrangler.jsonc < <file with the value and no line end>
   wrangler secret put MAIL_SECRET --config infra/cloudflare/staging/mail/wrangler.jsonc < <file with the value and no line end>
   ```

4. In Cloudflare's dashboard, the domain → **Email Routing**: enable it (Cloudflare adds the MX and SPF records), then **Routing
   rules → Catch-all**: *Send to a Worker*, `nexgile-staging-mail`.
5. Turn `specs.knowledge_mail` on for one organisation ([kill-switches.md](../runbooks/kill-switches.md#specsknowledge_mail)) and try
   the steps of SRC-13 in #1104 with a real mailbox.

- **To rotate the secret**: the new value as `PLATFORM_INBOUND_MAIL_SECRET` and the old one as `PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS`,
  then the Worker's copy, then unset the previous one.
- **When platform-api is away** the Worker fails, and Cloudflare tells the sender's server to try again later. No email is lost by a
  deploy.
- **When emails are refused that should not be**: `knowledge_mails_total` counts them by reason
  ([specs-knowledge.md](../runbooks/specs-knowledge.md#forwarded-emails)). On the free plan a Worker has 10 ms of processor time; if
  Cloudflare's log says `EXCEEDED_CPU`, it needs the paid plan.

### Preview addresses

Not set up yet (SHW-1, [previews.md](previews.md)): until it is, no app gets an address. Each preview has a name below one domain, and the Worker
`nexgile-staging-previews` passes everything of it to platform-api, WebSockets included.

1. **Register a domain for the previews alone**, and add it to the Cloudflare account. Not a name below a domain that has a page of ours. The previews stand directly
   below it (`brave-otter-41.<preview domain>`): Cloudflare's free certificate covers the names of the first level, and no deeper ones.
2. **DNS**: one proxied record for `*`, type `AAAA`, address `100::`. Nothing answers there; the Worker does. No record for the domain itself.
3. **SSL/TLS → Edge Certificates**: *Always Use HTTPS* on, minimum TLS 1.2. **Caching**: no rule. **Network**: *WebSockets* on.
4. Put the domain into `routes` of `infra/cloudflare/staging/previews/wrangler.jsonc`, deploy, and give the Worker its secret:

   ```sh
   wrangler deploy --config infra/cloudflare/staging/previews/wrangler.jsonc
   wrangler secret put EDGE_SECRET --config infra/cloudflare/staging/previews/wrangler.jsonc < <file with the value and no line end>
   ```

5. `PLATFORM_PREVIEWS_ADDRESS=https://<preview domain>` in `infra/fly/staging/api/fly.toml`, then deploy platform-api.
6. Ask for an entry in the Public Suffix List for the domain, in its private section (<https://publicsuffix.org/submit/>). It takes weeks until browsers have it.
7. Turn `cloud.previews` on for one organisation ([kill-switches.md](../runbooks/kill-switches.md#cloudpreviews)), share an app and open it as a colleague.

- **Uploads**: Cloudflare takes at most 100 MB in one request on its Free and Pro plans, 200 MB on Business. A larger upload to an app gets Cloudflare's own 413.
  Downloads have no such limit.
- **Requests are counted** like the others ([below](#what-to-know)): an app in development loads hundreds of files for one page, so the previews need the paid plan.

### What to know

- **Requests are counted.** On Cloudflare's free plan a Worker runs 100,000 times a day, and here every request runs
  it, a file included. Past that, both hosts refuse every request until midnight UTC (Cloudflare documents a 429 for
  a Worker that runs before its assets, and its error 1027 elsewhere). Enough for staging; the count is on the Workers
  page of the dashboard.
- **No request log at the edge.** `observability` is off in both files: a URL can carry a one-time code (a sign-in
  callback, an unsubscribe link). platform-api's own log has every API request, with the address the Worker passed.
- **The caller's address.** The Worker sets `X-Forwarded-For` to the one address Cloudflare saw. Fly.io's proxy then
  appends two entries of its own, the address that called it (Cloudflare's) and its own, so the caller is the third
  entry from the right and `PLATFORM_TRUST_PROXY_HOPS` is `3`. Measured on 17 December 2026: through the Worker, a
  call is logged with the caller's own address, also when it sends a forged `X-Forwarded-For` or
  `X-Nexgile-Edge-Secret`. If the access line's `client_ip` ever shows Cloudflare's or Fly.io's address, the chain has
  changed: count again before trusting a per-address limit or an audit row.
- **Certificates.** Each Custom Domain got an Advanced Certificate from Cloudflare (Google Trust Services, for the
  zone, the host and `*.<host>`) at no charge, about three minutes after the deploy that attached it. Until it is
  issued the host does not answer over TLS.
- **DNS.** The Custom Domains are records in the Cloudflare zones `nexgileaidynamics.com` and `nexgileaicore.com`. On
  AWS, `staging.<zone>` was delegated to Route 53 by four NS records in each zone; with those records in place the
  Custom Domains cannot answer, so the switch removed them.

## The move from AWS (17 December 2026)

Staging ran on AWS (EKS, RDS, CloudFront; [infrastructure.md](infrastructure.md)) from 16 December 2026. How it moved,
so the next move can be made the same way:

1. **Rehearsals.** Twice, while AWS still served: a dump of RDS, restored on Fly.io and compared, until the comparison
   reported nothing but the tables AWS was still writing.
2. **The freeze**, 18:46:19 UTC. platform-api on AWS was scaled to 0; no connection to the database remained.
3. **The dump.** `pg_dump --format=custom` of the database `nexgile`, taken by a temporary role that reads every row
   whatever the policies say (`BYPASSRLS` and `pg_read_all_data`, read-only). Every table's row count and content
   hash were read before the dump and again after it: the same, byte for byte.
4. **The restore.** On Fly.io: `infra/db/bootstrap-roles.sql`, then `pg_restore --create --exit-on-error` as the
   superuser, exit 0. The file on the Machine had the SHA-256 of the file that was dumped.
5. **The comparison**, source against target, with nothing running on either. Equal in all of it: 140 tables with
   106,099 rows (each table's row count and a hash over its content), 6 sequences, 1,543 columns, 492 indexes and
   their validity, 1,193 constraints, 367 policies, the owner, row-level-security flags and privileges of 146
   relations, 12 functions, 13 triggers, 2 extensions, the default privileges, the 4 roles, the database's and the
   roles' settings, and the comments. The two `pg_dump --schema-only` texts are the same in all 15,093 lines once
   three differences of print are taken out: 4 CHECK constraints written with BETWEEN print their ANDs nested on RDS
   and flat after a restore, and the roles of 118 policies and the GRANT lines of 143 objects come in another order.
6. **Migrations** on the copy: 84 applied, none pending.
7. **The switch.** platform-api started on Fly.io with both roles; the eight NS records were removed in Cloudflare;
   both Workers were deployed with their Custom Domains. Both hosts answered from Cloudflare at 18:56:58 UTC, 10
   minutes 39 seconds after the freeze.
8. **Checks on the live hosts.** `web-publish.ts check-headers` passes for both; the API answers through the Worker
   and refuses a direct call; the caller's address is right and cannot be forged; the file over 25 MiB arrives with
   the SHA-256 the build recorded.
9. **A sign-in**, 20:35 UTC, after mail was moved to the mailbox: a code asked for, mailed and used, and a session
   made. Only then was AWS removed.
10. **AWS removed**, 20:37 to 21:05 UTC, on the owner's word. `tofu destroy` of `envs/staging` (283 resources) and of
    `envs/ops` (10: the state bucket and its keys), and by hand what had been made by hand: the CI runner, the
    break-glass role, the SES identity with its DNS records, the SMTP user. Afterwards the account `nexgile-staging`
    holds nothing that runs or stores anything in any region; its KMS keys and secrets wait out their deletion
    windows (30 and 7 days), which are not billed.

Three things the destroy needed that `tofu destroy` alone does not do, for whoever removes an environment built by
`infra/tofu` again:

- **What the modules protect.** The database has deletion protection and a final snapshot; the buckets and image
  repositories are not force-deleted. Turn the protection off and delete the instance without a final snapshot once
  the copy is verified; empty the buckets of every version and delete marker; delete the images.
- **What OpenTofu did not make.** A workspace's disk keeps its volume when its claim is deleted (the reclaim policy is
  Retain): delete the runner pods, the claims and then the disks. RDS's log group and the rule EKS Auto Mode leaves
  (`EKSComputeManagedRule`) stay behind too.
- **The order inside the cluster.** The destroy removed the operator's cluster access entry before the Kubernetes
  objects, so their deletes were refused, and `kubernetes_manifest` asks the cluster's API even to plan. The objects
  exist only inside the cluster: take them out of state (`tofu state rm`), plan with `-refresh=false`, and the
  cluster's own deletion removes them.

What did not move: the files of the workspaces that existed (the owner's decision; their rows did move, and no
workspace could start until the runner provider existed: [Runners](#runners) above), and Amazon SES, which the mailbox replaced
([Email](#email) above). Both buckets were empty on AWS, so there was nothing to copy. The final dump is kept outside
the repository.
