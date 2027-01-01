-- AUT-4 (#2351): "Only when …": what comes in for a task of Cowork is looked at before it starts a run (docs/cloud/start-a-task.md, "Only when").
--
-- cowork_task_checks: the check of a task, none for one that every message starts. kind `sentence`: a small model says yes or no to it, asked by the
-- platform while the workspace sleeps; model: null for the smallest one that is offered. kind `script`: a file in the workspace that gets the event and
-- answers; network: it may reach the network. not_sure, failed: what happens then: `run`, `skip`, or `ask` a person; a check that failed never starts a run.
-- month_usd: what the answers of a calendar month may cost at most. version: goes up with each change, so that of two people who change it at the
-- same time the second is told. since, decided, turned: how many messages it decided since what it asks was changed, and how many of these a person
-- decided otherwise. spent_month, spent_usd: what the answers cost in that month (UTC).
-- held_by, held_until, next_at, problem: which server asks now, when the next try is, and what it waits for.
-- asks_told_at, failed_told_at: when the owner of the workspace heard last of questions that wait, and of answers that fail.
--
-- cowork_task_messages.check_answer: `yes`, `no`, `unsure` or `failed`; null: it was not asked. check_reason: in the words of the model or of the
-- script. check_problem: why it failed. check_result: what the script worked out, for the run. check_usd: what the answer cost. checked_at: when it said so. decided_by,
-- decided_at: the person who said that it runs, or that it does not. check_tries: how often its model did not answer. mark_hash: SHA-256 of the
-- mark of an event of GitHub, which the workspace may see by itself and a trigger here too: it starts the task once.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Everything
-- goes with its task. Expand only: a new table and new columns, empty for what is there, which the release before does not name.
create table cowork_task_checks (
  org_id uuid not null,
  workspace_id uuid not null,
  task_id text not null,
  kind text not null check (kind in ('sentence', 'script')),
  sentence text check (char_length(sentence) between 1 and 1000),
  model text check (char_length(model) between 1 and 200),
  script text check (char_length(script) between 1 and 300),
  network boolean not null default false,
  not_sure text not null check (not_sure in ('run', 'skip', 'ask')),
  failed text not null check (failed in ('skip', 'ask')),
  month_usd numeric(12, 6) check (month_usd >= 0),
  version integer not null default 1 check (version >= 1),
  made_by uuid references users(id) on delete set null,
  made_at timestamptz not null,
  since timestamptz not null,
  decided integer not null default 0 check (decided >= 0),
  turned integer not null default 0 check (turned >= 0),
  spent_month date,
  spent_usd numeric(12, 6) not null default 0 check (spent_usd >= 0),
  held_by uuid,
  held_until timestamptz,
  next_at timestamptz,
  problem text check (problem ~ '^[a-z][a-z_]{0,31}$'),
  asks_told_at timestamptz,
  failed_told_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, workspace_id, task_id),
  foreign key (org_id, workspace_id, task_id) references cowork_tasks (org_id, workspace_id, task_id) on delete cascade,
  check ((kind = 'sentence') = (sentence is not null)),
  check ((kind = 'script') = (script is not null)),
  check ((held_by is null) = (held_until is null))
);
create index cowork_task_checks_person on cowork_task_checks (made_by);
alter table cowork_task_checks enable row level security;
alter table cowork_task_checks force row level security;
create policy org_isolation on cowork_task_checks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_task_checks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_task_checks as permissive for select to nexgile_backup using (true);
create policy guest_limit on cowork_task_checks as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table cowork_task_messages
  add column check_answer text check (check_answer in ('yes', 'no', 'unsure', 'failed')),
  add column check_reason text check (char_length(check_reason) between 1 and 300),
  add column check_problem text check (check_problem ~ '^[a-z][a-z_]{0,31}$'),
  add column check_result jsonb check (jsonb_typeof(check_result) = 'object' and octet_length(check_result::text) <= 65536),
  add column check_usd numeric(12, 6) check (check_usd >= 0),
  add column checked_at timestamptz,
  add column check_tries smallint not null default 0 check (check_tries >= 0),
  add column decided_by uuid references users(id) on delete set null,
  add column decided_at timestamptz,
  add column mark_hash text check (mark_hash ~ '^[0-9a-f]{64}$');
