-- SRC-5.2 (#905): waiting when a source asks for it, and asking before a mass withdrawal
-- (apps/platform-api/src/knowledge/sync.ts).
--
-- knowledge_sources: `wait_until`, the time before which no request goes to the source because it said so (429 or 503),
-- and `wait_count`, how often in a row it did; `failed_runs`, runs in a row that failed (the third one tells the
-- organisation's Owners and Admins); `sync_began_at`, since when the source is synced (it was made, or went on after a
-- pause), which its lateness counts from; `withdrawal_id` and `withdrawal_asked_at`, the question whether the files that
-- are gone at the source may be marked as withdrawn, with a new id each time its files change.
-- knowledge_sync_runs: `progressed_at`, when the run last listed a page or copied a file.
-- knowledge_files: `source_missing`, for a file that is `current` although a run found it gone: `asked` while the
-- question is open, `kept` when a person answered to keep it; null again once the source names it.
--
-- Expand only: columns that are nullable or have a constant default. No row is rewritten.
alter table knowledge_sources add column wait_until timestamptz;
alter table knowledge_sources add column wait_count integer not null default 0 check (wait_count >= 0);
alter table knowledge_sources add column failed_runs integer not null default 0 check (failed_runs >= 0);
alter table knowledge_sources add column sync_began_at timestamptz;
alter table knowledge_sources add column withdrawal_id uuid;
alter table knowledge_sources add column withdrawal_asked_at timestamptz;

alter table knowledge_sync_runs add column progressed_at timestamptz;

alter table knowledge_files add column source_missing text check (source_missing in ('asked', 'kept'));
