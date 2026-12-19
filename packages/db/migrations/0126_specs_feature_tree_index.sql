-- migrate: no-transaction
-- DOC-2.1: the children of a feature (0125's `spec_documents.parent_id`), for the foreign key when a deleted feature
-- is purged and for moving a deleted feature's children up. Built concurrently on the existing table; dropped first,
-- because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists spec_documents_parent_idx;
create index concurrently spec_documents_parent_idx on spec_documents (org_id, parent_id) where parent_id is not null;
