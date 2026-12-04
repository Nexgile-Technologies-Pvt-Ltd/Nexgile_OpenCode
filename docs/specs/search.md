# Search in Specs

SPC-14 (#458). One search over a project's or an organisation's spec documents, product, steering and system design
documents, comments and work items, showing only what the person may read. Until decision D7 is taken it runs on
PostgreSQL 16 full-text search in the platform's own database, with no separate search service.

The index (this page) landed with M1. The query, the API and the search box follow in M2 and M3.

## What is searched

| Searched | How it is cut | Opens at |
|---|---|---|
| Spec documents (requirements, bugfix, design, tasks) and product, steering and system design documents | Top-level blocks (SPC-15's `splitSpecBlocks`) grouped under their nearest heading, at most 2,000 characters a chunk; a longer block is cut at line ends | The section: its heading path (such as "Requirement 2 > Acceptance Criteria") and the block it starts at (its number among the document's top-level blocks, from 0, as the editor counts them); a task list also keeps its first task's id |
| Comments | One chunk per comment: its body, with mentions written as `@Name`, then the quote of its thread | The thread (resolved threads stay searchable, marked resolved) |
| Work items | One chunk per item: key, title, purpose, acceptance lines, out of scope and label names | The item |

The document's title (an H1 that opens it) is not part of a heading path: it is the result's title. Front matter and
fenced code are indexed as text. HTML comments (`<!-- … -->`) are not.

Not searched:

- old versions of a document (SPC-06), and text that exists only in a pending suggestion (SPC-02's Markdown leaves
  pending suggestions out, as SPC-04 says; accepted, the text is indexed with the next revision);
- the knowledge base, code and chat history (SAG-02, SAG-07);
- comments on a work item (SPC-10's item comments) and pull request links;
- anything deleted, including a spec or document in its 30 days before the purge.

Search is by words, not by meaning. There is no semantic or vector search.

## Words and languages

Each chunk's `tsvector` has three parts (proposed for D7):

- the heading path with the `simple` configuration, weighted A, so a heading match ranks above a body match;
- the text with the `english` configuration, weighted B, which stems English words: "locked" finds "locks the
  account" and "lockouts" finds "lockout";
- the text with the `simple` configuration, weighted C, which keeps every word as written, in any language and
  script.

English stop words ("the", "and", "of") are dropped by the `english` part, as PostgreSQL does.

## How the index stays current

Rows live in `spec_search_chunks` (migration `0075_specs_search.sql`, [../cloud/database.md](../cloud/database.md)).

- **Documents**: after each new revision commits (SPC-02's materialization, 2 s after the last edit), the `search.index`
  handler rewrites the document's chunks. Each chunk carries a sha256 of its heading path, anchor and text. Only
  chunks whose hash changed are written, so editing one paragraph rewrites that chunk (and at most the next one in its
  section).
- **Comments and work items**: SPC-01's activity subscriber `search.index` runs a PLT-02 job
  (`specs.activity.search.index`) for each comment or thread change (created, replied, edited, deleted, resolved,
  reopened, orphaned) and each work item change (created, updated, canceled, restored, deleted). A failing job is
  retried with backoff, and the change it follows is never held up or undone.
- **Deletions do not wait**: the transaction that deletes a spec, a document or a comment (soft deletes too), or a
  work item, removes its chunks (the trigger function `spec_search_forget`). A purge removes them through the foreign
  keys. A deleted thing never shows in search, even for a moment.
- **Restores**: a restored spec is indexed again by its `specs.spec.restored` activity, and in any case by its next
  revision.
- **Catch-up**: `specs.search.verify` runs every 10 minutes. It indexes again whatever changed in the last hour, one
  organisation at a time, and writes only chunks that differ from their source. A handler or job that failed is
  repaired within 10 minutes once the cause is gone.

Timings measured on the platform's test database (Intel Xeon @ 2.10 GHz, 4 cores):

- Index lag over 50 revisions, from the materialization commit to the chunk write: p50 3.9 ms, p95 8.2 ms. The target
  is 5 s at the 95th percentile.
- One paragraph changed in a 202 KB document of 181 chunks: one chunk inserted and one deleted, counted by the
  indexing transaction's `pg_stat_xact_user_tables`. The limit is two.

## Rebuilding the index

The index can always be rebuilt from its sources. The table starts empty on deploy; the rebuild runs once then.

```bash
bun run --cwd apps/platform-api specs:search:reindex                    # every organisation
bun run --cwd apps/platform-api specs:search:reindex --project <id>     # one project
# local stack, from apps/platform-api (the env file names paths under NEXGILE_REPO_ROOT):
NEXGILE_REPO_ROOT=$PWD/../.. bun --env-file=../../infra/.env.local run specs:search:reindex
```

The script uses `DATABASE_URL` from the environment. It indexes every document, comment thread and work item in
batches of 500, in id order, and writes only what differs from the source, so a second run writes nothing. After each
batch it saves its position in a state file (by default one per scope in the system's temporary folder; `--state
<file>` picks another). A run that was stopped resumes from that file, and `--restart` starts over. It prints counts
(objects, the chunks held, and what it wrote), never text. Each organisation it finishes gets an audit row
`specs.search.reindexed` with those counts. The runbook is
[../runbooks/specs-search-index.md](../runbooks/specs-search-index.md).

## Operations

- Metrics: `specs_search_index_lag_seconds` (histogram, from a source change to its chunks being written),
  `specs_search_chunks` (gauge, every organisation, sampled hourly, no label). Dead jobs are counted in
  `jobs_dead_total{kind="specs.activity.search.index"}` and `{kind="specs.search.verify"}`.
- Logs: `specs.search.indexed` (object type and id, chunks written), `specs.search.index_failed` (a document
  revision that could not be indexed), `specs.search.verified` (objects read and repaired). No log line holds
  document text or a search word.
- Alert: `SpecsSearchIndexBehind` (ticket) when the lag's 95th percentile is over 30 s for 15 minutes or an indexing
  job is dead; runbook [../runbooks/specs-search-index.md](../runbooks/specs-search-index.md).
- Kill switch: `specs.enabled` (OPS-16) will cover the search route and box. Indexing keeps running while it is off,
  so the index is current when it is turned back on.

## Privacy

Chunks are copies of customer content, and may hold personal data their sources hold (names in text, comments). They
are kept exactly as long as their source: removed in the transaction that deletes it, purged with the project, and,
when OPS-07 deletes an account, kept or removed as that person's comments and the documents are. They are not part of
the personal export, since their sources are. The row is in
[../privacy/data-inventory.md](../privacy/data-inventory.md). Search words are never stored, logged or sent to
metrics.
