-- DSI-7: the test sets of features that use AI, and the results of their runs
-- (apps/platform-api/src/testing/ai-sets/, docs/specs/ai-features.md).
--
-- ai_test_sets: a list of cases that somebody wrote down before: what goes in, what the answer has to be or by which rules it
-- is judged, and a group. The targets of a requirements document name it ("Measured by: test set Customer questions"), so its
-- name is unique in the project. version is its newest one.
--
-- ai_test_set_versions, ai_test_set_cases: one import of the file. A version never changes, because results rest on it.
-- hidden counts the cells in which personal data or a secret was hidden before anything was stored.
--
-- ai_test_results: what one run of a version came to: the model, the day, and the cases that were right, dangerous or handed
-- over to a person, as a whole and by group. dangerous and handed_over are null when the run does not say it, which is not the
-- same as none. outcomes has a letter for each case of the version, by its position: r right, w wrong, d dangerous, as a capital
-- when the case went to a person, - without a result; null when the file had the groups only. The answers themselves are never
-- stored. test_run_id is the test run that recorded it for the criteria, null for a run that is older than the last one.
--
-- ai_target_cases: the test case that stands for a target of a spec, so that a run under the target fails its criterion where
-- every other test does (test_case_criteria).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- area_limit for people with a part of the project only (test sets belong to the whole project), indexes starting with org_id.
-- Rows go with their project; people become null. Expand only.

create table ai_test_sets (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  version integer not null check (version >= 1),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create unique index ai_test_sets_name_idx on ai_test_sets (org_id, project_id, lower(name));
alter table ai_test_sets enable row level security;
alter table ai_test_sets force row level security;
create policy org_isolation on ai_test_sets
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on ai_test_sets as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on ai_test_sets as permissive for select to nexgile_backup using (true);
create policy area_limit on ai_test_sets as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table ai_test_set_versions (
  set_id uuid not null,
  version integer not null check (version >= 1),
  org_id uuid not null,
  cases integer not null check (cases between 1 and 5000),
  hidden integer not null default 0 check (hidden >= 0),
  added integer check (added >= 0),
  changed integer check (changed >= 0),
  gone integer check (gone >= 0),
  imported_by uuid references users(id) on delete set null,
  imported_at timestamptz not null,
  primary key (set_id, version),
  unique (org_id, set_id, version),
  foreign key (org_id, set_id) references ai_test_sets (org_id, id) on delete cascade
);
create index ai_test_set_versions_imported_by_idx on ai_test_set_versions (imported_by) where imported_by is not null;
alter table ai_test_set_versions enable row level security;
alter table ai_test_set_versions force row level security;
create policy org_isolation on ai_test_set_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on ai_test_set_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on ai_test_set_versions as permissive for select to nexgile_backup using (true);
create policy area_limit on ai_test_set_versions as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from ai_test_sets s where s.org_id = ai_test_set_versions.org_id and s.id = ai_test_set_versions.set_id));

create table ai_test_set_cases (
  set_id uuid not null,
  version integer not null,
  position integer not null check (position between 1 and 5000),
  org_id uuid not null,
  group_name text not null default '' check (char_length(group_name) <= 100),
  input text not null check (char_length(input) between 1 and 8000),
  expected text not null default '' check (char_length(expected) <= 8000),
  rules text not null default '' check (char_length(rules) <= 8000),
  primary key (set_id, version, position),
  foreign key (org_id, set_id, version) references ai_test_set_versions (org_id, set_id, version) on delete cascade
);
create index ai_test_set_cases_version_idx on ai_test_set_cases (org_id, set_id, version, position);
alter table ai_test_set_cases enable row level security;
alter table ai_test_set_cases force row level security;
create policy org_isolation on ai_test_set_cases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on ai_test_set_cases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on ai_test_set_cases as permissive for select to nexgile_backup using (true);
create policy area_limit on ai_test_set_cases as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from ai_test_sets s where s.org_id = ai_test_set_cases.org_id and s.id = ai_test_set_cases.set_id));

create table ai_test_results (
  id uuid primary key,
  org_id uuid not null,
  set_id uuid not null,
  version integer not null,
  model text not null check (char_length(model) between 1 and 200),
  ran_on date not null,
  cases integer not null check (cases between 1 and 5000),
  correct integer not null check (correct between 0 and cases),
  dangerous integer check (dangerous between 0 and cases),
  handed_over integer check (handed_over between 0 and cases),
  groups jsonb not null check (jsonb_typeof(groups) = 'array' and jsonb_array_length(groups) between 1 and 51),
  outcomes text check (outcomes ~ '^[rwdRWD-]+$' and char_length(outcomes) <= 5000),
  test_run_id uuid,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  unique (org_id, id),
  check (correct + coalesce(dangerous, 0) <= cases),
  foreign key (org_id, set_id, version) references ai_test_set_versions (org_id, set_id, version) on delete cascade,
  foreign key (org_id, test_run_id) references test_runs (org_id, id) on delete set null (test_run_id)
);
create index ai_test_results_set_idx on ai_test_results (org_id, set_id, ran_on desc, created_at desc);
create index ai_test_results_test_run_idx on ai_test_results (org_id, test_run_id) where test_run_id is not null;
create index ai_test_results_created_by_idx on ai_test_results (created_by) where created_by is not null;
alter table ai_test_results enable row level security;
alter table ai_test_results force row level security;
create policy org_isolation on ai_test_results
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on ai_test_results as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on ai_test_results as permissive for select to nexgile_backup using (true);
create policy area_limit on ai_test_results as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from ai_test_sets s where s.org_id = ai_test_results.org_id and s.id = ai_test_results.set_id));

create table ai_target_cases (
  set_id uuid not null,
  case_id uuid not null,
  org_id uuid not null,
  spec_id uuid not null,
  criterion_id text not null check (char_length(criterion_id) between 1 and 40),
  kind text not null check (kind in ('right', 'dangerous', 'handed_over')),
  primary key (set_id, case_id),
  unique (org_id, set_id, spec_id, criterion_id, kind),
  foreign key (org_id, set_id) references ai_test_sets (org_id, id) on delete cascade,
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade
);
create index ai_target_cases_case_idx on ai_target_cases (org_id, case_id);
create index ai_target_cases_spec_idx on ai_target_cases (org_id, spec_id);
alter table ai_target_cases enable row level security;
alter table ai_target_cases force row level security;
create policy org_isolation on ai_target_cases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on ai_target_cases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on ai_target_cases as permissive for select to nexgile_backup using (true);
create policy area_limit on ai_target_cases as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from ai_test_sets s where s.org_id = ai_target_cases.org_id and s.id = ai_target_cases.set_id));
