-- CWK-6 (#1920): the labels that start the coding agent on a work item (apps/platform-api/src/automations/label-starts/,
-- docs/specs/automations.md#build-it).
--
-- work_item_label_starts: one row for each time the label of an automation that builds items was put on an item
-- (`activity_id`, the event). `label` as it is on the item. `asked_by`: who put it on, null for an account of a tracker that
-- nobody is linked to; `asked_in`: the kind of that tracker. `state`: it waits, runs, was refused, was withdrawn (the label was
-- taken off before it started) or its run is over. `reason`: what it waits for, or why it was refused. `details`: the numbers of
-- the limit it waits for (`used`, `max`), or what the item lacks (`missing`); ids, keys and counts, and names of repositories.
-- `room_at`: when there may be room again. `run_id`: the automation's run. An item is started by one label at a time.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Rows go with their item, automation or run.
--
-- tracker_links.labeled_by: who put which label on the ticket in its tracker, as a webhook said (`{"build it": {"account": "…",
-- "at": "…"}}`), until the label is taken over.
--
-- automations_trigger_check: the trigger `work_item_labeled`. Expand only: one new table, one new column, one more value.

create table work_item_label_starts (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  automation_id uuid not null,
  item_id uuid not null,
  activity_id bigint not null,
  label text not null check (char_length(label) between 1 and 64),
  asked_by uuid references users(id) on delete set null,
  asked_in text check (asked_in in ('jira_cloud', 'jira_datacenter', 'azure_devops', 'github_issues', 'gitlab_issues')),
  state text not null check (state in ('waiting', 'running', 'refused', 'withdrawn', 'ended')),
  reason text check (reason ~ '^[a-z][a-z_]{0,39}$'),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 20000),
  room_at timestamptz,
  run_id uuid,
  asked_at timestamptz not null,
  updated_at timestamptz not null default now(),
  check (state <> 'running' or run_id is not null),
  unique (org_id, automation_id, activity_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, automation_id) references automations (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references work_items (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references automation_runs (org_id, id) on delete cascade
);
create unique index work_item_label_starts_one_idx on work_item_label_starts (org_id, item_id) where state in ('waiting', 'running');
create index work_item_label_starts_item_idx on work_item_label_starts (org_id, item_id, asked_at desc, id desc);
create index work_item_label_starts_line_idx on work_item_label_starts (org_id, automation_id, asked_at, id) where state in ('waiting', 'running');
create index work_item_label_starts_run_idx on work_item_label_starts (org_id, run_id) where run_id is not null;
create index work_item_label_starts_project_idx on work_item_label_starts (org_id, project_id);
create index work_item_label_starts_asked_by_idx on work_item_label_starts (asked_by) where asked_by is not null;
alter table work_item_label_starts enable row level security;
alter table work_item_label_starts force row level security;
create policy org_isolation on work_item_label_starts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_item_label_starts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on work_item_label_starts as permissive for select to nexgile_backup using (true);
create policy area_limit on work_item_label_starts as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.work_items w where w.org_id = work_item_label_starts.org_id and w.id = work_item_label_starts.item_id));

-- an open page of the item hears that it waits, moved up or started nothing (migration 0471; the project's id alone)
create trigger work_item_label_starts_at_work_new after insert on work_item_label_starts for each row execute function agents_at_work_changed();
create trigger work_item_label_starts_at_work after update of state, reason, room_at on work_item_label_starts for each row
  when ((old.state, old.reason, old.room_at) is distinct from (new.state, new.reason, new.room_at)) execute function agents_at_work_changed();

alter table tracker_links add column labeled_by jsonb not null default '{}'::jsonb;
-- added not valid and then validated, so that writers wait for the catalogue change only
alter table tracker_links add constraint tracker_links_labeled_by_check check (jsonb_typeof(labeled_by) = 'object' and octet_length(labeled_by::text) <= 16384) not valid;
alter table tracker_links validate constraint tracker_links_labeled_by_check;

alter table automations drop constraint automations_trigger_check;
alter table automations add constraint automations_trigger_check check (
  jsonb_typeof(trigger) = 'object'
  and trigger->>'type' in ('schedule', 'once', 'code_push', 'document_created', 'document_edited', 'work_item_created', 'work_item_status',
                           'work_item_labeled', 'knowledge_file_added', 'knowledge_file_changed', 'feedback_created', 'test_case_created',
                           'test_case_edited', 'test_run_completed', 'bug_reported', 'review_requested', 'phase_approved', 'phase_reopened',
                           'release_frozen')
  and octet_length(trigger::text) <= 8192
) not valid;
alter table automations validate constraint automations_trigger_check;
