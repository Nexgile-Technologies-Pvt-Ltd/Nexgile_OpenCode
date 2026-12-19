-- TST-6: automation triggers of a project's Tests (apps/platform-api/src/automations/triggers/activity.ts,
-- docs/specs/automations.md#triggers). Four trigger types join SAG-04's: test_case_created (TST-1's
-- specs.test_case.created), test_case_edited (specs.test_case.updated, after a quiet period), test_run_completed
-- (TST-3's specs.test_run.completed) and bug_reported (TST-5's specs.test_bug.created).
--
-- automation_case_debounce: the test_case_edited trigger's quiet period, one row per automation and test case, as
-- automation_debounce is for a document's edits: when the case was last edited, when its last run was, and the
-- deepest automation chain among the edits since that run (the loop guard holds across the quiet period). A queue
-- table: its rows come and go with the edits.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Everything goes with its automation and its case.
alter table automations drop constraint automations_trigger_check;
alter table automations add constraint automations_trigger_check check (
  jsonb_typeof(trigger) = 'object'
  and trigger->>'type' in ('schedule', 'once', 'code_push', 'document_created', 'document_edited', 'work_item_created', 'work_item_status',
                           'knowledge_file_added', 'feedback_created', 'test_case_created', 'test_case_edited', 'test_run_completed', 'bug_reported')
  and octet_length(trigger::text) <= 8192
);

create table automation_case_debounce (
  org_id uuid not null references organizations(id) on delete cascade,
  automation_id uuid not null,
  case_id uuid not null,
  last_edit_at timestamptz not null,
  last_run_at timestamptz,
  -- the deepest automation chain among the edits since the last run (the loop guard holds across the quiet period)
  chain_depth integer not null default 0 check (chain_depth >= 0),
  primary key (automation_id, case_id),
  foreign key (org_id, automation_id) references automations (org_id, id) on delete cascade,
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete cascade
);
create index automation_case_debounce_org_id_automation_id_idx on automation_case_debounce (org_id, automation_id);
create index automation_case_debounce_org_id_case_id_idx on automation_case_debounce (org_id, case_id);
alter table automation_case_debounce enable row level security;
alter table automation_case_debounce force row level security;
create policy org_isolation on automation_case_debounce
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on automation_case_debounce as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on automation_case_debounce as permissive for select to nexgile_backup using (true);
