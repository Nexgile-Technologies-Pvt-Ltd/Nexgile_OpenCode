-- SPECS-2506 (#2506): what somebody asked of a source while it was being copied (apps/platform-api/src/knowledge/sync.ts,
-- "syncSoon"): the files of a label may be used again, copies are wanted, or another column holds a file's days or its owner. The run that is
-- open began before, so it keeps the wish, and the next one comes as soon as it ends.
--
--   wanted: `soon`, the next run does not wait for its hour; `all`, it lists everything besides. Null: nobody asked for anything.
--
-- Expand only: one column that is empty at first; the release before this one does not know it.
alter table knowledge_sync_runs add column wanted text check (wanted in ('soon', 'all'));
