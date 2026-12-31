-- SCN-3 (#2358): what other scanners found, read regularly, and repaired in groups (apps/platform-api/src/security/sources, docs/cloud/other-scanners.md).
--
-- security_sources: a scanner that an organisation reads. kind: which one; name: how the list of findings calls it. address, account: where it is and which of
-- its organisations is meant, where there is a choice. settings: what else its kind needs, such as the name of the file of a pipeline. credential: the key,
-- encrypted with the key of the organisation and bound to this row. takes_new: what appears there later is read too. writes_back: states go both ways.
-- problem: why the last reading did not come to its end. next_read_at: when it is read again. reading_until,
-- writing_until: a copy of the platform reads it, or writes states there, and until then no other one does.
-- security_source_projects: what the scanner calls a project, and which repository that is. key: its name for a program there. branch, path: what of the
-- repository it looks at, when it says so. reading_id, reading_at, reading_next: a reading that is under way, and where it goes on.
-- tried_at: when it was asked last, also in vain. listed_at: when the scanner named it last. last_ref: which result of a pipeline was read last.
-- security_source_pages: what that reading brought so far. It is gone when the reading is over.
-- security_source_entries: one entry of the scanner, and which finding it became. state, said: how it stands there, as the scanner said it last, and what
-- somebody there gave as the reason. wants: how it is to stand there because of what was said here, until the scanner says that it does; tries: how often that
-- was tried; written_at: when the scanner showed it: a page that was read before is older; refused: why the scanner does not take it. fixed_in: the first version that the scanner names as repaired.
-- security_batches: "repair in groups": one start. kind: packages are raised, or one rule is repaired. group_key, area,
-- finding_kind, rule: which group it was. held_by: why no further one begins now.
-- security_batch_pieces: one pull request of it. packages: what is raised from where to where. why: a word for what kept it from being repaired.
-- security_settings.repairs_at_once: how many pull requests of such groups are open at one moment.
-- security_findings.reach: whether the program reaches the weak place, as far as that can be seen, and reach_by who looked (the name of a scanner, or
-- 'code_graph'). A hint: nothing is hidden because of it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys and
-- indexes starting with org_id. Expand only: new tables and new columns.
create table security_sources (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  kind text not null check (kind in ('github', 'gitlab', 'sonarqube', 'snyk', 'pipeline')),
  name text not null check (char_length(name) between 1 and 60),
  address text check (char_length(address) between 1 and 2048),
  account text check (char_length(account) between 1 and 200),
  settings jsonb not null default '{}' check (jsonb_typeof(settings) = 'object' and octet_length(settings::text) <= 4000),
  credential bytea,
  takes_new boolean not null default true,
  writes_back boolean not null default false,
  is_paused boolean not null default false,
  problem text check (problem ~ '^[a-z][a-z_]{0,59}$'),
  problem_at timestamptz,
  last_read_at timestamptz,
  next_read_at timestamptz not null,
  reading_until timestamptz,
  writing_until timestamptz,
  version integer not null default 1 check (version >= 1),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (org_id, id),
  check ((problem is null) = (problem_at is null))
);
create unique index security_sources_name on security_sources (org_id, lower(name));
create index security_sources_created_by on security_sources (created_by) where created_by is not null;
alter table security_sources enable row level security;
alter table security_sources force row level security;
create policy org_isolation on security_sources
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_sources as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_sources as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_sources as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_source_projects (
  org_id uuid not null,
  id uuid not null,
  source_id uuid not null,
  key text not null check (char_length(key) between 1 and 500),
  name text not null check (char_length(name) between 1 and 500),
  branch text check (char_length(branch) between 1 and 255),
  path text check (char_length(path) between 1 and 1024),
  url text check (char_length(url) between 1 and 2048),
  repository_id uuid,
  is_chosen boolean not null default false,
  is_on boolean not null default true,
  is_there boolean not null default true,
  problem text check (problem ~ '^[a-z][a-z_]{0,59}$'),
  last_read_at timestamptz,
  tried_at timestamptz,
  listed_at timestamptz,
  open integer not null default 0 check (open >= 0),
  reading_id uuid,
  reading_at timestamptz,
  reading_next text check (char_length(reading_next) between 1 and 4096),
  last_ref text check (char_length(last_ref) between 1 and 100),
  primary key (org_id, id),
  check ((reading_id is null) = (reading_at is null)),
  foreign key (org_id, source_id) references security_sources (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete set null (repository_id)
);
create unique index security_source_projects_key on security_source_projects (org_id, source_id, key);
create index security_source_projects_repository on security_source_projects (org_id, repository_id) where repository_id is not null;
alter table security_source_projects enable row level security;
alter table security_source_projects force row level security;
create policy org_isolation on security_source_projects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_source_projects as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_source_projects as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_source_projects as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_source_pages (
  org_id uuid not null,
  project_id uuid not null,
  n integer not null check (n >= 0),
  entries jsonb not null check (jsonb_typeof(entries) = 'array'),
  primary key (org_id, project_id, n),
  foreign key (org_id, project_id) references security_source_projects (org_id, id) on delete cascade
);
alter table security_source_pages enable row level security;
alter table security_source_pages force row level security;
create policy org_isolation on security_source_pages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_source_pages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_source_pages as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_source_pages as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_source_entries (
  org_id uuid not null,
  project_id uuid not null,
  key text not null check (char_length(key) between 1 and 500),
  finding_id uuid not null,
  number text check (char_length(number) between 1 and 100),
  url text check (char_length(url) between 1 and 2048),
  state text not null check (state in ('open', 'fixed', 'not_a_problem', 'accepted', 'gone')),
  said text check (char_length(said) between 1 and 2000),
  fixed_in text check (char_length(fixed_in) between 1 and 200),
  first_seen_at timestamptz not null,
  last_seen_at timestamptz not null,
  wants text check (wants in ('open', 'not_a_problem', 'accepted')),
  wants_at timestamptz,
  tries integer not null default 0 check (tries >= 0),
  written_at timestamptz,
  refused text check (refused ~ '^[a-z][a-z_]{0,59}$'),
  primary key (org_id, project_id, key),
  check ((wants is null) = (wants_at is null)),
  foreign key (org_id, project_id) references security_source_projects (org_id, id) on delete cascade,
  foreign key (org_id, finding_id) references security_findings (org_id, id) on delete cascade
);
create index security_source_entries_finding on security_source_entries (org_id, finding_id);
create index security_source_entries_wants on security_source_entries (org_id, project_id) where wants is not null;
alter table security_source_entries enable row level security;
alter table security_source_entries force row level security;
create policy org_isolation on security_source_entries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_source_entries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_source_entries as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_source_entries as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_batches (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  kind text not null check (kind in ('packages', 'rule')),
  group_key text not null check (char_length(group_key) between 1 and 400),
  area text check (area ~ '^[a-z][a-z0-9_]{0,39}$'),
  finding_kind text check (finding_kind ~ '^[a-z][a-z0-9_]{0,59}$'),
  rule text check (char_length(rule) between 1 and 300),
  note text check (char_length(note) between 1 and 4000),
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null,
  stopped_by uuid references users (id) on delete set null,
  stopped_at timestamptz,
  ended_at timestamptz,
  held_by text check (held_by ~ '^[a-z][a-z_]{0,59}$'),
  primary key (org_id, id),
  check (kind = 'packages' or (area is not null and finding_kind is not null))
);
create index security_batches_open on security_batches (org_id, asked_at) where ended_at is null;
create index security_batches_asked_by on security_batches (asked_by) where asked_by is not null;
create index security_batches_stopped_by on security_batches (stopped_by) where stopped_by is not null;
alter table security_batches enable row level security;
alter table security_batches force row level security;
create policy org_isolation on security_batches
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_batches as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_batches as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_batches as restrictive for select to nexgile_app using ((select public.guest_open()));

create table security_batch_pieces (
  org_id uuid not null,
  batch_id uuid not null,
  n integer not null check (n >= 1),
  repository_id uuid not null,
  packages jsonb not null default '[]' check (jsonb_typeof(packages) = 'array' and octet_length(packages::text) <= 200000),
  findings uuid[] not null check (cardinality(findings) between 1 and 500),
  state text not null default 'waiting' check (state in ('waiting', 'working', 'ended')),
  outcome text check (outcome in ('merged', 'closed', 'no_change', 'left_out')),
  why text check (why ~ '^[a-z][a-z_]{0,59}$'),
  repair_id uuid,
  changed_at timestamptz not null,
  primary key (org_id, batch_id, n),
  check ((state = 'ended') = (outcome is not null)),
  foreign key (org_id, batch_id) references security_batches (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  foreign key (org_id, repair_id) references security_repairs (org_id, id) on delete set null (repair_id)
);
create index security_batch_pieces_repair on security_batch_pieces (org_id, repair_id) where repair_id is not null;
create index security_batch_pieces_repository on security_batch_pieces (org_id, repository_id);
alter table security_batch_pieces enable row level security;
alter table security_batch_pieces force row level security;
create policy org_isolation on security_batch_pieces
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on security_batch_pieces as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on security_batch_pieces as permissive for select to nexgile_backup using (true);
create policy guest_limit on security_batch_pieces as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table security_settings add column repairs_at_once integer not null default 5 check (repairs_at_once between 1 and 20);
alter table security_findings add column reach text check (reach in ('reached', 'not_seen'));
alter table security_findings add column reach_by text check (char_length(reach_by) between 1 and 60);
alter table security_findings add column reach_from jsonb check (jsonb_typeof(reach_from) = 'array' and octet_length(reach_from::text) <= 8000);
alter table security_findings add column reach_at timestamptz;
