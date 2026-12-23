-- RPL-6 (#1042): what the old and the new system answered differently on the same input, run by run, for one parity plan
-- (apps/platform-api/src/specs/parity/runs, docs/specs/parallel-runs.md).
--
-- parity_runs: one row for each day of a plan, with its sums, which stay for good: cases compared, cases without a
-- difference, differences, and how many of them were expected, known or new when the run came. digest: the SHA-256 of what was
-- sent, so that the same file twice is one run.
--
-- parity_run_rows: the differences themselves, for 90 days (rows_gone_at says since when they are gone). case_key is a number
-- or a code of the customer's, never a name: the service refuses columns that look like names or email addresses. rule_id and
-- group_id say what a row was sorted under; they are no foreign keys, because up to 100,000 rows a run would each be looked at
-- when a rule or a group is deleted.
--
-- parity_run_rules: the expected differences: field, condition ("when"), groups of cases, reason, the item of the parity list, the
-- last day it holds. A deleted rule keeps its row (deleted_at), because the sums of earlier runs name it.
--
-- parity_run_groups: a kind of difference of a field that no rule covers, by its pattern, and what a person decided on it. key is
-- the SHA-256 of field and pattern. again: why a kind that was decided is open again. suggestion: what the agent thinks the
-- reason is, for a person to use.
--
-- parity_run_sums: how many differences of a run are under a rule or in a group, for good. facts: the groups of cases it is about
-- and the rule that the form offers, no key of a case.
--
-- parity_plans.quiet_goal: how many runs in a row without a new difference the team wants before the old system goes.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only.
create table parity_runs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  day date not null,
  cases integer not null check (cases between 0 and 100000000),
  equal_cases integer not null check (equal_cases between 0 and cases),
  row_count integer not null check (row_count between 0 and 100000),
  expected integer not null check (expected >= 0),
  known integer not null check (known >= 0),
  fresh integer not null check (fresh >= 0),
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  imported_by uuid references users(id) on delete set null,
  imported_at timestamptz not null,
  replaced integer not null default 0 check (replaced >= 0),
  rows_gone_at timestamptz,
  check (expected + known + fresh = row_count),
  unique (org_id, id),
  unique (org_id, plan_id, day),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references parity_plans (org_id, id) on delete cascade
);
create index parity_runs_project_idx on parity_runs (org_id, project_id);
create index parity_runs_kept_idx on parity_runs (imported_at) where rows_gone_at is null;
create index parity_runs_imported_by_idx on parity_runs (imported_by) where imported_by is not null;
alter table parity_runs enable row level security;
alter table parity_runs force row level security;
create policy org_isolation on parity_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_runs as permissive for select to nexgile_backup using (true);

create table parity_run_rules (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  version integer not null default 1 check (version >= 1),
  field text not null check (char_length(field) between 1 and 120),
  condition jsonb not null check (jsonb_typeof(condition) = 'object' and octet_length(condition::text) <= 262144),
  groups text[] check (cardinality(groups) between 1 and 50),
  reason text not null check (char_length(reason) between 1 and 2000),
  item_id uuid,
  until date,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references parity_plans (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references parity_items (org_id, id) on delete set null (item_id)
);
create index parity_run_rules_plan_idx on parity_run_rules (org_id, plan_id, created_at);
create index parity_run_rules_project_idx on parity_run_rules (org_id, project_id);
create index parity_run_rules_item_idx on parity_run_rules (org_id, item_id) where item_id is not null;
create index parity_run_rules_created_by_idx on parity_run_rules (created_by) where created_by is not null;
alter table parity_run_rules enable row level security;
alter table parity_run_rules force row level security;
create policy org_isolation on parity_run_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_run_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_run_rules as permissive for select to nexgile_backup using (true);

create table parity_run_groups (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  version integer not null default 1 check (version >= 1),
  field text not null check (char_length(field) between 1 and 120),
  pattern jsonb not null check (jsonb_typeof(pattern) = 'object'),
  key text not null check (key ~ '^[0-9a-f]{64}$'),
  state text not null default 'open' check (state in ('open', 'unknown', 'expected', 'new_wrong', 'old_wrong')),
  again text check (again in ('rule_over', 'bug_resolved', 'rule_stays')),
  note text check (char_length(note) between 1 and 2000),
  rule_id uuid,
  bug_id uuid,
  point_id uuid,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  suggestion jsonb check (jsonb_typeof(suggestion) = 'object'),
  first_day date not null,
  last_day date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, plan_id, key),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references parity_plans (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references parity_run_rules (org_id, id) on delete set null (rule_id),
  foreign key (org_id, bug_id) references test_bugs (org_id, id) on delete set null (bug_id),
  foreign key (org_id, point_id) references open_points (org_id, id) on delete set null (point_id)
);
create index parity_run_groups_project_idx on parity_run_groups (org_id, project_id);
create index parity_run_groups_rule_idx on parity_run_groups (org_id, rule_id) where rule_id is not null;
create index parity_run_groups_bug_idx on parity_run_groups (org_id, bug_id) where bug_id is not null;
create index parity_run_groups_point_idx on parity_run_groups (org_id, point_id) where point_id is not null;
create index parity_run_groups_decided_by_idx on parity_run_groups (decided_by) where decided_by is not null;
alter table parity_run_groups enable row level security;
alter table parity_run_groups force row level security;
create policy org_isolation on parity_run_groups
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_run_groups as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_run_groups as permissive for select to nexgile_backup using (true);

create table parity_run_sums (
  org_id uuid not null,
  run_id uuid not null,
  target_id uuid not null,
  target text not null check (target in ('rule', 'group')),
  row_count integer not null check (row_count >= 0),
  cases integer not null check (cases >= 0),
  facts jsonb not null default '{}' check (jsonb_typeof(facts) = 'object'),
  primary key (org_id, run_id, target_id),
  foreign key (org_id, run_id) references parity_runs (org_id, id) on delete cascade
);
create index parity_run_sums_target_idx on parity_run_sums (org_id, target_id);
alter table parity_run_sums enable row level security;
alter table parity_run_sums force row level security;
create policy org_isolation on parity_run_sums
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_run_sums as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_run_sums as permissive for select to nexgile_backup using (true);

create table parity_run_rows (
  org_id uuid not null,
  run_id uuid not null,
  n integer not null check (n between 1 and 100000),
  case_key text not null check (char_length(case_key) between 1 and 64),
  field text not null check (char_length(field) between 1 and 120),
  old_value text check (char_length(old_value) <= 200),
  new_value text check (char_length(new_value) <= 200),
  group_name text check (char_length(group_name) between 1 and 100),
  rule_id uuid,
  group_id uuid,
  check (rule_id is not null or group_id is not null),
  primary key (org_id, run_id, n),
  foreign key (org_id, run_id) references parity_runs (org_id, id) on delete cascade
);
alter table parity_run_rows enable row level security;
alter table parity_run_rows force row level security;
create policy org_isolation on parity_run_rows
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_run_rows as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_run_rows as permissive for select to nexgile_backup using (true);

alter table parity_plans add column quiet_goal integer not null default 10;
alter table parity_plans add constraint parity_plans_quiet_goal_check check (quiet_goal between 1 and 365) not valid;
