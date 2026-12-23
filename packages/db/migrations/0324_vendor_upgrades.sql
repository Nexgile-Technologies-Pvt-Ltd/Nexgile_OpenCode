-- IMP-9 (#1032): what a project has on SAP or Salesforce, and what an upgrade of the vendor does to it
-- (apps/platform-api/src/specs/platform-upgrades, docs/specs/platform-upgrades.md). "Vendor" in the names is SAP or Salesforce.
--
-- vendor_inventories: one reading of the project's repositories. repositories: each with the commit that was read and what was not;
-- summary: how many there are of each way and of each version of the API. At most one row of a project is not `ready`: the
-- reading that waits, runs or failed. A `ready` one that is neither the newest nor an upgrade's is deleted.
--
-- vendor_objects: the components of an inventory, with names only, never a line of code. repository_id is the id in
-- `repositories`, without a key to it: the row stays as it was read. uses: the names it uses in small letters. print: another one
-- when any of its files is another one.
--
-- vendor_files: what the text of a file said, by its blob, so that a file is read once. version: how it was read.
--
-- vendor_risks: a way of building that this project holds for more or less risky than usual, and why.
--
-- vendor_upgrades: inventory_id is the one it was compared with last; a later upgrade of the platform leaves it as it is.
-- vendor_upgrade_notes: the files with the vendor's notes, and the version of each that was compared.
-- vendor_upgrade_findings: one row for each component that the notes name or somebody spoke about, by its key, so that it stays when
-- the inventory is made again. names: [{name, goes, file, passage}], never a sentence of the notes. said: what a person or the
-- agent said; said_about: a sign of what it was said about; outdated: that is another one now. verdict: what counts.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- indexes starting with org_id. area_limit (SGN-7): nobody with a role on a part of the project only reads them. Expand only.
create table vendor_inventories (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  state text not null check (state in ('waiting', 'running', 'ready', 'failed')),
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null,
  taken_at timestamptz,
  object_count integer not null default 0 check (object_count >= 0),
  is_cut boolean not null default false,
  repositories jsonb not null default '[]' check (jsonb_typeof(repositories) = 'array'),
  summary jsonb not null default '{}' check (jsonb_typeof(summary) = 'object'),
  check ((state = 'ready') = (taken_at is not null)),
  unique (org_id, project_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create unique index vendor_inventories_open_idx on vendor_inventories (org_id, project_id) where state <> 'ready';
create index vendor_inventories_newest_idx on vendor_inventories (org_id, project_id, taken_at desc) where state = 'ready';
create index vendor_inventories_asked_by_idx on vendor_inventories (asked_by) where asked_by is not null;
alter table vendor_inventories enable row level security;
alter table vendor_inventories force row level security;
create policy org_isolation on vendor_inventories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on vendor_inventories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on vendor_inventories as permissive for select to nexgile_backup using (true);
create policy area_limit on vendor_inventories as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table vendor_objects (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  inventory_id uuid not null,
  repository_id uuid not null,
  key text not null check (char_length(key) between 1 and 2000),
  platform text not null check (platform in ('salesforce', 'sap')),
  type text not null check (char_length(type) between 1 and 80),
  name text not null check (char_length(name) between 1 and 400),
  class text not null check (class in ('standard', 'configured', 'custom')),
  way text not null check (way in ('standard', 'package', 'settings', 'flow', 'old_automation', 'apex', 'trigger', 'page', 'extension', 'exit', 'program', 'enhancement', 'modification', 'copy')),
  made_of text check (char_length(made_of) <= 400),
  made_at jsonb check (jsonb_typeof(made_at) = 'object'),
  files text[] not null,
  file_count integer not null check (file_count >= 1),
  api_version numeric(4, 1),
  calls jsonb not null default '[]' check (jsonb_typeof(calls) = 'array'),
  uses text[] not null default '{}',
  print text not null check (char_length(print) between 1 and 80),
  unique (org_id, project_id, inventory_id, repository_id, key),
  foreign key (org_id, project_id, inventory_id) references vendor_inventories (org_id, project_id, id) on delete cascade
);
create index vendor_objects_list_idx on vendor_objects (org_id, inventory_id, platform, way, name, id);
alter table vendor_objects enable row level security;
alter table vendor_objects force row level security;
create policy org_isolation on vendor_objects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on vendor_objects as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on vendor_objects as permissive for select to nexgile_backup using (true);
create policy area_limit on vendor_objects as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table vendor_files (
  org_id uuid not null,
  project_id uuid not null,
  repository_id uuid not null,
  blob_sha text not null check (blob_sha ~ '^[0-9a-f]{40,64}$'),
  kind text not null check (char_length(kind) between 0 and 40),
  version smallint not null,
  facts jsonb not null check (jsonb_typeof(facts) = 'object'),
  primary key (org_id, project_id, repository_id, blob_sha, kind),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table vendor_files enable row level security;
alter table vendor_files force row level security;
create policy org_isolation on vendor_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on vendor_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on vendor_files as permissive for select to nexgile_backup using (true);
create policy area_limit on vendor_files as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table vendor_risks (
  org_id uuid not null,
  project_id uuid not null,
  platform text not null check (platform in ('salesforce', 'sap')),
  way text not null check (char_length(way) between 1 and 40),
  risk text not null check (risk in ('low', 'medium', 'high')),
  reason text not null check (char_length(reason) between 1 and 500),
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz not null,
  primary key (org_id, project_id, platform, way),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index vendor_risks_changed_by_idx on vendor_risks (changed_by) where changed_by is not null;
alter table vendor_risks enable row level security;
alter table vendor_risks force row level security;
create policy org_isolation on vendor_risks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on vendor_risks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on vendor_risks as permissive for select to nexgile_backup using (true);
create policy area_limit on vendor_risks as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table vendor_upgrades (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  platform text not null check (platform in ('salesforce', 'sap')),
  name text not null check (char_length(name) between 1 and 80),
  planned_on date,
  state text not null check (state in ('waiting', 'running', 'ready', 'failed')),
  inventory_id uuid,
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null,
  compared_at timestamptz,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check ((inventory_id is null) = (compared_at is null)),
  unique (org_id, project_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, project_id, inventory_id) references vendor_inventories (org_id, project_id, id)
);
create index vendor_upgrades_list_idx on vendor_upgrades (org_id, project_id, platform, created_at desc, id desc);
create index vendor_upgrades_inventory_idx on vendor_upgrades (org_id, project_id, inventory_id) where inventory_id is not null;
create index vendor_upgrades_asked_by_idx on vendor_upgrades (asked_by) where asked_by is not null;
create index vendor_upgrades_created_by_idx on vendor_upgrades (created_by) where created_by is not null;
alter table vendor_upgrades enable row level security;
alter table vendor_upgrades force row level security;
create policy org_isolation on vendor_upgrades
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on vendor_upgrades as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on vendor_upgrades as permissive for select to nexgile_backup using (true);
create policy area_limit on vendor_upgrades as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table vendor_upgrade_notes (
  org_id uuid not null,
  project_id uuid not null,
  upgrade_id uuid not null,
  file_id uuid not null,
  place smallint not null check (place >= 0),
  state text not null default 'waiting' check (state in ('waiting', 'read', 'not_read')),
  version integer,
  passages integer not null default 0 check (passages >= 0),
  primary key (org_id, project_id, upgrade_id, file_id),
  foreign key (org_id, project_id, upgrade_id) references vendor_upgrades (org_id, project_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create index vendor_upgrade_notes_file_idx on vendor_upgrade_notes (org_id, file_id);
alter table vendor_upgrade_notes enable row level security;
alter table vendor_upgrade_notes force row level security;
create policy org_isolation on vendor_upgrade_notes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on vendor_upgrade_notes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on vendor_upgrade_notes as permissive for select to nexgile_backup using (true);
create policy area_limit on vendor_upgrade_notes as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table vendor_upgrade_findings (
  org_id uuid not null,
  project_id uuid not null,
  upgrade_id uuid not null,
  repository_id uuid not null,
  object_key text not null check (char_length(object_key) between 1 and 2000),
  verdict text check (verdict in ('touched', 'maybe', 'nothing_to_do')),
  found text check (found in ('touched', 'maybe')),
  names jsonb not null default '[]' check (jsonb_typeof(names) = 'array'),
  said text check (said in ('touched', 'maybe', 'nothing_to_do')),
  reason text check (char_length(reason) between 1 and 500),
  said_by uuid references users (id) on delete set null,
  said_by_agent boolean not null default false,
  said_at timestamptz,
  said_about text,
  said_file uuid,
  said_passage integer check (said_passage >= 0),
  outdated boolean not null default false,
  -- false: somebody spoke of it, and the inventory of the upgrade does not have it now; it is in no list and no number
  is_there boolean not null default true,
  check ((said is null) = (reason is null) and (said is null) = (said_at is null) and (said is null) = (said_about is null)),
  check (said is not null or (said_file is null and said_passage is null)),
  -- only a person says that there is nothing to do
  check (not (said_by_agent and said = 'nothing_to_do')),
  primary key (org_id, project_id, upgrade_id, repository_id, object_key),
  foreign key (org_id, project_id, upgrade_id) references vendor_upgrades (org_id, project_id, id) on delete cascade,
  foreign key (org_id, said_file) references knowledge_files (org_id, id) on delete set null (said_file)
);
create index vendor_upgrade_findings_said_by_idx on vendor_upgrade_findings (said_by) where said_by is not null;
create index vendor_upgrade_findings_said_file_idx on vendor_upgrade_findings (org_id, said_file) where said_file is not null;
alter table vendor_upgrade_findings enable row level security;
alter table vendor_upgrade_findings force row level security;
create policy org_isolation on vendor_upgrade_findings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on vendor_upgrade_findings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on vendor_upgrade_findings as permissive for select to nexgile_backup using (true);
create policy area_limit on vendor_upgrade_findings as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
