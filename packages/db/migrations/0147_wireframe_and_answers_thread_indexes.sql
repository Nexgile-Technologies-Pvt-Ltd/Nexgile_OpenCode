-- migrate: no-transaction
-- The two partial indexes of 0142 (UX-1) and 0144 (SYNC-4), built concurrently on their existing tables so that writes
-- go on during the build (#803). Each is dropped concurrently first, because a failed build leaves an invalid index
-- and the file runs again from the top, and a database that ran the earlier copies of 0142 and 0144 already has them.
--
-- UX-1: two versions of one wireframe (a wireframe's first attachment and its number) never take the same number.
drop index concurrently if exists spec_attachments_wireframe_version;
create unique index concurrently spec_attachments_wireframe_version
  on spec_attachments (org_id, wireframe_id, wireframe_version) where wireframe_id is not null;
-- SYNC-4: a thread's suggestions, for the foreign key's `set null (answers_thread_id)` when a thread goes.
drop index concurrently if exists spec_suggestions_answers_thread;
create index concurrently spec_suggestions_answers_thread
  on spec_suggestions (org_id, answers_thread_id) where answers_thread_id is not null;
