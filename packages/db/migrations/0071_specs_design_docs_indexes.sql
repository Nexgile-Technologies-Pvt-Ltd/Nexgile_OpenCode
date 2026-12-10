-- migrate: no-transaction
-- SPC-09: a system design document's export path is unique per connected repository (409 `export_path_taken`). Like
-- the name indexes it covers soft-deleted documents too, so a restore never clashes. The index also serves the
-- foreign key of 0070 when a repository connection is removed (its documents' `repository_id` becomes null; null
-- rows are not in the index, so that never clashes; the create and patch routes check those under the project lock).
-- Built concurrently on the existing table; dropped first, because a failed build leaves an invalid index and the
-- file runs again from the top. 0070 adds the column, so no two rows share a path and the build cannot fail.
drop index concurrently if exists spec_documents_design_export_path;
create unique index concurrently spec_documents_design_export_path on spec_documents (org_id, repository_id, export_path)
  where repository_id is not null and export_path is not null;
