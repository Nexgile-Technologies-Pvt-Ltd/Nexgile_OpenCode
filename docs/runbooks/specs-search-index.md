---
owner: SPC-14
last_reviewed: 2026-12-04
alerts: [SpecsSearchIndexBehind]
---
# Search index behind

Status: Proposed with SPC-14 (#458). Alert: `SpecsSearchIndexBehind` (ticket), in `infra/observability/alerts/specs.yaml`.

## What it means

Specs search reads `spec_search_chunks`, copies of the text of documents, comments and work items
([docs/specs/search.md](../specs/search.md)). The copies are written after each change:

- a document after each new revision, by the `search.index` handler of SPC-02's materialization, in the process that
  holds the co-editing room;
- a comment thread or a work item by the PLT-02 job `specs.activity.search.index` (retried with backoff, then `dead`);
- whatever changed in the last hour, again, by `specs.search.verify` every 10 minutes, which writes only chunks that
  differ from their source.

The alert fires when the 95th percentile of `specs_search_index_lag_seconds` (from the change to the write) is over
30 s for 15 minutes, or when one of the two job kinds has a dead job. People then miss recent edits, comments or items
in search; they never see deleted ones, since the deleting transaction removes the chunks. Nothing is lost: the
sources are untouched, and the index can always be rebuilt from them.

## Dashboard

Until OPS-04 M2's specs dashboard exists, use Explore in Grafana (locally `http://127.0.0.1:3300`):

- Lag: `histogram_quantile(0.95, sum by (le) (rate(specs_search_index_lag_seconds_bucket[15m])))`.
- Dead and failed jobs: `sum by (kind) (increase(jobs_dead_total{kind=~"specs.activity.search.index|specs.search.verify"}[1h]))`
  and `jobs_failed_total` with the same kinds; the queue: `jobs_queue_depth`.
- Chunks held: `specs_search_chunks` (hourly).
- Logs: Loki `{service_name="nexgile-platform-api"} | event = "specs.search.index_failed"` (a document that could not
  be indexed: `document_id`, `revision`, `error_name`), `| event = "specs.activity.handler_failed"` with
  `subscriber = "search.index"` (a comment or item job), `| event = "specs.search.verified"` (`objects_fixed` above 0
  means the verify job repaired chunks) and `| event = "specs.search.indexed"`. None of them holds document text or a
  search word.

- The languages (LNG-2): `| event = "search.languages_read"` is a run of the job that reads passages indexed before each
  one's language was told (`objects`, `failed`, `finished`), once a minute until none is left;
  `| event = "search.languages_failed"` names a document or file that could not be read (`kind`, `object_id`) and is
  searched as English. How many are left: `select count(*) from spec_search_chunks where search_configs is null`, and the
  same for `knowledge_chunks`. The searches find such passages with English rules.

## First 5 minutes

1. Is it the lag or a dead job? A dead `specs.activity.search.index` job names its activity row; read its error:
   `select id, org_id, attempts, last_error from jobs where kind = 'specs.activity.search.index' and status = 'dead' order by finished_at desc limit 20`.
2. Is the worker running and taking jobs (`jobs_queue_depth`, `jobs_claimed_total`, the worker's logs)? A stopped
   worker delays comments and items, not documents.
3. Is PostgreSQL slow or near its connection limit (OPS-04's database panels)? Each index write is one short
   transaction per object.
4. Did a deploy happen in the last hour (platform-api, or a migration touching `spec_search_chunks`, `spec_documents`,
   `spec_comments` or `work_items`)?

## Mitigations

- A dead job after a bug or an outage: once fixed, nothing else is needed for changes of the last hour, since
  `specs.search.verify` indexes them again within 10 minutes. For older ones, rebuild the project's index:
  `bun run --cwd apps/platform-api specs:search:reindex --project <id>` (with `DATABASE_URL` of the environment). It
  writes only what differs, prints counts, can be stopped and run again (it resumes from its state file), and records
  `specs.search.reindexed` in the organisation's audit log.
- The worker was down: start it; queued jobs run in order and the lag falls back by itself.
- Many documents edited at once (an import): the lag recovers once the materializations are done; nothing to do.
- To rebuild every organisation (after a fix to how chunks are cut), run the script without `--project`, outside busy
  hours: it reads every document once, in batches of 500.

It is over when the 95th percentile of the lag is under 30 s for 30 minutes and no new job of the two kinds is dead.

## When to escalate

- A search chunk that outlives its deleted source, a chunk of one organisation in another's rows, or document text or
  a search word in a log line: that is a bug in SPC-14, not an outage. Keep the ids and call SPC-14's owner; switching
  `specs.enabled` off for the organisation hides search (and the rest of Specs) while it is looked at.
- Dead jobs that keep coming back after a reindex: raise with SPC-14's owner with the job's `last_error`.
