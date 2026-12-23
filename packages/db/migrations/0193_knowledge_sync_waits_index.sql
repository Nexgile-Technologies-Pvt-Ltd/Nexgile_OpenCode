-- migrate: no-transaction
-- SRC-5.2 (#905): the originals of a source that were not copied, in the order their list shows them (by reason, then by
-- a digest of the original's id). Built concurrently, and dropped concurrently first, because a failed build leaves an
-- invalid index and the file runs again from the top.
drop index concurrently if exists knowledge_sync_items_not_copied;
create index concurrently knowledge_sync_items_not_copied on knowledge_sync_items (org_id, source_id, error_code, md5(external_id)) where state in ('failed', 'left_out');
