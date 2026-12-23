-- IMP-2 (#1025): rules whose behaviour of today is held with tests before a spec changes it
-- (apps/platform-api/src/specs/holds/, docs/specs/hold-behavior.md).
--
-- spec_rule_holds: a spec's rule, or a neighbour of one, and the work item that asks for the tests. Several specs can wait
-- for one item: each has a row of its own. case_id is the test case of a rule that a person tests by hand. tests are the
-- files of tests that name the rule in the pull request of the item, as its last check read them, in the repository
-- tests_repository_id; empty until then.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Rows go with the spec, the rule and the item; a deleted person is set to null.
-- Expand only.
create table spec_rule_holds (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  rule_id uuid not null,
  item_id uuid not null,
  case_id uuid,
  tests text[] not null default '{}' check (cardinality(tests) <= 20),
  tests_repository_id uuid references repositories (id) on delete set null,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete cascade,
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete set null (case_id)
);
create unique index spec_rule_holds_key on spec_rule_holds (org_id, spec_id, rule_id, item_id);
create index spec_rule_holds_item_idx on spec_rule_holds (org_id, item_id);
create index spec_rule_holds_rule_idx on spec_rule_holds (org_id, rule_id);
create index spec_rule_holds_project_idx on spec_rule_holds (org_id, project_id);
create index spec_rule_holds_case_idx on spec_rule_holds (org_id, case_id) where case_id is not null;
create index spec_rule_holds_repository_idx on spec_rule_holds (tests_repository_id) where tests_repository_id is not null;
create index spec_rule_holds_created_by_idx on spec_rule_holds (created_by) where created_by is not null;
alter table spec_rule_holds enable row level security;
alter table spec_rule_holds force row level security;
create policy org_isolation on spec_rule_holds
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_rule_holds as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_rule_holds as permissive for select to nexgile_backup using (true);
