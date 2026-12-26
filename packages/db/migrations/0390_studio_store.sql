-- #1775: the app store of Studio (apps/platform-api/src/studio/store, docs/agents/app-store.md): projects of an organisation that others in it
-- begin with. The ready projects that come with Nexgile are files of the program and have no row here.
--
-- studio_store_entries: one thing in the store. `last_number` is the number of the version that was put in last, also when it is gone.
-- `project_id`: the project it comes from, null after that one is gone. A withdrawn entry is out of the store, and what was made from it stays.
--
-- studio_store_versions: what somebody put in: a copy of the files of one version of a project, without who had approved its entries. Others see
-- it when an owner or admin has approved it. At most one of an entry is open: it waits, or it was refused with a reason. `summary`: what a page
-- says about it (`StoreSummary` of @nexgile/agent-spec/app-store). `written_by`: who wrote something in it that no release had yet, so that
-- none of them approves the release of a project that begins with it; null for somebody nobody knows any more.
--
-- studio_project_origins: with what a project began, and up to which version of it the project has its changes.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- indexes starting with org_id. Expand only: three new tables.
create table studio_store_entries (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid,
  last_number integer not null default 0 check (last_number >= 0),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  withdrawn_by uuid references users(id) on delete set null,
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete set null (project_id)
);
create index studio_store_entries_project on studio_store_entries (org_id, project_id) where project_id is not null;
alter table studio_store_entries enable row level security;
alter table studio_store_entries force row level security;
create policy org_isolation on studio_store_entries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_store_entries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_store_entries as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_store_entries as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_store_versions (
  org_id uuid not null,
  entry_id uuid not null,
  number integer not null check (number >= 1),
  state text not null check (state in ('waiting', 'approved', 'refused')),
  title text not null check (length(title) between 1 and 200),
  description text not null check (length(description) between 1 and 2000),
  area text not null check (length(area) between 1 and 40),
  -- what is new in it
  note text not null default '' check (length(note) <= 2000),
  project_version integer not null check (project_version >= 1),
  -- [{path, content}], in the order of the paths; `json` and not `jsonb`: a text stays as it is
  files json not null check (octet_length(files::text) <= 67108864),
  file_count integer not null check (file_count between 1 and 2000),
  size_bytes integer not null check (size_bytes between 0 and 20971520),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  summary jsonb not null check (jsonb_typeof(summary) = 'object'),
  put_in_by uuid references users(id) on delete set null,
  put_in_at timestamptz not null,
  written_by uuid[] not null default '{}',
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  reason text not null default '' check (length(reason) <= 1000),
  primary key (org_id, entry_id, number),
  foreign key (org_id, entry_id) references studio_store_entries (org_id, id) on delete cascade,
  check ((state = 'waiting') = (decided_at is null)),
  check (state <> 'refused' or reason <> '')
);
create unique index studio_store_versions_open on studio_store_versions (org_id, entry_id) where state <> 'approved';
alter table studio_store_versions enable row level security;
alter table studio_store_versions force row level security;
create policy org_isolation on studio_store_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_store_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_store_versions as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_store_versions as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_project_origins (
  org_id uuid not null,
  project_id uuid not null,
  -- a ready project of Nexgile, or an entry of the organisation with the number of its version
  ready_id text check (length(ready_id) between 1 and 64),
  entry_id uuid,
  number integer check (number >= 1),
  at timestamptz not null default now(),
  primary key (org_id, project_id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, entry_id) references studio_store_entries (org_id, id) on delete cascade,
  check ((ready_id is null) <> (entry_id is null)),
  check ((entry_id is null) = (number is null))
);
create index studio_project_origins_entry on studio_project_origins (org_id, entry_id) where entry_id is not null;
alter table studio_project_origins enable row level security;
alter table studio_project_origins force row level security;
create policy org_isolation on studio_project_origins
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_project_origins as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_project_origins as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_project_origins as restrictive for select to nexgile_app using ((select public.guest_open()));
