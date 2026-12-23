-- SCP-9: a new repository from one of the organisation's templates, made by a person on the Git host
-- (apps/platform-api/src/specs/repository-templates.ts, docs/specs/repository-templates.md).
--
-- repository_templates: the repositories an organisation starts new ones from. installation_id is the Git connection
-- its host is asked through (it goes with that connection); full_name is the template's path there; purpose says what it
-- is for; usable_by who may start from it: everyone who may connect repositories of a project, or the organisation's
-- owners and admins only. revision counts the changes, so that two admins do not overwrite each other.
--
-- org_git_settings.repository_name_rule: how the names of new repositories look (letters, digits, '.', '_', '-', '*' and
-- choices in braces: `packages/platform-client/src/repository-name-rule.ts`), or null for any name.
--
-- repository_creations: one row for each repository a person started from a template for a spec project. Nexgile never
-- creates the repository itself: `opened` is a person sent to the host's page, `connected` one whose repository is there
-- and connected to the project, `cancelled` one the person gave up. template_name keeps the template's path when the
-- template is deleted. connection_id, work_item_id and export_id are what connecting it made. created_by becomes null when
-- the person is deleted.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Everything goes with its organisation and project. Expand only.
create table repository_templates (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  installation_id uuid not null references git_installations(id) on delete cascade,
  full_name text not null check (length(full_name) between 3 and 512),
  purpose text not null check (length(purpose) between 1 and 500),
  usable_by text not null check (usable_by in ('project_admins', 'org_admins')),
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One template for each repository of a connection.
create unique index repository_templates_org_repository_idx on repository_templates (org_id, installation_id, lower(full_name));
create index repository_templates_installation_idx on repository_templates (installation_id);

alter table org_git_settings add column repository_name_rule text;
alter table org_git_settings add constraint org_git_settings_repository_name_rule_check check (length(repository_name_rule) between 1 and 200) not valid;
alter table org_git_settings validate constraint org_git_settings_repository_name_rule_check;

create table repository_creations (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  template_id uuid references repository_templates(id) on delete set null,
  template_name text not null check (length(template_name) between 3 and 512),
  installation_id uuid not null references git_installations(id) on delete cascade,
  full_name text not null check (length(full_name) between 3 and 512),
  -- GitLab: the id of the group it goes to, which the address of its page takes.
  host_group_id text check (length(host_group_id) between 1 and 64),
  description text not null default '' check (length(description) <= 350),
  state text not null default 'opened' check (state in ('opened', 'connected', 'cancelled')),
  connection_id uuid references spec_project_repositories(id) on delete set null,
  work_item_id uuid references work_items(id) on delete set null,
  export_id uuid references spec_exports(id) on delete set null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- The open ones of a project, one for each repository name; the others are history.
create unique index repository_creations_open_idx on repository_creations (org_id, project_id, installation_id, lower(full_name)) where state = 'opened';
create index repository_creations_template_idx on repository_creations (template_id) where template_id is not null;
create index repository_creations_installation_idx on repository_creations (installation_id);

alter table repository_templates enable row level security;
alter table repository_templates force row level security;
create policy org_isolation on repository_templates
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on repository_templates as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on repository_templates as permissive for select to nexgile_backup using (true);

alter table repository_creations enable row level security;
alter table repository_creations force row level security;
create policy org_isolation on repository_creations
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on repository_creations as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on repository_creations as permissive for select to nexgile_backup using (true);
