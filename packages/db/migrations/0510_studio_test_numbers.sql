-- QUA-6 (#2046): what every test report of a project comes down to, for the trend over all versions (apps/platform-api/src/studio/trend,
-- docs/agents/test-report.md, "Over all versions"). studio_test_reports keeps the newest reports and those of releases, each up to 10 MB. These
-- rows are small and stay.
--
-- studio_test_numbers: one report. id: that of the report, which is gone here when Studio does not keep it any more, so there is no foreign key.
-- test_set: the digest of the tests that ran. Numbers of other tests are not the same thing. problem: why there are no numbers.
-- numbers: how many tests are right, what a run costs, how long it takes, and what each judge says, as `numbersOf` of
-- packages/agent-spec/src/test-report computes them. outcomes: which tests are right and which are not, by id. Null: too many of them to keep.
-- changes: which tests began to fail or to pass since the version before, among those with a report.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and
-- project_access policies, keys starting with org_id. Expand only: one new table. Studio fills in the reports of before when somebody looks at
-- the trend: a migration sees no rows of an organisation.
create table studio_test_numbers (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  project_id uuid not null,
  project_version integer not null check (project_version between 1 and 1000000),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  source text not null check (source in ('file', 'runtime')),
  added_at timestamptz not null,
  problem text check (problem in ('not_a_report')),
  test_set text check (test_set ~ '^[0-9a-f]{64}$'),
  result text check (result in ('passed', 'failed', 'passed_with_exception')),
  tested_at timestamptz,
  numbers jsonb check (jsonb_typeof(numbers) = 'object'),
  outcomes jsonb check (jsonb_typeof(outcomes) = 'object'),
  changes jsonb check (jsonb_typeof(changes) = 'object'),
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  check ((problem is null) = (numbers is not null)),
  check ((numbers is null) = (test_set is null) and (numbers is null) = (result is null) and (numbers is null) = (tested_at is null)),
  check (numbers is not null or (outcomes is null and changes is null))
);
create index studio_test_numbers_project on studio_test_numbers (org_id, project_id, project_version desc, id desc);
alter table studio_test_numbers enable row level security;
alter table studio_test_numbers force row level security;
create policy org_isolation on studio_test_numbers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_test_numbers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_test_numbers as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_test_numbers as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_test_numbers as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));
