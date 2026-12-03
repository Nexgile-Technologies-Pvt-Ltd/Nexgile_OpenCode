# 0007. Database and migrations for the control plane

- Status: Accepted
- Date: 2026-12-03
- Decision: D7
- Decided by: Aryan (owner), delegated to dev209 on 2026-12-02
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164

## Context

The control plane and the specs service need a database for organisations, members, workspaces, tasks, specs, comments, suggestions, versions, work items, audit and usage (plan §7.2, §7.3). There is none in the repository: `bun.lock` on `cc05c931` has no database client, ORM or migration tool (searched for `pg`, `postgres`, `kysely`, `drizzle-orm`, `prisma`, `knex`, `typeorm`, `better-sqlite3`: none; `@prisma/instrumentation` is only a Sentry dependency). `packages/db` is a scaffold whose README says "Only `apps/platform-api` uses it. Runners and clients never connect to the database directly."

Bun 1.3.10, the version CI pins (`.github/workflows/validate.yml`), ships a built-in PostgreSQL client (`Bun.SQL`). PLT-02 proposes PostgreSQL 16, forward-only SQL migration files `packages/db/migrations/NNNN_name.sql` run by a Bun script (`bun packages/db/src/migrate.ts up|status|verify`, an advisory lock and SHA-256 checksums), and Bun's `SQL` client behind a typed `Db` interface, with row-level security on the organisation id and three roles (`nexgile_app` without `BYPASSRLS`, `nexgile_migrator` and `nexgile_system` with it). The job queue also lives in PostgreSQL (`for update skip locked`), so there is no Redis.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| PostgreSQL 16 with a typed query layer and plain SQL migrations | Hand-written SQL and types; a small migration runner (PLT-02) | Row-level security, `jsonb`, full-text search, `LISTEN`/`NOTIFY` and a job queue in one managed service; migrations a reviewer can read | Types and SQL can drift without tests; schema changes need care with locks (`lock_timeout`) |
| An ORM with generated migrations (Prisma or Drizzle) | A code generator or schema DSL; generated SQL to review | Types generated from the schema; less boilerplate | Row-level security and roles are awkward in ORMs; generated migrations hide locking; a large dependency |
| SQLite | A file per database; replication through a separate tool | Simplest local setup | No row-level security or roles; one writer; not fit for several API instances (OPS-02 runs at least two) |

## Recommendation

PostgreSQL 16, typed query builder, SQL migrations, built the way PLT-02 describes it:

- **Engine:** PostgreSQL 16, managed in staging and production with high availability and point-in-time recovery (OPS-02, OPS-06); `postgres:16` in the local stack (OPS-01).
- **Typed queries:** Bun's built-in `SQL` client behind PLT-02's typed `Db` interface. A query-builder library is not added now; if one is approved later (Kysely is the candidate: typed, SQL-shaped, no code generator), it goes behind the same `Db` interface.
- **Migrations:** forward-only `packages/db/migrations/NNNN_name.sql` files, one per change, never edited after they reach `main`; the next free number wins and a later push renumbers (PLT-02's rule).
- **One more package:** `postgres` 3.4.7 (Unlicense) only for `LISTEN`, which PLT-02 reports Bun's client does not offer on 1.3.10; it is removed once Bun's client does.

## Decision

Accepted as recommended, approved by Aryan: PostgreSQL 16, Bun's `SQL` behind PLT-02's `Db`, forward-only SQL migrations, `postgres` 3.4.7 for `LISTEN` only. Added with D2: row-level security must not depend on `BYPASSRLS`, which managed PostgreSQL restricts differently on each cloud. PLT-02 adds permissive policies `TO nexgile_migrator, nexgile_system`, and every role is created `NOBYPASSRLS`.

## Consequences

- Every new table follows PLT-02's conventions (UUIDv7 ids, `org_id` with forced row-level security, `created_at` and `updated_at`), checked by its test harness (`bun run test:platform`).
- No role needs `BYPASSRLS` (PLT-02's `0049_platform_roles_policy.sql`, which `migrate.ts verify` enforces on every table with row-level security), so OPS-02's `infra/db/bootstrap-roles.sql` needs only `CREATEROLE` and `CREATEDB` from each cloud's admin user.
- Backups, point-in-time recovery and restore drills are OPS-06.

## Issues this unblocks

PLT-02, SPC-01, SPC-02.

## Until accepted

PostgreSQL 16, typed query builder, SQL migrations. Use Bun's built-in `SQL` client behind PLT-02's typed `Db` interface, add no query-builder library yet, and record any new database package here.

## How to revisit

Look at this again if hand-written queries cause repeated type or SQL bugs (then approve a query builder behind `Db`), if a cloud's managed PostgreSQL refuses `CREATEROLE` or `CREATEDB` to its admin user, or when PostgreSQL 16 nears its end of support (November 2028). A change gets a new ADR that supersedes this one.
