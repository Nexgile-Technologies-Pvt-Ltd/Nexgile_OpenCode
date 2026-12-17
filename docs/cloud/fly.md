# Staging on Fly.io

Staging runs on Fly.io, behind Cloudflare ([ADR 0015](../adr/0015-fly-and-cloudflare-hosting.md), the owner's request of
2026-12-17). This page says what exists there and how to work on it. The four clouds of D2 and their OpenTofu modules
([infrastructure.md](infrastructure.md)) stay in the repository; staging no longer uses them.

Everything is in Fly.io's organisation `personal`, region `iad` (Ashburn, Virginia), and is made with `flyctl` from the
files under `infra/fly/staging`. Nothing here is made by OpenTofu.

**State on 17 December 2026: the move is under way.** The database app holds a rehearsal copy, the two Workers are
uploaded without a route, and staging still answers from AWS. This paragraph goes when the switch is made.

## What exists

| Fly.io app | What it is | Files | Reachable from |
| --- | --- | --- | --- |
| `nexgile-staging-db` | PostgreSQL 16 on one Machine (1 shared vCPU, 1 GB) with one 10 GB volume | `infra/fly/staging/db` | The organisation's private network only: `nexgile-staging-db.internal:5432`. No public address |
| `nexgile-staging-api` | platform-api (roles `api` and `worker`) on one Machine (2 shared vCPUs, 2 GB), from `infra/Dockerfile.api` | `infra/fly/staging/api/fly.toml` | Cloudflare, at `nexgile-staging-api.fly.dev`, with the edge secret |
| `nexgile-staging-migrate` | The migration task: no Machine of its own, one secret | `infra/fly/staging/migrate/fly.toml` | Nothing |

| Cloudflare Worker | What it is | Files | Answers at |
| --- | --- | --- | --- |
| `nexgile-staging-app` | The web app's files, and the API's paths passed to `nexgile-staging-api` | `infra/cloudflare/staging/app/wrangler.jsonc` | `app.staging.nexgileaidynamics.com` |
| `nexgile-staging-frames` | The frames' files, and nothing else | `infra/cloudflare/staging/frames/wrangler.jsonc` | `frames.staging.nexgileaicore.com` |

Both run the same code, `infra/cloudflare/worker/site.ts` ([The edge](#the-edge-cloudflare) below).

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
- On the app's host, a path with no file extension, outside `/assets/` and with no dot segment is a shell route and
  gets `index.html`. The frames' host has no such fallback: what is not a file is a 404.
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
minute (429 `rate_limited`, `Retry-After: 60`), and a request body is at most 50 MB (413 `payload_too_large`). The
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

### Deploying the edge

With `wrangler` signed in to the Cloudflare account that holds the two zones, from the repository root:

```sh
# 1. Build, with the values of the environment (cloud-deploy.yml's web job does the same).
bun scripts/deploy/web-env.ts staging --release "$(git rev-parse HEAD)"   # prints NAME=value lines to export
bun run web:build
mkdir -p dist && rm -rf dist/web-staging dist/frames-staging
mv apps/web/dist dist/web-staging && mv apps/web/dist-frames dist/frames-staging

# 2. Make both builds ready for upload.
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

### What to know

- **Requests are counted.** On Cloudflare's free plan a Worker runs 100,000 times a day, and here every request runs
  it, a file included. Past that, both hosts refuse every request until midnight UTC (Cloudflare documents a 429 for
  a Worker that runs before its assets, and its error 1027 elsewhere). Enough for staging; the count is on the Workers
  page of the dashboard.
- **No request log at the edge.** `observability` is off in both files: a URL can carry a one-time code (a sign-in
  callback, an unsubscribe link). platform-api's own log has every API request, with the address the Worker passed.
- **DNS.** The Custom Domains are records in the Cloudflare zones `nexgileaidynamics.com` and `nexgileaicore.com`. On
  AWS, `staging.<zone>` was delegated to Route 53 by four NS records in each zone; with those records in place the
  Custom Domains cannot answer, so the switch removes them.
