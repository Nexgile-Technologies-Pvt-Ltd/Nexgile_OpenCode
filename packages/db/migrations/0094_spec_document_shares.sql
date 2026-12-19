-- EDT-7: one document shared with one member of the organisation whose project role does not cover it
-- (apps/platform-api/src/specs/shares.ts). A share gives `viewer` or `commenter` on that document only: the rights
-- check (apps/platform-api/src/specs/authz.ts) adds the document actions of the share to what the person's project role
-- gives, for the document and the comments, suggestions, versions and attachments of it, never for the project or
-- another document. Project owners and admins share and unshare.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation and platform_roles policies,
-- indexes starting with org_id. Rows go with their document and their project (the foreign keys' cascades), and with
-- the person's account; the person who shared is set to null when their account goes (OPS-07).

create table spec_document_shares (
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('commenter', 'viewer')),
  shared_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, document_id, user_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- "Shared with me": a person's shares, newest first.
create index spec_document_shares_user_idx on spec_document_shares (org_id, user_id, created_at desc);
-- A project's shares (the rights check of open connections when a project changes).
create index spec_document_shares_project_idx on spec_document_shares (org_id, project_id);
alter table spec_document_shares enable row level security;
alter table spec_document_shares force row level security;
create policy org_isolation on spec_document_shares
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_document_shares as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
-- OPS-06's backup role reads every row (0081).
create policy backup_read on spec_document_shares as permissive for select to nexgile_backup using (true);
