-- RPO-1 (#963): a document's code link can name the repository its path is in, `#[[file:owner/name//src/a.ts]]`
-- (apps/platform-api/src/specs/design-docs/link-repository.ts, docs/specs/design-documents.md).
--
-- 1. `spec_document_links.link_repository`: the repository a link names, as written; null for a link without one, which
--    points into the document's own repository as before. `link_repository_id`: the project's connection to it; null
--    while the project has no such connection, and set to null when it is removed (the link keeps its name and path, and
--    is `unchecked`). The rows from before this file keep null in both, so they mean what they meant and keep their
--    status.
-- 2. `spec_document_link_repository_checks`: the last check of a document's links into one repository they name, beside
--    `spec_document_link_checks`, which keeps the check against the document's own repository. One row per document and
--    named repository, so one that cannot be read is recorded next to the others' results. Tenant convention.
--
-- Expand only: nullable columns nothing before this release reads, checks and the key added `not valid` and validated.
-- The indexes on `spec_document_links` are built concurrently in 0152.
alter table spec_document_links add column link_repository text;
alter table spec_document_links add column link_repository_id uuid;
alter table spec_document_links add constraint spec_document_links_repository_check
  check ((link_repository is null or length(link_repository) between 3 and 512) and (link_repository_id is null or link_repository is not null)) not valid;
alter table spec_document_links validate constraint spec_document_links_repository_check;
alter table spec_document_links add constraint spec_document_links_repository_fkey
  foreign key (org_id, link_repository_id) references spec_project_repositories (org_id, id) on delete set null (link_repository_id) not valid;
alter table spec_document_links validate constraint spec_document_links_repository_fkey;

create table spec_document_link_repository_checks (
  org_id uuid not null,
  document_id uuid not null,
  repository_id uuid not null,
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40,64}$'),
  checked_at timestamptz,
  attempted_at timestamptz,
  next_check_at timestamptz,
  error text check (length(error) between 1 and 100),
  github_status integer check (github_status between 100 and 599),
  primary key (org_id, document_id, repository_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index spec_document_link_repository_checks_repository_idx on spec_document_link_repository_checks (org_id, repository_id);
alter table spec_document_link_repository_checks enable row level security;
alter table spec_document_link_repository_checks force row level security;
create policy org_isolation on spec_document_link_repository_checks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_document_link_repository_checks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_document_link_repository_checks as permissive for select to nexgile_backup using (true);
