---
owner: SPC-14
last_reviewed: 2026-12-04
alerts: [SpecsSearchSlow]
---
# Specs search slow

Status: Proposed with SPC-14 (#458). Alert: `SpecsSearchSlow` (ticket), in `infra/observability/alerts/specs.yaml`.

## What it means

The search box and page of Specs, and the MCP tool `search_specs`, run one search
([docs/specs/search.md](../specs/search.md), code in `apps/platform-api/src/specs/search/query.ts`): the projects the
person can view are read first, then the `spec_search_languages` function (first migration `0076_specs_search_query.sql`,
its newest one is the highest number that names it) reads the organisation's chunks with the words through the GIN index
`spec_search_chunks_org_tsv`, ranks them and makes the page's snippets. What other organisations wrote is not read (#1629). Its target is 300 ms
at the 95th percentile with 200,000 chunks in one organisation. `SpecsSearchSlow` fires when PLT-01's
`http_request_duration_seconds{route="specs.search.query"}` has had a p95 over 1 s for 15 minutes. People wait for
results as they type; a search that passes 3 s is stopped and answers 503 `unavailable` (`details.reason`
`search_timeout`), and the box says "Search took too long. Try more specific words."

Each stopped search counts in `specs_search_timeouts_total{route}` (`rest` or `mcp`) and is logged as
`specs.search.timeout` with the organisation id and the filter keys of the query. No log line, metric or trace holds
the words searched (PLT-01 never logs query strings).

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- The search's p95: `histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{route="specs.search.query"}[5m])))`.
- Requests and answers: `sum by (status) (rate(http_requests_total{route="specs.search.query"}[5m]))`; 503s are stopped
  searches or the database, 429s people over 30 searches a minute.
- Stopped searches: `sum by (route) (increase(specs_search_timeouts_total[15m]))`; searches that found nothing:
  `specs_search_results_empty_total`.
- The whole API: [api-latency.md](api-latency.md)'s panels. If every route is slow, this is not a search problem.
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "specs.search.timeout"` (`org_id`, `filters`).
- The database: PLT-02's pool and statement metrics, and `pg_stat_statements` for the statement named
  `specs.search.query` ([database.md](../cloud/database.md)).

## First 5 minutes

1. One organisation or many? Group the `specs.search.timeout` lines by `org_id`. One organisation again and again is
   its size (how many chunks: the reindex script prints it, see below); many at once are the database or the platform.
2. Is the index there and valid? `select indexrelid::regclass, indisvalid from pg_index where indrelid = 'spec_search_chunks'::regclass`.
   `spec_search_chunks_org_tsv` (English texts) and `spec_search_chunks_org_search_words` (the other languages, LNG-2) must be
   valid.
3. Is the function the one of migration 0160? `select prosecdef, proconfig from pg_proc where proname = 'spec_search_languages'`
   must say `t` and `{search_path=pg_catalog, public}`. Without `security definer`, row-level security keeps `@@` from
   using the index and every chunk of the organisation is read.
4. The plan, with words like the ones people use (never take them from anyone's screen). An `explain` of the call
   shows only `Function Scan on spec_search_languages`; the plan of the statement inside comes from `auto_explain`. In psql, as
   the migrating role on a staging copy: `load 'auto_explain'; set auto_explain.log_min_duration = 0; set
   auto_explain.log_nested_statements = on; set auto_explain.log_analyze = on; set client_min_messages = log;
   select set_config('app.org_id', '<org id>', false);`, then
   `select count(*) from spec_search_languages(websearch_to_tsquery('english', 'lockout') || websearch_to_tsquery('simple', 'lockout'), '{english,german}', array[websearch_to_tsquery('english', 'lockout') || websearch_to_tsquery('simple', 'lockout'), websearch_to_tsquery('german', 'lockout') || websearch_to_tsquery('simple', 'lockout')], false, array(select id from spec_projects where org_id = '<org id>'), null, null, null, null, null, null, null, null, 21, 0)`,
   with the organisation's own languages (`select search_configs from organizations where id = '<org id>'`) after `english`.
   psql prints the plans as `LOG` lines. Expect a `Bitmap Index Scan on spec_search_chunks_org_tsv`, another on
   `spec_search_chunks_org_search_words`, each with the words and `ARRAY[org_id]` in its `Index Cond`, and no scan of
   `spec_search_chunks_org_id_project_id_idx`. `search.integration.ts` prints the same plan with 200,000 chunks.
5. Did a deploy happen in the last hour (platform-api, a migration touching `spec_search_chunks` or `spec_search_languages`)?
6. Is the job `search.languages` reading passages from before LNG-2 again (log event `search.languages_read` with `finished`
   false)? In the test with 200,000 of them no search waited for it, but it uses about one core of the database. Is it the
   languages? `kill specs.search_languages` answers with the plan of before LNG-2
   ([kill-switches.md](kill-switches.md#specssearch_languages)).

## Mitigations

### An index missing or invalid

Build it again by hand with the statement of migration `0075_specs_search.sql` (`create index concurrently` under a
new name, then drop the old one). While it builds, searches stay slow; nothing else is affected.

### Statistics out of date

After a large import or the first reindex the planner may not know how many chunks hold a word. `analyze
spec_search_chunks` lets it choose the index again.

### Very common words

A word in most chunks of a large organisation (a product name in every document) matches tens of thousands of chunks,
each ranked. People get results, slowly; more words or a filter (`in:`, `project:`, `spec:`) make it fast. Nothing to
change on the service. For scale: in the test with 200,000 chunks, a word in 44,000 of them took about 370 ms, one in
10,000 about 70 ms, while the database's other work ran beside it.

### Chunks whose index copy left the row

Migration 0076 keeps `tsv` in the row (`main`) and lets `text` leave it first (`external`); rows written before it keep
`tsv` in the TOAST table, which makes common words slower. `select attname, attstorage from pg_attribute where attrelid
= 'spec_search_chunks'::regclass and attname in ('tsv', 'text')` must say `m` and `e`. The reindex writes only chunks
whose text changed, so it leaves such rows as they are; as the migrating role, rewrite them one organisation at a time
(`update spec_search_chunks set text_hash = text_hash where org_id = '<org id>'`, which stores `tsv` again), then
`vacuum analyze spec_search_chunks`.

### Chunks of documents that should not be there

`specs_search_chunks` (hourly) far above the organisation's size, or growing without edits, means the indexer writes
chunks it should not. Rebuild the organisation's projects with `bun run --cwd apps/platform-api specs:search:reindex
--project <id>` (it prints the chunks held and writes only what differs), and see
[specs-search-index.md](specs-search-index.md).

It is over when the p95 is under 1 s for 30 minutes and `specs_search_timeouts_total` no longer grows.

## When to escalate

- p95 over 3 s for 30 minutes (most searches answering 503): raise to a page, call SPC-14's owner and the database
  owner (PLT-02). Switching `specs.enabled` off for one organisation hides Specs (search with it) while it is looked at.
- A plan that reads chunks without `org_id` in the condition, a result from a project the person cannot view, or a
  search word in a log line, metric label or trace: that is a bug in SPC-14, not an outage; keep the ids and call the
  owner.
