-- migrate: no-transaction
-- DRD-11: the files that were attached to an email, which its page names and its deletion lets go. Built concurrently so
-- that writes go on during the build, and dropped concurrently first, because a failed build leaves an invalid index and
-- the file runs again from the top.
drop index concurrently if exists knowledge_files_attached_to;
create index concurrently knowledge_files_attached_to on knowledge_files (org_id, attached_to) where attached_to is not null;
