-- migrate: no-transaction
-- RPO-10: the documents that describe a release (0282's `spec_documents.code_release_id`), for the foreign key and for the
-- checks after a push to the release's branch. Built concurrently on the existing table; dropped first, because a failed
-- build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists spec_documents_code_release_idx;
create index concurrently spec_documents_code_release_idx on spec_documents (org_id, code_release_id) where code_release_id is not null;
