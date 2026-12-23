-- 0314_test_case_rules: DBR-7, the rules of feature documents that a test case checks (apps/platform-api/src/testing/rules.ts,
-- docs/specs/tests.md, "Cases and rules").
--
-- status `proposed` waits for a person (the agent named the rule, with its reason), `accepted` counts, `declined` (or taken
-- away) is kept so that it is not proposed again. A person who links a rule makes an accepted row at once, or accepts the one there is. A link
-- stays while its rule is not in the text of its document (feature_rules.gone_at) and counts again when the rule comes back.
--
-- People: created_by and decided_by become null when the person is deleted. Tenant convention: org_id, row-level security
-- enabled and forced, the org_isolation, platform_roles and backup_read policies, area_limit for people with a part of a
-- project (0294: a link shows when both its ends do), indexes starting with org_id. Rows go with their organisation, project,
-- case and rule. Expand only. Rollback: drop the table; the cases and the rules stay.
create table test_case_rules (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  case_id uuid not null,
  rule_id uuid not null,
  status text not null check (status in ('proposed', 'accepted', 'declined')),
  reason text not null default '' check (char_length(reason) <= 500),
  source text not null check (source in ('agent', 'person')),
  created_by uuid references users(id) on delete set null,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null,
  unique (org_id, case_id, rule_id),
  check ((status = 'proposed') = (decided_at is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete cascade
);
create index test_case_rules_rule_idx on test_case_rules (org_id, rule_id);
create index test_case_rules_project_idx on test_case_rules (org_id, project_id, status);

alter table test_case_rules enable row level security;
alter table test_case_rules force row level security;
create policy org_isolation on test_case_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_case_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_case_rules as permissive for select to nexgile_backup using (true);
create policy area_limit on test_case_rules as restrictive for select to nexgile_app using ((select public.area_open())
  or (exists (select 1 from public.test_cases c where c.org_id = test_case_rules.org_id and c.id = test_case_rules.case_id)
    and exists (select 1 from public.feature_rules r where r.org_id = test_case_rules.org_id and r.id = test_case_rules.rule_id)));
