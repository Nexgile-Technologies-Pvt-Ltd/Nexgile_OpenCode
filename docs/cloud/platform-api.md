# platform-api

`apps/platform-api` is the control plane of the cloud products: identity, organisations, GitHub access, workspaces
and runners, the runner gateway, the specs service and the MCP endpoint. This page covers the service skeleton that
every module builds on (PLT-01): how to run it, its configuration, how routes are declared and bound, the error
model, the middleware order and the reasons behind them.

## Run it

```bash
bun install --frozen-lockfile
# PostgreSQL 16 on 127.0.0.1:5442 (or `bun run cloud:dev`, which starts it), then the schema:
export DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile
bun run db:migrate
bun run --cwd apps/platform-api dev      # watch mode
bun run --cwd apps/platform-api start    # plain start
bun run --cwd apps/platform-api test     # unit and listener tests, no database or network
TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun run test:platform   # database tests
bun run typecheck:platform
```

The public listener starts on `127.0.0.1:8080`, the internal one on `127.0.0.1:8081`:

```bash
curl -i localhost:8080/healthz           # 200 {"status":"ok","version":"dev"}
curl -i localhost:8080/readyz            # 200 {"status":"ready","checks":{"database":"ok"}}
curl localhost:8081/metrics              # Prometheus text
```

Startup needs the database (see [database.md](database.md)): the service refuses to start when PostgreSQL cannot be
reached (`database_unavailable`), when its address leads to a pooler (`database_behind_pooler`), or when a migration
of its release is not applied (`migrations_missing`, "run bun run db:migrate"). In `staging` and `production` it first checks that `DATABASE_URL`'s role is not a superuser, has no
`BYPASSRLS` and owns no table (`database_role_unsafe`).

A wrong address of the database is told with its setting, the machine, the login and what to do, never with the password:

| `event` | What is wrong |
|---|---|
| `database_unavailable` | Nobody knows the name of the machine, nobody listens there, it does not answer, or what answers is no PostgreSQL |
| `database_login_refused` | The password, a login that is not there, or a server that does not let this machine in |
| `database_missing` | There is no database of this name |
| `database_without_tls`, `database_certificate_refused` | The server speaks no TLS, its certificate is for another name, or nobody here trusts it |
| `database_login_unfit` | The login has not the rights of `nexgile_app` (`DATABASE_URL`) or `nexgile_system` (`DATABASE_SYSTEM_URL`), or the two are exchanged: with the rights of `nexgile_system` the requests of one organisation would read the rows of all |
| `database_addresses_apart` | The two addresses lead to two databases |

A port that another program has, and an address that the machine has not, are told with `listener_unusable`.

Always start the service from `apps/platform-api` (the scripts above do). Bun reads `bunfig.toml` only from the
current folder, and the repository root's `bunfig.toml` preloads the desktop app's AI fetch interceptor
(`packages/shared/src/unified-network-interceptor.ts`), which must never run in the control plane. Started from the
root (`bun apps/platform-api/src/index.ts`), the service writes a `fatal` line naming that file and exits 1 before it
opens a port.

Local overrides go in `apps/platform-api/.env.local` (ignored by git). `bun test` does not read it; tests set their
own values through `testConfig()`.

To sign in locally, run the development identity in another terminal and copy the three lines it prints into
`.env.local` ([sign-in.md](sign-in.md#the-development-identity) has the details and the terminal recipe every manual
check uses):

```bash
bun apps/platform-api/scripts/dev-oidc.ts   # PLATFORM_OIDC_ISSUER=http://127.0.0.1:9400, …_CLIENT_ID, …_CLIENT_SECRET
```

### Image

```bash
docker build -f infra/Dockerfile.api -t nexgile/platform-api:dev .
docker run --rm -p 8080:8080 -e DATABASE_URL=postgres://nexgile:nexgile-dev@host.docker.internal:5442/nexgile nexgile/platform-api:dev
# the migration task uses the same image (in staging and production with DATABASE_URL set to DATABASE_MIGRATOR_URL):
docker run --rm -e DATABASE_URL=… nexgile/platform-api:dev bun ../../packages/db/src/migrate.ts up
```

The image is `oven/bun:1.4.4-slim` (pinned by digest) with only the production dependencies of platform-api and the
sources of every workspace package it loads, runs as the base image's `bun` user by number (`USER 1000:1000`),
listens on `0.0.0.0:8080` (public) and `127.0.0.1:8081` (internal), has a `HEALTHCHECK` on `/healthz`, and carries
the OCI labels; `--build-arg GIT_SHA=$(git rev-parse HEAD)` sets the revision label and `NEXGILE_VERSION`. Its release
rules and smoke test (`bash infra/api/smoke-test.sh`) are in [deploy.md](deploy.md#image-release-rules). Behind a TLS-inspecting proxy, pass the proxy as build arguments and its CA as a build secret, which
never lands in a layer: `--build-arg HTTPS_PROXY=… --secret id=extra_ca,src=<ca.pem>`.

## Configuration

Every variable is read once at startup by `src/config.ts`. Problems are collected and reported together in one
`fatal` line (`event: config_invalid`), and the process exits 1. An empty value counts as unset. Any variable that
starts with `PLATFORM_` and is not in this table stops startup naming it, so a typo never runs with a default. Any
other name stops it when it is nearly one of this table and the right one is not set (`DATABSE_URL`): the line then
asks for the right one.

What is written wrongly around a value is told for every setting, without a part of the value
(`src/config-slips.ts`): quotation marks around it, a placeholder that nothing has filled in (`${NAME}`, `$(NAME)`,
`{{ … }}`, `<your key>`, `changeme`), a remark behind a `#`, the name of the setting itself, a sign that nobody sees, and
a name of a machine with a sign that no name has (`https://app.example.com;`). One line break at the end of a secret is
taken away, as from the file of a secret; another space around a secret is told. The spaces around every other value
are taken away.

| Variable | Default | Rules |
|---|---|---|
| `NEXGILE_ENV` | `development` | `development`, `test`, `staging` or `production` |
| `NEXGILE_CLOUD` | unset; required in `staging` and `production` | The cloud the deployment runs on (PLT-19, D2): `aws`, `gcp`, `azure`, `oci`, `fly` (Fly.io, [ADR 0015](../adr/0015-fly-and-cloudflare-hosting.md)), or `local` (development and test only). It only fills the defaults of the table below ([Cloud defaults](#cloud-defaults)); a setting that is set always wins. Shown as `cloud` in the startup line |
| `NEXGILE_VERSION` | `dev` | 1–100 of `A–Z a–z 0–9 . _ + -`; shown by `/healthz` and in every log line |
| `PLATFORM_ROLE` | `api,worker` | `api`, `worker` or both, comma-separated. `api` serves the route table; `worker` runs background jobs. A worker-only process still serves `/healthz`, `/readyz` and `/metrics` |
| `PLATFORM_HOST` | `127.0.0.1` | Public listener address (`0.0.0.0` in the image) |
| `PLATFORM_PORT` | `8080` | 0–65535 (0 picks a free port; the `listening` log line has the real one) |
| `PLATFORM_INTERNAL_HOST` | `127.0.0.1` | Internal listener address, or a host name that resolves to it where the listener runs (on Fly.io `fly-local-6pn`, the Machine's address on the organisation's private network). Never a public address |
| `PLATFORM_INTERNAL_PORT` | `8081` | 0–65535 |
| `PLATFORM_INTERNAL_TLS_CERT`, `PLATFORM_INTERNAL_TLS_KEY` | unset | Paths of a PEM certificate (chain) and its private key: the internal listener then serves HTTPS only. Set both or neither; each must be a readable PEM file. `production` refuses plain HTTP unless both are set or `PLATFORM_INTERNAL_PLAINTEXT_OK=1` ([runner-control-channel.md](runner-control-channel.md#network)) |
| `PLATFORM_INTERNAL_PLAINTEXT_OK` | unset | `production` only: accept a plain-HTTP internal listener on a private network that the provider encrypts (D2) |
| `PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES` | unset | `production` only: accept `PLATFORM_INTERNAL_HOST` `0.0.0.0` or `::`, set together with a network policy that keeps the internal listener private (OPS-02) |
| `PLATFORM_METRICS_TOKEN` (or `_FILE`) | unset | Bearer token for `/metrics`. Required in `staging` and `production`, at least 16 characters there |
| `PLATFORM_OPERATOR_TOKEN` (or `_FILE`) | unset | Bearer token for operator routes. Unset: operator routes are not bound (404). At least 16 characters in `staging` and `production` |
| `PLATFORM_PUBLIC_URL` | `http://localhost:8080` | The URL people use. `http` or `https`, no user name or password; `https` in `production`. Its origin is always an allowed origin |
| `PLATFORM_ALLOWED_ORIGINS` | the public origin | Comma-separated exact origins (scheme, host, port; no path). `*` is refused; `https` only in `production`. Duplicates are dropped, host names lower-cased |
| `PLATFORM_TRUST_PROXY_HOPS` | `0` | 0–10 reverse proxies in front of the service. With 0, `X-Forwarded-For` is ignored |
| `PLATFORM_EDGE_SECRET` (or `_FILE`) | unset; required with `NEXGILE_CLOUD=fly` in `staging` and `production` | The value the edge in front of the public listener sends in `X-Nexgile-Edge-Secret` (ADR 0015): at least 32 visible ASCII characters. When set, the public listener answers 403 `forbidden` to every request without it, WebSocket upgrades included, before any route reads the request; `GET /healthz` and `GET /readyz` pass without it (the host's health checks call them directly). Needed wherever the service has a public address of its own (Fly.io's `<app>.fly.dev`): without it anyone can call the service around the edge and write the `X-Forwarded-For` that `PLATFORM_TRUST_PROXY_HOPS` trusts. The internal listener is not held to it. Never logged; the startup line shows `edge_secret_required` |
| `PLATFORM_EDGE_SECRET_PREVIOUS` (or `_FILE`) | unset | Also accepted, for a rotation: set the new value as `PLATFORM_EDGE_SECRET` and the old one here, change the edge, then remove this. Only with `PLATFORM_EDGE_SECRET`, and different from it. The startup line shows `edge_secret_rotation` |
| `PLATFORM_PREVIEWS_ADDRESS` | unset: no app gets an address | The address below which each [preview](previews.md) has its own (SHW-1), such as `https://previews.example.net`: a domain that is registered for nothing else, never one below the domain of `PLATFORM_PUBLIC_URL`. `https`, except below `localhost`. The flag `cloud.previews` turns it on for an organisation. The startup line shows `previews_address` |
| `PLATFORM_PREVIEWS_DAYS` | `7` | 1–7; how long a preview works at most |
| `PLATFORM_ATTACK_TEST_DOMAINS` | unset: only names under `.test` | Comma-separated domains, such as `staging.example.org`, whose own name and every name below may be the target of an [attack test](attack-tests.md#which-names-may-be-a-target) besides those under `.test`, for every organisation. Each target still needs its proof and its agreement. A public ending (`org`, `co.uk`) and a domain of the installation or its previews are refused at the start. The startup line shows `attack_test_domains` |
| `PLATFORM_INBOUND_MAIL_DOMAIN` | unset: this deployment takes no emails | The domain of the projects' addresses for forwarded emails (SRC-13, [ADR 0030](../adr/0030-incoming-mail.md)), such as `in.example.com`; a domain of its own, whose emails all go to the mail Worker ([fly.md](fly.md#emails-to-projects)). Needs `PLATFORM_INBOUND_MAIL_SECRET`. The flag `specs.knowledge_mail` turns it on for an organisation |
| `PLATFORM_INBOUND_MAIL_SECRET` (or `_FILE`) | unset; required with the domain | What the mail Worker sends in `X-Nexgile-Mail-Secret`: at least 32 visible ASCII characters. `POST /api/v1/webhooks/mail` answers 401 without it, before the email is read |
| `PLATFORM_INBOUND_MAIL_SECRET_PREVIOUS` (or `_FILE`) | unset | Also accepted, for a rotation, as with the edge secret |
| `PLATFORM_MAX_BODY_BYTES` | `1048576` | Default request body limit; a route can set its own `maxBodyBytes` |
| `PLATFORM_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`, `fatal` |
| `PLATFORM_LOG_FORMAT` | `json` | `json` or `pretty`; `pretty` is refused in `production` |
| `PLATFORM_SHUTDOWN_GRACE_MS` | `25000` | 0–600000; how long running requests get after SIGTERM |
| `PLATFORM_REQUEST_TIMEOUT_MS` | `30000` | 1–600000; slower requests answer 503 `unavailable` (raw-body routes set their own, and a route that starts a sleeping workspace has 110 s) |
| `PLATFORM_VALIDATE_RESPONSES` | on outside `production` | `1/0`, `true/false`, `yes/no`, `on/off`. Checks every JSON answer against its route's `response` schema |
| `OTEL_SERVICE_NAME` | `nexgile-platform-api` | Service name in logs, metrics and traces |
| `NEXGILE_OTEL_ENABLED`, `OTEL_EXPORTER_OTLP_ENDPOINT` and the other `OTEL_EXPORTER_OTLP_*` variables | off | OTLP traces, as in [OpenTelemetry](../opentelemetry.md) |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE` | unset; `NEXGILE_ENV`; `nexgile-platform-api@<version>` | The error tracker's DSN (OPS-04 step 7): unexpected exceptions of requests go there scrubbed ([observability.md](observability.md#error-tracking)). https only (http on a loopback address); a DSN that cannot be used logs `error_tracking_misconfigured` and reports nothing. Never logged; `error_tracking_on` at startup says it is set |
| `DATABASE_URL` (or `DATABASE_URL_FILE`) | required | `postgres://` URL of the app role `nexgile_app` (subject to row-level security). A secret: never logged; problems name the variable only. `sslmode=require` or `sslmode=verify-full` in `staging` and `production`. In `development` and `test` a superuser URL (the local container's) is accepted: tenant queries then run as `nexgile_app` with the local password |
| `DATABASE_SYSTEM_URL` (or `DATABASE_SYSTEM_URL_FILE`) | `DATABASE_URL` in `development` and `test` | URL of `nexgile_system` (sees every row through the `platform_roles` policy, no `BYPASSRLS`), used only by `Db.system()`. Required in `staging` and `production`, with `sslmode` as above, and different from `DATABASE_URL` |
| `DATABASE_POOL_MAX` | `20` | 1–1000 connections per pool (the app pool and the system pool each; plus one for `/readyz` and one for LISTEN). They open only as they are needed, but size PostgreSQL's `max_connections` for 2 × this + 2 per instance ([what one needs in memory](database.md#the-memory-of-a-connection)). Studio's requests that read whole packages use at most 40% of the app pool ([projects.md](../agents/projects.md#what-can-be-saved)) |
| `DATABASE_STATEMENT_TIMEOUT_MS` | `15000` | 100–3600000; a statement running longer is cancelled and the request answers 503 `unavailable` (`db_statement_timeout`) |
| `DATABASE_ACQUIRE_TIMEOUT_MS` | `5000` | 1–600000; how long a request waits for a free connection before 503 `unavailable` (`db_pool_timeout`). One whose turn would come later than that is told so at once |
| `PLATFORM_RATE_LIMIT_STORE` | `memory`; `postgres` in `staging` and `production` | `memory` (one instance, sliding window) or `postgres` (shared by every instance, fixed windows); `memory` is refused in `staging` and `production` |
| `PLATFORM_RATE_LIMIT_FACTOR` | `1` | 1–1000; every rate limit is multiplied by it, the `RateLimit-Limit` header included. The local stack sets `100` (`infra/.env.example`), because the web end-to-end suite (WEB-11) signs in and creates organisations far more often than a person does; set `1` in `infra/.env.local` to try the real limits. Anything but `1` is refused in `staging` and `production` |
| `PLATFORM_PRIVACY_CLOCK_OFFSET_DAYS` | `0` | 0–400; the privacy jobs (`privacy.deletion`, `privacy.retention`) and the restore deadline see the clock this many days ahead, so a deletion's 7-day grace period and the retention rules can be tried without waiting (OPS-07, `docs/privacy/data-inventory.md`). Refused in `staging` and `production` |
| `PLATFORM_JOBS_POLL_MS` | `1000` | 10–600000; how often the worker role looks for due jobs |
| `PLATFORM_JOBS_CONCURRENCY` | `8` | 1–256 jobs one worker runs at once, and up to half as many again where jobs that have run for three seconds hold all these places: those are for organisations that do not have several such slow jobs there, so a customer whose own Git server or machine hangs holds up nobody else |
| `PLATFORM_JOBS_LOCK_SECONDS` | `60` | 1–86400; a claimed job's lock, extended every third of it while the job runs (every second while the database does not answer). A job whose worker was killed is claimed again when it passes; until then the work behind it waits, such as the next messages of a Cowork thread. A worker that is told to stop ends its jobs first |
| `PLATFORM_OIDC_ISSUER` | `https://accounts.nexgile.com` | The account server people sign in with ([sign-in.md](sign-in.md)). `https` and not on this machine in `staging` and `production`; the development identity (`http://127.0.0.1:9400`) only in `development` and `test`. In an installation for one organisation it can [change](single-customer.md#another-sign-in-service) |
| `PLATFORM_OIDC_CLIENT_ID` | unset | The web app's OIDC client, at most 255 visible characters. Required in `staging` and `production` only while `PLATFORM_EMAIL_SIGNIN` is off. Unset, people sign in by email alone (the startup line `identity_email_only`); unset with the sign-in by email off, sign-in ends at `/sign-in?error=provider_unavailable` (a warning at startup says so) |
| `PLATFORM_EMAIL_SIGNIN` | `true`; `false` in `staging` and `production` with `PLATFORM_SINGLE_ORG=1`, where `true` is refused | The sign-in by email with an 8-digit code ([sign-in.md](sign-in.md#sign-in-by-email), ADR 0013): people sign in and sign up without the account server. `false` turns its routes off (404) |
| `PLATFORM_OIDC_CLIENT_SECRET` (or `PLATFORM_OIDC_CLIENT_SECRET_FILE`) | unset | The client's secret, sent with HTTP Basic; unset for a public client. A secret: never logged (`oidc_client_secret_set` in the startup line) |
| `PLATFORM_SESSION_IDLE_DAYS` | `7` | 1–365; a session not used for this long ends. At most `PLATFORM_SESSION_MAX_DAYS` |
| `PLATFORM_SESSION_MAX_DAYS` | `30` | 1–365; a session ends this long after sign-in, however often it is used |
| `PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS` | unset (every domain) | Comma-separated domains such as `acme.com`; only a verified email of one of them may sign in (`/sign-in?error=domain_not_allowed`) |
| `PLATFORM_STAFF_EMAIL_DOMAINS` | unset (none) | Comma-separated domains of the company's own email addresses. The launch status (OPS-10, `GET /internal/v1/ops/launch-status`) does not count an organisation whose owners all have such an email, or a person with such an email, as external ([../launch/checklist.md](../launch/checklist.md)) |
| `PLATFORM_MAX_ORGS_PER_USER` | `10` | 1–10000; organisations one person may create; the next answers 402 `quota_exceeded` ([organisations-and-roles.md](organisations-and-roles.md)) |
| `PLATFORM_DEFAULT_MAX_MEMBERS` | `50` | 1–1000000; members plus open invitations per organisation on the `default` plan (`members.max`; [usage-and-quotas.md](usage-and-quotas.md)) |
| `PLATFORM_AUDIT_RETENTION_DAYS` | `400` | 90–36500; sealed rows of the audit log older than this are deleted daily ([audit-log.md](audit-log.md)) |
| `PLATFORM_ACTIVITY_RETENTION_DAYS` | `90` | 1–36500; activity events older than this are deleted daily |
| `PLATFORM_KEY_PROVIDER` | `NEXGILE_CLOUD`'s ([Cloud defaults](#cloud-defaults)); `local` without it | The key provider: `local`, `aws-kms`, `gcp-kms`, `azure-key-vault` or `oci-vault` ([secrets-and-keys.md](secrets-and-keys.md#key-providers-plt-20)). `production` refuses `local` |
| `PLATFORM_KMS_KEY_ID` | required with a KMS provider | The current master key in the cloud's key service, in the provider's form (AWS key ARN, Cloud KMS crypto key name, versionless Key Vault key identifier, OCI key OCID). Startup wraps and unwraps with it and stops with `key_provider_unusable` when it cannot |
| `PLATFORM_KMS_KEY_IDS_PREVIOUS` | empty | Comma-separated earlier KMS keys of the same provider, used only to unwrap during a key change |
| `PLATFORM_KMS_ENDPOINT` | the cloud's own | Another address for the key service (a private endpoint, LocalStack); required with `oci-vault` (the vault's crypto endpoint), refused with `azure-key-vault`; `https` outside `development` and `test` |
| `PLATFORM_KMS_OCI_AUTH` | `workload-identity` | `oci-vault` only: `workload-identity` (OKE) or `config-file` (`OCI_CLI_CONFIG_FILE`, `OCI_CLI_PROFILE`; refused in `production`) |
| `PLATFORM_MASTER_KEY` (or `PLATFORM_MASTER_KEY_FILE`) | required with `local`; refused with a KMS provider | Base64 of 32 random bytes (`openssl rand -base64 32`); wraps every organisation key and signing key. Missing: `PLATFORM_MASTER_KEY is required (base64 of 32 bytes; see docs/cloud/secrets-and-keys.md)`; there is no built-in development key. A secret: never logged (`master_kek_id` in the startup line is the first 8 hex characters of its SHA-256) |
| `PLATFORM_MASTER_KEYS_PREVIOUS` (or `PLATFORM_MASTER_KEYS_PREVIOUS_FILE`) | empty | Comma-separated base64 keys used only to unwrap, during a master key rotation (`previous_master_kek_ids` in the startup line). Startup stops with `master_key_unknown` when rows use a key that is in neither variable |
| `PLATFORM_ALLOW_LOCAL_KEYS` | unset | No longer has an effect: `production` refuses `local` whatever it says (PLT-20). Accepted so older settings still load; remove it |
| `PLATFORM_DEK_CACHE_SECONDS` | `300` | 0–300; how long an unwrapped organisation key stays in memory (0 = never cached) |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `MICROSOFT_OAUTH_CLIENT_ID`, `SLACK_OAUTH_CLIENT_ID`, `SLACK_OAUTH_CLIENT_SECRET` (each also `_FILE`) | unset | Platform secrets passed to runners for hosted source sign-in (PLT-15, WEB-16); never logged (`platform_env_set` in the startup line names the ones that are set) |
| `GITHUB_API_URL` | `https://api.github.com` | GitHub's REST API ([github-app.md](github-app.md)); `http` or `https`, no user name, query or fragment, a trailing slash dropped; `https` in `staging` and `production`. The fake GitHub's address in the local stack and tests |
| `GITHUB_WEB_URL` | `https://github.com` | GitHub's web host (install page, the user authorization's code exchange, clone URLs); same rules |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_CLIENT_ID` | unset | The GitHub App: its numeric id, its URL name (`a–z 0–9 -`) and its client id (the App JWT's `iss`). Shown in the startup line |
| `GITHUB_APP_CLIENT_SECRET` (or `_FILE`) | unset | A client secret of the App, for the user authorization during installation. Never logged |
| `GITHUB_APP_PRIVATE_KEY` (or `GITHUB_APP_PRIVATE_KEY_FILE`) | unset | The App's RSA private key in PEM (a key on one line with `\n` escapes works). Not a PEM private key, or not RSA: startup stops naming the variable, never the content. Never logged |
| `GITHUB_APP_WEBHOOK_SECRET` (or `_FILE`) | unset | The webhook secret; at least 32 characters in `staging` and `production`. Never logged |
| `GITHUB_APP_WEBHOOK_SECRET_PREVIOUS` (or `_FILE`) | unset | The previous webhook secret, also accepted while it is rotated (`github_webhook_rotation` in the startup line); not the same as the current one |
| `PLATFORM_ALLOW_PRIVATE_GIT_HOSTS` | empty | Comma list of CIDRs (`10.0.0.0/8,fd00::/8`) whose addresses GitLab and generic Git connections, and the service for [public code](public-code-check.md) that an admin entered, may call although they are private, loopback or link-local; for single-tenant deployments only. A value that is not a CIDR stops startup naming the variable ([git-hosts.md](git-hosts.md)) |
| `PLATFORM_ALLOW_PRIVATE_DATA_HOSTS` | empty | WIS-4: comma list of CIDRs (`10.0.0.0/8,fd00::/8`) whose addresses the [databases that a chat can ask](data-connections.md) may have although they are private, loopback or link-local, also without encryption (`tls: off`) and at another port than the usual one. The other programs that people connect (documents, tickets, designs, findings) may have them too, over HTTPS (CTL-10); addresses that somebody writes down for a webhook or a callback may not. For single-tenant deployments and development only. A value that is not a CIDR stops startup |
| `AZURE_DEVOPS_FAKE_URL` | unset | Where the made-up Azure DevOps of the local stack answers for Microsoft's hosts ([local-stack.md](local-stack.md#fake-azure-devops)): an `http` address without a path. Refused in `staging` and `production`; unset, the real `dev.azure.com` is called |
| `BITBUCKET_FAKE_URL` | unset | Where the made-up Bitbucket of the local stack answers for `bitbucket.org`, `api.bitbucket.org` and the made-up Data Center server `bitbucket.contoso.test` ([local-stack.md](local-stack.md#fake-bitbucket)): an `http` address without a path. Refused in `staging` and `production`; unset, the real hosts are called |
| `ADVISORIES_URL` | `https://osv-vulnerabilities.storage.googleapis.com` | Where the open database of weaknesses lies as files, one folder for each system of packages ([are-we-affected.md](are-we-affected.md#the-open-database)): an `https` address without a query (`http` only in `development` and `test`), also of a mirror of your own. Each file is read whole once a day by the worker, so no name of a package leaves the installation. Empty: no weaknesses are read, and the page Are we affected? answers from the packages alone |
| `SOURCES_FAKE_URL` | unset | Where the made-up sources of the local stack answer for people who sign in to them with their own account ([personal-sign-ins.md](personal-sign-ins.md#on-a-developers-machine)): an `http` address without a path. Refused in `staging` and `production`; unset, a source is called over HTTPS only |
| `OPEN_GIT_FAKE_URL` | unset | Where the made-up repositories of the local stack answer for `github.com`, `gitlab.com` and `git.northwind.test` when Studio takes in a skill by its address ([local-stack.md](local-stack.md#fake-open-git-hosts)): an `http` address without a path. Refused in `staging` and `production`; unset, the real hosts are called |
| `CHAT_PROGRAMS_FAKE_URL` | unset | Where the made-up chat programs of the local stack answer for `slack.com` and `api.slack.com` ([local-stack.md](local-stack.md#fake-chat-programs)): an `http` address without a path. Refused in `staging` and `production`; unset, the real hosts are called |
| `CLOUDS_FAKE_URL` | unset | Where the made-up clouds of the local stack answer for Amazon, Google, Azure and Vault when Settings, Cloud sign-in checks one ([local-stack.md](local-stack.md#fake-clouds)): an `http` address without a path. Refused in `staging` and `production`; unset, the real ones are called |
| `PLATFORM_IDENTITY_ISSUER` | `PLATFORM_PUBLIC_URL` | The address that customers' clouds trust as the maker of the tokens ([cloud-sign-in.md](cloud-sign-in.md)), when it is another than the app's: `https`, in small letters, without a slash at its end. `/.well-known/openid-configuration` and `/.well-known/jwks.json` must answer there. **Never change it** once a customer uses it: every rule in their clouds names it |
| `STUDIO_TRIALS_PROVIDER` | `none` | Where the Runtimes for trials of Studio run (HST-1, [trial-runtime-operators.md](../agents/trial-runtime-operators.md) has the steps and what a trial costs): `fly-machines`, `kubernetes`, or `made-up` (programs of this computer, refused in `staging` and `production`). Without it there are no trials, whatever `studio.gaps.hst` says. Every other `STUDIO_TRIALS_…` counts only with it, and a name that is none of them stops startup |
| `STUDIO_TRIALS_ADDRESS`, `STUDIO_TRIALS_PLACE`, `STUDIO_TRIALS_IMAGE` | unset; required with a provider (the image not with `made-up`) | The address below which each trial has its own, `https` and on another domain than the platform's own; where the machines are, in words; and the image of `infra/trial`, by digest |
| `STUDIO_TRIALS_RUNNER_…` | as the `RUNNER_…` below | The settings of the trials' provider: each `RUNNER_…` of this page with `STUDIO_TRIALS_` before it. The workspaces' own do not count for the trials, and `STUDIO_TRIALS_RUNNER_FLY_APP` (`…_K8S_NAMESPACE`) must be another one than theirs |
| `STUDIO_TRIALS_MODEL_KEY` (or `_FILE`) | unset; required with a provider | The key of the account at the maker of the models that the trials use. Never logged, and never sent to a machine |
| `STUDIO_TRIALS_MODEL_ADDRESS`, `STUDIO_TRIALS_MODELS` | `https://api.anthropic.com`, and three models | The maker (it speaks the Messages API), and `<role>=<model>:<US dollars for a million tokens in>:<and out>` separated by commas, with one for `main` |
| `STUDIO_TRIALS_DAYS`, `STUDIO_TRIALS_LIMIT_USD`, `STUDIO_TRIALS_IDLE_MINUTES`, `STUDIO_TRIALS_MOST`, `STUDIO_TRIALS_HOUR_USD` | `14`, `20`, `30`, `20`, `0.03` | How long a trial lasts (1–90), what its models may cost (0.01–1000), after how many minutes without a person it sleeps (5–1440), how many there are at once in all organisations (1–10000), and what an hour of a machine costs (0–100) |
| `STUDIO_TRIALS_OPERATORS` | empty | Comma list of the email addresses of the people who see and end the trials of all organisations. Not in the startup line |
| `STUDIO_TRIALS_DATABASE` (or `_FILE`) | unset; required with `made-up`, refused with another | An administrator's address of a PostgreSQL on this computer, in which each made-up trial gets a database. Never logged |
| `STUDIO_HOSTED_REAL`, `STUDIO_HOSTED_REGIONS` | `off`; unset | Who may order a Runtime for real work that Nexgile runs (RDY-6, [hosted-runtime-operators.md](../agents/hosted-runtime-operators.md) has the steps and what one costs): `off`, `all`, or the short names of organisations; and the regions to choose from, such as `eu,us`. Without a region there are none, whatever `studio.gaps.hst` says. A name that is no setting of them stops startup |
| `STUDIO_HOSTED_IMAGE`, `STUDIO_HOSTED_DOORS` | unset; every region | The image of `infra/hosted`, by digest (not needed with `made-up`), and the regions whose addresses this process answers |
| `STUDIO_HOSTED_<REGION>_…` | [as listed there](../agents/hosted-runtime-operators.md#the-settings) | Of each region: its name, its address, where its machines run (`fly-machines`, `kubernetes`, or `made-up`, which is refused in `staging` and `production`), the settings of that place (each `RUNNER_…` below with this prefix), its buckets, its logs, its fixed addresses and how many there are at most. A store of customers' data that names no region, or one outside of `…_WITHIN`, stops startup. `…_BUCKETS_KEY` and `…_DATABASE` can lie in a file (`_FILE`), and are never logged |
| `STUDIO_HOSTED_CERTIFICATES`, `STUDIO_HOSTED_CERTIFICATES_…` | `none` | Certificates for own names of customers: `usual` (Let's Encrypt) or another directory (RFC 8555), whom it writes to, and the port at which this process shows them (`8443`) |
| `STUDIO_HOSTED_OWN_KEYS` | `none` | At which services a customer's own key may be: `aws-kms`, `gcp-kms`, `azure-key-vault`, `oci-vault` |
| `STUDIO_HOSTED_OWN_KEYS_AWS_KMS_LOGIN`, `STUDIO_HOSTED_OWN_KEYS_GCP_KMS_LOGIN`, `STUDIO_HOSTED_OWN_KEYS_AZURE_KEY_VAULT_LOGIN`, `STUDIO_HOSTED_OWN_KEYS_OCI_VAULT_LOGIN` | unset | The name of this program's login at each of these services. The page of a hosted Runtime shows it, so that a customer can let it use their key |
| `STUDIO_HOSTED_PLACES`, `STUDIO_HOSTED_PLACE_<CODE>_NAME`, `STUDIO_HOSTED_PLACE_<CODE>_KEY` (or `…_KEY_FILE`), `STUDIO_HOSTED_PROMISE` | none | The places that measure hosted Runtimes from outside, two to eight, each with its name and its key, and the promised uptime in percent, such as `99.9` (RDY-8, [the steps](../agents/hosted-runtime-operators.md#measure-from-two-places)) |
| `STUDIO_HOSTED_OPERATORS`, `STUDIO_HOSTED_SUPPORT` | nobody | Email addresses of accounts, with commas: who sees all hosted Runtimes with their breaks and writes about them, and for whom a customer may [open a door](../agents/hosted-runtime-operators.md#support) |
| `STUDIO_GIVEN_CHECKERS` | empty | Comma list of the email addresses of the people at Nexgile who read a project before other organisations get it (LIB-4, [given-projects-operators.md](../agents/given-projects-operators.md)). Empty: no organisation gives or sees any, whatever the switch says. Something that is not an address stops startup. Not in the startup line |
| `PLATFORM_OPERATORS` | empty | Comma list of the email addresses of the people who run the product (SWI-2, [connection-tries.md](../specs/connection-tries.md)): they try a connection to another system with a real account, and switch it on for one organisation or for all. The address has to be confirmed. Empty: that page is 404 for everybody. Something that is not an address stops startup. Not in the startup line |
| `PLATFORM_SSO_DNS_RESOLVER` | `system` | How verified domains are looked up (PLT-18, [single-sign-on.md](single-sign-on.md)): `system` (DNS through `node:dns`) or `dev-test-tld`, which answers the expected TXT record for any domain under `.test` and nothing else, so the local stack and the end-to-end tests verify `acme.test` without DNS. `dev-test-tld` stops startup outside `development` and `test` |
| `PLATFORM_SSO_DNS_SERVERS` | empty (the system's resolvers) | Comma list of DNS servers for `system` (`1.1.1.1,[2606:4700:4700::1111]:53`): an IP address, `<IPv4>:<port>` or `[<IPv6>]:<port>`. Anything else, or a list with `dev-test-tld`, stops startup naming the variable |
| `PLATFORM_SSO_ENFORCEMENT_OFF` | `0` | `1` turns single sign-on enforcement off for every organisation (PLT-18's kill switch, [single-sign-on.md](single-sign-on.md#enforcement)): members who signed in through the default provider get in again while each organisation's `enforced` setting stays as it is, and single sign-on itself keeps working. platform-api logs `sso_enforcement_off` at `warn` when it starts with it |
| `PLATFORM_SINGLE_ORG` | `0` | `1` runs this installation for one customer (CTL-10, [single-customer.md](single-customer.md)): a second organisation and a personal space cannot be made (403 `single_org`), and a first sign-in makes an account only for someone with an open invitation into the one organisation (members join it by invitation); people who already have an account still sign in. The one organisation is made by its first owner, who gets a link that works once (`bun run admin installation first-owner`). In `staging` and `production` it needs the company's own sign-in (`PLATFORM_OIDC_ISSUER`, `PLATFORM_OIDC_CLIENT_ID`), and the sign-in by email is off. Off is the hosted product, unchanged. platform-api logs `single_org_mode` when it starts with it |
| `PLATFORM_OUTGOING_OFF` | empty | Comma list of the [outgoing connections](single-customer.md#nothing-goes-home) that this installation does not make (CTL-10), by the names of the table there, such as `push,web_search,public_code`. A call of such a kind is refused before it leaves, and no page opens it again. A name that is not in the table, or one of an always-on kind (`sign_in`, `own_cloud`), stops startup. With `packages`, `git_host` or `model` a workspace reaches only what the platform lists for it. The startup log line carries `outgoing_closed` |
| `PLATFORM_UPDATES_URL` | the file of the hosted product | The list of versions of installations (CTL-10, [single-customer.md](single-customer.md#versions)): an `https` address without a user name, such as a copy in your own network; set to nothing, nobody is asked. Read once a day, and only with `PLATFORM_SINGLE_ORG=1` after an Owner or Admin switched **Our update service** on. The startup log line carries `updates_url` |
| `PLATFORM_INSTALLED_VERSION` | unset | The name of the version that runs here, such as `2027.1.0` (CTL-10). Unset, the name is looked up by the commit of the image (`NEXGILE_VERSION`). The startup log line carries `installed_version` |
| `PLATFORM_PROXY_RESOLVES` | `0` | `1` in an installation for one customer whose network knows no name outside (CTL-10, [single-customer.md](single-customer.md#the-network-of-the-company)): a name that platform-api cannot look up goes to the company's proxy as it is, which looks it up and refuses what nobody may reach. A name that it can look up is checked as always. Needs `PLATFORM_SINGLE_ORG=1` and `HTTPS_PROXY`; anything else stops startup |
| `HTTPS_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS` | unset | Every call of platform-api follows them, also its sockets to chat programs and voices and what goes to AWS for keys and files; name those of your cloud in `NO_PROXY` when they have to be reached straight. Mail (SMTP) and a database go straight in any case. With `PLATFORM_SINGLE_ORG=1` (CTL-10) the workspaces in the cluster get them too: each egress gateway hands its connections to that proxy, and every program in a workspace trusts those certificates beside the public ones. There the proxy is `http://<host>:<port>` without a name and a password, and the file holds certificates (PEM); anything else stops startup |
| `OAUTH_ACCESS_TOKEN_TTL_SECONDS` | `3600` | 60–86400; how long an OAuth access token for `/mcp` or `/api` works (HND-06, [oauth.md](oauth.md)) |
| `OAUTH_REFRESH_IDLE_DAYS` | `30` | 1–365; an OAuth refresh token unused this long stops working |
| `OAUTH_REFRESH_ABSOLUTE_DAYS` | `90` | 1–365 and at least `OAUTH_REFRESH_IDLE_DAYS`; a token family ends this long after its code exchange, used or not |
| `OAUTH_EXTRA_REDIRECT_SCHEMES` | empty | Comma list of private-use redirect URI schemes in reverse domain form (`com.example.app`) that OAuth clients may register besides https and loopback http (RFC 8252 §7.1), for a client whose setup guide shows it needs one. Anything else stops startup naming the variable |
| `MCP_ALLOWED_ORIGINS` | empty | Comma list of browser origins besides `PLATFORM_ALLOWED_ORIGINS` that may call `/mcp` (a browser-based MCP client such as the MCP Inspector); https in production. A request without `Origin` (command-line and desktop clients) is always allowed (HND-01, [mcp.md](../specs/mcp.md)) |
| `MCP_CALLS_PER_HOUR_PER_GRANT` | `600` | Tool calls of one OAuth grant in an hour |
| `MCP_WRITES_PER_HOUR_PER_GRANT` | `60` | Write tool calls of one OAuth grant in an hour; at most `MCP_CALLS_PER_HOUR_PER_GRANT` |
| `MCP_CALLS_PER_HOUR_PER_USER` | `1200` | Requests of one person to `/mcp` in an hour, across clients |
| `MCP_AGENT_CALLS_PER_HOUR_PER_USER` | `12000` | Requests of the product's own agents that work for one person, in an hour, all answers together; they do not count in the line above |
| `MCP_CONCURRENT_REQUESTS_PER_GRANT` | `4` | 1–100; requests of one OAuth grant, personal API token or Ask the agent answer that one instance runs at once. The others wait their turn without a database connection, so one caller's burst of tool calls cannot take the whole pool; one that waits 30 seconds, or finds 256 of its caller's requests waiting, answers 429 `rate_limited` (`mcp_inflight_refusals_total`) |
| `RUNNER_PROVIDER` | `NEXGILE_CLOUD`'s ([Cloud defaults](#cloud-defaults)); without it `docker` in `development`, `fake` in `test`, unset in `staging` and `production` | Who runs the workspaces' runners (PLT-07, [workspaces-and-runners.md](workspaces-and-runners.md)): `kubernetes` (OPS-11: a pod per runner in a Kubernetes cluster, the `RUNNER_K8S_*` settings below and [runner-hosting.md](runner-hosting.md#the-kubernetes-binding-ops-11-m2)), `fly-machines` (ADR 0015: a Fly Machine per runner, the `RUNNER_FLY_*` settings below and [fly.md](fly.md#runners)), `docker` (containers on the local Docker daemon, below) or `fake` (in memory, no runner process). `docker` and `fake` are refused in `staging` and `production`. `none` leaves the service without a provider in any environment, so the workspace routes answer 503 `runner_provider_not_configured` and the rest runs (`bun run local:dev`, [local-stack.md](local-stack.md#without-docker)). Another value stops startup naming the providers there are. Empty counts as unset, so OPS-01's host mode (`RUNNER_PROVIDER=`) gets the default |
| `RUNNER_K8S_RUNTIME_CLASS` | `NEXGILE_CLOUD`'s ([Cloud defaults](#cloud-defaults)); unset otherwise | The Kubernetes runtime class of runner pods (a microVM per pod), for OPS-11's `kubernetes` provider, which requires it; a Kubernetes name (lower-case letters, digits and `-`, at most 63). `runc` and `crun` (the node's own kernel, no sandbox) are refused in `staging` and `production`: they are for a local cluster (kind) only. There the binding also reads the class before its first create or start (runner-hosts grants `get` on that one class) and refuses the create as `invalid` when its handler is `runc`, `crun` or `youki`, whatever the class is called ([runner-hosting.md](runner-hosting.md#the-kubernetes-binding-ops-11-m2)). Shown as `runner_runtime_class` |
| `RUNNER_IMAGE` | `nexgile/cloud-runner:dev` | The runner image while the `runner_image` platform setting is absent. An image reference (`registry/name:tag` or `name@sha256:<64 hex>`); pinned by digest in `staging` and `production` once a provider is set, and in every environment with `kubernetes` (on kind, push it to the cluster's registry and use its digest) |
| `RUNNER_START_TIMEOUT_SECONDS` | `120` | 1–3600; a start not ready by then ends `failed` (`start_timeout`, or `provider_error` when provider calls kept failing); a crash restart gets 90 s more, the volume lease a crashed runner may leave ([workspaces-and-runners.md](workspaces-and-runners.md)) |
| `RUNNER_TLS_CA_FILE` | unset | A PEM file of the authority that signs the runners' RPC certificates (OPS-11). PLT-15's `callRunner` and the gateway check a `wss://` runner endpoint against it, else against the system's authorities; the check is never turned off. Read at startup, relative to the folder platform-api runs from; a file that cannot be read or holds no `BEGIN CERTIFICATE` block stops startup. Both read it again when it changes (size, modification time or inode), so a rotated CA is trusted from the next connection on without a restart; while it cannot be read, new connections fail (`tls_ca_unreadable`). Unset in development and test (the Docker provider gives `ws://`). Required with `kubernetes` and `fly-machines`, which also issue each runner's certificate from it (with `RUNNER_TLS_CA_KEY_FILE`). The startup line shows only `runner_tls_ca_file_set` |
| `RUNNER_TLS_CA_KEY_FILE` | unset; required with `kubernetes` and `fly-machines` | The private key (PEM, unencrypted: PKCS#8, SEC 1 or PKCS#1) of a CA certificate in `RUNNER_TLS_CA_FILE` (during a rotation that file holds the new and the old CA certificate, and this is the new key). The `kubernetes` and `fly-machines` providers issue each runner instance an ECDSA P-256 server certificate for its pod's (or Machine's) DNS name with it, valid 720 hours, or until the CA expires when that is sooner; in the CA's last hour every create is refused, so rotate it before then: `runner_tls_ca_expiry_timestamp_seconds` and the `RunnerCaExpiring` alerts (tickets 45 and 14 days ahead) watch it ([runner-hosting.md](runner-hosting.md#the-runner-ca)). Startup stops when the two do not match, the certificate is not a CA (`basicConstraints` CA and `keyCertSign`), it has expired or is not yet valid, or the key is not P-256, P-384 or RSA of 2048 bits or more; the message never quotes the key. Both files are read again when they change (a rotated pair takes effect without a restart; a broken pair refuses issuing and keeps the old CA's runners running). Never shown in the startup line |
| `RUNNER_STOP_GRACE_SECONDS` | `60` | 0–600; how long a stopping runner may take to flush before the provider kills it |
| `RUNNER_RECONCILE_INTERVAL_SECONDS` | `15` | 1–3600; how often the worker role's reconciler looks at every workspace that needs a step |
| `RUNNER_HOUR_PRICES_USD` | none | What an hour of a machine of each size costs in US dollars, such as `small:0.02,medium:0.04,large:0.08`, for the cost of the [machines of threads](workspaces-and-runners.md#a-machine-for-a-thread). All three sizes, or the start is refused. Without it no cost is shown |
| `RUNNER_MAX_RESTARTS` | `3` | 0–100 crash restarts within 10 minutes; the next crash ends the workspace `failed` (`crash_loop`) until someone starts it |
| `RUNNER_ORPHAN_GRACE_SECONDS` | `3600` | 60–604800; a runner the provider still has without an active runner instance, and RUN-09's egress gateway of a workspace with none, is removed by the `runner.orphans` job (every 10 minutes) once it has been left over this long ([workspaces-and-runners.md](workspaces-and-runners.md#orphans-and-left-over-resources)) |
| `PLATFORM_DEFAULT_MAX_WORKSPACES` | `20` | 1–100000 workspaces per organisation on the `default` plan (`workspaces.max`); the next create answers 402 `quota_exceeded` (`details.limitKey: 'workspaces.max'`) |
| `PLATFORM_DEFAULT_MAX_RUNNING` | `3` | 1–100000 workspaces of an organisation running at once on the `default` plan (`runners.running.max`); the next start answers 402 `quota_exceeded` (`details.limitKey: 'runners.running.max'`) |
| `PLATFORM_MAX_RUNNING_RUNNERS` | `10` in `development` and `test`; required in `staging` and `production` | 1–1000000 runners the whole environment runs at once (OPS-13), on top of each organisation's plan limit. A start, wake or create past it answers 503 `capacity_full` with `Retry-After: 60` (`details.max`); the web app shows `cloud.capacity.full`. Checked under one locked counter row (`runner_capacity`), so concurrent wakes cannot pass it. The value per environment and its source are in [capacity-and-cost.md](capacity-and-cost.md); lower it on the local stack to try the refusal ([local-stack.md](local-stack.md)) |
| `PLATFORM_ABUSE_SOURCE` | `docker` in `development` when `RUNNER_PROVIDER` is docker, otherwise `fake` in `development` and `test`; unset (no detector) in `staging` and `production` | Where OPS-13's abuse detector (job `abuse.detect`, every 5 minutes on the worker) reads runner CPU and egress decisions: `docker` (the local Docker daemon: `docker stats` and the egress gateways' logs), `fake` (tests) or `none`. `docker` and `fake` are refused in `staging` and `production`, where OPS-11's hosted source comes; until then the worker logs `abuse_detector_disabled` at startup there ([abuse.md](../runbooks/abuse.md#the-abuse-detector)) |
| `PLATFORM_QUOTA_STOPS` | `on` | `on` or `off`. `off` keeps quota warnings and start refusals but never stops a running workspace when an organisation passes a monthly limit plus its grace (`quota_stop_skipped` is logged instead); for a metering bug ([usage-and-quotas.md](usage-and-quotas.md#warnings-and-stops)) |
| `PLATFORM_BILLING_PROVIDER` | `none` | `none` (billing off: plans only from `scripts/plans.ts`, the billing webhook answers 404) or `fake` (development and test only; startup fails elsewhere). A real provider's adapter adds its id ([billing.md](billing.md)) |
| `PLATFORM_BILLING_FAKE_SECRET` | unset | Required with `fake`: the HMAC key its webhooks are signed with (any string in development, such as `dev-only`); `_FILE` works |
| `PLATFORM_BILLING_GRACE_DAYS` | `7` | 0–60 days a `past_due` subscription keeps its plan before the organisation moves to `default` |
| `PLATFORM_BILLING_ALLOWED_ORIGINS` | empty; with `fake` the origin of `PLATFORM_PUBLIC_URL` | Comma list of the billing provider's checkout and portal origins, which the web app may send people to; `https` outside development and test |
| `PLATFORM_BILLING_APPLY_PAUSED` | `0` | `1` is the billing kill switch: webhooks are verified, stored and acknowledged, but `billing.apply` and `billing.grace` stay queued and change no plan until it is unset and the worker restarts |
| `PLATFORM_HOSTED_MODEL_API_KEY` (or `_FILE`) | unset: no model of Nexgile's is offered | The provider key behind Nexgile's own model (ACC-5, [ADR 0018](../adr/0018-hosted-default-model.md), [organisation-ai.md](organisation-ai.md)), at least 8 characters. Never logged. An organisation is offered the model when the flag `specs.hosted_model` is on for it |
| `PLATFORM_HOSTED_MODEL_MODELS` | `claude-opus-5-5` | Comma list of at most 10 model ids that are offered; the first is the default |
| `PLATFORM_HOSTED_MODEL_DAILY_COST_USD` | `5` | 0–100000; what an organisation's agent work on Nexgile's model may cost in a UTC day. Never above `SPECS_AGENT_ORG_DAILY_COST_USD`: the lower one holds |
| `PLATFORM_HOSTED_MODEL_FAKE_URL` | unset | The address of a fake model, such as `http://fake-llm:4120/v1`; `http` or `https`. Refused in `staging` and `production` |
| `PLATFORM_DIRECT_MODEL_FAKE_URL` | unset: the provider of the organisation's AI connection is asked | WIS-3: the address of a fake model for the questions that platform-api itself asks for [the wiki of a repository](repository-wiki.md), and of a fake speech service for [dictation](dictation.md) without a workspace, such as `http://127.0.0.1:4120/v1`; `http` or `https`. Refused in `staging` and `production` |
| `RUNNER_MAX_TURN_MINUTES` | `240` | 1–1440; passed to every runner as `NEXGILE_RUNNER_MAX_TURN_MINUTES` (OPS-13): an agent turn that runs longer is stopped and the chat shows `cloud.task.durationLimit` |
| `WORKSPACE_VOLUME_RETENTION_DAYS` | `7` | 0–3650; a deleted workspace's volume is kept this long (an operator can restore it), then the `runner.volume_delete` job deletes it with the workspace's secrets and keys |
| `BACKUP_VOLUME_SNAPSHOTS` | off | `on` runs OPS-06's `backups.volume_snapshots` job every 15 minutes on the worker role: a snapshot of a workspace's volume at each stop (last 3 kept), every 6 hours while it runs (last 4), and a daily copy to `BACKUP_REGION` (last 7), through the runner provider's volume snapshots (the Docker daemon's for `docker`: tar files in `infra/.data/snapshots/`, read and written by a container of `RUNNER_IMAGE`). Needs a runner provider; with the fake one nothing is taken and `backup.snapshot.unavailable` is logged ([backups.md](backups.md#workspace-volumes)). Refused with `RUNNER_PROVIDER=fly-machines`: Fly.io has no named snapshots; it keeps its own daily snapshot of every volume for 5 days ([fly.md](fly.md#runners)) |
| `BACKUP_REGION` | unset | The region daily volume snapshot copies go to (OPS-02's backup region); 3 to 32 lower-case letters, digits or hyphens. Unset: no copies are made. Refused with `BACKUP_VOLUME_SNAPSHOTS` and `RUNNER_PROVIDER=kubernetes`: a cluster's VolumeSnapshots stay in its region, so the provider makes no copies (copying workspace volumes to the backup region needs the cloud's own snapshot copy, not built yet) |
| `RUNNER_OTLP_ENDPOINT` | unset | The OpenTelemetry collector a runner sends to (RUN-12), passed as `NEXGILE_RUNNER_OTLP_ENDPOINT`; an http or https URL without a user name or password. Not passed when unset. The startup line shows only `runner_otlp_endpoint_set` |
| `RUNNER_LAYERS_URL` | unset: from their publishers | Where workspaces fetch the large programs that are not in their image (SHW-6, [VS Code in the browser](web-editor.md#settings)): `<address>/<file name>`, passed as `NEXGILE_RUNNER_LAYERS_URL`. An https address without a user name, password or query (http outside staging and production). Sums are checked wherever a program comes from. The startup line shows only `runner_layers_url_set` |
| `RUNNER_EXTENSION_STORE_URL` | unset: Open VSX | The store of the extensions of VS Code in the browser (SHW-6), in the form of Open VSX, passed as `NEXGILE_RUNNER_EXTENSION_STORE_URL`; the same rules. Its host belongs on the organisations' network lists. The startup line shows only `runner_extension_store_url_set` |
| `RUNNER_PHONES_ON_TRIAL` | unset | Development and test only: phones for the apps that a workspace builds ([MCH-8](phone-apps.md#operating-it)) where the machine has no virtualisation. `made-up`: small programs that answer as Google's do, from this checkout; `without-kvm`: the real ones, which take minutes. Passed as `NEXGILE_RUNNER_PHONES_ON_TRIAL`. Refused in `staging` and `production` |
| `RUNNER_ANTHROPIC_STANDIN` | unset | Development and test only: the address of a made-up model on this computer (`http://host.docker.internal:4120`) that answers a runner in the place of `api.anthropic.com`, so that an organisation's connection to Anthropic can be tried without one. Passed as `NEXGILE_TEST_PROVIDER_STANDINS`. Refused in `staging` and `production` |
| `RUNNER_EGRESS_PRIVATE_ALLOW` | unset | Comma-separated `host:port` entries (OPS-08's fake model) that runners of the test organisations (`nexgile-load-*`, `nexgile-synthetic`, `nexgile-iso-a`, `nexgile-iso-b`, slugs starting `e2e-`) may reach on a private address, passed as `NEXGILE_EGRESS_PRIVATE_ALLOW` in `staging` only (RUN-09 step 3). Refused in `production` |
| `RUNNER_DOCKER_NETWORK` | `nexgile-runners` | The Docker provider's network, created when missing. A Docker name |
| `RUNNER_DOCKER_PLATFORM_URL` | `http://host.docker.internal:<PLATFORM_INTERNAL_PORT>` | platform-api's internal listener as a runner container reaches it (the runner's `NEXGILE_PLATFORM_URL`; `http://host.docker.internal:4101` in the local stack). On Linux, `host.docker.internal` is the bridge network's gateway, so the internal listener must listen there too (`PLATFORM_INTERNAL_HOST`) |
| `RUNNER_DOCKER_BOOTSTRAP_DIR` | `.data/runner-bootstrap` | Where the Docker provider writes each runner's bootstrap token file before it starts (created with mode 0700), relative to the folder platform-api runs from (`apps/platform-api/.data/runner-bootstrap`, ignored by git). No comma |
| `RUNNER_DOCKER_DEV_GH_CA_FILE` | `../../infra/.data/fake-github/tls/cert.pem` | In `development` only: the fake GitHub's public certificate (OPS-01). When the file exists, runners get `NEXGILE_DEV_GH_HOST=host.docker.internal:4112`, `NEXGILE_DEV_GH_CA_FILE` and a read-only mount of it, and the fake's `host:port`s as the runner reaches them (`:4110`, `:4112`) join `NEXGILE_EGRESS_ALLOWED_DOMAINS`, so a thread's sandboxed `git push` and `gh` reach it; when it is missing, `runner_dev_gh_ca_missing` is logged once. No comma |
| `RUNNER_DOCKER_DEV_GITLAB_CA_FILE` | `../../infra/.data/fake-gitlab/tls/cert.pem` | In `development` only: RUN-19's fake GitLab's public certificate (`cloud:dev --gitlab=fake`). When the file exists, runners get a read-only mount of it, `NEXGILE_DEV_GITLAB_HOST=host.docker.internal:4111` and `NEXGILE_DEV_GITLAB_CA_FILE` (their Git trusts it for that address only) and `NODE_EXTRA_CA_CERTS` (their GitLab calls). The connection's `localhost:4111` reaches their clone URL, credentials and `NEXGILE_EGRESS_ALLOWED_DOMAINS` as `host.docker.internal:4111`. A missing file (no fake GitLab) adds nothing and logs nothing. No comma |
| `RUNNER_DOCKER_SECURITY_DIR` | this checkout's `infra/runner/security` | RUN-09's folder (`profile.json`, `seccomp-runner.json`) whose profile every runner container gets: uid 10001, a read-only root, no capability, `no-new-privileges`, RUN-09's seccomp and AppArmor profiles and an unmasked `/proc`, which bubblewrap needs (since RUN-16 a runner without a working sandbox never becomes ready). A relative value is read against the folder platform-api runs from. Startup refuses a folder without RUN-09's files or with a weaker profile. On a host with AppArmor, load the profile once per boot (`sudo infra/runner/security/load-apparmor.sh`); otherwise a runner's start fails with that instruction. The `kubernetes` provider reads the same `profile.json` for its pods' security context (`RunnerPodSecurity`) and loads `docker-egress.ts` for each sandbox's egress gateway pod, and startup refuses a folder without either |
| `RUNNER_DOCKER_KVM` | `off` | `on`: workspaces from the size `large` on get this machine's `/dev/kvm` and its group, for [phones](phone-apps.md#where-one-can-run). Without the device, or when it is for root alone, a workspace starts without it, and the log says why (`runner_docker_no_kvm`) |
| `RUNNER_K8S_API` | `in-cluster` | The `kubernetes` provider's API server (OPS-11 M2, [runner-hosting.md](runner-hosting.md#the-kubernetes-binding-ops-11-m2)). `in-cluster` uses the pod's service account: `KUBERNETES_SERVICE_HOST` and `KUBERNETES_SERVICE_PORT` (Kubernetes sets both in every pod; startup stops without them) and the token and CA in `/var/run/secrets/kubernetes.io/serviceaccount`. Otherwise an `https` URL without a user name, password, query or fragment, with `RUNNER_K8S_API_TOKEN_FILE` and `RUNNER_K8S_API_CA_FILE`. TLS to the API server is always verified against that CA, never the system's. Shown as `runner_k8s_api` |
| `RUNNER_K8S_API_TOKEN_FILE` | unset; required with a URL | A file holding the bearer token platform-api calls the API server with (only with `RUNNER_K8S_API` set to a URL). Read again every minute and after a 401, so a projected or rotated token takes effect without a restart; an empty file stops startup. Never logged or shown |
| `RUNNER_K8S_API_CA_FILE` | unset; required with a URL | The API server's CA certificate, PEM (only with `RUNNER_K8S_API` set to a URL); read again with the token |
| `RUNNER_K8S_NAMESPACE` | `nexgile-runners` | The one namespace the provider works in: runner pods, their spec ConfigMaps and Secrets, workspace volume claims and VolumeSnapshots (runner-hosts' `runner_namespace`). A namespace name |
| `RUNNER_K8S_SERVICE` | `nexgile-runners` | The headless Service that gives each runner pod its DNS name, `<runner>.<service>.<namespace>.svc.<cluster domain>`, the name in the runner's TLS certificate (runner-hosts creates it). A Service name |
| `RUNNER_K8S_CLUSTER_DOMAIN` | `cluster.local` | The cluster's DNS domain (the kubelet's `clusterDomain`) |
| `RUNNER_K8S_STORAGE_CLASS` | `nexgile-runner-volumes` | The StorageClass of workspace volume claims (runner-hosts creates it, encrypted with `RUNNER_K8S_VOLUME_KEY_ID`, `reclaimPolicy: Retain`, `WaitForFirstConsumer`) |
| `RUNNER_K8S_SNAPSHOT_CLASS` | `nexgile-runner-volumes` | The VolumeSnapshotClass of workspace snapshots (`snapshot.storage.k8s.io/v1`; the cluster needs the snapshot CRDs and controller) |
| `RUNNER_K8S_VOLUME_ACCESS_MODE` | `ReadWriteOncePod` | `ReadWriteOncePod` (one pod may mount a volume, Kubernetes 1.29+ with a CSI driver) or `ReadWriteOnce` (one node; for a CSI driver without `ReadWriteOncePod`) |
| `RUNNER_K8S_RECLAIM` | `retain` | What the storage and snapshot classes do with a deleted claim's disk: `retain` (runner-hosts' classes: `Retain` and a snapshot class with `deletionPolicy: Retain`; the provider sets the bound PersistentVolume and VolumeSnapshotContent to `Delete` just before it deletes a volume or snapshot, so nothing is left behind, which needs `get` and `patch` on both, cluster-wide) or `delete` (classes that delete by themselves; no cluster-wide access) |
| `RUNNER_K8S_REGION` | `local` in `development` and `test`; required in `staging` and `production` | The cluster's region (3 to 32 lower-case letters, digits or hyphens), the region of every snapshot the provider reports |
| `RUNNER_K8S_VOLUME_KEY_ID` | `local-unencrypted` in `development` and `test`; required in `staging` and `production` | The KMS key the storage class encrypts workspace volumes with (runner-hosts' `kms_key_id`), recorded on each claim (`nexgile.com/encryption-key-id`). In `staging` and `production` on a cloud it must be that cloud's key id (an AWS KMS key ARN, a GCP CryptoKey name, a Key Vault key URL, an OCI key OCID). Not shown in the startup line |
| `RUNNER_K8S_PLATFORM_URL` | unset; required with `kubernetes` | platform-api's internal listener as a runner pod reaches it (the runner's `NEXGILE_PLATFORM_URL`), such as `https://platform-api.nexgile-platform-api.svc.cluster.local:8081`. `https` in `staging` and `production`; no user name, password, query or fragment |
| `RUNNER_K8S_IMAGE_REPOSITORY` | `RUNNER_IMAGE`'s repository | The only repository the provider runs images of (`registry/path`, no tag or digest); `RUNNER_IMAGE` must be one of its images |
| `RUNNER_K8S_USER_NAMESPACES` | `on` without a cloud (kind), `off` with `NEXGILE_CLOUD` set to a cloud | `on` runs each runner pod in its own user namespace (`hostUsers: false`, Kubernetes 1.33+) with an unmasked `/proc` (`procMount: Unmasked`), which bubblewrap needs on a shared kernel; `off` on the clouds' microVM runtime classes, where the guest kernel is the boundary (`on` or `off`). Kubernetes' `restricted` Pod Security level, which runner-hosts' namespace enforces, refuses `procMount: Unmasked` at every version, so with `on` runner pods are refused there for now ([runner-hosting.md](runner-hosting.md#on-a-local-cluster-kind)) |
| `RUNNER_K8S_NODE_PROFILES` | `runtime-default` | The pods' seccomp and AppArmor profiles: `runtime-default` (the runtime's own; on the microVM classes) or `localhost` (RUN-09's `nexgile-runner.json` seccomp and `nexgile-runner` AppArmor profiles from `profile.json`, which must be installed on every runner node). The startup line names the weaker choices in `runner_k8s_weaker_isolation`: `runtime-default` here, `RUNNER_K8S_USER_NAMESPACES=off`, and `RUNNER_K8S_GUEST_USER_NAMESPACES=on` |
| `RUNNER_K8S_GUEST_USER_NAMESPACES` | `off` | `on` only for a microVM class whose guest kernel gives an unprivileged process no user namespace (AWS's Nitro Sandbox: bubblewrap and Chromium's sandbox do not start there, the runner stays not ready and refuses every connection). Each runner pod then starts with one privileged init container, the runner's own image run once as root inside the pod's own guest kernel, which raises `user.max_user_namespaces` and shares one whole `/proc` with the runner's container; the runner's container runs without the runtime's seccomp profile and is otherwise unchanged ([runner-hosting.md](runner-hosting.md#the-kubernetes-binding-ops-11-m2)). Refused unless `RUNNER_K8S_RUNTIME_CLASS` is `isolated-sandbox`, `RUNNER_K8S_USER_NAMESPACES` is `off` and `RUNNER_K8S_NODE_PROFILES` is `runtime-default`; the binding also reads the class's handler from the cluster before it writes such a pod. The runners' namespace must admit the pod: runner-hosts' `runtime.guest_user_namespaces`, which the environments set this from (`on` or `off`) |
| `RUNNER_K8S_HOST_POOL` | `nexgile.com/host-pool=runners` | The node label (and `NoSchedule` taint of the same key and value) of the runner node pool (runner-hosts' `host_pool_label`), as `key=value`; runner pods get it as `nodeSelector` and toleration. `none` (any node) only in `development` and `test` |
| `RUNNER_K8S_GPU_CARD` | unset | The graphics card that the nodes for workspaces of the size `gpu` have: its name and its memory in GiB, such as `NVIDIA L4, 24`, as people read it where they choose the size. Unset: the cluster has none, and no workspace of that size is made in it ([runner-hosting.md](runner-hosting.md#nodes-with-a-graphics-card)). The five settings below are refused without it |
| `RUNNER_K8S_GPU_RESOURCE` | `nvidia.com/gpu` | The name under which the device plugin of the card's maker counts the cards of a node; a pod asks for one |
| `RUNNER_K8S_GPU_POOL` | `nexgile.com/host-pool=runners-gpu` | The label (and `NoSchedule` taint) of the nodes with cards, as `RUNNER_K8S_HOST_POOL`. `none` only in `development` and `test` |
| `RUNNER_K8S_GPU_RUNTIME_CLASS` | `RUNNER_K8S_RUNTIME_CLASS` | The runtime class of a pod with a card, where the one of all runners passes none on; as strict as that one in `staging` and `production` |
| `RUNNER_K8S_GPU_LIBRARIES_IMAGE` | unset | An image with more libraries than those of the driver, such as CUDA's, by its digest. It is mounted read-only at `/opt/graphics` of each workspace with a card (a volume of the kind `image`: Kubernetes 1.35 or later) |
| `RUNNER_K8S_GPU_LIBRARIES_FOLDER` | the whole image | The folder of that image to mount, such as `usr/local/cuda` |
| `RUNNER_FLY_API_URL` | `https://api.machines.dev` | The `fly-machines` provider's API: Fly.io's Machines API (ADR 0015, [fly.md](fly.md#runners)). `https` in `staging` and `production`; no user name, password, query or fragment |
| `RUNNER_FLY_API_TOKEN_FILE` | unset; required with `fly-machines` | A file holding, on one line, the Fly.io API token of the runners' app (`fly tokens create deploy -a <app>`), which is all the provider may touch there: its Machines, volumes and network policies. Read again when the file changes and after a 401, so a rotated token takes effect without a restart. Never shown in the startup line |
| `RUNNER_FLY_EGRESS_API_TOKEN_FILE` | `RUNNER_FLY_API_TOKEN_FILE` | The same for the gateways' app. One token for both apps is possible only with a token of the whole organisation, which can do far more: give each app its own |
| `RUNNER_FLY_APP` | unset; required with `fly-machines` | The Fly.io app that holds each workspace's runner Machine and volume. It needs the network policy of `infra/fly/staging/runners/runners-network-policy.json`; the provider refuses to make or start a runner without it |
| `RUNNER_FLY_EGRESS_APP` | unset; required with `fly-machines` | The Fly.io app that holds each runner's egress gateway Machine, with the policy of `egress-network-policy.json`. Never `RUNNER_FLY_APP`: the runners' policy lets nothing out but two ports |
| `RUNNER_FLY_REGION` | unset; required with `fly-machines` | The Fly.io region of the Machines and volumes, three letters such as `iad`; the region of platform-api's own Machine, whose private address the runners' firewalls name |
| `RUNNER_FLY_PLATFORM_URL` | unset; required with `fly-machines` | platform-api's internal listener as a runner's Machine reaches it (the runner's `NEXGILE_PLATFORM_URL`), such as `https://nexgile-staging-api.internal:8081`. `https` in `staging` and `production`, with a certificate of that name from the CA of `RUNNER_TLS_CA_FILE`; no user name, password, query or fragment. The provider resolves the name and puts its addresses in each runner's firewall and `/etc/hosts` |
| `RUNNER_FLY_PLATFORM_ADDRESSES` | unset | For a platform-api outside Fly.io's network (a developer's machine, [local-stack.md](local-stack.md#workspaces-on-flyio)): one to eight IP addresses, separated by commas, that stand for the host of `RUNNER_FLY_PLATFORM_URL` in each runner's firewall and `/etc/hosts`, in place of a lookup. They are the developers' relay, which passes a runner's connection on. Refused in `staging` and `production` |
| `RUNNER_FLY_SCOPE` | unset | 2 to 40 lower-case letters, digits and `-`. With one, the provider writes it on the Machines it makes (`nexgile_scope`) and lists only the runners that carry it, so several platform-api with a database each can share the two apps and none removes another's runners as orphans. Unset: the runners that carry none. Shown in the startup line |
| `CODE_INDEX_DIR` | a folder `nexgile-code-index` in the system's folder for temporary files | Where this copy of platform-api keeps the files of the [code index on the platform](code-index-on-the-platform.md#how-questions-are-answered) that were asked for last. They are sealed, and nothing is lost when the folder is emptied: they come from the storage again. |
| `CODE_INDEX_DISK_MB` | `4096` | What these files may take there (100 to 1000000). Where there is no more room, the one that nobody has asked for longest goes. |
| `CODE_INDEX_MEMORY_MB` | `512` | What the open ones may hold in memory (64 to 65536), over all threads that search. |
| `DICTATION_MODEL_DIR` | unset | A folder with the models that turn speech into text in the browser ([dictation.md](dictation.md#an-installation-without-the-internet)), as `bun run apps/platform-api/scripts/fetch-dictation-models.ts <folder>` fills it. Unset: the first person who chooses a model has it copied from its publisher (`huggingface.co`) to the object storage |
| `OWN_MACHINES_DIR` | unset | The folder with the signed release of `nexgile-machine`, the program with which a customer lets workspaces run on machines of its own ([own-machines.md](own-machines.md#releasing-a-version)): `release.json`, `release.json.sig` and the files that it names. Unset: this installation serves no program, and connected ones do not update themselves |
| `OWN_MACHINES_PEER_URL` | the address of this process in its network, with `PLATFORM_INTERNAL_PORT` | `ws://<host>:<port>` or `wss://<host>:<port>`: where the other copies of platform-api reach the internal listener of this one, because the connection of a customer's machine is in one copy only. Set it when the first address of the network interface is not the one |
| `RUNNER_DIAL_PROXY` | unset | `http://127.0.0.1:<port>` (or `localhost`, `[::1]`): an HTTP proxy on this machine that platform-api opens its connections to a runner through (the RPC WebSocket by `CONNECT`, the health request as a plain `GET`). For a developer's machine, where `scripts/local-dev-workspaces.ts` is that proxy; TLS to the runner still runs end to end. Refused in `staging` and `production` |
| `RUNNER_FLY_IMAGE_REPOSITORY` | `RUNNER_IMAGE`'s repository | The only repository the provider runs runner images of; `RUNNER_IMAGE` must be one of its images, by digest |
| `RUNNER_FLY_EGRESS_IMAGE_REPOSITORY` | unset | A repository of the gateways' own app, when the gateway image is pushed there too (the same digest). Unset: gateways run `RUNNER_IMAGE` itself, which a Machine of another app of the same organisation can pull |
| `KUBERNETES_SERVICE_HOST`, `KUBERNETES_SERVICE_PORT` | set by Kubernetes | Read with `RUNNER_K8S_API=in-cluster` only: the API server's address inside the cluster. Not set by hand |

| `GATEWAY_MAX_CONNECTIONS_PER_USER` | `10` | 1–10000 open runner gateway connections of one person, across organisations and instances; the next upgrade answers 429 `rate_limited` (`details.reason: 'too_many_connections'`, [runner-gateway.md](runner-gateway.md)) |
| `GATEWAY_MAX_CONNECTIONS_PER_WORKSPACE` | `20` | 1–100000 open gateway connections to one workspace (`details.limit: 'workspace'`) |
| `GATEWAY_MAX_CONNECTIONS_PER_ORG` | `200` | 1–1000000 open gateway connections in one organisation (`details.limit: 'org'`) |
| `GATEWAY_MAX_MESSAGE_BYTES` | `16777216` | 1024–16777216 bytes of one message either way (Bun's WebSocket stops at 16 MiB); the runner's `handshake_ack.maxMessageBytes` is cut to it, and a larger message ends the connection |
| `GATEWAY_MESSAGES_PER_SECOND` | `50` | 1–100000 messages a browser may send per connection per second (burst four times as many); over it the connection gets a final `RATE_LIMITED` envelope and close 4105 |
| `GATEWAY_BYTES_PER_SECOND` | `8388608` | 1024–1073741824 bytes a browser may send per connection per second (burst the larger of this and one message) |
| `GATEWAY_MAX_OUTBOUND_QUEUE_BYTES` | `16777216` | 65536–1073741824 bytes waiting for a browser that does not read; over it the connection is closed 4107. Also sets Bun's `backpressureLimit` (this plus 16 MiB and 64 KiB, so the close frame is never dropped) |
| `SPECS_MAX_PROJECTS_PER_ORG` | `200` | 1–100000 spec projects per organisation, archived ones excluded (SPC-01); the next create answers 422 `limit_reached` (`details.limit: 'projects_per_org'`) |
| `SPECS_MAX_MEMBERS_PER_PROJECT` | `500` | 1–100000 explicit members of one spec project (`details.limit: 'members_per_project'`) |
| `SPECS_MAX_SPECS_PER_PROJECT` | `500` | 1–100000 specs of one project, soft-deleted ones excluded (`details.limit: 'specs_per_project'`; a restore checks it again) |
| `SPECS_MAX_DOCUMENTS_PER_PROJECT` | `5000` | 1–1000000 documents of one project: its live specs' documents and its own (product, steering, design, feature and skill documents, the built-in skills included); knowledge notes do not count (`details.limit: 'documents_per_project'`) |
| `SPECS_MAX_DOCUMENT_BYTES` | `524288` | 1024–524288 bytes of one document's Markdown (UTF-8; `details.limit: 'document_bytes'`) |
| `SPECS_MAX_TITLE_CHARS` | `200` | 1–200 characters of a spec title (`details.limit: 'title_chars'`). Each refusal counts in `specs_limit_reached_total{limit}` and logs `specs.limit_reached` |
| `SPECS_MAX_PENDING_SUGGESTIONS` | `500` | 1–500 pending suggestions in one document (SPC-04); one more answers 422 `limit_reached` (`details.limit: 'pending_suggestions'`) |
| `OBJECT_STORAGE_DRIVER` | `NEXGILE_CLOUD`'s ([Cloud defaults](#cloud-defaults)); without it `s3`, `fs` in `test` | Object storage (PLT-17, [object-storage.md](object-storage.md)): `s3`, `gcs` (Google Cloud Storage with workload identity, PLT-19), `azure-blob` (Azure Blob Storage with Entra Workload ID, PLT-19), `fs` or `memory`. `staging` and `production` accept `s3`, `gcs` and `azure-blob`. Startup stops with `object_storage_unusable`, naming the bucket, when a bucket does not answer |
| `OBJECT_STORAGE_ENDPOINT` | unset (the provider's default; `https://storage.googleapis.com` for `gcs`, `https://<account>.blob.core.windows.net` for `azure-blob`) | The endpoint platform-api calls; `http://127.0.0.1:9500` in the local stack. https outside `development` and `test` |
| `OBJECT_STORAGE_PUBLIC_ENDPOINT` | `OBJECT_STORAGE_ENDPOINT` | The endpoint in signed URLs, reachable from browsers. https outside `development` and `test` |
| `OBJECT_STORAGE_REGION` | `us-east-1` | The signing region (`s3`) |
| `OBJECT_STORAGE_BUCKET`, `OBJECT_STORAGE_EXPORTS_BUCKET` | `nexgile-dev-objects`, `nexgile-dev-exports` (`nexgile-test-objects`, `nexgile-test-exports` in `test`) | The two buckets (containers with `azure-blob`): lasting objects (versioned) and short-lived ones. Not the same bucket. The test names keep the local database password (`nexgile-dev`) out of test output |
| `OBJECT_STORAGE_ACCESS_KEY_ID`, `OBJECT_STORAGE_SECRET_ACCESS_KEY` (or `_FILE`) | unset (the provider's default credentials) | Static keys; both or neither, and neither with `gcs` or `azure-blob` (no account key). Never logged (`object_storage_access` in the startup line: `static`, `provider_default`, or `workload_identity` with `gcs` and `azure-blob`) |
| `OBJECT_STORAGE_FORCE_PATH_STYLE` | `true` when an endpoint is set | Path-style URLs (`<endpoint>/<bucket>/<key>`) |
| `OBJECT_STORAGE_FS_DIR` | `./.data/objects` | The `fs` driver's folder, relative to the folder platform-api runs in (`apps/platform-api`, ignored by git) |
| `OBJECT_STORAGE_REPLICA_BUCKET`, `OBJECT_STORAGE_REPLICA_ENDPOINT`, `OBJECT_STORAGE_REPLICA_REGION` | unset | OPS-06's replica of the objects bucket, where every delete of the sweep and of OPS-07's deletion hooks is repeated with every version ([object-storage.md](object-storage.md), "The replica"). `s3` only: `gcs` refuses it (a dual-region bucket keeps the second copy), and so does `azure-blob` (geo-redundant storage) |
| `OBJECT_STORAGE_GCS_SERVICE_ACCOUNT` | the metadata server's default account | `gcs` only (PLT-19): the service account that signs URLs through IAM `signBlob` ([object-storage.md](object-storage.md), "The `gcs` driver") |
| `OBJECT_STORAGE_GCS_IAM_ENDPOINT` | `https://iamcredentials.googleapis.com` | `gcs` only: where `signBlob` is called (a Private Service Connect endpoint, or a stand-in in development). https outside `development` and `test` |
| `GCE_METADATA_HOST` | `metadata.google.internal` | `gcs` only: where the GKE metadata server is (`host` or `host:port`, Google's own variable). Tests point it at a stand-in |
| `OBJECT_STORAGE_AZURE_ACCOUNT` | unset; required by `azure-blob` | `azure-blob` only (PLT-19): the storage account (3 to 24 lower-case letters and digits) ([object-storage.md](object-storage.md), "The `azure-blob` driver"). Another driver refuses every `OBJECT_STORAGE_AZURE_*` setting |
| `OBJECT_STORAGE_AZURE_RESOURCE_ID` | unset | `azure-blob` only: the account's Azure Resource Manager id (`/subscriptions/…/resourceGroups/…/providers/Microsoft.Storage/storageAccounts/<account>`), which `storage.ts check` reads the account's settings through; it must name `OBJECT_STORAGE_AZURE_ACCOUNT`. Without it the check reports an error for each container, naming the setting |
| `OBJECT_STORAGE_AZURE_ARM_ENDPOINT` | `https://management.azure.com` | `azure-blob` only: Azure Resource Manager (another cloud's, or a stand-in in development). https outside `development` and `test` |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_FEDERATED_TOKEN_FILE` | unset; required by `azure-blob` | Entra Workload ID's own variables, which AKS sets in a pod labelled `azure.workload.identity/use=true`: the tenant, the managed identity's client id (GUIDs) and the projected service account token, read again for each new Entra token. Never logged |
| `AZURE_AUTHORITY_HOST` | `https://login.microsoftonline.com/` | Where Entra tokens are asked for (set by AKS too; a sovereign cloud's, or a stand-in in development). https outside `development` and `test` |
| `OCI_CLI_CONFIG_FILE`, `OCI_CLI_PROFILE` | `~/.oci/config`, `DEFAULT` | Read by `storage.ts check` only, with `NEXGILE_CLOUD=oci`: the OCI CLI config and profile whose API key signs the reads of the bucket settings through OCI's native API ([object-storage.md](object-storage.md), "Checking the bucket settings"). The service itself uses the S3 Compatibility API's keys |
| `PLATFORM_DEFAULT_STORAGE_BYTES_MAX` | `10737418240` | Bytes of counted objects one organisation may store on the `default` plan (`storage.bytes.max`; [usage-and-quotas.md](usage-and-quotas.md), [object-storage.md](object-storage.md), "Limits and quota") |
| `PLATFORM_EMAIL_PROVIDER` | `log` in `development`, `memory` in `test`, `smtp` in `staging` and `production` | Where notification emails go (PLT-12, [notifications.md](notifications.md)): `log` writes each email as a file to `PLATFORM_EMAIL_DIR`, `memory` keeps them in the process, `smtp` sends them, `none` is for an installation [without a mail server](single-customer.md#without-a-mail-server). `production` accepts only `smtp` and `none`, and `none` only where people sign in with the company's sign-in. The local stack sets `smtp` with Mailpit |
| `PLATFORM_SMTP_URL` (or `_FILE`) | unset; required with `smtp` | `smtp://host:port` or `smtps://host:port`, with the user name and password of a production provider (a secret: the startup line shows only `email_smtp_host`). Outside `development` and `test` TLS is required: `smtps://`, or `smtp://…?requireTLS=true` for STARTTLS; a server without STARTTLS is then refused. `smtp://127.0.0.1:1025` (Mailpit) in the local stack |
| `PLATFORM_SMTP_MICROSOFT_TENANT`, `PLATFORM_SMTP_MICROSOFT_CLIENT_ID`, and one of `PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET` (or `_FILE`), `PLATFORM_SMTP_MICROSOFT_CERTIFICATE` (or `_FILE`) and `PLATFORM_SMTP_MICROSOFT_TOKEN_FILE` | unset | The application that signs in to [a mailbox of Microsoft 365](notifications.md#a-mailbox-of-microsoft-365) in place of a password. `PLATFORM_SMTP_URL` then names the mailbox and no password. The certificate is a PEM text with its private key (RSA). The token file is the absolute path of the token that a cluster gives to a pod. The startup line shows only `email_signs_in_at_microsoft` |
| `PLATFORM_EMAIL_FROM` | `Nexgile <no-reply@nexgile.localhost>`; required in `staging` and `production` | The sender, `Name <address>` or an address |
| `PLATFORM_EMAIL_REPLY_TO` | unset | A `Reply-To` address for every email: a mailbox that somebody of yours reads. The footer of each email names it. Without it, the footer says that nobody reads a reply |
| `PLATFORM_EMAIL_DIR` | `./.data/emails` | The `log` provider's folder, relative to the folder platform-api runs in (`apps/platform-api/.data/emails/`, ignored by git) |
| `PLATFORM_UNSUBSCRIBE_KEY` (or `_FILE`) | made at each start in `development` and `test`; required elsewhere | Base64 of 32 bytes (`openssl rand -base64 32`) that signs the unsubscribe links of emails ([notifications.md](notifications.md), "Unsubscribe"). The key under which the hash of a request with an `Idempotency-Key` is kept is made of it. Never logged (`unsubscribe_signing`: `configured` or `generated`). The local stack generates one |
| `PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS` (or `_FILE`) | unset | Comma-separated earlier keys, still accepted after a rotation; remove each 90 days after it was replaced, but not while there are [signatures](../specs/signatures.md) sealed with it: a check could not say then whether their record was changed |
| `PLATFORM_SSE_MAX` | `10000` | Open notification streams one instance holds; past it a new stream answers 503 |
| `PLATFORM_PUSH_TEST_ORIGIN` | unset; refused in `staging` and `production` | The origin of the made-up push service of the tests ([on-the-phone.md](on-the-phone.md)): a device with an address there is taken as if it were at a browser maker's push service |
| `PLATFORM_FILE_UPLOAD_MAX_MB` | `1024` | 1–1024; the largest file, in MiB, that a person may put into a workspace. An organisation can choose less in its settings ([files-in-the-browser.md](files-in-the-browser.md#large-files)) |
| `PLATFORM_EMAIL_MAX_PER_MINUTE` | `600` | Emails the deployment sends a minute at most (1–100000); the rest wait for the next minute. The limit per organisation (1,000 an hour) is fixed ([notifications.md](notifications.md), "Limits") |
| `PLATFORM_EMAIL_MAX_PER_PERSON_HOUR` | `20` | Emails one person gets in an hour; the rest wait for a digest. Only a developer's stack may have another number (10,000 there, because its browser tests share a few test people) |
| `SPECS_COLLAB_ALLOWED_ORIGINS` | `PLATFORM_ALLOWED_ORIGINS` | Comma-separated origins the collaboration socket (SPC-02) accepts in `Origin`; any other closes it with 4401 |
| `SPECS_COLLAB_MAX_MESSAGE_BYTES` | `1048576` | Largest socket message; a larger one closes with 4413 |
| `SPECS_COLLAB_MAX_STATE_BYTES` | `8388608` | Largest CRDT state of one document; an update past it closes with 4413 |
| `SPECS_COLLAB_MAX_CONNECTIONS_PER_DOCUMENT` | `100` | Open sockets of one document on one instance; the next upgrade answers a plain 429 `limit_reached` (`details.limit: 'connections_per_document'`) |
| `SPECS_COLLAB_MAX_CONNECTIONS_PER_PERSON` | `20` | Open sockets of one person on one instance (`details.limit: 'connections_per_person'`) |
| `SPECS_COLLAB_MESSAGES_PER_SECOND` | `60` | Messages one socket may send each second, refilled continuously; past the burst it closes with 4429 |
| `SPECS_COLLAB_MESSAGES_BURST` | `200` | The burst of that rate |
| `SPECS_COLLAB_IDLE_CLOSE_SECONDS` | `1800` | A socket with no message from its client for this long closes with 4408 |
| `SPECS_COLLAB_MAX_BUFFERED_BYTES` | `16777216` | Updates one instance holds while the database cannot be written; past it (or 60 s) the rooms close with 4503 and the clients send their edits again |
| `SPECS_COLLAB_OFFLINE_MAX_DAYS` | `14` | Offline edits older than this wait for the person to send or discard them (the ticket's `offlineMaxDays`) |
| `SPECS_VERSIONS_AUTO_IDLE_SECONDS` | `120` | 1–86400 seconds without a change after which an open document gets an `auto` version (SPC-02) |
| `SPECS_VERSIONS_AUTO_MAX_SECONDS` | `1800` | 1–86400; a document that keeps changing gets an `auto` version at least this often |
| `SPECS_VERSIONS_KEEP_ALL_DAYS` | `30` | 1–3650 days every version of a document is kept (SPC-06's hourly `specs.versions.prune`) |
| `SPECS_VERSIONS_KEEP_HOURLY_DAYS` | `90` | 1–3650, at least `SPECS_VERSIONS_KEEP_ALL_DAYS`: after that, the last unnamed `auto` version of each hour is kept until this age, then the last of each day. Named versions, `named`, `approval`, `import`, `export` and `restore` versions, a version a restore copied and a document's newest version are never pruned |
| `SPECS_MAX_VERSIONS_PER_DOCUMENT` | `5000` | 10–1000000 versions of one document; past it the oldest prunable versions are deleted first, whatever their age |
| `SPECS_AGENT_JOB_MAX_COST_USD` | `1` | Above 0 and at most 100 USD, up to 4 decimals: the model cost one agent job (SAG-01) may reach; the runner stops the turn past it and the job ends `failed` / `cost_limit` |
| `SPECS_AGENT_JOB_TIMEOUT_MS` | `600000` | 10000–3600000 ms an agent job may run; the job ends `failed` / `timeout`, and the watchdog ends one still running 60 s later `lost`. Of a job that asks its agent several times ("Is it complete?") the time in which a question waits for the memory of the runner does not count, up to 20 minutes |
| `SPECS_AGENT_ORG_DAILY_COST_USD` | `25` | Above 0 and at most 100000 USD: one organisation's agent job cost in a UTC day (finished jobs' cost plus the cap of each job not final), with the answers of its agents, their runs of test cases and their walks through old programs; the next request answers 402 `quota_exceeded` (`details.limitKey: 'specs.agent.daily_cost'`) |
| `SPECS_AGENT_ORG_CONCURRENT_JOBS` | `3` | 1–100 agent jobs of one organisation running at once; the next stays `queued` and is looked at again 10 s later |
| `SPECS_AGENT_PERSON_JOBS_PER_HOUR` | `30` | 1–10000 agent jobs one person starts in an hour (an automation's do not count); the next answers 429 `rate_limited` with `Retry-After` |
| `SPECS_AGENT_MCP_URL` | `${PLATFORM_PUBLIC_URL}/mcp` | An http(s) address without a user name, password, query or fragment: the Specs MCP address an Ask the agent turn's runner session calls (SAG-09); its host is on the egress allow list of `specs_agent` workspaces, of a person's workspace that has uploaded code (RPO-17), which is fetched from there, and of every Cowork workspace, whose sessions read the specs of its repositories there (CWK-1, [cowork-specs-access.md](../security/cowork-specs-access.md)) |
| `SPECS_AGENT_CHAT_MAX_COST_USD` | `0.5` | Above 0 and at most 100 USD, up to 4 decimals: the model cost one Ask the agent answer may reach (the runner stops the turn and it ends `failed` / `cost_limit`), and what a streaming answer reserves in the organisation's daily agent cost |
| `SPECS_AGENT_CHAT_TIMEOUT_MS` | `180000` | 10000–3600000 ms an Ask the agent answer may run; it ends `failed` / `timeout` |
| `SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD` | `5` | Above 0 and at most 100 USD, at least `SPECS_AGENT_CHAT_MAX_COST_USD`: the model cost an Ask the agent answer that runs a workflow skill (Get started, Reverse engineering) may reach, and what it reserves; when the day's agent cost has no room for it, the answer has `SPECS_AGENT_CHAT_MAX_COST_USD` (BRN-1.1) |
| `SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS` | `900000` | 10000–900000 ms such an answer, and an automation's, may run; a value below `SPECS_AGENT_CHAT_TIMEOUT_MS` counts as that (BRN-1.1) |
| `SPECS_AGENT_CHAT_REQUEST_TIMEOUT_MS` | `3600000` | 60000–14400000 ms one request to write may go on, over all parts of its answer, each of at most `SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS` ([Longer work](../specs/ask-the-agent.md#longer-work), TIM-1) |
| `SPECS_AGENT_CHAT_REQUEST_MAX_COST_USD` | `10` | Above 0 and at most 1000 USD, at least `SPECS_AGENT_CHAT_MAX_COST_USD`: what such a request may cost in all, each part at most `SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD` and what the day still has. An organisation can set its own (`requestUsd`, [What agents may spend](organisation-ai.md#what-agents-may-spend)) (TIM-1) |
| `SPECS_RECOVERY_AREA_MAX_COST_USD` | `5` | Above 0 and at most 100 USD: the model cost one try of an area of a long recovery run may reach, and what it reserves while it runs (RPO-7) |
| `SPECS_RECOVERY_ORG_DAILY_COST_USD` | `25` | Above 0 and at most 100000 USD, at least `SPECS_RECOVERY_AREA_MAX_COST_USD`: what all long recovery runs of one organisation cost in a UTC day, apart from `SPECS_AGENT_ORG_DAILY_COST_USD`; a run that reaches it pauses and goes on the next day by itself (RPO-7) |
| `SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY` | `60` | 1–100000 Ask the agent answers one person asks for in an organisation in a UTC day (deleted chats count); the next answers 429 `rate_limited` with `Retry-After` |
| `SPECS_AGENT_CHAT_RETENTION_DAYS` | `180` | 1–3650 days a chat not used is kept before the daily `agent_chat.purge` removes it (a deleted chat goes 24 hours after Delete chat) |
| `SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN` | `200` | 1–2000 suggestions one Ask the agent answer may make (AGT-2.3); the next `suggest_spec_change` answers `limit_reached` and the agent says what it did not do |
| `SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN` | `30` | 1–500 documents one Ask the agent answer may suggest in or comment on (AGT-2.3); a write to another document answers `limit_reached` |
| `SPECS_AGENT_CHAT_COMMENTS_PER_TURN` | `20` | 1–500 comments one Ask the agent answer may write, on documents and work items together (AGT-2.3); the next answers `limit_reached` |
| `SPECS_TEST_AGENT_EXECUTION_TIMEOUT_MS` | `600000` | 60000–840000 ms one execution's turn of Run with agent may run (TST-4; at most 14 minutes, so the turn's token, which lives a minute more, stays within HND-06's 15): the runner stops it there and an execution with no result is recorded Blocked ("stopped at the time limit") |
| `SPECS_TEST_AGENT_EXECUTION_MAX_COST_USD` | `1` | Above 0 and at most 100 USD: the model cost one execution's turn may reach (at most what the agent run has left); Blocked ("cost limit") at it |
| `SPECS_TEST_AGENT_RUN_MAX_EXECUTIONS` | `100` | 1–100 executions one agent run takes; more answer 422 `invalid_agent_run` (`max_items`) |
| `SPECS_TEST_AGENT_RUN_MAX_COST_USD` | `20` | Above 0 and at most 10000 USD: what one agent run may cost, and never more than the limit of an execution for each one it takes; no execution starts once it spent this (`stopped` / `run_cost_limit`). What it cost counts in `SPECS_AGENT_ORG_DAILY_COST_USD` too: without room for one execution the start answers 402 `quota_exceeded`, and a run that goes on ends before its next execution, with the same code and less spent than its own amount |
| `SPECS_WEB_SEARCH_URL` | DuckDuckGo's HTML page (`https://html.duckduckgo.com/html/?q={query}`) | The results page the agent's `search_web` opens in its workspace's browser (AGT-8, [ADR 0017](../adr/0017-specs-agent-web-search.md)): `{query}` once, in the query string; https, or http in development and test (the test stack's fake search page); no user name, password or fragment. Anything else stops the start |
| `HND_CLOUD_RUN_DEFAULT_BUDGET_USD` | `5` | Above 0 and at most 10000 USD, at most `HND_CLOUD_RUN_MAX_BUDGET_USD`: a cloud run's budget when Run in cloud names none (HND-02); the runner stops the thread at it and the run ends `stopped` / `budget_reached` |
| `HND_CLOUD_RUN_MAX_BUDGET_USD` | `50` | Above 0 and at most 10000 USD: the largest budget of one cloud run; above it the request answers 422 `budget_invalid` |
| `HND_CLOUD_RUNS_PER_PERSON_PER_HOUR` | `20` | 1–10000 times one person asks for cloud runs in an hour (stories handed over at once are one); the next answers 429 `rate_limited` with `Retry-After` |
| `HND_CLOUD_RUNS_ACTIVE_PER_ORG` | `20` | 1–10000 cloud runs of one organisation at work at once; a person's next one waits for its turn, an automation's answers 402 `quota_exceeded` (`details.limitKey: 'handoff.cloud_run.active_runs'`) |
| `HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD` | `200` | Above 0 and at most 1000000 USD (Proposed): what one organisation's cloud runs may spend in a UTC day (what finished runs spent plus the budget of each run that started and is not final); a person's next one waits for its turn, an automation's answers 402 `quota_exceeded` (`details.limitKey: 'handoff.cloud_run.daily_budget'`) |
| `COWORK_THREADS_PER_TOKEN_PER_HOUR`, `COWORK_THREADS_PER_TOKEN_PER_DAY` | `30`, `200` | 1–10000 and 1–100000 threads that one API token starts ([the API for threads](api-threads.md)); the next answers 429 `rate_limited` with `Retry-After` and `details.resetsAt` |
| `AGENT_LIMITS_MAX_SPECS_DAY_USD`, `AGENT_LIMITS_MAX_RECOVERY_DAY_USD`, `AGENT_LIMITS_MAX_RUNS_DAY_USD` | `1000`, `1000`, `5000` | Above 0 and at most 1000000 USD: the most an organisation's owners and admins may set for a UTC day of its Specs and Studio agents, of its long recovery runs and of its cloud runs ([what agents may spend](organisation-ai.md#what-agents-may-spend)). Until they set something, `SPECS_AGENT_ORG_DAILY_COST_USD`, `SPECS_RECOVERY_ORG_DAILY_COST_USD` and `HND_CLOUD_RUN_ORG_DAILY_BUDGET_USD` hold; those can always be set, also when they are higher |
| `AGENT_LIMITS_MAX_RUN_USD` | `500` | Above 0 and at most 10000 USD: the same for one cloud run (`HND_CLOUD_RUN_MAX_BUDGET_USD`) |
| `AGENT_LIMITS_MAX_RUNS_AT_ONCE`, `AGENT_LIMITS_MAX_JOBS_AT_ONCE`, `AGENT_LIMITS_MAX_ANSWERS_PER_PERSON` | `100`, `10`, `500` | 1–10000, 1–100 and 1–100000: the same for cloud runs at once (`HND_CLOUD_RUNS_ACTIVE_PER_ORG`), agent jobs at once (`SPECS_AGENT_ORG_CONCURRENT_JOBS`) and what one person asks the agents in a UTC day (`SPECS_AGENT_CHAT_TURNS_PER_PERSON_PER_DAY`). More jobs at once need more of the machine that runs them |

Secrets can come from files: `PLATFORM_METRICS_TOKEN_FILE`, `PLATFORM_OPERATOR_TOKEN_FILE`, `DATABASE_URL_FILE`,
`DATABASE_SYSTEM_URL_FILE`, `PLATFORM_OIDC_CLIENT_SECRET_FILE`, `PLATFORM_MASTER_KEY_FILE`,
`PLATFORM_MASTER_KEYS_PREVIOUS_FILE`, `OBJECT_STORAGE_ACCESS_KEY_ID_FILE`, `OBJECT_STORAGE_SECRET_ACCESS_KEY_FILE`, `PLATFORM_SMTP_URL_FILE`,
`PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET_FILE`, `PLATFORM_SMTP_MICROSOFT_CERTIFICATE_FILE`,
`PLATFORM_UNSUBSCRIBE_KEY_FILE`, `PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS_FILE`,
the `_FILE` form of each platform secret above and of the GitHub App's secrets hold a path whose content is used as the value, with one trailing newline (`\n` or `\r\n`) removed. An empty file, an unreadable file,
or both the value and the file set stop startup; the message names the variable and never the content. The startup
line (`event: startup`) prints the configuration without secrets (`metrics_protected`, `operator_routes_enabled`,
`kek_provider`, `master_kek_id`, `previous_master_kek_ids`, `kms_endpoint`, `dek_cache_seconds`, `platform_env_set`,
`github_api_url`, `github_web_url`, `github_app_id`, `github_app_slug`, `github_app_client_id`,
`github_webhook_rotation`, `runner_provider`, `runner_image`, the runner timings, the workspace limits,
`runner_otlp_endpoint_set`, `runner_egress_private_allow`, the `specs_max_*` limits, the `gateway_*` limits, the
`object_storage_*` fields (`driver`, `endpoint`, `public_endpoint`, `region`, `buckets`, `access`,
`path_style`, `replica_bucket`; never a key), `default_storage_bytes_max`, the email fields (`email_provider`, `email_smtp_host`, `email_signs_in_at_microsoft`,
`email_from`, `email_dir` with the `log` provider, `email_max_per_minute`; never the SMTP URL), `unsubscribe_signing`,
`unsubscribe_previous_count`, `sse_max`, and with the Docker provider `runner_docker_network`,
`runner_docker_platform_url` and `runner_docker_bootstrap_dir`).

The six `GITHUB_APP_*` settings come together: with none set, the GitHub routes answer 503 `unavailable`
(`details.reason: 'github_app_not_configured'`) and everything else runs; with some set, startup stops naming the
missing ones.

Without a runner provider (`RUNNER_PROVIDER` unset in `staging` and `production`, or `kubernetes` pending as below), the
workspace routes that need one answer 503 `unavailable` (`details.reason: 'runner_provider_not_configured'`), the
runner jobs are not registered, and everything else runs.

### Cloud defaults

`NEXGILE_CLOUD` (PLT-19) fills these settings when they are not set; a setting that is set always wins, and is checked
as before (`RUNNER_PROVIDER=docker` is still refused in production, whatever the cloud). The table is the owner's D2
decision of 2026-12-03 (ADR 0002), with the `fly` column of ADR 0015; `CLOUD_DEFAULTS` in
`apps/platform-api/src/config.ts` holds it.

| | `aws` | `gcp` | `azure` | `oci` | `fly` | `local` |
| --- | --- | --- | --- | --- | --- | --- |
| `RUNNER_PROVIDER` | `kubernetes` | `kubernetes` | `kubernetes` | `kubernetes` | `fly-machines` | `docker` |
| `RUNNER_K8S_RUNTIME_CLASS` | `isolated-sandbox` (EKS Auto Mode, a Firecracker microVM per pod) | `microvm` (GKE Sandbox; OPS-11 confirms the name) | `kata-vm-isolation` (AKS Pod Sandboxing) | `kata` (Kata Containers on OKE bare metal) | none | none |
| `OBJECT_STORAGE_DRIVER` | `s3` | `gcs` | `azure-blob` | `s3` (OCI's S3 Compatibility API) | `s3` (Tigris; set `OBJECT_STORAGE_ENDPOINT`) | `s3` |
| `PLATFORM_KEY_PROVIDER` | `aws-kms` | `gcp-kms` | `azure-key-vault` | `oci-vault` | `local` (Fly.io has no key service; production refuses it) | `local` |

The `kubernetes` default waits for its settings (OPS-11 M2): until one of the `RUNNER_K8S_*` settings (other than
`RUNNER_K8S_RUNTIME_CLASS`, which the table fills) or `RUNNER_TLS_CA_KEY_FILE` is set, the runner provider stays unset,
as before PLT-19, so a deployment without runner hosts keeps starting: the workspace routes answer 503 `unavailable`
and the startup line shows `runner_provider_pending: "kubernetes"`. Once one is set, the provider is `kubernetes` and
startup names every setting it still lacks. `RUNNER_PROVIDER=kubernetes` asks for it in any case.

The `fly-machines` default of `fly` (ADR 0015) waits in the same way: until one of the `RUNNER_FLY_*` settings is set
the runner provider stays unset, the workspace routes answer 503 `unavailable`, and the startup line shows
`runner_provider_pending: "fly-machines"`. Once one is set, startup names every setting the provider still lacks.

The key providers `aws-kms`, `gcp-kms`, `azure-key-vault` and `oci-vault` exist (PLT-20 #569): they need
`PLATFORM_KMS_KEY_ID` (and `PLATFORM_KMS_ENDPOINT` for `oci-vault`), see
[secrets-and-keys.md](secrets-and-keys.md#key-providers-plt-20).

## Routes

Routes are declared once in `@nexgile/platform-client` (`packages/platform-client/src/routes.ts`) with
`defineRoute`, so the web app and the service share the schemas:

```ts
export const thingsCreate = defineRoute({
  id: 'things.create',                 // "area.action", unique
  method: 'POST',
  path: '/api/v1/orgs/:orgId/things',  // exact; no trailing slash, case-sensitive
  params: z.strictObject({ orgId: z.uuid() }),
  body: z.strictObject({ name: z.string().min(1).max(100) }),
  response: z.strictObject({ id: z.uuid() }),
  status: 201,
  auth: 'session',                     // public | session | session_or_token | oauth | runner | operator | webhook
  scope: 'org',                        // org | user | none: whose data it is about
  idempotency: 'supported',            // every POST answering 201 or 202 declares it ('supported' or { refuse })
})
```

The route rules (enforced by `packages/platform-client/test/routes.test.ts`, which names each route that breaks
one; the binder checks the structural part again at startup) are in
[packages/platform-client/README.md](../../packages/platform-client/README.md#route-rules): public paths under
`/api/v1/`, `scope: 'org'` exactly for `/api/v1/orgs/:orgId[/…]`, runner routes under `/internal/v1/runner/` with the
workspace taken from the credential, operator routes under `/internal/v1/ops/`, and `idempotency` on create routes.

Every schema is a `z.strictObject` with a `max()` on every string and array, so an unknown key or an oversized value
is refused before a handler runs. `response` can also be a non-JSON kind: `{ kind: 'redirect' }`,
`{ kind: 'stream', contentTypes }`, `{ kind: 'sse' }`, `{ kind: 'html' }` (development only) or
`{ kind: 'websocket' }` (served by `registerWebSocketRoute`, not by the binder).

The service gives each route a handler (`src/handlers.ts`, one module per area):

```ts
const handler: HandlerDef<typeof thingsCreate> = {
  authz: { action: 'workspace.create', orgFrom: 'params.orgId' },   // an organisation route: authorize() decides
  rateLimit: { key: 'user', limit: 30, windowSeconds: 60 },
  audit: { none: 'the module records workspace.created in its transaction' },   // or a catalogue action
  handle: async (ctx, input) => ({ id: await createThing(orgScope(ctx).tx, input.body.name) }),
}
```

`authz` is `{ action, orgFrom: 'params.orgId', resource?, transaction? }` on every organisation route that is not
public (see [Organisation routes](#organisation-routes)), a rule function `(ctx, input) => 'allow' | 'deny' |
'not_found'` on `user` and `none` routes, and `{ public: '<reason>' }` on public routes.

A `session` route answers 401 to a caller without a usable session, before its handler. The one exception is a `GET`
redirect route whose handler sets `signedOut: { handler: '<reason>' }`: a navigation back from another site (WEB-16's
source callback, [sources.md](sources.md)), where the person must land on a page that says they are signed out. Such a
caller reaches the handler as `anonymous` (a refused session cookie is still cleared), and the handler decides where to
send them. Its rate limits count such a caller by address.

`bindRoutes` checks the whole table at startup and refuses to start, naming the route, when:

- a route has no handler, or a handler has no route;
- an id is not `area.action`, a path is malformed, two routes share a method and path, a path parameter has no
  `params` schema, or a `GET` route has a body;
- a `public` route has no `authz: { public: '<reason>' }`, or a non-public route has `{ public }` instead of a rule;
- an organisation route has a rule function instead of `{ action, orgFrom: 'params.orgId' }`, names an action that is
  not in `src/authz/actions.ts`, or is a redirect, stream, SSE or HTML route without `transaction: 'authz-only'`;
  a `user` or `none` route has `{ action, orgFrom }`;
- a route has no `rateLimit`, or `{ exempt }` on a route whose id does not start with `health.`;
- a handler sets `signedOut` on a route that is not a `session` `GET` redirect, or without a reason;
- an unsafe route (`POST`, `PUT`, `PATCH`, `DELETE`) has `audit: null` (give an action of the audit catalogue, or
  `{ none: '<reason>' }` for one that changes nothing or whose module records its own event);
- an audit action is not in the audit catalogue (`src/audit/catalogue.ts`, PLT-10); the type `AuditAction` is the
  catalogue's keys, so this is a type error first;
- a `runner` or `operator` route, or any route under `/internal/` (such as the JWKS), is bound to the public
  listener; a route that is neither is bound to the internal one; a runner route is outside `/internal/v1/runner/`, or
  an operator route is outside `/internal/v1/ops/`;
- `scope` is missing or does not match the path (`org` ⇔ `/api/v1/orgs/:orgId[/…]`), the organisation parameter is
  not named `:orgId`, or a `POST` answering 201 or 202 has no `idempotency` (`structuralRouteProblems` of
  `@nexgile/platform-client`).

A route of `ROUTES` without a handler is also a type error: `createHandlers` returns `Handlers<typeof ROUTES>`, so
`bun run typecheck:platform` fails before startup does.

Each bound route prints one `route_bound` line with its authorization, rate-limit and audit reasons, so a review of
the startup log shows every exception.

### Adding a route (checklist)

1. Schemas and `defineRoute` in `packages/platform-client/src/schemas/<area>.ts` (common pieces from
   `schemas/common.ts`: `Id`, `Timestamp`, `Slug`, `Email`, `Locale`, `PageQuery`, `Page`), with `scope`, and
   `idempotency` on a create route (`'supported'`, or `{ refuse: '<why>' }` when the answer holds a secret); add the
   area's routes to `ROUTES` in `src/routes.ts` (a route of Studio to `STUDIO_AREA_ROUTES` in `src/studio-routes.ts`, one of the company map to `COMPANY_MAP_AREA_ROUTES` in `src/company-map-routes.ts`).
   - A route that API tokens may call is `auth: 'session_or_token'` with `scopes` from `src/authz/scopes.ts` (the
     binder refuses one without, and one whose scopes do not cover its action; [API tokens](api-tokens.md)). Token
     management, sign-out, secrets, billing and anything that would let a token make tokens stay `session`.
   - A route that MCP clients call with an OAuth access token (HND-06) is `auth: 'oauth'` with OAuth `scopes`
     (`specs:read`, `specs:write`); a `session_or_token` route may list OAuth scopes too, for the desktop app's `/api`
     token ([OAuth](oauth.md#checking-a-token)).
   - Taking a route away: give it `deprecated: { since, sunset, link }` (at least 180 days for a token route) and keep
     it working until the sunset ([REST conventions](rest-api.md#versioning-and-deprecation)).
   - `bun scripts/openapi.ts` updates `test/__snapshots__/openapi.json` for a `session_or_token` route; commit it.
2. `cd packages/platform-client && bun test`: `routes.test.ts` names any route rule the new route breaks. A real
   exception goes into `test/route-exemptions.ts` with its reason, in the same pull request.
3. A handler with `authz` (an organisation route declares its action: `{ action, orgFrom: 'params.orgId' }`, and a
   new action follows [Adding an action](organisations-and-roles.md#adding-an-action)), `rateLimit` and `audit`,
   added to `src/handlers.ts` (a missing one fails `bun run typecheck:platform`).
4. Error codes from `ERROR_CODES` only; a new code goes into the registry with its status and i18n key, and its
   string into `en.json` under `cloud.errors.*`.
5. Audit: every change records one event through `AuditSink` (`deps.auditSink`, `src/audit/sink.ts`) in the change's
   own transaction (`orgScope(ctx).tx`), with the route's `audit: { none: '<the module records …>' }`; or the route
   names the action and the binder writes it in the route's transaction. A new action gets its entry in
   `src/audit/catalogue.ts` in the same change: the target type, a `z.strictObject` of ids, codes and counts (no names,
   email addresses or secrets; every string with a `max()`), a sample and a one-line description
   (`src/audit/__tests__/catalogue.test.ts` checks them). See [the audit log](audit-log.md).
6. Tests: the happy path, each refusal (401, 403 or 404, 400 `validation_failed`, 429), **an isolation fixture in
   `test/isolation-fixtures.ts` for every route** ([Tenant isolation](#tenant-isolation-required-for-every-route);
   the type makes a missing one a compile error), and a fixture in `test/contract.integration.ts` (the typed client
   against the real server; routes without one are listed as skipped).
7. `bun run --cwd apps/platform-api test`, `bun run typecheck:platform` and, with PostgreSQL,
   `bun run test:platform`.

The web app then calls it as `client.call('things.create', { params: { orgId }, body: { name } }, { idempotencyKey })`
with the input and the answer typed from the same schemas.

### Organisation routes

An organisation route (`scope: 'org'`) declares the action it needs, and the binder is its only permission check:
it opens `Db.withOrg(orgId, { userId })`, runs `authorize()`'s decision (membership read in that transaction, role or
resource grant, API token scopes), and on allow runs the `Idempotency-Key` step and the handler in the same
transaction, which commits once. The handler reads its organisation, the caller's role and the transaction with
`orgScope(ctx)`, and every query of the request goes through `orgScope(ctx).tx`. A caller outside the organisation,
or an organisation that is deleted, answers 404 `not_found`; a member whose role lacks the action answers 403
`forbidden`. Both write the audit row `authz.denied` (action, reason) and log `authz_denied`. The matrix, the options
(`action` from the input, `resource`, `transaction: 'authz-only'`) and resource grant resolvers are in
[organisations-and-roles.md](organisations-and-roles.md).

A handler that waits for something else than the database, such as a thread, does not keep a transaction open meanwhile: each open one holds
a connection of the pool that all organisations share, and a few dozen people at once would leave none for anybody else. Such a route has
`transaction: 'authz-only'`, reads what it needs in a short `withOrg`, and waits when that is closed (`specs/checks/handlers.ts`). Under
`NODE_ENV=test`, a thread runner refuses to work for an open transaction, so a test finds a route that forgets it. Where what is written has to
fit to what was read, a limited number of places does the same (`studio/reading/places.ts`).

### Tenant isolation (required for every route)

`test/tenant-isolation.integration.ts` runs every route of `ROUTES` as members of another organisation (every role),
with mixed ids (the caller's organisation and another's resource id), signed out, and through the role matrix, and
checks the status, that no value of the other organisation is in the answer, and that none of its rows changed. Every
route needs an entry in `test/isolation-fixtures.ts` (a `setup` that makes the resource and returns the request, or
`{ exempt: '<reason>' }` for a route without organisation data), added in the same commit as the route; the suite
names any route without one, and the type `Record<RouteId, IsolationFixture>` makes it a compile error.
[Writing a fixture](organisations-and-roles.md#the-tenant-isolation-suite-and-writing-a-fixture).

### What a form takes is kept, and read again

The browser checks each answer against the schema of its route, and a page whose answer does not fit breaks for everybody, until somebody changes
the row by hand. And what a schema lets through and the database or another part refuses is an "internal error" for whoever sent it. So:

- **A limit is the same in all its places**: the schema of the request, the check of the table, and the answer. Where the database counts bytes,
  it has room for three times as many as the form takes signs, because a Chinese or Hindi letter has three.
- **A rule of a service that we write to is in the schema too**, such as the 64 signs before the @ of an email address (`Email`).
- **A list in an answer has no smaller limit than what may be written**, counted over everybody who may add to it, or it comes in pages.

`test/largest-values.integration.ts` calls each route of Studio that writes with the largest request that its schema takes
(`test/helpers/largest.ts`), from the fixtures of the isolation suite, and then reads everything that shows the thing. A new route is in it by
itself. Another part of the service is asked by hand: `LARGEST_OF='^specs\.' bun run test:platform largest-values`. Where a fixture writes a row
that no program writes, the answer does not fit either: repair the fixture.

### Idempotency-Key

A create route a client may retry (workspaces, tasks, work items, exports and similar), and a `PATCH` or `PUT` that names the
version it was made on (sent again, it would be refused as if somebody else had been faster), declares
`idempotency: 'supported'` and accepts an `Idempotency-Key` header of 1 to 255 visible ASCII characters
(`src/http/middleware/idempotency.ts`, table `idempotency_keys` of `packages/db/migrations/0002_idempotency.sql` and
`0003_idempotency_org_scope.sql`):

- the key belongs to the caller (`user:<id>`, `token:<id>`, `runner:<instance id>`) and to the organisation of the
  path (`org_scope` is `org:<orgId>` for an org route, empty otherwise), so one key sent to organisation A and then to
  organisation B makes two separate creations; an anonymous request with the header answers 400;
- the request hash is SHA-256 of the route id, path parameters, query and body, so the same key with another body or
  route in the same organisation answers 409 `conflict` with `details.reason: 'idempotency_key_reused'`. It is kept under
  a key made of `PLATFORM_UNSUBSCRIBE_KEY` (HMAC), because a request may hold a password: from a copy of the table alone
  nobody can find it by trying one after the other;
- the step runs after `authz`, so a replay answers only a caller who still has access (a removed member gets 404);
- the first request inserts an `in_progress` row in its own short transaction and stores the answer in another, so
  no lock is held while the handler works; a repeat while it runs answers 409 (`idempotency_in_progress`) with
  `Retry-After: 1`; an `in_progress` row older than 60 s (or the route's time limit plus 5 s) is taken over;
- a 2xx answer is stored and replayed byte for byte with `Idempotent-Replayed: true` and no new audit event; any
  error or other status removes the row, so a 5xx is never stored and the client can retry;
- rows expire after 24 hours (the hourly `idempotency.cleanup` job);
- a route whose answer holds a secret (token creation, secret writes, runner bootstrap) declares
  `idempotency: { refuse: '<reason>' }` and answers 400 to the header, so no secret is ever stored; the header on a
  route without `idempotency` answers 400 too;
- a webhook route whose sender puts the header on every delivery (GitLab, PLT-06) declares
  `idempotency: { byHandler: '<reason>' }`: the step neither stores an answer nor refuses the header, and the handler
  deduplicates by it itself (only `auth: 'webhook'` routes may).

The client sends `idempotencyKey` as the header and reuses it when it retries an unsafe request. The web app's client
(`samePress`) gives every request of such a route a key by itself, and a press that nobody answered keeps it.

### Versioning

The version of `@nexgile/platform-client` is the API contract version. Removing or narrowing a field of a route's
schema is breaking: add a new route id (for example `orgs.get.v2`) or make the field optional first, and remove the
old one a release later. Adding an optional field is not breaking. PLT-14 adds the public deprecation policy.

## Errors

Every error answer has one shape (`ApiErrorBody` in `@nexgile/platform-client`):

```json
{ "error": { "code": "validation_failed", "message": "…", "requestId": "01J…", "details": [{ "path": "body.name", "message": "…" }] } }
```

The service never sends display text for people; the web app maps `code` to the i18n key in `ERROR_CODES`.
A string with U+0000 and a day in the year 0, which PostgreSQL cannot keep, are refused with 400 `validation_failed` wherever a schema let them pass.

These are the codes every route may answer. A module's own codes (`sso_required`, `limit_reached`, `release_frozen`
and about 150 more) are in the same registry, `packages/platform-client/src/errors.ts`, with their status and i18n key.

| Code | Status | i18n key |
|---|---|---|
| `bad_request` | 400 | `cloud.errors.badRequest` |
| `validation_failed` | 400 | `cloud.errors.validationFailed` |
| `unauthenticated` | 401 | `cloud.errors.unauthenticated` |
| `quota_exceeded` | 402 | `cloud.errors.quotaExceeded` |
| `csrf_invalid` | 403 | `cloud.errors.csrfInvalid` |
| `forbidden` | 403 | `cloud.errors.forbidden` |
| `not_found` | 404 | `cloud.errors.notFound` |
| `method_not_allowed` | 405 | `cloud.errors.methodNotAllowed` |
| `conflict` | 409 | `cloud.errors.conflict` |
| `gone` | 410 | `cloud.errors.gone` |
| `precondition_failed` | 412 | `cloud.errors.preconditionFailed` |
| `payload_too_large` | 413 | `cloud.errors.payloadTooLarge` |
| `unsupported_media_type` | 415 | `cloud.errors.unsupportedMediaType` |
| `rate_limited` | 429 | `cloud.errors.rateLimited` |
| `internal` | 500 | `cloud.errors.internal` |
| `unavailable` | 503 | `cloud.errors.unavailable` |

A 500 never carries the exception message, details or a stack; the `request_failed` log line with the same
`request_id` has them. A caller that goes away in the middle of its request (a closed tab, a lost network) is no
failure: the access line says 400, with a `caller_gone` line and nothing for the error tracker.
`src/http/errors.test.ts` fails when code under `src/` throws a code that is not in the registry, and a code outside it
is answered as `internal`.

## Request pipeline

Every request on both listeners passes, in this order:

1. **Request id**: a client `X-Request-Id` of 8–64 letters, digits and `-` is kept; anything else is replaced by a
   new UUIDv7. It comes back in `X-Request-Id`, in every error body and in every log line.
2. **Client IP**: the socket address, or with `PLATFORM_TRUST_PROXY_HOPS=n` the n-th address from the right of
   `X-Forwarded-For`. The access line and the record take it whole. A limit per address counts an IPv6 address by its first
   64 bits (`networkOf`), because all of them belong to one household or company, which could take another for each try.
3. **Observe**: a span (W3C `traceparent` accepted), a child logger with `request_id`, `trace_id`, `span_id`, the
   in-flight gauge, and at the end the metrics and one access line (`event: request`: route id, method, status,
   `duration_ms`, client IP; never the query string or a body).
4. **Security headers** on every answer: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
   `Cross-Origin-Resource-Policy: same-origin`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`
   (unless the route set its own), `Cache-Control: no-store` when the request had a `Cookie` or `Authorization`
   header or the route set none, `Strict-Transport-Security: max-age=31536000; includeSubDomains` in `production`,
   and exact-origin CORS with credentials for allowed origins other than the public one (no `Access-Control-*`
   header for any other origin).

Then, per route:

5. **Body limit**: `Content-Length` over the limit answers 413 before reading; a chunked body is counted as it
   streams and answers 413 at the first byte over the limit. A malformed `Content-Length`, or both
   `Content-Length` and `Transfer-Encoding`, answers 400.
6. **Origin**: an unsafe request that carries a `Cookie` must come from an allowed `Origin`, or without `Origin`
   have `Sec-Fetch-Site: same-origin`; else 403 `csrf_invalid`. It comes before the content type, so a form or
   `no-cors` request from another site (which can only send `text/plain`, urlencoded or multipart bodies) is refused
   and logged as cross-site (`csrf_refused`), not as a wrong content type (WEB-10).
7. **Content type**: JSON routes take only `application/json`; raw-body routes take their declared types; else 415.
8. **Authenticate**: the session, API token or runner token (PLT-03, PLT-07); operator routes check
   `Authorization: Bearer <PLATFORM_OPERATOR_TOKEN>` in constant time (401) and need `X-Nexgile-Operator: <name>`
   (400). A principal the route does not allow answers 401.
9. **CSRF token**: cookie-session unsafe requests need a valid `X-CSRF-Token` (`CsrfVerifier`, PLT-03).
10. **Rate limit**: every rule of the route (`ip`, `user`, `org`, `token`, `runner` or `global` key; sliding window);
    the tightest decides. Answers carry `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`; a refusal is
    429 `rate_limited` with `Retry-After`, a `rate_limited` log line and `rate_limit_refusals_total{route}`. Every
    route's rules, and every other limit, are listed in [limits.md](limits.md), which `scripts/limits/catalogue.ts`
    writes from the code (OPS-13).
11. **Timeout**: `PLATFORM_REQUEST_TIMEOUT_MS` (or the route's own: `rawBody.timeoutSeconds`, or `answerSeconds` where it starts a sleeping workspace or reads a whole package of Studio); a late handler's
    `ctx.signal` is aborted and the answer is 503 `unavailable` with a `request_timeout` line.
12. **Handler**: the `Idempotency-Key` header is checked (400 on a route that does not support it, a bad key or an
    anonymous caller), params, query and body are parsed (`{"a":` is 400 `bad_request`; schema failures are 400
    `validation_failed` with `details[].path`), `authz` runs (`deny` 403, `not_found` 404; on an organisation route
    `authorize()` and everything after it up to the answer run in one `withOrg` transaction), a stored answer for the
    key is replayed (or 409, see [Idempotency-Key](#idempotency-key)), `handle` runs, the answer is checked against
    `response` (a mismatch is 500 `internal` and a `response_invalid` line naming the route), redirect targets are
    checked (a local path or an allowed origin; anything else is 500 with `redirect_blocked`), the audit hook
    records the action with its outcome, and a 2xx answer to a request with a key is stored.

Unknown paths answer 404 `not_found`; a known path with another method answers 405 `method_not_allowed` with
`Allow`. Both carry the security headers.

## Listeners

- **Public** (`PLATFORM_HOST:PLATFORM_PORT`): the route table, `/healthz`, `/readyz`, and WebSocket routes
  registered with `registerWebSocketRoute` (`src/server.ts`). A WebSocket route's `match` is checked before Hono;
  its `upgrade` runs its own Origin, session and rate-limit checks (Hono's middleware does not run for an upgrade)
  and returns a `Response` to refuse or `{ data }` to upgrade. Kinds are unique; a second route with the same kind
  throws at startup.
- **Internal** (`PLATFORM_INTERNAL_HOST:PLATFORM_INTERNAL_PORT`): `/metrics` (bearer token outside development),
  runner routes under `/internal/v1/runner/`, operator routes under `/internal/v1/ops/` (OPS-10's launch status,
  `GET /internal/v1/ops/launch-status`, [../launch/checklist.md](../launch/checklist.md)), and the platform's signing
  keys at `GET /internal/v1/jwks.json` (`keys.jwks`, cacheable for 5 minutes; runners verify their tokens with it,
  [secrets-and-keys.md](secrets-and-keys.md#signing-keys-the-jwks-and-runner-tokens)). It is never exposed on a
  public address; metrics and the JWKS are never on the public port (every `/internal/` path answers 404 there). It
  serves HTTPS when `PLATFORM_INTERNAL_TLS_CERT` and `_KEY` are set; `production` refuses `0.0.0.0` and plain HTTP
  without the explicit flags ([runner-control-channel.md](runner-control-channel.md#network)).

## Health and shutdown

- `/healthz` is liveness: 200 `{ status, version }` as long as the process answers.
- `/readyz` is readiness: every check registered with `registerReadinessCheck(name, fn)` runs with a 2 s limit; any
  failure or timeout answers 503 with the check's state (`failed` or `timeout`). A check with `isSharedByAll` (`object_storage`) keeps an
  instance out only until it passed once: every instance has the same store, so its failure later is said and answers 200. `database` runs `select 1` on a
  connection of its own, so a busy pool does not make the instance look down.
- SIGTERM or SIGINT: `/readyz` answers 503 at once (`checks.shutdown: failed`), the listeners stop accepting new
  connections and close idle keep-alive ones (Bun 1.4, as Node), answers on busy connections carry `Connection: close`,
  running requests get
  `PLATFORM_SHUTDOWN_GRACE_MS`, then the `onShutdown(name, fn)` hooks run (the worker claims nothing new and waits
  for its running jobs; PLT-08's gateway), remaining sockets close with 1001, the database pools close, and the
  process exits 0. A second signal exits 1 at once.

## Logs, metrics and traces

Logs are one JSON object per line on stdout, with the OPS-04 fields first: `ts`, `level`, `service`, `env`,
`version`, `msg`, `event`, `trace_id`, `span_id`, `request_id`, `route`, `method`, `status`, `duration_ms`,
`org_id`, `workspace_id`, `user_id`. Header values go through the shared `redactSensitiveHeaders` (one list,
`SENSITIVE_HEADER_NAMES` in `packages/shared/src/utils/redaction.ts`), text through `redactSecretsInText` plus the
platform token prefixes (`nrb_`, `nrs_`, `ngp_`, `ngs_`), and fields whose names look secret are masked. Log lines
hold ids, never email addresses, names, bodies or query strings.

Metrics (Prometheus text 0.0.4 on the internal listener): `http_requests_total{route,method,status}`,
`http_request_duration_seconds{route,method}`, `http_requests_in_flight`, `rate_limit_refusals_total{route}`,
`idempotency_replays_total{route}`, `idempotency_conflicts_total{route,reason}`, `authz_decisions_total{action,allowed}`, `process_resident_memory_bytes`; the database's `db_query_duration_seconds{name}` (a name only for a query that took 100 ms once), `db_pool_in_use{pool}`,
`db_pool_waiting{pool}`, `db_system_access_total{task}`; the worker's `jobs_claimed_total{kind}`,
`jobs_failed_total{kind}`, `jobs_dead_total{kind}`, `jobs_queue_depth{kind}`; the keys'
`secrets_decrypt_total{outcome}` and `keys_rotation_last_success_timestamp{kind}`; the runner control channel's
`runner_register_total{outcome}`, `runner_credentials_refused_total{reason}` and `runner_heartbeat_age_seconds`
([runner-control-channel.md](runner-control-channel.md#observability)); with `RUNNER_PROVIDER=kubernetes`,
`runner_tls_ca_expiry_timestamp_seconds` (the runner CA's expiry, 0 while its files do not load;
[runner-hosting.md](runner-hosting.md#the-runner-ca)). Labels use the route id, query name,
task or job kind, never the raw path or SQL text, so ids never become series.

Database and job log events: `db_slow_query` (over 500 ms, name only), `db_pool_timeout`, `db_statement_timeout`,
`db_disk_full`, `db_no_changes`, `db_deadlock` (with `waited_at`, the table), `row_gone` (a change named a row that was deleted in the same moment, with its `constraint`), `db_new_shape`, `db_unavailable`, `db_pool_replaced`, `db_plans_anew`, `db_plan_anew`, `db_system` (debug), `migrations_newer`, `worker_started`, `worker_stopped`, `job_failed`,
`job_dead`, `job_lock_lost`, `job_finish_failed`, `worker_poll_failed`, `worker_poll_recovered`, `retention_sweep`,
`idempotency_cleanup`. Idempotency events: `idempotency_replayed` and `idempotency_taken_over` (route id, principal
kind and `idempotency_hash`, a short SHA-256 of the key; never the key or a body), `idempotency_overtaken` (an attempt that
took longer than 60 s and was taken over: its change is not stored), `idempotency_maybe_done` (the answer to a `COMMIT` got lost
in a route that works outside its transaction: the key stays taken for 60 s) and `idempotency_failed`. A sudden
rise of `idempotency_conflicts_total{reason="idempotency_key_reused"}` for one route points to a client that reuses
keys across different requests. Authorization: `authz_denied` (action, reason, user id, org id, route id), one per
refusal, with the audit row `authz.denied`. Secrets and keys: `keys_ready`, `master_key_unknown` (fatal, the key ids
rows use that are not configured), `signing_key_created`, `signing_key_rotated`, `keys_rotate_signing`,
`keys_rotation_progress`, `secret_written`, `secret_deleted`, `workspace_secrets_deleted` and `secret_decrypt_failed`
(organisation, row id and key version; never a value or ciphertext); their fields are in
[secrets-and-keys.md](secrets-and-keys.md#logs-metrics-and-alerts). A field name containing `token`, `key`, `secret`,
`password`, `credential`, `auth` or `cookie` is masked unless it is in the logger's `TRUSTED_FIELDS` or its value is a
number, true or false, so give an id a name without those words.
The migration task (`migrate.ts up`) logs `migration_applied`, `migration_failed` and the others listed in
[database.md](database.md#migrations).

On call: the error body shows `requestId`; search the logs for that `request_id`; `/readyz` names the failed check;
`http_requests_total{status=~"5.."}` by `route` shows which endpoint fails. Suggested alerts: 5xx over 1% for
5 minutes, p95 latency over 500 ms for 10 minutes, `/readyz` failing.

## Why it is built this way

- **Deny by default.** A route that forgets its authorization, rate limit or audit setting does not start, and every
  exception carries a reason that is printed at startup.
- **One error model.** Stable codes let the web app translate errors and let tests check them; 500s never leak
  internals.
- **Origin plus token for cookies.** Cookie sessions are the only requests a browser sends on its own, so only they
  get CSRF checks; bearer tokens cannot ride a browser session.
- **Proxy headers trusted only by count.** Without a configured hop count, a client cannot choose its rate-limit key
  or its logged address.
- **Two listeners.** Metrics, runner and operator routes never share a port with the internet.
- **No fetch interceptor.** The desktop interceptor rewrites AI provider calls; the control plane must make plain
  requests, so the service refuses to start with it loaded.
