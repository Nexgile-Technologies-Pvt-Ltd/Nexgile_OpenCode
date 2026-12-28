-- migrate: no-transaction
-- KNW-2 (#1941): the files that were deleted together.
drop index concurrently if exists knowledge_files_deletion;
create index concurrently knowledge_files_deletion on knowledge_files (org_id, deletion_id) where deletion_id is not null;
