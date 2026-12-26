# Nexgile OpenCode: instructions for Claude Code

Standing instructions for Claude Code in this repository. They cover running the cloud product (platform-api and the
web app) on a developer's machine and testing it with the seeded test people. Everything else is in `docs/`.

## Run the API and the web app without Docker

When you run the API and the web app on localhost, run them **without Docker**, with this one command. It needs Bun
1.4.4 or later and nothing else: no Docker, no WSL, no database on the machine.

```sh
bun install
bun run local:dev --detach   # starts everything, returns when it answers (about 15 seconds)
bun run local:dev status     # what answers now
bun run local:dev probe      # which way this machine reaches staging's database
bun run local:dev stop       # stop it when you are done
```

Without `--detach` the command stays in the foreground until Ctrl+C. Do not use `bun run cloud:dev`, `docker` or
`docker compose` to run the API and the web app: that stack needs Docker and is only for work on runners, the fakes
and the Playwright suite ([docs/cloud/local-stack.md](docs/cloud/local-stack.md)).

| What | Address |
| --- | --- |
| Web app | http://localhost:5180 |
| platform-api | http://127.0.0.1:4100 (the web app also passes `/api` to it) |
| Development sign-in | http://127.0.0.1:9400 (a page that lists the test people; no password) |

platform-api and the web app run in watch mode: a saved file under `apps/platform-api`, `apps/web` or `packages/` is
picked up without a restart of the command (the API restarts itself in a few seconds; the page reloads). Their output
is in `infra/.data/logs/local-api.log` (JSON lines), `local-web.log` and `local-oidc.log`. By default, each email
is written to a file in `infra/.data/local-mail/`. The [local stack guide](docs/cloud/local-stack.md#without-docker)
explains how to use an approved SMTP connection with staging's database.

It is written for Windows, macOS and Linux and was run on Windows so far. `scripts/local-dev.ts` is the command;
`scripts/__tests__/local-dev.test.ts` tests it.

## The database is staging's, on Fly.io

There is no local database. The local API connects to staging's PostgreSQL on Fly.io
(`nexgile-staging-db.fly.dev:5432`) with the connection strings in
[`infra/dev/staging-db.env`](infra/dev/staging-db.env), which are in the repository on purpose (the owner's decision
of 2026-12-18; [docs/cloud/fly.md](docs/cloud/fly.md#the-databases-public-address)). A new checkout needs no setup.
Where port 5432 is closed, the same command reaches the same database through a relay on port 443
([In a Claude Code web session](#in-a-claude-code-web-session)).

This has consequences. Keep to them:

- **What you change locally, you change on staging.** https://app.staging.nexgileaidynamics.com reads the same
  rows, and real people use it. Work in the two test organisations (`acme-dev`, `globex-dev`) or in ones you create.
  Never change or delete another organisation's or person's rows.
- **Never run a migration against staging's database**, and never run `packages/db/src/migrate.ts up` or `down` with
  these connection strings. `local:dev` never does; it prints a warning when this checkout has a migration staging
  does not have yet. The two logins cannot change the schema.
- **For work on a migration, or on anything the schema must change for, use a database of the machine:**
  `bun run local:dev --local-db`. It needs PostgreSQL 16 or later installed (no Docker). It uses the server that
  answers at `DATABASE_URL` of `infra/.env.local`, or starts a cluster of its own in `infra/.data/local-pg`, then
  migrates it and seeds the same test people and tokens.
- **The local API runs no background jobs** (`PLATFORM_ROLE=api`). A job a local action queues, such as a
  notification email, is run by staging's own service, which sends real mail. Enter only addresses that end in
  `.test`, never a real person's.
- **Do not print these values.** Never copy a value of `infra/dev/staging-db.env` or of
  `infra/dev/fly-workspaces.env` ([Workspaces on Fly.io](#workspaces-on-flyio)) into a chat answer, a commit message,
  an issue, a pull request or a log. Other secrets (the mailbox password, staging's own Fly.io tokens and runner
  certificates, platform-api's own database passwords) are not in the repository and stay out: ask the owner before
  adding any.
- **The integration tests never use staging.** `bun run test:platform` needs `TEST_DATABASE_URL`, an admin URL of a
  PostgreSQL on the machine ([docs/cloud/database.md](docs/cloud/database.md)).

## In a Claude Code web session

A cloud session's container sends HTTPS out through a proxy and nothing else, so the database's port (5432) is
closed there. Run the same command, `bun run local:dev --detach`: it notices, and reaches staging's database through
its relay on port 443 (`https://nexgile-staging-db-relay.fly.dev`) with the same logins and the same certificate
check. Nothing needs setting up in the repository, and every rule above still holds: what you change, you change on
staging.

- **The session's network access must allow two hosts:** `nexgile-staging-db-relay.fly.dev` (the relay) and
  `app.staging.nexgileaidynamics.com` (staging itself). `fly.dev` is not on the default list: with **Limited**, the
  owner adds both under "Allowed domains" in the environment's settings.
- **`bun run local:dev probe`** shows which way this machine reaches the database and, for each way that did not
  work, why. If none works, give the owner its output; do not work around it with another database.
- `local:dev` keeps `127.0.0.1` out of the proxy for itself and for what it starts. If a request of your own to
  `127.0.0.1` is answered by the proxy instead, pass `--noproxy '*'` to `curl`.
- This was run on a developer's machine behind a proxy of the same kind, not yet inside a cloud session. If it does
  not behave as written here, say so and report what `probe` printed.

## Test people and their fixed API tokens

Staging's database (and every `--local-db` database) holds eight test people in two organisations. Each has a
personal API token with every scope that never changes: it is derived from the address
(`apps/platform-api/src/modules/api-tokens/dev-token.ts`), so it is the same on every machine. Use them for automated
tests and for checking your own changes.

| Person | Email | Organisation | Role | API token |
| --- | --- | --- | --- | --- |
| Olivia Owner | `owner@acme.test` | `acme-dev` | owner | `ngp_bccfU9Y6TzxLgPfQWSURq0TWLseUjUA3wYgH11qSwcYva43Xu` |
| Adam Admin | `admin@acme.test` | `acme-dev` | admin | `ngp_SBEoPVjgXW3Es8Lk8gOcNvaalw-411OKWT-_O5CPl6YuqzC2p` |
| Eddie Editor | `editor@acme.test` | `acme-dev` | editor | `ngp_nEzuAdmNQrA3rN3vQehLvvfTOmCavH3o2KsDb6pYK4wFxNKNQ` |
| Mia Member | `member@acme.test` | `acme-dev` | editor | `ngp_oo2qEnpx7xeYq1Y9tyL7D-W4qdq-IfTTIjhFD2NJ3eQ2Q-I_6` |
| Victor Viewer | `viewer@acme.test` | `acme-dev` | viewer | `ngp_SNhKU1wsMaqkFrSk10x7660xQPiwyD66g6iCgk-8f3wWVgTuv` |
| Grace Globex Owner | `owner@globex.test` | `globex-dev` | owner | `ngp_JiZfhwzC1A2B8_R3AAxMLRfjaMp14DCcKZinCDFjfJEDTXHFU` |
| Gus Globex Member | `member@globex.test` | `globex-dev` | editor | `ngp_CKhaN65FKkvCEOhUj4x2shVDsmdGAZ0Ji4LF7IKziLw_mOKYA` |
| Gina Globex Viewer | `viewer@globex.test` | `globex-dev` | viewer | `ngp_sTKMMTUXGTSvqNQoVrS2C1Pn9Wieckqjzxpidf3Cqf4gniINu` |

```sh
curl -H "Authorization: Bearer <token>" http://127.0.0.1:4100/api/v1/orgs
```

- The same tokens work on staging itself, at `https://app.staging.nexgileaidynamics.com/api/v1/...`.
- A token sees only its person's organisation, with that person's role: use `viewer@...` to check that something is
  refused, and a `globex.test` person to check that one organisation cannot see another's data.
- `bun run local:dev tokens` prints this table. `bun run local:dev seed` writes the people, their acceptance of the
  legal documents and their tokens again (after a token was revoked, after 366 days, or after a new version of a
  legal document: until then a token answers 403 `legal_not_accepted`).
- The routes of the signed-in person (`/api/v1/me` and below) take a browser session only, not a token.
- The REST API is described in [docs/cloud/rest-api.md](docs/cloud/rest-api.md) and
  [docs/cloud/api-tokens.md](docs/cloud/api-tokens.md).

To sign in in a browser, open http://localhost:5180, press **Continue with your Nexgile account** and pick a person.
Sign-in by email works too: enter a test address, then read the code in the newest file of `infra/.data/local-mail/`.

## Workspaces on Fly.io

```sh
bun run local:dev --workspaces --detach   # needs PostgreSQL 16 or later on the machine (no Docker, nothing else)
bun run local:dev status                  # also: whether the relay holds this machine's connection
bun run local:dev stop                    # also stops this machine's Machines on Fly.io
```

With `--workspaces` a workspace created on localhost runs as it does on staging: a Fly Machine with the runner, one
with its egress gateway, and a volume, in two Fly.io apps that only developers' machines use
(`nexgile-dev-runners`, `nexgile-dev-egress`). The machine reaches them through a relay over HTTPS
(`https://nexgile-dev-relay.fly.dev`), so nothing is installed: no WireGuard, no Fly.io account, no `flyctl`. The
apps, their tokens and the relay's token are in [`infra/dev/fly-workspaces.env`](infra/dev/fly-workspaces.env), in
the repository on purpose (the owner's decision of 2026-12-26). The
[local stack guide](docs/cloud/local-stack.md#workspaces-on-flyio) explains every part.

- **It always uses a database of the machine** (the option implies `--local-db`), never staging's: the service that
  makes runners removes the ones its database does not know, which on staging's database would be staging's own.
  Never give a local API staging's Fly.io apps or tokens, for the same reason.
- **It costs money while it runs:** about US$0.02 an hour for each running workspace and US$1.50 a month for each
  workspace's volume. Run `bun run local:dev stop` when you are done, and delete in the app the workspaces you
  made for a test. The relay stops the Machines of a machine that went away 30 minutes later.
- **A workspace needs a repository the runner can clone over the internet.** The made-up Bitbucket and Azure DevOps
  of `--local-db` are not: their checkout fails and the workspace opens without files. A real one is connected
  under Settings, Git with an access token (Connect another Git server, Connect GitLab); this was not tried yet.
- **The AI model** needs a provider key entered in the workspace. There is no fake model here.
- A first start of a workspace takes about a minute and a half.
- In a Claude Code web session the environment must also allow `nexgile-dev-relay.fly.dev` and
  `api.machines.dev`, and the container needs PostgreSQL 16 or later. This was run on a developer's machine
  (Windows), not yet inside a cloud session.

## What does not run locally

- **Workspaces, unless you ask for them.** By default the local API has no runner provider
  (`RUNNER_PROVIDER=none`): creating or starting a workspace answers 503 `runner_provider_not_configured`.
  [Workspaces on Fly.io](#workspaces-on-flyio) below runs them.
- **GitHub and GitLab.** No app is configured, so no repository can be connected from a local API.
- **Object storage.** Uploads go to the folder `infra/.data/local-objects/`, not to staging's buckets.
- **Telemetry.** Nothing is exported.

## Checks before a commit

```sh
cd apps/platform-api && bun run typecheck && bun run lint   # the same in apps/web
bun test scripts/__tests__/local-dev.test.ts                # one test file; `bun test <path>` for any other
TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:<port>/postgres bun run test:platform <filter>
```

`bun run test:platform` runs the `*.integration.ts` files against a PostgreSQL of the machine; `<filter>` is part of
a file's path. Commit to `main` only what the owner asked for, and rebase on `origin/main` before each push.
