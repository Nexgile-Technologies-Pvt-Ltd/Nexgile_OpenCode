-- OLD-8 (#1953): the test data of a project, made in one of three ways (apps/platform-api/src/testing/test-data, docs/specs/test-data.md).
--
-- test_data_sets: a set. way: `made_up` from a plan and a seed; `harmless` from files whose columns were changed as a person decided;
--   `real` as it was uploaded, for a reason and until a day. state: TEST_DATA_STATES of packages/platform-client. facts, decisions and
--   checks: what the columns hold (kinds and counts), what was decided and what was found; never a value of a file, but the small groups
--   of `checks` name the values that a person decided to keep. files_until: when the uploaded files are deleted at the latest; null once
--   they are gone (files_deleted_at).
--
-- test_data_files: the uploaded files, for as long as they are there. object_id: in the object storage, of the class `test_data_upload`.
--
-- test_data_tables: the finished rows, a CSV file each in the object storage (class `test_data`). marks: where in the file the rows 0,
--   500, 1,000 … start, and its end. No row of an upload is in the database, so none is in its backups. The rows of a draft are made
--   again from its plan each time, so it has no files yet. cases: of made-up rows, what each of them is for.
--
-- test_case_data: the rows that a test case uses, by their place in the table.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the project. Expand only: four new tables.
create table test_data_sets (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  way text not null check (way in ('made_up', 'harmless', 'real')),
  state text not null check (state in ('draft', 'uploading', 'reading', 'deciding', 'working', 'stopped', 'checked', 'ready', 'failed')),
  used_by text not null check (used_by in ('project', 'editors')),
  keep_until date,
  plan jsonb check (jsonb_typeof(plan) = 'object'),
  seed text check (char_length(seed) between 1 and 40),
  facts jsonb check (jsonb_typeof(facts) = 'array'),
  decisions jsonb check (jsonb_typeof(decisions) = 'array'),
  checks jsonb check (jsonb_typeof(checks) = 'object'),
  failure text check (char_length(failure) between 1 and 40),
  failed_table text check (char_length(failed_table) <= 100),
  failed_row integer check (failed_row >= 1),
  reason text check (char_length(reason) between 10 and 1000),
  files_until timestamptz,
  files_deleted_at timestamptz,
  version integer not null default 1 check (version >= 1),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  kept_by uuid references users (id) on delete set null,
  kept_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  check ((way = 'made_up') = (plan is not null) and (plan is null) = (seed is null)),
  check ((way = 'real') = (reason is not null) and (way <> 'real' or keep_until is not null)),
  check ((state = 'failed') = (failure is not null)),
  check (way <> 'made_up' or state in ('draft', 'ready'))
);
create index test_data_sets_project_idx on test_data_sets (org_id, project_id, created_at desc);
create index test_data_sets_created_by_idx on test_data_sets (created_by) where created_by is not null;
create index test_data_sets_kept_by_idx on test_data_sets (kept_by) where kept_by is not null;
-- The sweep: files that must go, sets whose last day is over, those that nobody kept.
create index test_data_sets_files_idx on test_data_sets (files_until) where files_until is not null;
create index test_data_sets_keep_until_idx on test_data_sets (keep_until) where keep_until is not null;
create index test_data_sets_unkept_idx on test_data_sets (updated_at) where state in ('draft', 'checked', 'failed');
alter table test_data_sets enable row level security;
alter table test_data_sets force row level security;
create policy org_isolation on test_data_sets using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_data_sets as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_data_sets as permissive for select to nexgile_backup using (true);
create policy area_limit on test_data_sets as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table test_data_files (
  set_id uuid not null,
  position smallint not null check (position between 0 and 9),
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  size_bytes integer not null check (size_bytes between 1 and 52428800),
  has_headings boolean not null,
  object_id uuid not null,
  arrived_at timestamptz,
  primary key (set_id, position),
  foreign key (org_id, set_id) references test_data_sets (org_id, id) on delete cascade
);
create index test_data_files_set_idx on test_data_files (org_id, set_id);
create index test_data_files_object_idx on test_data_files (org_id, object_id);
alter table test_data_files enable row level security;
alter table test_data_files force row level security;
create policy org_isolation on test_data_files using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_data_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_data_files as permissive for select to nexgile_backup using (true);
create policy area_limit on test_data_files as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table test_data_tables (
  set_id uuid not null,
  position smallint not null check (position between 0 and 11),
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  columns text[] not null check (cardinality(columns) between 1 and 200),
  row_count integer not null check (row_count >= 0),
  object_id uuid,
  size_bytes bigint not null check (size_bytes >= 0),
  marks bigint[] not null check (cardinality(marks) <= 2000),
  cases jsonb check (jsonb_typeof(cases) = 'array'),
  check ((object_id is null) = (cardinality(marks) = 0)),
  primary key (set_id, position),
  foreign key (org_id, set_id) references test_data_sets (org_id, id) on delete cascade
);
create index test_data_tables_set_idx on test_data_tables (org_id, set_id);
alter table test_data_tables enable row level security;
alter table test_data_tables force row level security;
create policy org_isolation on test_data_tables using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_data_tables as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_data_tables as permissive for select to nexgile_backup using (true);
create policy area_limit on test_data_tables as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table test_case_data (
  case_id uuid not null,
  set_id uuid not null,
  table_position smallint not null check (table_position between 0 and 11),
  row_number integer not null check (row_number >= 0),
  org_id uuid not null,
  project_id uuid not null,
  position smallint not null check (position >= 0),
  added_by uuid references users (id) on delete set null,
  added_at timestamptz not null,
  primary key (case_id, set_id, table_position, row_number),
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete cascade,
  foreign key (org_id, set_id) references test_data_sets (org_id, id) on delete cascade
);
create index test_case_data_case_idx on test_case_data (org_id, case_id, position);
create index test_case_data_set_idx on test_case_data (org_id, set_id);
create index test_case_data_added_by_idx on test_case_data (added_by) where added_by is not null;
alter table test_case_data enable row level security;
alter table test_case_data force row level security;
create policy org_isolation on test_case_data using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_case_data as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_case_data as permissive for select to nexgile_backup using (true);
create policy area_limit on test_case_data as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));
