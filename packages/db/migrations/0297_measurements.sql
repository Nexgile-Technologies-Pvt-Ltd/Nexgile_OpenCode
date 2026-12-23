-- IMP-8 (#1031): what a customer measured of the system that runs today, and the targets that were set from it
-- (apps/platform-api/src/specs/measurements, docs/specs/measurements.md).
--
-- measurement_imports: one row for each file: how many rows it had, the days they are of, who brought it. digest: the SHA-256 of
-- what was read, so that the same file twice is one import. The rows themselves are not kept.
--
-- measurement_series: what one name of a file came to: average, places of 100, worst value and its day (summary). name_key is the
-- name in small letters with single spaces. The newest of a name is the one with the latest last_day, then the latest import.
--
-- requirement_source_measurements: one row for each source of the kind `measurement`. seen: the summary that somebody set the
-- target with, or confirmed; a copy, so that it stays when its import is deleted. limit_value and share: the target's limit and
-- its place of 100. state `changed`: what was measured since (now_seen) is worse, or beyond the limit. changed_at, told_at: as in
-- requirement_source_files.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- indexes starting with org_id. area_limit (SGN-7): nobody with a role on a part of the project only reads them. Expand only: three new tables and one more value of a check.
create table measurement_imports (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  row_count integer not null check (row_count between 1 and 50000),
  first_day date not null,
  last_day date not null check (last_day >= first_day),
  imported_by uuid references users (id) on delete set null,
  imported_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, project_id, digest),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index measurement_imports_imported_by_idx on measurement_imports (imported_by) where imported_by is not null;
alter table measurement_imports enable row level security;
alter table measurement_imports force row level security;
create policy org_isolation on measurement_imports
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on measurement_imports as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on measurement_imports as permissive for select to nexgile_backup using (true);
create policy area_limit on measurement_imports as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table measurement_series (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  import_id uuid not null,
  place integer not null check (place >= 0),
  name_key text not null check (char_length(name_key) between 1 and 200),
  summary jsonb not null check (jsonb_typeof(summary) = 'object'),
  last_day date not null,
  imported_at timestamptz not null,
  unique (org_id, import_id, name_key),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, import_id) references measurement_imports (org_id, id) on delete cascade
);
create index measurement_series_newest_idx on measurement_series (org_id, project_id, name_key, last_day desc, imported_at desc);
alter table measurement_series enable row level security;
alter table measurement_series force row level security;
create policy org_isolation on measurement_series
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on measurement_series as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on measurement_series as permissive for select to nexgile_backup using (true);
create policy area_limit on measurement_series as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table requirement_source_measurements (
  source_id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  name_key text not null check (char_length(name_key) between 1 and 200),
  seen jsonb not null check (jsonb_typeof(seen) = 'object'),
  limit_value double precision not null,
  share smallint check (share between 1 and 100),
  state text not null default 'same' check (state in ('same', 'changed')),
  now_seen jsonb check (jsonb_typeof(now_seen) = 'object'),
  changed_at timestamptz,
  told_at timestamptz,
  check ((state = 'changed') = (now_seen is not null) and (state = 'changed') = (changed_at is not null)),
  foreign key (org_id, source_id) references requirement_sources (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index requirement_source_measurements_source_idx on requirement_source_measurements (org_id, source_id);
create index requirement_source_measurements_name_idx on requirement_source_measurements (org_id, project_id, name_key);
create index requirement_source_measurements_open_idx on requirement_source_measurements (org_id, project_id, changed_at desc) where state <> 'same';
alter table requirement_source_measurements enable row level security;
alter table requirement_source_measurements force row level security;
create policy org_isolation on requirement_source_measurements
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_source_measurements as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_source_measurements as permissive for select to nexgile_backup using (true);
create policy area_limit on requirement_source_measurements as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

alter table requirement_sources drop constraint requirement_sources_kind_check;
alter table requirement_sources add constraint requirement_sources_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code', 'open_point', 'conclusion', 'frame', 'change', 'ticket', 'config_row', 'measurement')) not valid;
alter table requirement_sources validate constraint requirement_sources_kind_check;
