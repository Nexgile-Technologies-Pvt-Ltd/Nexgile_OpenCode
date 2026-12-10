---
owner: SPC-11
last_reviewed: 2026-12-03
alerts: [SpecsWorkItemsListSlow]
---
# Work item lists slow

Status: Proposed with SPC-11 (#402). Alert: `SpecsWorkItemsListSlow` (ticket), in
`infra/observability/alerts/specs.yaml`.

## What it means

The table, board and roadmap of a spec project read their items through one route, `specs.workItems.list`
(`GET /api/v1/orgs/:orgId/spec-projects/:projectId/work-items`; [docs/specs/work-item-views.md](../specs/work-item-views.md),
code in `apps/platform-api/src/specs/work-items/query.ts`). Its target is 200 ms at the 95th percentile on a project of
20,000 items. `SpecsWorkItemsListSlow` fires when PLT-01's `http_request_duration_seconds{route="specs.workItems.list"}`
has had a p95 over 500 ms for 15 minutes. People feel it as views that take seconds to open and scrolling that stalls
while the next page loads; nothing is lost or wrong, only slow.

Each query over 1 s is logged as `specs.work_items.slow_query` with the project id, the route, the filter keys (never
their values) and the time. A page is two reads: the ids in order (named `specs.work_items.query`), then the items.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- The list's p95: `histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{route="specs.workItems.list"}[5m])))`,
  and the same for `specs.workItems.groups` and `specs.workItems.myWork` (the board's counts and "My work" share the query).
- Requests: `sum by (status) (rate(http_requests_total{route="specs.workItems.list"}[5m]))`.
- The whole API: [api-latency.md](api-latency.md)'s panels. If every route is slow, this is not a work item problem.
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "specs.work_items.slow_query"` (`project_id`, `filters`,
  `duration_ms`, `route`).
- The database: PLT-02's pool and statement metrics, and `pg_stat_statements` for the statements named
  `specs.work_items.query` and `specs.work_items.groups` ([database.md](../cloud/database.md)).

## First 5 minutes

1. One project or many? Group the `specs.work_items.slow_query` lines by `project_id`. One project again and again is
   that project's size or filters; many projects at once are the database or the platform.
2. Which filters? Group the same lines by `filters`. The indexes of migration `0058_specs_work_items_view_indexes.sql`
   serve each project's items by status, assignee, priority, phase, due date, last change and board order, each with the
   number. A slow query usually filters or sorts on something else: `q` (title words), `label`, `blocked`, `dates`, or
   `sort=title` or `sort=assignee`, which read the whole project and sort it.
3. How big is the project? `select count(*) from work_items where project_id = '<id>'` (in a session allowed to read
   it). Up to 20,000 items is expected; more means a limit was raised.
4. The plan, without the values from the log (put in similar ones by hand): reproduce the query against a staging copy
   with `EXPLAIN (ANALYZE, BUFFERS)` on the statement `pageStatement` builds, or run
   `apps/platform-api/src/specs/work-items/__tests__/views-scale.integration.ts`, which prints the plan of the sorted list.
   A `Seq Scan on work_items` where an index scan is expected means an index is missing or invalid:
   `select indexrelid::regclass, indisvalid from pg_index where indrelid = 'work_items'::regclass`.
5. Did a deploy happen in the last hour (platform-api, `@nexgile/platform-client`'s `WorkItemQuery`, or a migration)?

## Mitigations

### An index missing or invalid

A concurrent index that failed to build stays invalid and is never used. Build it again by running the migrations
(`0058` drops and creates each index with `concurrently`), or by hand with the statement from the migration file. While
it builds, lists that need it stay slow; nothing else is affected.

### Statistics out of date

After a large import (`scripts/seed-work-items.ts` or many items made at once) the planner may still think the project
is small. `analyze work_items` (and `analyze work_item_label_links` for label filters) lets it choose the indexes again.

### One heavy project

A project near 20,000 items whose people filter by title words or labels reads many rows. Ask its people to add a
status or phase filter to their saved views, or to archive what is finished. The service refuses nothing here; it
only answers slowly.

## When to escalate

- p95 over 2 s for 30 minutes, or lists timing out (503 `unavailable`, logged `db_statement_timeout` with
  `query: specs.work_items.query`): raise to a page,
  call SPC-11's owner and the database owner (PLT-02).
- A plan that reads `work_items` without the project in the index condition (a query reaching other projects' rows), or
  a filter value or title in a log line or metric label: that is a bug in SPC-11, not an outage; call the owner and
  keep the project ids.
