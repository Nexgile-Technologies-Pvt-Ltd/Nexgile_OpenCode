-- DOC-5: editable document templates (apps/platform-api/src/specs/templates.ts). A spec project starts every new
-- document from its template of that type (`@nexgile/spec-model/templates` lists the types: each spec document, each
-- starter product and steering document, each system design scope and a work item's description). A type the project
-- has no row for uses the built-in text of the code; Reset to built-in deletes the row.
--
-- spec_templates: one row per project and type (project_id set), or per organisation and type (project_id null: the
-- organisation's template, which a project created afterwards copies into its own rows; a project made before keeps
-- what it has). markdown is customer content, at most 256 KB (`MAX_TEMPLATE_BYTES`); template_type is checked against
-- the list by the API, so a later type needs no migration here.
--
-- People: updated_by becomes null when the person is deleted. Tenant convention: org_id, row-level security enabled
-- and forced, the org_isolation, platform_roles and backup_read policies, indexes starting with org_id. Everything goes with its
-- organisation and project.
create table spec_templates (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid,
  template_type text not null check (template_type ~ '^[a-z][a-z-]{0,63}$'),
  markdown text not null check (octet_length(markdown) <= 262144),
  markdown_sha256 text not null check (markdown_sha256 ~ '^[0-9a-f]{64}$'),
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- One template of a type per project, and one per organisation.
create unique index spec_templates_project_type_idx on spec_templates (org_id, project_id, template_type) where project_id is not null;
create unique index spec_templates_org_type_idx on spec_templates (org_id, template_type) where project_id is null;
alter table spec_templates enable row level security;
alter table spec_templates force row level security;
create policy org_isolation on spec_templates
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_templates as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_templates as permissive for select to nexgile_backup using (true);
