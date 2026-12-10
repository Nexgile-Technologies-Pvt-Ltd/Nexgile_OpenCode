-- SPC-09: system design documents, and the links of every document (apps/platform-api/src/specs/design-docs).
--
-- spec_documents gets three columns that only a project's system design documents (`kind = 'system_design'`, no spec)
-- use: design_scope (overview, service or module), export_path (the file SPC-13 writes in the repository, relative to
-- its root, set when the document is made: by default `<steering_root>/design-<name>.md`) and repository_id (the
-- connected repository the document belongs to: the project's first one when it is made, null when none is connected
-- or the connection is removed). Every other document leaves all three null. The export path is unique per repository
-- (0071's index, and the create route's check under the project's lock for documents without a repository).
--
-- spec_document_links: the links of a document's Markdown (code files, other documents, outside addresses) as the
-- document holds them now, rebuilt after each new revision (SPC-02's `onDocumentMaterialized`), with the status of
-- the last check against the repository's default branch (`ok`, `missing`, `outside_repo` or `unchecked`). `href` is
-- the link as written, customer content like the text it comes from; `target_path` is the repository path it points
-- at; `target_document_id` the document whose file that is. Rows go with their document.
--
-- spec_document_link_checks: per document, the last check of its links: the repository and commit it read, when it
-- succeeded, when it was last tried, the error of a failed try (a GitHub status, a suspended or removed installation)
-- and when it is tried again. Rows go with their document.
alter table spec_documents
  add column design_scope text check (design_scope in ('overview', 'service', 'module')),
  add column export_path text check (length(export_path) between 1 and 400),
  add column repository_id uuid,
  add constraint spec_documents_design_fields_check check (kind = 'system_design' or (design_scope is null and export_path is null and repository_id is null)),
  add constraint spec_documents_repository_fkey foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete set null (repository_id);

create table spec_document_links (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  -- the link's place among the document's links (first occurrence of each distinct link)
  position integer not null check (position between 0 and 9999),
  kind text not null check (kind in ('code', 'document', 'external')),
  href text not null check (length(href) between 1 and 2048),
  target_path text check (length(target_path) between 1 and 400),
  target_document_id uuid,
  line_from integer check (line_from >= 1),
  line_to integer check (line_to >= line_from),
  status text not null default 'unchecked' check (status in ('ok', 'missing', 'outside_repo', 'unchecked')),
  checked_commit_sha text check (checked_commit_sha ~ '^[0-9a-f]{40,64}$'),
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, document_id, position),
  check ((line_to is null) or (line_from is not null)),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, target_document_id) references spec_documents (org_id, id) on delete set null (target_document_id)
);
create index spec_document_links_target_document_idx on spec_document_links (org_id, target_document_id) where target_document_id is not null;
create index spec_document_links_target_path_idx on spec_document_links (org_id, project_id, target_path) where target_path is not null;
alter table spec_document_links enable row level security;
alter table spec_document_links force row level security;
create policy org_isolation on spec_document_links
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_document_links as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

create table spec_document_link_checks (
  org_id uuid not null,
  document_id uuid not null,
  repository_id uuid,
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40,64}$'),
  checked_at timestamptz,
  attempted_at timestamptz,
  next_check_at timestamptz,
  error text check (length(error) between 1 and 100),
  github_status integer check (github_status between 100 and 599),
  primary key (org_id, document_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete set null (repository_id)
);
create index spec_document_link_checks_repository_idx on spec_document_link_checks (org_id, repository_id) where repository_id is not null;
alter table spec_document_link_checks enable row level security;
alter table spec_document_link_checks force row level security;
create policy org_isolation on spec_document_link_checks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_document_link_checks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
