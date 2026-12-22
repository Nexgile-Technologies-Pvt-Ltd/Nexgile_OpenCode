# @nexgile/db

**Product:** Cloud (product 2) and Specs (product 3)

Schema, migrations and data access of the control plane, on PostgreSQL 16 through Bun's `SQL`. Only
`apps/platform-api` uses it. Runners and clients never connect to the database. The full guide is
[docs/cloud/database.md](../../docs/cloud/database.md).

```
migrations/NNNN_name.sql      forward-only, one file per change; GLOBAL_TABLES.md lists tables without org_id
src/index.ts                  the exports below
src/connect.ts                createDb({ url, systemUrl, env, poolMax, statementTimeoutMs, acquireTimeoutMs, observer })
src/db.ts                     Db, Tx, OrgTx, SystemTask, NotifyChannel
src/migrate.ts                runner; CLI: bun src/migrate.ts [up|status|verify] [--dir <folder>] [--json|--text]
src/jobs.ts                   enqueue, schedule, claim, extendLock, complete, fail, deleteFinished, depth
src/rate-limit-store.ts       PostgresRateLimitStore (fixed windows) for platform-api's RateLimitStore
src/audit-writer.ts           insert-only AuditWriter
src/roles.ts                  assertAppRole: the staging and production role check
src/vector.ts                 whether the database has pgvector, and what is missing (search by meaning)
src/testing.ts                createTestDatabase(), twoOrgFixture(), startTcpProxy(); CLI: --drop-all
src/__tests__/*.test.ts       unit tests (no database)
test/*.integration.ts         database tests, run by `bun run test:platform`
```

```bash
docker run --name nexgile-pg -e POSTGRES_USER=nexgile -e POSTGRES_PASSWORD=nexgile-dev -e POSTGRES_DB=nexgile \
  -p 127.0.0.1:5442:5432 -d pgvector/pgvector:1.0.0-pg16-trixie
DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile bun run db:migrate   # from the repository root
DATABASE_URL=… bun packages/db/src/migrate.ts status
DATABASE_URL=… bun run --cwd packages/db migrate:check                                 # verify: RLS and grants lint
cd packages/db && bun test                                                               # unit tests
TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun run test:platform
TEST_DATABASE_URL=… bun packages/db/src/testing.ts --drop-all
```

Rules that keep tenants apart (checked by `verify` and the tests):

- Every tenant query runs in `db.withOrg(orgId, fn)`. Row-level security is forced on every table with `org_id`.
- Queries are tagged templates only: ``tx.sql`select … where id = ${id}` ``. Nothing takes SQL text.
- Cross-organisation access is `db.system(task, fn)` with a named task, listed in
  `apps/platform-api/src/SYSTEM_DB_USES.md`.
- A new table has `org_id uuid not null`, an index starting with `org_id`, RLS enabled and forced, and the
  `org_isolation` policy, or a row in `migrations/GLOBAL_TABLES.md`.

The one extra dependency is `postgres` 3.4.7 (Unlicense), for LISTEN only, until the Bun pin reaches 1.4.0.
