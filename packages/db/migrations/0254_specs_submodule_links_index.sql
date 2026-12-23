-- migrate: no-transaction
-- RPO-11 (#985): the index of the columns of the file before, built concurrently on `spec_document_links` so that writes go on during the
-- build. It is dropped concurrently first, because a failed build leaves an invalid index and the file runs again from
-- the top. It serves the lookups by a path of the submodule's own repository and the foreign key's `set null`.
drop index concurrently if exists spec_document_links_submodule_idx;
create index concurrently spec_document_links_submodule_idx
  on spec_document_links (org_id, submodule_repository_id, submodule_path) where submodule_repository_id is not null;
