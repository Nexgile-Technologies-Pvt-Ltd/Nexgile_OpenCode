-- SGN-3 (#1072, #1073): Word files made from documents, and an organisation's template for their look
-- (apps/platform-api/src/specs/doc-files/).
--
-- spec_document_files: one row for each file a person asks for: what it is made from (`request`: the format, what to
-- include, the time zone, and the document, the spec or the page's set), how far its job is, and the finished file (an
-- object of the class spec_document_file, which only that person reads). Rows and files go after seven days
-- (`specs.document_files.sweep`; the object by storage.sweep), with the document, spec or project, and with the person.
-- file_name holds the title of a document: it is content, never logged.
--
-- org_word_templates: the Word file whose styles, lists, page, header and footer the made files take over, one for each
-- organisation. object_id is the cleaned copy (nothing of the uploaded file's text, macros or outside links is kept);
-- `found` says what was in it. People: updated_by becomes null when the person is deleted.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, an index starting with org_id. Rows go with their organisation. Expand only: two new tables.
create table spec_document_files (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  document_id uuid,
  spec_id uuid,
  request jsonb not null check (jsonb_typeof(request) = 'object' and pg_column_size(request) <= 16384),
  status text not null default 'queued' check (status in ('queued', 'working', 'ready', 'failed')),
  failure text check (failure in ('gone', 'too_large', 'timeout', 'failed')),
  object_id uuid,
  file_name text check (length(file_name) between 1 and 255),
  size_bytes bigint check (size_bytes >= 0),
  documents integer check (documents >= 0),
  pictures_left_out integer check (pictures_left_out >= 0),
  requested_by uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  expires_at timestamptz not null,
  check ((status = 'failed') = (failure is not null)),
  check ((status = 'ready') = (object_id is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade
);
create index spec_document_files_person_idx on spec_document_files (org_id, requested_by, created_at desc);
create index spec_document_files_project_idx on spec_document_files (org_id, project_id);
create index spec_document_files_document_idx on spec_document_files (org_id, document_id) where document_id is not null;
create index spec_document_files_spec_idx on spec_document_files (org_id, spec_id) where spec_id is not null;
create index spec_document_files_requested_by_idx on spec_document_files (requested_by);
create index spec_document_files_expires_idx on spec_document_files (expires_at);
alter table spec_document_files enable row level security;
alter table spec_document_files force row level security;
create policy org_isolation on spec_document_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_document_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_document_files as permissive for select to nexgile_backup using (true);

create table org_word_templates (
  org_id uuid primary key references organizations(id) on delete cascade,
  object_id uuid not null,
  name text not null check (length(name) between 1 and 200),
  found jsonb not null check (jsonb_typeof(found) = 'object' and pg_column_size(found) <= 16384),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index org_word_templates_updated_by_idx on org_word_templates (updated_by) where updated_by is not null;
alter table org_word_templates enable row level security;
alter table org_word_templates force row level security;
create policy org_isolation on org_word_templates
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on org_word_templates as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on org_word_templates as permissive for select to nexgile_backup using (true);
