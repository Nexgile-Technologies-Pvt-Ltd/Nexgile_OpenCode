-- TST-7: regression tests from bugs (apps/platform-api/src/testing/regression.ts, docs/specs/tests.md#regression-tests-from-bugs).
--
-- test_bug_cases: the test cases that guard against a bug coming back. A row is made by Create regression test (a new
-- Draft case prefilled from the bug, `origin` created) or when a person applies an Ask the agent proposal that names
-- the bug (a new case, or an update of a case that already covers it: `origin` agent). The bug's page lists its
-- cases, and a case's page the bugs it guards. A soft-deleted case or bug keeps its row (the pages show it as
-- deleted); the row goes with the bug, the case and the project.
--
-- People: linked_by becomes null when the person is deleted. Tenant convention: org_id, row-level security enabled
-- and forced, the org_isolation, platform_roles and backup_read policies, indexes starting with org_id. Expand only.

create table test_bug_cases (
  org_id uuid not null,
  project_id uuid not null,
  bug_id uuid not null,
  case_id uuid not null,
  origin text not null check (origin in ('created', 'agent')),
  linked_by uuid references users(id) on delete set null,
  linked_at timestamptz not null default now(),
  primary key (org_id, bug_id, case_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, bug_id) references test_bugs (org_id, id) on delete cascade,
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete cascade
);
-- The bugs a case guards (the case's page).
create index test_bug_cases_case_idx on test_bug_cases (org_id, case_id);
alter table test_bug_cases enable row level security;
alter table test_bug_cases force row level security;
create policy org_isolation on test_bug_cases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_bug_cases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_bug_cases as permissive for select to nexgile_backup using (true);
