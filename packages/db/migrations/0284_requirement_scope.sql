-- SCP-11: how important a requirement is, what it is worth and what it takes, and what fits before a date
-- (apps/platform-api/src/specs/scope/, docs/specs/scope.md).
--
-- requirement_scope: one row per requirement of a requirements document, once somebody said something about it. It stands
-- beside the text, as requirement_sources (migration 0151) does: anchor and anchor_text name the requirement by its ID and
-- its title when they were last read, and follow it when the text is renumbered or moved, in the transaction that stores
-- the document's new Markdown; anchor_gone_at is set while the requirement is not there. importance `not_now` keeps it in
-- the document and out of the work items. The effort is a size (the project says how many days it stands for) or days.
-- said_by is who said so, in words (a department, a workshop); decided_by the person who wrote it down last. cut_from is
-- the importance (or `unsorted`) before a person took the proposed cut, so that they can take it back; null once somebody
-- sorts the requirement by hand. There is no unique key on the place: an undo can bring two rows back to one requirement,
-- and storing a text must never fail for that. The newest one counts; writers hold the document's row.
--
-- requirement_needs: one requirement cannot be built without another of the same project. No loops (checked by the API
-- while it holds the project's lock).
--
-- scope_plans: one row per spec or planned release somebody made a plan for: the person days there are, and the date.
-- A release has its own date, so until_date is a spec's only.
--
-- spec_projects.scope_settings: the days a size stands for and the share of "must" above which the board warns:
-- `{"days":{"S":1,"M":3,"L":8},"mustShare":60}`; a key left out has the default.
--
-- spec_release_records: the section `requirementScope`, what was decided about each requirement when a release was frozen.
-- The new check allows every row the old one did, so it is added `not valid` and validated afterwards, as 0163 does.
--
-- People become null when they are deleted. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles and backup_read policies, indexes starting with org_id. Rows go with their project,
-- document, spec and release. Expand only.

create table requirement_scope (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  document_id uuid not null,
  anchor text not null check (char_length(anchor) between 1 and 200),
  anchor_text text not null default '' check (char_length(anchor_text) <= 1000),
  anchor_gone_at timestamptz,
  importance text check (importance in ('must', 'should', 'could', 'not_now')),
  value smallint check (value between 1 and 5),
  effort_size text check (effort_size in ('S', 'M', 'L')),
  effort_days numeric(7, 2) check (effort_days > 0 and effort_days <= 10000),
  said_by text check (char_length(said_by) between 1 and 200),
  cut_from text check (cut_from in ('must', 'should', 'could', 'not_now', 'unsorted')),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  check (effort_size is null or effort_days is null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index requirement_scope_document_idx on requirement_scope (org_id, document_id);
create index requirement_scope_project_idx on requirement_scope (org_id, project_id);
create index requirement_scope_decided_by_idx on requirement_scope (decided_by) where decided_by is not null;
alter table requirement_scope enable row level security;
alter table requirement_scope force row level security;
create policy org_isolation on requirement_scope
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_scope as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_scope as permissive for select to nexgile_backup using (true);

create table requirement_needs (
  org_id uuid not null,
  requirement_id uuid not null,
  needs_id uuid not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, requirement_id, needs_id),
  check (requirement_id <> needs_id),
  foreign key (org_id, requirement_id) references requirement_scope (org_id, id) on delete cascade,
  foreign key (org_id, needs_id) references requirement_scope (org_id, id) on delete cascade
);
create index requirement_needs_needs_idx on requirement_needs (org_id, needs_id);
create index requirement_needs_created_by_idx on requirement_needs (created_by) where created_by is not null;
alter table requirement_needs enable row level security;
alter table requirement_needs force row level security;
create policy org_isolation on requirement_needs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_needs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_needs as permissive for select to nexgile_backup using (true);

create table scope_plans (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  spec_id uuid,
  release_id uuid,
  capacity_days numeric(8, 2) check (capacity_days >= 0 and capacity_days <= 100000),
  until_date date,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(spec_id, release_id) = 1),
  check (release_id is null or until_date is null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, release_id) references spec_releases (org_id, id) on delete cascade
);
create unique index scope_plans_spec_key on scope_plans (org_id, spec_id) where spec_id is not null;
create unique index scope_plans_release_key on scope_plans (org_id, release_id) where release_id is not null;
create index scope_plans_project_idx on scope_plans (org_id, project_id);
create index scope_plans_updated_by_idx on scope_plans (updated_by) where updated_by is not null;
alter table scope_plans enable row level security;
alter table scope_plans force row level security;
create policy org_isolation on scope_plans
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on scope_plans as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on scope_plans as permissive for select to nexgile_backup using (true);

alter table spec_projects add column scope_settings jsonb not null default '{}'::jsonb
  check (jsonb_typeof(scope_settings) = 'object' and pg_column_size(scope_settings) <= 1024);

alter table spec_release_records drop constraint spec_release_records_section_check;
alter table spec_release_records add constraint spec_release_records_section_check
  check (section in ('specs', 'workItems', 'testCases', 'featureLinks', 'sources', 'openPoints', 'requirementScope')) not valid;
alter table spec_release_records validate constraint spec_release_records_section_check;
