-- migrate: no-transaction
-- The documents whose facts (0422) are behind their text: few at any time, so the index is small. And the feedback of the last days (SHL-2).
drop index concurrently if exists spec_documents_facts_behind_idx;
create index concurrently spec_documents_facts_behind_idx on spec_documents (org_id, project_id, id)
  where deleted_at is null and kind in ('requirements', 'bugfix', 'design', 'system_design', 'feature') and facts_revision is distinct from revision;
drop index concurrently if exists feedback_items_project_created_idx;
create index concurrently feedback_items_project_created_idx on feedback_items (org_id, project_id, created_at);
