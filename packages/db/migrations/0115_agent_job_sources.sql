-- GRN-6.1: the sources a person picks for a Draft or Refine agent job ("Use these sources").
--
-- agent_jobs.sources: at most 20 items the agent works from besides the spec's documents: a document, the section
-- under one of its headings, a passage of it (text the person selected, at most 64 KB of UTF-8 in all), a work item,
-- a feedback item, a theme or a knowledge file. Each entry holds what it was called when the job was asked for (a
-- title, a key, a name), as apps/platform-api/src/specs/agent-jobs/sources.ts writes it, and a passage's text until
-- the job is final. The platform checked that the person may read each one before the job was queued, and reads them
-- again as the person when the job starts. Null for a job without any. Never logged or audited.
--
-- A final job keeps the names but no passage's text, nor the start of it a passage's entry shows (`passage.quote` is
-- emptied), as it keeps no instruction or selection (0044's check).
-- 1,000,000 characters of JSON hold 20 entries with their names and 64 KB of passages even when each character of a
-- passage is written as \u0001.
--
-- Additive: one nullable column and its checks.
alter table agent_jobs
  add column sources jsonb check (sources is null or (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) between 1 and 20 and length(sources::text) <= 1000000)),
  add constraint agent_jobs_final_keeps_no_passage check (
    status not in ('succeeded', 'failed', 'canceled', 'refused') or sources is null
    or not (jsonb_path_exists(sources, '$[*].passageText') or jsonb_path_exists(sources, '$[*].passage.quote ? (@ != "")'))
  );
