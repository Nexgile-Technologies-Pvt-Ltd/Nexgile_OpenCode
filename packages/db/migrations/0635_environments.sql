-- MCH-3 (#2328): environments that are built ahead (apps/platform-api/src/environments, docs/cloud/environments.md).
--
-- environments: what is built: one folder of one repository, or several repositories that one description of the organisation names.
-- description: that text; null when the repository describes itself. rebuild, watch: when a build runs by itself, as the last description that was
-- read said. next_night_at: the next nightly build. wanted_*: a build that begins as soon as wanted_at has come and none runs, and why: a change on
-- a default branch, or another try (the retries-th) of one that failed because an address did not answer.
-- environment_repositories: which repositories, the main one first.
-- environment_builds: every build with its number. asked for (`waiting`), its machine starts (`starting`), it works (`building`), its disk is copied
-- (`copying`), and its end. workspace_id: the machine of this try (a workspace that nobody opens); disk_of: the machine whose disk the copy is of.
-- reading: what was understood of the descriptions, with their text; every secret in it is masked. copy_ref: the copy of the disk that new
-- workspaces start from (volume-copies.ts), stored before it is made; copy_state: `kept`, then `going` once five newer good builds are there, and
-- `gone`. look_at, claim, claimed_until: when it is looked at again, and which worker does it now.
-- environment_build_log: what the steps printed, masked, some lines in each row.
--
-- workspaces: one more kind, the machine of a build, and the build that a workspace began with. secrets.for_builds: "also for builds".
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys and
-- indexes starting with org_id. Expand only: new tables, new columns that are null or false in every row of before, and one more value of a kind.
create table environments (
  org_id uuid not null,
  id uuid not null,
  name text check (char_length(name) between 1 and 100),
  folder text not null default '' check (char_length(folder) <= 500),
  description text check (octet_length(description) between 1 and 65536),
  resource_class text not null default 'medium' check (resource_class in ('small', 'medium', 'large')),
  time_zone text not null default 'UTC' check (char_length(time_zone) between 1 and 64),
  rebuild text[] not null default '{nightly,change}' check (rebuild <@ '{nightly,change}'::text[]),
  watch text[] not null default '{}' check (cardinality(watch) <= 100),
  next_number integer not null default 1 check (next_number >= 1),
  next_night_at timestamptz,
  wanted_at timestamptz,
  wanted_cause text check (wanted_cause in ('added', 'description', 'lock_file', 'watched', 'pushed', 'retry')),
  wanted_repository uuid,
  wanted_path text check (char_length(wanted_path) between 1 and 1024),
  wanted_commit text check (wanted_commit ~ '^[0-9a-f]{7,64}$'),
  retries smallint not null default 0 check (retries between 0 and 20),
  version integer not null default 1 check (version >= 1),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  changed_at timestamptz not null,
  -- Asked to be deleted: its machines and copies go first, then its row.
  deleted_at timestamptz,
  primary key (org_id, id),
  check ((wanted_at is null) = (wanted_cause is null)),
  foreign key (org_id) references organizations (id) on delete cascade
);
create index environments_due on environments (least(next_night_at, wanted_at)) where deleted_at is null and (next_night_at is not null or wanted_at is not null);
create index environments_deleted on environments (deleted_at) where deleted_at is not null;
create index environments_created_by on environments (created_by) where created_by is not null;
alter table environments enable row level security;
alter table environments force row level security;
create policy org_isolation on environments
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on environments as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on environments as permissive for select to nexgile_backup using (true);
create policy guest_limit on environments as restrictive for select to nexgile_app using ((select public.guest_open()));

create table environment_repositories (
  org_id uuid not null,
  environment_id uuid not null,
  repository_id uuid not null,
  position smallint not null check (position between 0 and 4),
  primary key (org_id, environment_id, repository_id),
  unique (org_id, environment_id, position),
  foreign key (org_id, environment_id) references environments (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index environment_repositories_repository on environment_repositories (org_id, repository_id);
alter table environment_repositories enable row level security;
alter table environment_repositories force row level security;
create policy org_isolation on environment_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on environment_repositories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on environment_repositories as permissive for select to nexgile_backup using (true);
create policy guest_limit on environment_repositories as restrictive for select to nexgile_app using ((select public.guest_open()));

create table environment_builds (
  org_id uuid not null,
  id uuid not null,
  environment_id uuid not null,
  number integer not null check (number >= 1),
  state text not null check (state in ('waiting', 'starting', 'building', 'copying', 'good', 'failed', 'stopped')),
  is_active boolean not null generated always as (state in ('waiting', 'starting', 'building', 'copying')) stored,
  -- Why it was asked for, and for a change which file of which repository changed.
  cause text not null check (cause in ('added', 'person', 'nightly', 'description', 'lock_file', 'watched', 'pushed', 'retry')),
  cause_repository uuid,
  cause_path text check (char_length(cause_path) between 1 and 1024),
  cause_commit text check (cause_commit ~ '^[0-9a-f]{7,64}$'),
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null,
  resource_class text not null check (resource_class in ('small', 'medium', 'large')),
  attempt smallint not null default 0 check (attempt between 0 and 20),
  workspace_id uuid references workspaces (id) on delete set null,
  waits_for text check (waits_for in ('place', 'host')),
  phase text check (phase ~ '^[a-z]{1,20}$'),
  look_at timestamptz not null,
  claim uuid,
  claimed_until timestamptz,
  silent_since timestamptz,
  stop_asked_at timestamptz,
  commits jsonb not null default '[]' check (jsonb_typeof(commits) = 'array' and octet_length(commits::text) <= 8000),
  reading jsonb check (jsonb_typeof(reading) = 'object' and octet_length(reading::text) <= 2000000),
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array' and octet_length(steps::text) <= 2000000),
  times jsonb not null default '{}' check (jsonb_typeof(times) = 'object' and octet_length(times::text) <= 4000),
  error_code text check (error_code ~ '^[a-z][a-z_]{0,39}$'),
  error_message text check (char_length(error_message) between 1 and 2000),
  error_step smallint check (error_step >= 0),
  log_seq integer not null default 0 check (log_seq >= 0),
  started_at timestamptz,
  ended_at timestamptz,
  bytes bigint check (bytes >= 0),
  disk_of uuid,
  copy_ref text check (copy_ref ~ '^nexgile-copy-[0-9a-f]{20}$'),
  copy_state text check (copy_state in ('making', 'kept', 'going', 'gone')),
  copy_tries smallint not null default 0 check (copy_tries between 0 and 20),
  primary key (org_id, id),
  unique (org_id, environment_id, number),
  check ((state in ('good', 'failed', 'stopped')) = (ended_at is not null)),
  check ((state = 'failed') = (error_code is not null)),
  check (state <> 'good' or copy_state in ('kept', 'going', 'gone')),
  check (copy_state is null or (copy_ref is not null and disk_of is not null)),
  foreign key (org_id, environment_id) references environments (org_id, id) on delete cascade
);
-- One build of an environment at a time, whoever asks.
create unique index environment_builds_one_active on environment_builds (org_id, environment_id) where is_active;
create index environment_builds_look on environment_builds (look_at) where is_active;
create index environment_builds_newest on environment_builds (org_id, environment_id, number desc);
create index environment_builds_kept on environment_builds (org_id, environment_id, number desc) where copy_state in ('making', 'kept', 'going');
create unique index environment_builds_copy on environment_builds (copy_ref) where copy_ref is not null;
create index environment_builds_workspace on environment_builds (workspace_id) where workspace_id is not null;
create index environment_builds_asked_by on environment_builds (asked_by) where asked_by is not null;
alter table environment_builds enable row level security;
alter table environment_builds force row level security;
create policy org_isolation on environment_builds
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on environment_builds as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on environment_builds as permissive for select to nexgile_backup using (true);
create policy guest_limit on environment_builds as restrictive for select to nexgile_app using ((select public.guest_open()));

create table environment_build_log (
  org_id uuid not null,
  build_id uuid not null,
  from_seq integer not null check (from_seq >= 1),
  to_seq integer not null check (to_seq >= from_seq),
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and octet_length(lines::text) <= 4000000),
  primary key (org_id, build_id, from_seq),
  foreign key (org_id, build_id) references environment_builds (org_id, id) on delete cascade
);
alter table environment_build_log enable row level security;
alter table environment_build_log force row level security;
create policy org_isolation on environment_build_log
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on environment_build_log as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on environment_build_log as permissive for select to nexgile_backup using (true);
create policy guest_limit on environment_build_log as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table workspaces drop constraint workspaces_kind_check;
alter table workspaces add constraint workspaces_kind_check check (kind in ('interactive', 'specs_agent', 'studio_agent', 'review_agent', 'environment_build')) not valid;
alter table workspaces validate constraint workspaces_kind_check;
alter table workspaces add column environment_build_id uuid;
alter table workspaces add constraint workspaces_environment_build_fkey
  foreign key (org_id, environment_build_id) references environment_builds (org_id, id) on delete set null (environment_build_id) not valid;
alter table workspaces validate constraint workspaces_environment_build_fkey;

alter table secrets add column for_builds boolean not null default false;
alter table secrets add constraint secrets_for_builds_check check (not for_builds or (scope = 'org' and kind = 'env')) not valid;
alter table secrets validate constraint secrets_for_builds_check;
