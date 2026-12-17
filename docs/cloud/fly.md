# Staging on Fly.io

Staging runs on Fly.io, behind Cloudflare ([ADR 0015](../adr/0015-fly-and-cloudflare-hosting.md), the owner's request of
2026-12-17). This page says what exists there and how to work on it. The four clouds of D2 and their OpenTofu modules
([infrastructure.md](infrastructure.md)) stay in the repository; staging no longer uses them.

Everything is in Fly.io's organisation `personal`, region `iad` (Ashburn, Virginia), and is made with `flyctl` from the
files under `infra/fly/staging`. Nothing here is made by OpenTofu.

## What exists

| Fly.io app | What it is | Files | Reachable from |
| --- | --- | --- | --- |
| `nexgile-staging-db` | PostgreSQL 16 on one Machine (1 shared vCPU, 1 GB) with one 10 GB volume | `infra/fly/staging/db` | The organisation's private network only: `nexgile-staging-db.internal:5432`. No public address |
| `nexgile-staging-api` | platform-api (roles `api` and `worker`) on one Machine (2 shared vCPUs, 2 GB), from `infra/Dockerfile.api` | `infra/fly/staging/api/fly.toml` | Cloudflare, at `nexgile-staging-api.fly.dev`, with the edge secret |
| `nexgile-staging-migrate` | The migration task: no Machine of its own, one secret | `infra/fly/staging/migrate/fly.toml` | Nothing |

**Not built yet:** runners. `NEXGILE_CLOUD=fly` names the runner provider `fly-machines`, which does not exist, so
platform-api starts without one: creating or starting a workspace answers 503 `unavailable`
(`runner_provider_not_configured`), and the startup line shows `runner_provider_pending: "fly-machines"`.

## The database

- **The server.** The Docker official `postgres` image, pinned by tag and digest in `infra/fly/staging/db/Dockerfile`,
  with this folder's `postgresql.conf` and `pg_hba.conf`. The settings that change what a query returns
  (`default_text_search_config`, `TimeZone`, `DateStyle`, the `lc_*` settings, `default_toast_compression`) are the
  values RDS had. The database `nexgile` is UTF8 with collation `en_US.UTF-8`, as on RDS, and the cluster has data
  checksums.
- **Who may connect.** Every network connection needs TLS and a SCRAM-SHA-256 password (`hostssl` lines only, which is
  what `rds.force_ssl` did). The superuser `postgres` cannot connect over the network at all: only from inside the
  Machine, as the operating system's `postgres` user (`fly ssh console -a nexgile-staging-db`, then
  `gosu postgres psql`).
- **Roles.** The four roles of [database.md](database.md) are made by `infra/db/bootstrap-roles.sql`, run as the
  superuser. The database is owned by `nexgile_admin`, a role without a login that stands where RDS's admin user stood,
  so ownership and grants are the same as before.
- **TLS.** The server's certificate is self-signed (`infra/fly/staging/db/server.crt` is its public half); its key is an
  app secret. The service connects with `sslmode=require`, as it did on AWS: encrypted, but the server's identity is not
  checked, because nothing gives platform-api a certificate authority to check it against. The traffic also runs inside
  Fly.io's private network, which is WireGuard between hosts.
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

## The service

`infra/fly/staging/api/fly.toml` holds every setting that is not a secret. The secrets are app secrets of
`nexgile-staging-api`, given as environment variables (platform-api reads each secret from `<NAME>` or `<NAME>_FILE`):

| Secret | What it is |
| --- | --- |
| `DATABASE_URL`, `DATABASE_SYSTEM_URL` | The URLs of `nexgile_app` and `nexgile_system`, with `sslmode=require` |
| `PLATFORM_MASTER_KEY` | The local key provider's master key. It wraps every organisation's key: losing it loses every stored secret |
| `PLATFORM_UNSUBSCRIBE_KEY` | Signs unsubscribe links |
| `PLATFORM_EDGE_SECRET` | What Cloudflare sends in `X-Nexgile-Edge-Secret` (below) |
| `PLATFORM_METRICS_TOKEN`, `PLATFORM_OPERATOR_TOKEN` | The internal listener's metrics and the operator routes |
| `PLATFORM_SMTP_URL` | The mail server |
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

1. Migrations first, as `nexgile_migrator`, in a one-off Machine of `nexgile-staging-migrate` (the command is at the top
   of `infra/fly/staging/migrate/fly.toml`).
2. The service: the `fly deploy` command at the top of `infra/fly/staging/api/fly.toml`. Fly.io builds the image on its
   own builder, so no local Docker is needed, and replaces the Machine once `/readyz` answers.
