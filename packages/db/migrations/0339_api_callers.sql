-- 0339_api_callers: IMP-4, who calls an API that a contract of a project describes (apps/platform-api/src/specs/api-callers,
-- docs/specs/api-callers.md).
--
-- spec_apis: an API of a project, known by the file name that its contracts have, in lower case: the contract of the next
-- spec describes the same API, so what was found for the last one's stays. What nobody has a contract for any more is
-- removed with the contracts (specs.purge).
--
-- spec_api_looks: one row for each time a person had the code of the project's repositories looked at. surface_key is a
-- digest of the routes and names that were looked for, so that a later change of the contract shows; missing names the
-- repositories that could not be read. An API keeps the newest look that is done and the one that is under way.
-- spec_api_look_repositories: what the runner answered for one repository at one commit: calls (route, file, line, routine,
-- the key of a setting; never source or an address) and readers (names of the contract's fields in a file, with their lines).
--
-- spec_api_logs: an import of a gateway's or a server's log, summed up by route and caller, and the days it covers. mapping
-- holds the headings of the columns that were read. A file with a column of personal data is refused before anything is stored.
-- spec_api_log_callers: a caller of a route in it: the name of a key or a client, or an address range, never one address.
--
-- spec_api_callers: a caller that a person added, or whose contact they wrote down; routes are those it calls.
-- spec_api_change_plans: the plan for what a contract breaks: version, day, who is told. change_ids are the breaking
-- changes that were there when it was written.
--
-- People: asked_by, imported_by, created_by and updated_by become null when the person is deleted. Tenant convention: org_id,
-- row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, area_limit for people
-- with a part of a project (0294), indexes starting with org_id. Expand only. Rollback: drop the tables.
create table spec_apis (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  name text not null check (name = lower(name) and char_length(name) between 1 and 100),
  created_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, project_id, name),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
alter table spec_apis enable row level security;
alter table spec_apis force row level security;
create policy org_isolation on spec_apis
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_apis as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_apis as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_apis as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table spec_api_looks (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  api_id uuid not null,
  status text not null check (status in ('queued', 'waiting', 'done', 'failed')),
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz not null,
  finished_at timestamptz,
  wake boolean not null default false,
  surface_key text check (surface_key ~ '^[0-9a-f]{64}$'),
  missing jsonb not null default '[]' check (jsonb_typeof(missing) = 'array'),
  unique (org_id, id),
  check ((status in ('done', 'failed')) = (finished_at is not null)),
  foreign key (org_id, api_id) references spec_apis (org_id, id) on delete cascade
);
create index spec_api_looks_api_idx on spec_api_looks (org_id, api_id, asked_at desc);
create unique index spec_api_looks_open_idx on spec_api_looks (org_id, api_id) where status in ('queued', 'waiting');
create index spec_api_looks_asked_by_idx on spec_api_looks (asked_by) where asked_by is not null;
alter table spec_api_looks enable row level security;
alter table spec_api_looks force row level security;
create policy org_isolation on spec_api_looks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_api_looks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_api_looks as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_api_looks as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.spec_apis a where a.org_id = spec_api_looks.org_id and a.id = spec_api_looks.api_id));

create table spec_api_look_repositories (
  org_id uuid not null references organizations(id) on delete cascade,
  look_id uuid not null,
  git_repository_id uuid not null,
  full_name text not null check (char_length(full_name) between 1 and 512),
  commit_sha text not null check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  read_at timestamptz not null,
  files integer not null check (files >= 0),
  is_cut boolean not null default false,
  calls jsonb not null check (jsonb_typeof(calls) = 'array' and jsonb_array_length(calls) <= 500),
  readers jsonb not null check (jsonb_typeof(readers) = 'array' and jsonb_array_length(readers) <= 400),
  more integer not null default 0 check (more >= 0),
  primary key (org_id, look_id, git_repository_id),
  foreign key (org_id, look_id) references spec_api_looks (org_id, id) on delete cascade,
  foreign key (org_id, git_repository_id) references repositories (org_id, id) on delete cascade
);
create index spec_api_look_repositories_repository_idx on spec_api_look_repositories (org_id, git_repository_id);
alter table spec_api_look_repositories enable row level security;
alter table spec_api_look_repositories force row level security;
create policy org_isolation on spec_api_look_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_api_look_repositories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_api_look_repositories as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_api_look_repositories as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.spec_api_looks l where l.org_id = spec_api_look_repositories.org_id and l.id = spec_api_look_repositories.look_id));

create table spec_api_logs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  api_id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  covers_from date not null,
  covers_to date not null,
  row_count integer not null check (row_count >= 0),
  unmatched integer not null check (unmatched >= 0),
  mapping jsonb not null check (jsonb_typeof(mapping) = 'object' and octet_length(mapping::text) <= 4096),
  imported_by uuid references users(id) on delete set null,
  imported_at timestamptz not null,
  unique (org_id, id),
  check (covers_from <= covers_to),
  foreign key (org_id, api_id) references spec_apis (org_id, id) on delete cascade
);
create index spec_api_logs_api_idx on spec_api_logs (org_id, api_id, imported_at desc);
create index spec_api_logs_imported_by_idx on spec_api_logs (imported_by) where imported_by is not null;
alter table spec_api_logs enable row level security;
alter table spec_api_logs force row level security;
create policy org_isolation on spec_api_logs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_api_logs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_api_logs as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_api_logs as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.spec_apis a where a.org_id = spec_api_logs.org_id and a.id = spec_api_logs.api_id));

create table spec_api_log_callers (
  org_id uuid not null references organizations(id) on delete cascade,
  log_id uuid not null,
  place integer not null check (place >= 0 and place < 5000),
  route_key text not null check (char_length(route_key) between 1 and 1100),
  caller text not null check (char_length(caller) between 1 and 200),
  calls bigint check (calls >= 0),
  last_seen date not null,
  primary key (org_id, log_id, place),
  foreign key (org_id, log_id) references spec_api_logs (org_id, id) on delete cascade
);
alter table spec_api_log_callers enable row level security;
alter table spec_api_log_callers force row level security;
create policy org_isolation on spec_api_log_callers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_api_log_callers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_api_log_callers as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_api_log_callers as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.spec_api_logs l where l.org_id = spec_api_log_callers.org_id and l.id = spec_api_log_callers.log_id));

create table spec_api_callers (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  api_id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  contact text not null check (char_length(contact) between 1 and 200),
  note text check (char_length(note) between 1 and 1000),
  routes jsonb not null default '[]' check (jsonb_typeof(routes) = 'array' and jsonb_array_length(routes) <= 200),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null,
  unique (org_id, id),
  foreign key (org_id, api_id) references spec_apis (org_id, id) on delete cascade
);
create unique index spec_api_callers_name_idx on spec_api_callers (org_id, api_id, lower(name));
create index spec_api_callers_created_by_idx on spec_api_callers (created_by) where created_by is not null;
create index spec_api_callers_updated_by_idx on spec_api_callers (updated_by) where updated_by is not null;
alter table spec_api_callers enable row level security;
alter table spec_api_callers force row level security;
create policy org_isolation on spec_api_callers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_api_callers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_api_callers as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_api_callers as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.spec_apis a where a.org_id = spec_api_callers.org_id and a.id = spec_api_callers.api_id));

create table spec_api_change_plans (
  org_id uuid not null references organizations(id) on delete cascade,
  document_id uuid not null,
  project_id uuid not null,
  version text not null check (char_length(version) between 1 and 60),
  due date not null,
  told jsonb not null check (jsonb_typeof(told) = 'array' and jsonb_array_length(told) between 1 and 50),
  note text check (char_length(note) between 1 and 2000),
  change_ids jsonb not null default '[]' check (jsonb_typeof(change_ids) = 'array' and jsonb_array_length(change_ids) <= 1000),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null,
  primary key (org_id, document_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_api_change_plans_project_idx on spec_api_change_plans (org_id, project_id);
create index spec_api_change_plans_updated_by_idx on spec_api_change_plans (updated_by) where updated_by is not null;
alter table spec_api_change_plans enable row level security;
alter table spec_api_change_plans force row level security;
create policy org_isolation on spec_api_change_plans
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_api_change_plans as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_api_change_plans as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_api_change_plans as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
