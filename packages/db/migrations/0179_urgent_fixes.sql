-- IMP-5 (#1028): urgent fixes, and the spec each still owes (apps/platform-api/src/specs/urgent-fixes/).
--
-- urgent_fixes: one row for each fix that went live, or goes live, before its spec. `body` is the one line somebody
-- wrote at night, or the title of a pull request that carried the project's label (`origin` `label`, `pr_author` its
-- author's login). `work_item_id` is the bug made for it. The debt is `owner_user_id` and `due_on`; `state` is `open`
-- until a person says it is paid (`done`: a test case, a test file of the pull request, or why there is no test) or
-- that it was no urgent fix (`withdrawn`, with a reason). The project's settings for it (the label, the working days,
-- how many may be open) are `spec_projects.settings.urgentFixes`.
--
-- The pull request is `repository_id` and `pr_number`, with what its host said last (`pr_state`, `merged_at`). One pull
-- request is one urgent fix of a project, a withdrawn one too: its label does not record it again.
--
-- The draft is what the agent wrote from the difference once the pull request was merged: `draft_state`, the agent job
-- (its suggestions are the ones the debt waits for), why there is none, and `draft` (what changed for the people who
-- use the product, the rules it touches, the test files), which an audit reads long after the job's own report is gone.
--
-- `owner_reminded_on` and `admins_reminded_on` are the days the reminders of this due date went out; a new date clears
-- them. A deleted project takes its rows; a deleted person, work item, repository or test case leaves the row
-- (`set null`). Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and
-- backup_read policies. Expand only: one new table that nothing before this release reads.
create table urgent_fixes (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  body text not null check (char_length(body) between 1 and 300),
  origin text not null check (origin in ('person', 'label')),
  recorded_by uuid references users(id) on delete set null,
  recorded_at timestamptz not null,
  work_item_id uuid references work_items(id) on delete set null,
  repository_id uuid references repositories(id) on delete set null,
  pr_number int check (pr_number > 0),
  pr_url text check (char_length(pr_url) <= 1000),
  pr_author text check (char_length(pr_author) <= 200),
  pr_state text check (pr_state in ('open', 'closed', 'merged')),
  merged_at timestamptz,
  owner_user_id uuid references users(id) on delete set null,
  due_on date not null,
  owner_reminded_on date,
  admins_reminded_on date,
  draft_state text check (draft_state in ('waiting', 'started', 'ready', 'failed')),
  draft_reason text check (char_length(draft_reason) <= 80),
  draft_job_id uuid references agent_jobs(id) on delete set null,
  draft_at timestamptz,
  draft jsonb check (draft is null or octet_length(draft::text) <= 262144),
  state text not null default 'open' check (state in ('open', 'done', 'withdrawn')),
  closed_at timestamptz,
  closed_by uuid references users(id) on delete set null,
  test_case_id uuid references test_cases(id) on delete set null,
  test_path text check (char_length(test_path) between 1 and 300),
  no_test_reason text check (char_length(no_test_reason) between 1 and 1000),
  close_note text check (char_length(close_note) between 1 and 1000),
  version int not null default 1 check (version >= 1),
  updated_at timestamptz not null,
  unique (org_id, id),
  check ((state = 'open') = (closed_at is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index urgent_fixes_project_idx on urgent_fixes (org_id, project_id, recorded_at desc, id desc);
create unique index urgent_fixes_pull_request_key on urgent_fixes (org_id, project_id, repository_id, pr_number) where repository_id is not null and pr_number is not null;
create index urgent_fixes_open_idx on urgent_fixes (org_id, project_id, due_on) where state = 'open';
create index urgent_fixes_work_item_idx on urgent_fixes (work_item_id) where work_item_id is not null;
create index urgent_fixes_repository_idx on urgent_fixes (repository_id) where repository_id is not null;
create index urgent_fixes_draft_job_idx on urgent_fixes (draft_job_id) where draft_job_id is not null;
create index urgent_fixes_owner_idx on urgent_fixes (owner_user_id) where owner_user_id is not null;
create index urgent_fixes_recorded_by_idx on urgent_fixes (recorded_by) where recorded_by is not null;
create index urgent_fixes_closed_by_idx on urgent_fixes (closed_by) where closed_by is not null;
create index urgent_fixes_test_case_idx on urgent_fixes (test_case_id) where test_case_id is not null;
alter table urgent_fixes enable row level security;
alter table urgent_fixes force row level security;
create policy org_isolation on urgent_fixes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on urgent_fixes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on urgent_fixes as permissive for select to nexgile_backup using (true);
