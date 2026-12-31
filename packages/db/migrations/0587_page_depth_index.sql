-- migrate: no-transaction
-- The documents whose numbers (0586) are behind their text or what was said about their cases: few at any time, so the index is small.
drop index concurrently if exists spec_documents_depth_behind_idx;
create index concurrently spec_documents_depth_behind_idx on spec_documents (org_id, project_id, id)
  where deleted_at is null and kind in ('requirements', 'feature') and depth_revision is distinct from revision;
