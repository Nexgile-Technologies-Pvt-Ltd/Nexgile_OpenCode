-- SGN-1 (#1066, #1068): the approval policy templates of an organisation (apps/platform-api/src/specs/approval-templates.ts).
--
-- approval_policy_templates: a policy under a name ("With Legal"). A project names the one its new specs start with in
-- spec_projects.settings (`approvalTemplateId`, no column); a spec gets a copy, so a changed template changes no spec.
-- policy and steps are the two parts of a policy as specs.approval_policy and specs.approval_steps hold them (0154). A
-- person who leaves the organisation is taken out of both.
--
-- People: updated_by becomes null when the person is deleted. Tenant convention: org_id, row-level security enabled and
-- forced, the org_isolation, platform_roles and backup_read policies, an index starting with org_id. Rows go with their
-- organisation. Expand only: one new table.
create table approval_policy_templates (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  policy jsonb not null check (jsonb_typeof(policy) = 'object' and pg_column_size(policy) <= 16384),
  steps jsonb check (steps is null or (jsonb_typeof(steps) = 'object' and pg_column_size(steps) <= 131072)),
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index approval_policy_templates_name_idx on approval_policy_templates (org_id, lower(name));
create index approval_policy_templates_updated_by_idx on approval_policy_templates (updated_by) where updated_by is not null;
alter table approval_policy_templates enable row level security;
alter table approval_policy_templates force row level security;
create policy org_isolation on approval_policy_templates
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on approval_policy_templates as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on approval_policy_templates as permissive for select to nexgile_backup using (true);
