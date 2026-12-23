-- SGN-4.2 (#1078): the releases of a programme and its weekly state (apps/platform-api/src/specs/programmes/,
-- docs/specs/programmes.md).
--
-- programme_releases: a release of the whole programme. `planned` until it is frozen, then nothing of it changes.
--
-- programme_release_projects: what it says about one project. While it is planned: the project's own release
-- (`project_release_id`), whether the project's people said that it is ready (`ready_version` is the version of that
-- release they said it of: a change of the release asks again), and `left_out`, when the project is no part of it. The
-- freeze writes the rest: the names as they were, the numbers, the points and requests that were counted, and whether the
-- project published to the programme then. A frozen row stays when the project leaves the programme, and keeps its name
-- when the project is deleted for good.
--
-- programme_weeks: the page about one week, with the numbers it was written from (of the projects that published). At most
-- one of a programme waits to be sent; a sent one never changes.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only.
create table programme_releases (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  programme_id uuid not null,
  name text not null check (char_length(name) between 1 and 100 and name !~ '[[:cntrl:]]'),
  release_date date,
  note text not null default '' check (char_length(note) <= 2000),
  state text not null default 'planned' check (state in ('planned', 'frozen')),
  version integer not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  frozen_at timestamptz,
  frozen_by uuid references users(id) on delete set null,
  check ((state = 'frozen') = (frozen_at is not null)),
  unique (org_id, id),
  foreign key (org_id, programme_id) references spec_projects (org_id, id) on delete cascade
);
create unique index programme_releases_name_key on programme_releases (org_id, programme_id, lower(name));
create index programme_releases_created_by_idx on programme_releases (created_by) where created_by is not null;
create index programme_releases_frozen_by_idx on programme_releases (frozen_by) where frozen_by is not null;

create table programme_release_projects (
  id uuid primary key,
  org_id uuid not null,
  release_id uuid not null,
  project_id uuid,
  project_release_id uuid,
  ready_version integer check (ready_version >= 1),
  ready_by uuid references users(id) on delete set null,
  left_out boolean not null default false,
  updated_at timestamptz not null default now(),
  -- written by the freeze
  project_name text check (char_length(project_name) <= 120),
  project_release_name text check (char_length(project_release_name) <= 100),
  numbers jsonb check (numbers is null or (jsonb_typeof(numbers) = 'object' and pg_column_size(numbers) <= 8192)),
  listed jsonb check (listed is null or (jsonb_typeof(listed) = 'object' and pg_column_size(listed) <= 65536)),
  published boolean,
  check ((numbers is null) = (project_name is null) and (numbers is null) = (published is null)),
  foreign key (org_id, release_id) references programme_releases (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete set null (project_id),
  foreign key (org_id, project_release_id) references spec_releases (org_id, id) on delete set null (project_release_id)
);
create unique index programme_release_projects_key on programme_release_projects (org_id, release_id, project_id);
create index programme_release_projects_project_idx on programme_release_projects (org_id, project_id) where project_id is not null;
create index programme_release_projects_release_idx on programme_release_projects (org_id, project_release_id) where project_release_id is not null;
create index programme_release_projects_ready_by_idx on programme_release_projects (ready_by) where ready_by is not null;

create table programme_weeks (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  programme_id uuid not null,
  day date not null,
  numbers jsonb not null check (jsonb_typeof(numbers) = 'object' and pg_column_size(numbers) <= 262144),
  previous_id uuid,
  markdown text not null check (char_length(markdown) between 1 and 20000),
  written_by text not null check (written_by in ('numbers', 'agent', 'person')),
  version integer not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  sent_by uuid references users(id) on delete set null,
  unique (org_id, id),
  foreign key (org_id, programme_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, previous_id) references programme_weeks (org_id, id) on delete set null (previous_id)
);
create unique index programme_weeks_waiting_key on programme_weeks (org_id, programme_id) where sent_at is null;
create index programme_weeks_sent_idx on programme_weeks (org_id, programme_id, sent_at desc, id desc) where sent_at is not null;
create index programme_weeks_previous_idx on programme_weeks (org_id, previous_id) where previous_id is not null;
create index programme_weeks_created_by_idx on programme_weeks (created_by) where created_by is not null;
create index programme_weeks_sent_by_idx on programme_weeks (sent_by) where sent_by is not null;

alter table programme_releases enable row level security;
alter table programme_releases force row level security;
create policy org_isolation on programme_releases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on programme_releases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on programme_releases as permissive for select to nexgile_backup using (true);

alter table programme_release_projects enable row level security;
alter table programme_release_projects force row level security;
create policy org_isolation on programme_release_projects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on programme_release_projects as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on programme_release_projects as permissive for select to nexgile_backup using (true);

alter table programme_weeks enable row level security;
alter table programme_weeks force row level security;
create policy org_isolation on programme_weeks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on programme_weeks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on programme_weeks as permissive for select to nexgile_backup using (true);
