# Databases beside a workspace

PostgreSQL, MySQL and Redis run beside a cloud workspace, without Docker and without an installation. Whoever may change the workspace turns one on, and from then on every
command, terminal, dev server and agent finds it at `localhost` and in variables such as `DATABASE_URL`. The switch is `cloud.side_services` (MCH-6, #2331), off by default
([kill-switches.md](../runbooks/kill-switches.md#cloudside_services)).

## Turn one on

In a workstream's settings, **Environment**, **Databases beside the workspace**: a switch for each of the three, the version, and the file that fills it. All workstreams of a workspace
share them. Or write it into the description of the repository's [environment](environments.md), and each new workspace has it, filled, from the first command on:

```yaml
services:
  postgres: { version: 16, fill: db/seed.sql }
  redis: {}
```

A workspace on [a machine of your own](own-machines.md) is not built ahead, so nobody reads the description there: turn its databases on in the settings of the workspace.

| Service | Versions | Port |
|---|---|---|
| PostgreSQL | 16 (chosen first), 17, 18 | 5432 |
| MySQL | 8.4 | 3306 |
| Redis | 7. It is Valkey 8, which speaks as Redis 7.2 does | 6379 |

A terminal that is open already reaches the port at once; the variables come with the next terminal and the next command of an agent.

## How programs find it

| Service | Variables of every command |
|---|---|
| PostgreSQL | `DATABASE_URL`, `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` |
| MySQL | `MYSQL_URL`, `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_TCP_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_PWD`, `MYSQL_DATABASE`, and `DATABASE_URL` where there is no PostgreSQL |
| Redis | `REDIS_URL`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDISCLI_AUTH` |

- `psql`, `pg_dump`, `createdb`, `mysql`, `mysqldump` and `redis-cli` are there while the database is on, and connect without an address or a password.
  `psql`, `pg_dump` and `pg_restore` are of the version of the server, so that a dump goes into the same server again.
- Under **Port, variables and log** you name more variables for the whole address, such as `SHOP_DATABASE_URL`, and another port.
- A variable that a command has already, for example from a [secret](organisation-settings.md#secrets) of the same name, stays as it is.
- The password is made for this workspace. It is on nobody's computer, and it is worth nothing elsewhere, since nothing outside of the workspace reaches the database.
- The user `app` may do everything in its server: make databases, users and extensions. PostgreSQL has the extensions of its own package (`pg_trgm`, `uuid-ossp`, `pgcrypto` and the rest of
  "contrib"). PostGIS and pgvector are not there; an image with them runs in [Docker](docker-in-a-workspace.md).

## The file that fills it

It is a path in a repository, such as `db/seed.sql`. Where several repositories have a file of this name, begin with the repository: `acme/shop/db/seed.sql`. In the description of an environment it is a path
from the described folder.

- `.sql` goes through `psql` or `mysql`, with everything that these understand (`\copy`, `\i`, `DELIMITER`). A dump that a newer `pg_dump` wrote fills an older
  PostgreSQL too, as long as it uses nothing that only the newer one has. A file of Redis holds one command on each line, as `redis-cli` reads it.
- `.sh` runs as a command of the workspace, in the checkout that has it, with the variables above: migrations, a program that makes test data.
- It runs once, when the database is made, and again after **Empty it**. If it fails, the card says the line and the reason, and the database is empty: half of a file is never left in it.
- It has 30 minutes. An archive (`.sql.gz`, a dump of `pg_dump -Fc`) is unpacked by a `.sh`: `pg_restore -d "$DATABASE_URL" db/dump`.

## One database for each thread

Commands in the folder of a thread have a database of their own, named after the thread, on the same server. It is made at the first connection as a copy of the main one, `app`, in less than a second for
a small one. So two threads that migrate at the same moment do not meet. What a thread changed goes with the thread; the main database stays as it is until somebody works in it.

Whoever drops the database of a thread (`dropdb`, `DROP DATABASE`) and makes it anew keeps an empty one: that is how test programs begin from nothing. A thread on
[its own machine](working-in-a-workspace.md#threads-on-machines-of-their-own) has servers of its own there. They begin with what the workspace's servers had when the machine was made:
all that somebody added since the file filled them, other databases and users too, and not the databases of the other threads.

## What stays, and what goes

- The data is on the workspace's disk, and there again after a stop, a crash or a newer image. What was answered as written is not lost when a server or the runner dies.
- **Empty it** takes everything of this database away, for all threads, and fills it again.
- Turned off, the server ends and the data stays. Turned on again, it is there.
- **Another version of PostgreSQL**: the data goes over, with that of the threads. If that fails, the old version stays, and the card says why.
- Nobody was connected for five minutes: the server sleeps, and takes no memory. The next connection starts it: PostgreSQL and Redis in a tenth of a second, MySQL in half a second.
- They do not keep a workspace awake. When nobody uses it, it stops after its idle time.

## When something does not work

| What you see | What it is |
|---|---|
| "Not running", with a reason | The server did not start or ended by itself. The next connection tries again; the log has its last 400 lines. |
| `The disk of the workspace is full` | Nothing more is written until there is room. `DROP` and `TRUNCATE` make some; what was there can be read. |
| A program of yours has the port | Where that program runs, the port is its own. Every other command reaches the database. Choose another port if you need both in one place. |
| A container opens the same port | Commands reach the database, and the card says so. Choose another port, or do not open the container's. |
| "This runner has no PostgreSQL …" | The workspace runs an older image than the one that wrote the data. The data stays, and is there with the newer image. |

A chat that is [kept apart](security.md) and a workspace whose network is closed ("blocked") reach no database at `localhost`.

## Who may do what

Everybody in the workspace sees the state and the log. Editors turn them on and off, choose and empty; the [audit log](audit-log.md) keeps that as `workspace.side_service_changed`, with the name of the
service and no content. When two people change the same one at the same moment, the second hears it, and nothing is overwritten.

## How it is kept inside

- A server is a program in the same kind of sandbox as a command, with its own folder to write in and **no network at all**. It listens at a Unix socket, and the sandbox of each command carries
  `localhost:5432` to it. So no other workspace and no person on the internet has a port to reach. A container of the workspace's own
  [Docker](docker-in-a-workspace.md) reaches them as it reaches every program of the workspace: at `host.docker.internal:5432`, with the password that the variables hold.
- Commands, containers and the screen do not see the files of the servers, and none of the runner's passwords for them, also when they began before the
  first database was switched on.
- What somebody runs through a server (`COPY … FROM PROGRAM`) runs in the server's sandbox, which has less than a command: no network, no access to the Git host, and nothing to write in but that
  server's data.

## Where it works

The same on Fly.io, Docker, Kubernetes and a customer's machine, with x86-64 and ARM, as long as its runner has the sandbox for commands. A machine without it, and a runner's image from before, say
that they have none. In the desktop app there is no such card: there you have the databases of your own computer.

## For who works on it

- The runner: `apps/cloud-runner/src/side-services` (`service.ts` is where to begin), the sandbox of the commands: `packages/shared/src/sandbox/bridge-script.ts`.
- The programs: `infra/runner/databases/build.sh`, [how to update them](../../infra/runner/README.md#databases). Versions, ports and the names of the variables: `packages/protocol/src/side-services.ts`.
- What an agent is told: `packages/shared/src/prompts/environment-section.ts`.
- All three take about 135 MB right after their use, of which MySQL has 105, and nothing while they sleep.
- Tests with a real image: `bun infra/runner/databases-smoke.ts`, and check 45 of `infra/runner/breakout/run.sh`. In the browser: `apps/web/e2e/workspace-databases.e2e.ts`.
