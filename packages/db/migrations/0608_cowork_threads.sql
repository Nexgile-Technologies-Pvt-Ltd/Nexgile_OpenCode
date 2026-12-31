-- DOR-1 (#2306): threads of Cowork that somebody starts from outside the app (docs/cloud/threads-from-outside.md,
-- apps/platform-api/src/cowork/threads): with an API token, from another AI tool, a chat program, a comment or the terminal.
--
-- cowork_threads: one row for each. door, door_key: where it came from and the key that the door gave it; the same key again is the
--   same thread. acts_for: the person it works for; is_service: a token of the organisation started it for them; token_id: that token
--   (no foreign key: the row stays when the token goes). from_name, from_url: the token, channel or tool, and a page to go back to.
--   task, context: what was asked, only until the runner has it, then null. workspace_choice: how the workspace was found.
--   state, state_at: what a caller relies on; waits_for: what a queued one waits for; pause: its AI model does not answer now.
--   question, report: what the thread asks and what it said last, secrets masked. error_code, error_message: why it did not start or
--   ended. runner_project_id, runner_project_slug, runner_thread_id: what it is on the runner. budget_usd: with what a person approved
--   on top. stop_asked_at: the runner has to be told to stop it. work_job, work_job_at: the job that is at the runner with it now, so
--   that its start and its messages go one after the other. is_followed: false once the person lost the workspace: what others do
--   with the thread afterwards is their own work. last_event_at: the runner's time of the last change that was taken; heard_at: ours,
--   of the last time that the runner said how it stands.
-- cowork_thread_changes: each state it was in, with its time.
-- cowork_thread_messages: later messages from outside, n in their order. text: only until the thread has it, then null.
-- cowork_thread_files: pictures and files that came along, only until the thread has them, then the row goes.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- indexes starting with org_id. Everything goes with the thread, and the thread with its workspace and its organisation. A person who is
-- deleted is null from then on. Expand only.
create table cowork_threads (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  repository_id uuid,
  acts_for uuid references users(id) on delete set null,
  door text not null check (door ~ '^[a-z][a-z0-9_]{0,29}$'),
  door_key text not null check (char_length(door_key) between 1 and 300),
  is_service boolean not null default false,
  token_id uuid,
  from_name text check (char_length(from_name) between 1 and 100),
  from_url text check (char_length(from_url) between 1 and 2000),
  title text not null check (char_length(title) between 1 and 80),
  task text check (char_length(task) between 1 and 50000),
  context jsonb check (jsonb_typeof(context) = 'array' and octet_length(context::text) <= 1048576),
  workspace_choice text not null check (workspace_choice in ('named', 'holds_repository', 'made')),
  permission_mode text not null default 'guarded' check (permission_mode in ('safe', 'ask', 'guarded')),
  open_pull_request boolean not null default true,
  base_branch text check (char_length(base_branch) between 1 and 255),
  sources text[] check (cardinality(sources) <= 100),
  budget_usd numeric(10, 2) not null check (budget_usd > 0),
  spent_usd numeric(10, 4) not null default 0 check (spent_usd >= 0),
  state text not null check (state in ('queued', 'starting', 'working', 'needs_you', 'finished', 'failed', 'stopped')),
  state_at timestamptz not null default now(),
  waits_for text check (waits_for in ('active_runs', 'workspace', 'threads')),
  pause text check (pause in ('ai_limit', 'ai_failed')),
  question jsonb check (jsonb_typeof(question) = 'object' and octet_length(question::text) <= 16384),
  report text check (char_length(report) <= 4000),
  error_code text check (error_code ~ '^[a-z][a-z0-9_]{0,39}$'),
  error_message text check (char_length(error_message) <= 2000),
  runner_project_id text check (char_length(runner_project_id) between 1 and 200),
  runner_project_slug text check (char_length(runner_project_slug) between 1 and 100),
  runner_thread_id text check (char_length(runner_thread_id) between 1 and 200),
  branch text check (char_length(branch) between 1 and 300),
  pr_url text check (char_length(pr_url) between 1 and 2000),
  pr_number integer check (pr_number > 0),
  pr_state text check (pr_state in ('open', 'draft', 'merged', 'closed')),
  pr_checks text check (pr_checks in ('none', 'pending', 'passing', 'failing')),
  stopped_by uuid references users(id) on delete set null,
  stop_asked_at timestamptz,
  work_job uuid,
  work_job_at timestamptz,
  is_followed boolean not null default true,
  version integer not null default 1 check (version >= 1),
  last_event_at timestamptz,
  heard_at timestamptz,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((state in ('finished', 'failed', 'stopped')) = (ended_at is not null)),
  check ((pr_url is null) = (pr_number is null)),
  unique (org_id, id),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete set null (repository_id)
);
create unique index cowork_threads_door_key_idx on cowork_threads (org_id, door, door_key);
create index cowork_threads_newest_idx on cowork_threads (org_id, created_at desc, id desc);
create index cowork_threads_workspace_idx on cowork_threads (org_id, workspace_id, created_at desc, id desc);
create index cowork_threads_person_idx on cowork_threads (org_id, acts_for, created_at desc) where acts_for is not null;
create index cowork_threads_token_idx on cowork_threads (org_id, token_id, created_at) where token_id is not null;
create index cowork_threads_open_idx on cowork_threads (org_id, state) where state in ('queued', 'starting', 'working', 'needs_you');
create index cowork_threads_ended_idx on cowork_threads (org_id, ended_at) where ended_at is not null;
create index cowork_threads_repository_idx on cowork_threads (org_id, repository_id) where repository_id is not null;
create index cowork_threads_acts_for_idx on cowork_threads (acts_for) where acts_for is not null;
create index cowork_threads_stopped_by_idx on cowork_threads (stopped_by) where stopped_by is not null;
alter table cowork_threads enable row level security;
alter table cowork_threads force row level security;
create policy org_isolation on cowork_threads
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_threads as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_threads as permissive for select to nexgile_backup using (true);

create table cowork_thread_changes (
  org_id uuid not null,
  thread_id uuid not null,
  n integer not null check (n >= 1),
  state text not null check (state in ('queued', 'starting', 'working', 'needs_you', 'finished', 'failed', 'stopped')),
  error_code text check (error_code ~ '^[a-z][a-z0-9_]{0,39}$'),
  at timestamptz not null,
  primary key (org_id, thread_id, n),
  foreign key (org_id, thread_id) references cowork_threads (org_id, id) on delete cascade
);
alter table cowork_thread_changes enable row level security;
alter table cowork_thread_changes force row level security;
create policy org_isolation on cowork_thread_changes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_thread_changes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_thread_changes as permissive for select to nexgile_backup using (true);

create table cowork_thread_messages (
  id uuid primary key,
  org_id uuid not null,
  thread_id uuid not null,
  n integer not null check (n >= 1),
  door text not null check (door ~ '^[a-z][a-z0-9_]{0,29}$'),
  door_key text not null check (char_length(door_key) between 1 and 300),
  sent_by uuid references users(id) on delete set null,
  is_service boolean not null default false,
  token_id uuid,
  from_name text check (char_length(from_name) between 1 and 100),
  text text check (char_length(text) between 1 and 50000),
  state text not null default 'waiting' check (state in ('waiting', 'taken', 'refused')),
  -- What became of it on the runner: steered, resumed, added, budget (it waits until a person approves more).
  how text check (how ~ '^[a-z][a-z0-9_]{0,39}$'),
  error_code text check (error_code ~ '^[a-z][a-z0-9_]{0,39}$'),
  created_at timestamptz not null default now(),
  taken_at timestamptz,
  check ((state = 'waiting') = (taken_at is null)),
  check (state <> 'waiting' or text is not null),
  unique (org_id, id),
  unique (org_id, thread_id, n),
  foreign key (org_id, thread_id) references cowork_threads (org_id, id) on delete cascade
);
create unique index cowork_thread_messages_key_idx on cowork_thread_messages (org_id, thread_id, door, door_key);
create index cowork_thread_messages_sent_by_idx on cowork_thread_messages (sent_by) where sent_by is not null;
alter table cowork_thread_messages enable row level security;
alter table cowork_thread_messages force row level security;
create policy org_isolation on cowork_thread_messages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_thread_messages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_thread_messages as permissive for select to nexgile_backup using (true);

create table cowork_thread_files (
  id uuid primary key,
  org_id uuid not null,
  thread_id uuid not null,
  -- Null: it came with the start.
  message_id uuid,
  n integer not null check (n between 0 and 99),
  name text not null check (char_length(name) between 1 and 200),
  media_type text not null check (char_length(media_type) between 1 and 100),
  bytes bytea not null check (octet_length(bytes) between 1 and 5242880),
  created_at timestamptz not null default now(),
  foreign key (org_id, thread_id) references cowork_threads (org_id, id) on delete cascade,
  foreign key (org_id, message_id) references cowork_thread_messages (org_id, id) on delete cascade
);
create index cowork_thread_files_thread_idx on cowork_thread_files (org_id, thread_id, n);
create index cowork_thread_files_message_idx on cowork_thread_files (org_id, message_id) where message_id is not null;
alter table cowork_thread_files enable row level security;
alter table cowork_thread_files force row level security;
create policy org_isolation on cowork_thread_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_thread_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_thread_files as permissive for select to nexgile_backup using (true);
