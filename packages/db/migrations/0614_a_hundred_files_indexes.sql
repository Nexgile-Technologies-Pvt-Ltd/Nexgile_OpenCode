-- migrate: no-transaction
-- EAS-4 (#2278): how many files of a person wait to be read is asked with each file that is added (apps/platform-api/src/knowledge/queue.ts).
-- Built concurrently so that writes go on, and dropped concurrently first, because a failed build leaves an invalid index and the
-- file runs again from the top.
drop index concurrently if exists knowledge_files_being_read_idx;
create index concurrently knowledge_files_being_read_idx on knowledge_files (org_id) where status = 'processing';
