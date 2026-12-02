-- migrate: no-transaction
-- SPC-06: indexes of the version history, built concurrently on SPC-01's existing table and dropped first, because a
-- failed build leaves an invalid index and the file runs again from the top.
-- - the project timeline (`GET /spec-projects/:projectId/versions`), newest first;
-- - the hourly `specs.versions.prune` job, which reads the unnamed `auto` versions older than 30 days;
-- - the restore versions that point to a version (such a version is never pruned).
drop index concurrently if exists spec_document_versions_timeline_idx;
create index concurrently spec_document_versions_timeline_idx on spec_document_versions (org_id, project_id, created_at desc, id desc);
drop index concurrently if exists spec_document_versions_prunable_idx;
create index concurrently spec_document_versions_prunable_idx on spec_document_versions (created_at) where kind = 'auto' and name is null;
drop index concurrently if exists spec_document_versions_restored_from_idx;
create index concurrently spec_document_versions_restored_from_idx on spec_document_versions (restored_from_version_id) where restored_from_version_id is not null;
