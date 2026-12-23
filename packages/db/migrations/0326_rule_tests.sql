-- RUL-8: test cases for the rules of feature documents, and test runs on the system that runs today
-- (apps/platform-api/src/testing/rules.ts, rule-tests.ts, rule-sightings.ts, docs/specs/tests.md).
--
-- test_runs.system: what the run tests: `new` (this product), `old` (the system that runs today) or `other`
-- (`system_name` says which). Null: a run from before this was asked. Only a result on `new`, or on a run that does not
-- say, counts as a result of the product.
--
-- test_case_rules (DBR-7, 0319): `rule_key` is the key of the words that the rule had when a person last said that the case
-- checks it (`feature_rules.text_key`): once the rule says something else, a person looks whether the case still fits. Null for a
-- link from before, which fits whatever the rule says until somebody changes it. `limit_value`, `side`: which limit of the
-- rule the case tests, as the rule writes it, and on which side of it.
--
-- rule_sightings: what a run on the old system showed of a rule: a result (`pass` or `fail`; `none` once it was taken back,
-- kept only while a point is told of it) with the key of the words the rule had then. `open_point_id`: the point about a
-- rule that the running system does not follow; `told`: the result that point has been told last.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id; `area_limit` (SGN-7): with a part of a project a person sees what is about the
-- rules of that part, and the cases that test them (`area_cases_of`). Rows go with their case, rule and execution.
-- Expand only.

alter table test_runs add column system text check (system in ('new', 'old', 'other'));
alter table test_runs add column system_name text check (char_length(system_name) between 1 and 100);
alter table test_runs add constraint test_runs_system_named check ((system_name is not null) = (system is not distinct from 'other')) not valid;
alter table test_runs validate constraint test_runs_system_named;

-- A run with the agent ends when its environment is a production one.
alter table test_agent_runs drop constraint test_agent_runs_error_code_check;
alter table test_agent_runs add constraint test_agent_runs_error_code_check check (error_code in ('stopped', 'feature_disabled', 'run_not_in_progress', 'run_cost_limit', 'agent_not_ready', 'not_allowed',
  'runner_unavailable', 'lost', 'turn_failed', 'production_environment')) not valid;
alter table test_agent_runs validate constraint test_agent_runs_error_code_check;

-- What a link of a case to a rule (0319) says besides; null in the links that are there.
alter table test_case_rules add column rule_key text check (char_length(rule_key) between 1 and 100);
alter table test_case_rules add column limit_value text check (char_length(limit_value) between 1 and 60);
alter table test_case_rules add column side text check (side in ('below', 'at', 'above'));
alter table test_case_rules add constraint test_case_rules_limit_side check ((limit_value is null) = (side is null)) not valid;
alter table test_case_rules validate constraint test_case_rules_limit_side;

create table rule_sightings (
  org_id uuid not null,
  project_id uuid not null,
  execution_id uuid not null,
  rule_id uuid not null,
  result text not null check (result in ('pass', 'fail', 'none')),
  rule_key text not null check (char_length(rule_key) between 1 and 100),
  seen_at timestamptz not null,
  open_point_id uuid,
  told text check (told in ('pass', 'fail', 'none')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, execution_id, rule_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, execution_id) references test_executions (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete cascade,
  foreign key (org_id, open_point_id) references open_points (org_id, id) on delete set null (open_point_id)
);
create index rule_sightings_rule_idx on rule_sightings (org_id, rule_id, seen_at desc);
create index rule_sightings_project_idx on rule_sightings (org_id, project_id);
create index rule_sightings_point_idx on rule_sightings (org_id, open_point_id) where open_point_id is not null;
alter table rule_sightings enable row level security;
alter table rule_sightings force row level security;
create policy org_isolation on rule_sightings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_sightings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_sightings as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_sightings as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]) or exists (select 1 from public.feature_rules r where r.org_id = rule_sightings.org_id and r.id = rule_sightings.rule_id));

-- A case belongs to a part of a project through its criteria and work items, and now through the rules it tests.
create or replace function area_cases_of(p_user uuid) returns table (case_id uuid, project_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select c.id, c.project_id from public.area_specs_of(p_user) s
  join public.test_case_criteria k on k.org_id = public.limited_list_org() and k.spec_id = s.spec_id
  join public.test_cases c on c.org_id = k.org_id and c.id = k.case_id and c.project_id = s.project_id
  union
  select c.id, c.project_id from public.area_items_of(p_user) i
  join public.test_case_work_items k on k.org_id = public.limited_list_org() and k.work_item_id = i.item_id
  join public.test_cases c on c.org_id = k.org_id and c.id = k.case_id and c.project_id = i.project_id
  union
  select c.id, c.project_id from public.area_documents_of(p_user) d
  join public.feature_rules r on r.org_id = public.limited_list_org() and r.document_id = d.document_id
  join public.test_case_rules k on k.org_id = r.org_id and k.rule_id = r.id and k.status = 'accepted'
  join public.test_cases c on c.org_id = k.org_id and c.id = k.case_id and c.project_id = d.project_id
$$;
