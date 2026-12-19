-- migrate: no-transaction
-- KB-3 (#734): the unique indexes of 0105, built concurrently on the existing tables, each dropped first (a failed
-- concurrent build leaves an invalid index behind, and the file runs again from the top). No row has the new values
-- before this release, so neither build can fail on old data.
-- - one knowledge project per organisation: two requests that make it at once insert with `on conflict do nothing`
--   and read the first one's (apps/platform-api/src/specs/org-knowledge-project.ts);
-- - one note per document (`knowledge_files.document_id`), which also serves the foreign key's `on delete set null`.
drop index concurrently if exists spec_projects_org_knowledge_key;
create unique index concurrently spec_projects_org_knowledge_key on spec_projects (org_id) where kind = 'org_knowledge';
drop index concurrently if exists knowledge_files_document_key;
create unique index concurrently knowledge_files_document_key on knowledge_files (org_id, document_id) where document_id is not null;
