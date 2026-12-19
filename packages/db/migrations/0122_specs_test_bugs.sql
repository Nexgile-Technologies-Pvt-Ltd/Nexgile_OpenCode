-- TST-5: bugs of a spec project (apps/platform-api/src/testing, docs/specs/tests.md#bugs). A bug records something
-- wrong that a test found, until the work that fixes it is done: filed from a result (a failed execution, with the
-- result in the same change), from an execution, from a run or on its own, then promoted to work items.
--
-- test_bugs: `BUG-<number>` per project, numbered in the order they are made (test_counters, kind `bug`). description
-- Markdown, 1 to 20,000 characters (required); title at most 300 characters, or empty (the web app shows the
-- description's first line). status: unresolved (new), planned (a work item is linked), declined (with
-- `declined_reason`, at most 2,000 characters; never changed by itself) or resolved (by a person, or by itself when
-- every live linked work item is done: `resolved_at`). `assignee_id` a project member who may write tests, or none;
-- `reporter_id` who filed it. `run_id`, `execution_id` and `case_id`: where it was filed from (each optional; null
-- when the run, execution or case goes for good). `evidence_ids`: the execution's evidence files when the bug was
-- filed (SPC-17's `spec_attachments` of target `test_execution`), linked, not copied: the bug shows those of them that
-- are still there. `source` and `source_ref` as test cases (person, agent, automation, mcp or api, and the MCP
-- client's name for `mcp`). `version` is what a change names (409 `version_conflict` otherwise). `deleted_at`: deleted
-- by a project admin; the bug leaves every list and its number is never used again.
--
-- test_bug_work_items: the work items a bug is planned in, `origin` linked (an existing item) or created (made from
-- the bug by Promote to work item). No foreign key to work_items: an item can be deleted (SPC-10 deletes the row),
-- and its link stays as a link to a deleted item, which no longer counts as live for the bug's resolution.
-- `work_item_number` keeps the item's number for the history.
--
-- test_bug_events: the history of a bug (one row per field a change touched, like test_case_events). Bugs take part
-- in test_comments (target_type test_bug) and in SPC-17's attachments (target test_bug, 20 a bug, a work item's
-- types).
--
-- People: assignee_id, reporter_id, created_by, actor_user_id and linked_by become null when the person is deleted
-- (OPS-07 keeps the bugs with the organisation). Tenant convention: org_id, row-level security enabled and forced,
-- the org_isolation, platform_roles and backup_read policies, indexes starting with org_id. Everything goes with its
-- organisation and project.

alter table test_counters drop constraint test_counters_kind_check;
alter table test_counters add constraint test_counters_kind_check check (kind in ('case', 'bug'));

create table test_bugs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  number integer not null check (number >= 1),
  title text not null default '' check (char_length(title) <= 300),
  description text not null check (char_length(description) between 1 and 20000),
  status text not null default 'unresolved' check (status in ('unresolved', 'planned', 'declined', 'resolved')),
  declined_reason text not null default '' check (char_length(declined_reason) <= 2000),
  assignee_id uuid references users(id) on delete set null,
  reporter_id uuid references users(id) on delete set null,
  run_id uuid,
  execution_id uuid,
  case_id uuid,
  evidence_ids uuid[] not null default '{}' check (cardinality(evidence_ids) <= 10),
  source text not null default 'person' check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  source_ref text check (char_length(source_ref) between 1 and 300),
  version integer not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  deleted_at timestamptz,
  check ((status = 'resolved') = (resolved_at is not null)),
  unique (org_id, id),
  unique (org_id, project_id, number),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references test_runs (org_id, id) on delete set null (run_id),
  foreign key (org_id, execution_id) references test_executions (org_id, id) on delete set null (execution_id),
  foreign key (org_id, case_id) references test_cases (org_id, id) on delete set null (case_id)
);
-- The list (live bugs, newest first) and its status filter.
create index test_bugs_project_idx on test_bugs (org_id, project_id, number desc) where deleted_at is null;
create index test_bugs_project_status_idx on test_bugs (org_id, project_id, status, number desc) where deleted_at is null;
-- A run's bugs (the run's Bugs view), an execution's and a case's.
create index test_bugs_run_idx on test_bugs (org_id, run_id, number desc) where run_id is not null and deleted_at is null;
create index test_bugs_execution_idx on test_bugs (org_id, execution_id) where execution_id is not null;
create index test_bugs_case_idx on test_bugs (org_id, case_id) where case_id is not null;
-- A person's bugs (the assignee and reporter filters, and what goes when they leave).
create index test_bugs_assignee_idx on test_bugs (org_id, assignee_id) where assignee_id is not null;
create index test_bugs_reporter_idx on test_bugs (org_id, reporter_id) where reporter_id is not null;
alter table test_bugs enable row level security;
alter table test_bugs force row level security;
create policy org_isolation on test_bugs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_bugs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_bugs as permissive for select to nexgile_backup using (true);

create table test_bug_work_items (
  org_id uuid not null,
  project_id uuid not null,
  bug_id uuid not null,
  work_item_id uuid not null,
  work_item_number integer not null check (work_item_number >= 1),
  origin text not null check (origin in ('linked', 'created')),
  linked_by uuid references users(id) on delete set null,
  linked_at timestamptz not null default now(),
  primary key (org_id, bug_id, work_item_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, bug_id) references test_bugs (org_id, id) on delete cascade
);
-- The bugs of a work item (the resolution when it is done, canceled or deleted; the item's page).
create index test_bug_work_items_item_idx on test_bug_work_items (org_id, work_item_id);
alter table test_bug_work_items enable row level security;
alter table test_bug_work_items force row level security;
create policy org_isolation on test_bug_work_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_bug_work_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_bug_work_items as permissive for select to nexgile_backup using (true);

create table test_bug_events (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  bug_id uuid not null,
  actor_user_id uuid references users(id) on delete set null,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api', 'system')),
  source_ref text check (char_length(source_ref) between 1 and 300),
  field text not null check (field ~ '^[a-z][a-zA-Z_]{0,39}$'),
  old jsonb check (old is null or pg_column_size(old) <= 4096),
  new jsonb check (new is null or pg_column_size(new) <= 4096),
  at timestamptz not null default now(),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, bug_id) references test_bugs (org_id, id) on delete cascade
);
create index test_bug_events_bug_idx on test_bug_events (org_id, bug_id, at, id);
alter table test_bug_events enable row level security;
alter table test_bug_events force row level security;
create policy org_isolation on test_bug_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on test_bug_events as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on test_bug_events as permissive for select to nexgile_backup using (true);

-- A bug's discussion is TST-1's test_comments, and its files SPC-17's attachments (no document, like a work item's).
alter table test_comments drop constraint test_comments_target_type_check;
alter table test_comments add constraint test_comments_target_type_check check (target_type in ('test_case', 'test_bug'));
alter table spec_attachments drop constraint spec_attachments_target_type_check;
alter table spec_attachments add constraint spec_attachments_target_type_check check (target_type in ('document', 'comment', 'work_item', 'test_case', 'test_execution', 'test_bug'));
alter table spec_attachments drop constraint spec_attachments_check;
alter table spec_attachments add constraint spec_attachments_check check ((target_type in ('work_item', 'test_case', 'test_execution', 'test_bug')) = (document_id is null));
