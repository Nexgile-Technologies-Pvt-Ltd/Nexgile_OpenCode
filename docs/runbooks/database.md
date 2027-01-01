---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [DatabaseStorageHigh, DatabaseStorageCritical, DatabaseConnectionsHigh, DatabaseFailover, DatabaseCpuHigh, DatabasePoolWaiting]
---
# The platform database: storage, connections, failover, CPU and the pool

Status: Draft (OPS-04 M2, #463). Alerts in `infra/observability/alerts/infrastructure.yaml`: `DatabaseStorageCritical`,
`DatabaseFailover` and PLT-02's `DatabasePoolWaiting` (page); `DatabaseStorageHigh`, `DatabaseConnectionsHigh` and
`DatabaseCpuHigh` (ticket; CPU is off until OPS-02's account exports the managed database's metrics). How the
database is used is [docs/cloud/database.md](../cloud/database.md); backups and restores are
[docs/cloud/backups.md](../cloud/backups.md).

## What it means

Every platform-api instance samples the server every 30 s (`db.server_stats`, `apps/platform-api/src/database.ts`), so
these numbers are the server's own, the same from every instance:

- **Storage**: the database's size (`db_server_database_size_bytes`) over the storage the server has
  (`db_server_storage_limit_bytes`, from `DATABASE_STORAGE_LIMIT_BYTES`; no limit set, no alert). Above 80% opens a
  ticket, above 90% pages: PostgreSQL stops accepting writes when the disk is full, and every request that writes
  fails with 503 and a `db_disk_full` line. Reading goes on, and so does everything else once there is room.
  Some providers stop all changes earlier, when the disk is nearly full (`default_transaction_read_only`, or an instance that is set to read only): then the
  line is `db_no_changes`, people read that nothing can be changed at the moment, and jobs wait. Make room, and take the setting back as the provider says.
- **Failover**: the server's start time changed (a restart or a failover to the standby) in the last 10 minutes, or an
  instance is connected to a server in recovery (a standby, which cannot write). Until it has left that server, each change fails with 503 and `db_no_changes`.
- **Pool waiting** (PLT-02): transactions in one instance have waited for a free connection of its pool for 5 minutes
  (`db_pool_waiting`). After `DATABASE_ACQUIRE_TIMEOUT_MS` (5 s) a wait fails: 503 `unavailable` and `db_pool_timeout`.
  "No database connection will be free in time" in that line means that the request was sent away at once, because too many waited already: that is how
  an instance gets over a crowd, such as after an outage, and it ends by itself within a minute or two.

A `db_pool_replaced` line says that the server went silent on connections that were still open, as after a failover
that never closed them: the instance gave them up 20 s later and took new ones by itself (`pool`: `app`, `system`,
`ping`, or `listen` for the connection that hears notifications). Many of them without a failover point at the
network between platform-api and the database.

With `why` `no_changes` the server refuses every change: a failover has made it the standby, and the instance takes new
connections every 5 s until they lead to the new primary. When these lines go on for minutes, the name of the database still
leads to the standby, or the provider has stopped all changes because the disk is nearly full.

A `db_plans_anew` line says that a statement of Specs (`query`) took 5 s or more with the plan that its connection had kept, as after a
first large import into tables that were nearly empty. For three minutes the instance has all of them planned anew, which costs the database
some computing, and by then autovacuum has counted the new rows. When the line comes again and again, look at `db_slow_query` for the same
name: either the statement needs another form ([docs/cloud/database.md](../cloud/database.md)), or autovacuum does not get to its tables.

A `db_plan_anew` line is nothing to act on. One statement (`query`) was late with its kept plan (`kept_ms`) and much faster with a plan for its
values (`anew_ms`), so this instance gives it such plans for an hour. A name that comes every hour is worth another form of the statement.

It does not by itself mean data was lost: whether a failover lost the last transactions depends on the managed
database's replication (OPS-02's settings); `verify-db` of [docs/cloud/backups.md](../cloud/backups.md) checks the tables.

### Database connections

More than 80% of the server's `max_connections` held for 10 minutes. One instance can hold up to
`2 × DATABASE_POOL_MAX + 2` connections (the app and system pools, readiness and LISTEN), so a scale-out, a raised
`DATABASE_POOL_MAX` or forgotten on-call sessions reach the limit; past it, new connections are refused.

### Database CPU

The managed database's CPU above 85% for 15 minutes. Usually a query without an index or a burst of one kind of job;
the slowest query names show which.

## Dashboard

The database dashboard. In Explore:

- `max(db_server_database_size_bytes) / max(db_server_storage_limit_bytes)`, and its growth over 7 days
  (`deriv(max(db_server_database_size_bytes)[1d:1h])`).
- `max(db_server_connections)` against `max(db_server_max_connections)`; `sum by (instance) (db_pool_in_use)`.
- `max by (instance, pool) (db_pool_waiting)`.
- Slow queries: `topk(10, histogram_quantile(0.95, sum by (le, name) (rate(db_query_duration_seconds_bucket[10m]))))`
  and the `db_slow_query` lines.
- `db_server_start_time_seconds` and `db_server_in_recovery`; `db_server_sample_failed` lines mean no sample at all.

## First 5 minutes

1. **Failover**: do writes work? `/readyz` of every instance answers 200 (its `database` check) and new requests are
   not answered 503 (`db_unavailable` lines stop within a minute). An instance still in recovery after 5 minutes kept
   a connection to the old primary's address: restart that instance.
2. **Storage**: what grew? As the database owner, `select relname, pg_size_pretty(pg_total_relation_size(relid)) from
   pg_catalog.pg_statio_user_tables order by pg_total_relation_size(relid) desc limit 15`. The usual ones: `jobs` (done
   and dead jobs are pruned after `FINISHED_JOB_RETENTION_DAYS`), the audit tables, the Specs collaboration updates.
3. **Pool waiting**: one instance or all? One instance: a stuck request holding connections (`pg_stat_activity` where
   `state = 'idle in transaction'`). All: slow queries (step 4 of the dashboard) or more load than the pool.
4. **Connections**: count them by application and client: `select application_name, client_addr, count(*) from
   pg_stat_activity group by 1, 2 order by 3 desc`. On-call sessions and a migration task count too.
5. A platform-api deploy or a migration in the last hour?

## Mitigations

- **Storage**: grow the server's storage (OPS-02's database settings; most managed databases grow it without a
  restart) and set `DATABASE_STORAGE_LIMIT_BYTES` to the new size. Then find the table that grew; do not delete rows
  by hand in the audit tables (PLT-10's chain breaks).
- **Pool waiting from slow queries**: find the query by name and add the index or smaller batch it needs; stop a
  runaway job kind with its kill switch ([kill-switches.md](kill-switches.md)). Raise `DATABASE_POOL_MAX` only within
  the connection budget above.
- **Connections near the limit**: end idle on-call sessions (`pg_terminate_backend` on their pids), lower
  `DATABASE_POOL_MAX`, or raise `max_connections` (a restart of the server).
- **The server's memory is short, or it was restarted by its host for lack of memory**: the connections of the app
  pool keep plans, up to 200 MB each ([the memory budget](../cloud/database.md#the-memory-of-a-connection)). Ending
  those that are idle gives the memory back at once, and the pool opens new ones: `select pg_terminate_backend(pid)
  from pg_stat_activity where usename = 'nexgile_app' and state = 'idle'`. A request that takes such a connection in
  that moment may be answered 503. Then lower `DATABASE_POOL_MAX`, or give the server more memory.
- **A failover that left instances broken**: restart them one at a time; the pools reconnect by themselves once the
  address answers.
- **Data damaged**: stop and follow [docs/cloud/backups.md](../cloud/backups.md) ("Restore tools").

## When to escalate

- Storage above 95%, writes failing, or a failover that does not recover in 10 minutes: SEV1, page the second person
  and open a case with the database provider.
- Pool waiting on every instance for 15 minutes: SEV2.
- A restore is needed: the owner of OPS-06 (backups) and the incident lead decide together.
