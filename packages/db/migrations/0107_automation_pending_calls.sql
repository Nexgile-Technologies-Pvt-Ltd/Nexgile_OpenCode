-- AUTO-1.2: an `agent_prompt` run's tool calls that wait for a person (the tool set to Confirm).
--
-- automation_runs.status may now be `waiting`: the run's answer ended and some of its calls wait for approval. The run
-- goes on (`running` again) with a new turn of its chat once none waits, and ends `canceled` / `approval_expired` when
-- one waited 7 days.
--
-- automation_pending_calls: one row per call the agent made of a Confirm tool during a run's turn.
--   run_id: the run (the rows go with it: 90 days, or when its automation is deleted).
--   chat_id, message_id: the run's chat and the agent's answer that made the call (no foreign key: the chat is the
--   run-as person's and may be deleted; the approved call is still attributed to that answer).
--   tool, arguments: the call as the agent made it, checked against the tool's input schema (customer content: a quote
--   of a document, the text of a suggestion or a comment).
--   reason: the agent's `note` of the call (why), when the tool has one.
--   status: pending, approving (the call runs now), approved, failed (the tool refused it when it ran), rejected,
--   expired, canceled (the run ended first).
--   result: what the tool answered when it ran (`{ code, text }`: its code and its short Markdown answer), passed on
--   to the agent; note: what the person who rejected it told the agent.
--   decided_by: who approved or rejected it (null once that person's account is deleted).
--   expires_at: 7 days after the call.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: a wider check on automation_runs and a new table.
alter table automation_runs drop constraint automation_runs_status_check;
alter table automation_runs add constraint automation_runs_status_check check (
  status in ('queued', 'running', 'waiting', 'succeeded', 'failed', 'skipped', 'canceled')
);

create table automation_pending_calls (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  run_id uuid not null,
  chat_id uuid not null,
  message_id uuid not null,
  tool text not null check (tool ~ '^[a-z][a-z0-9_]{0,63}$'),
  arguments jsonb not null check (jsonb_typeof(arguments) = 'object' and octet_length(arguments::text) <= 65536),
  reason text check (char_length(reason) <= 4000),
  status text not null check (status in ('pending', 'approving', 'approved', 'failed', 'rejected', 'expired', 'canceled')),
  result jsonb check (result is null or (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 16384)),
  note text check (char_length(note) <= 1000),
  decided_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  decided_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, run_id) references automation_runs (org_id, id) on delete cascade
);
-- A run's calls, in the order the agent made them (the run's page, the continuation).
create index automation_pending_calls_org_id_run_id_idx on automation_pending_calls (org_id, run_id, created_at, id);
-- The calls that still wait (AUTO-3's Needs attention, the expiry).
create index automation_pending_calls_open_idx on automation_pending_calls (org_id, expires_at) where status in ('pending', 'approving');
alter table automation_pending_calls enable row level security;
alter table automation_pending_calls force row level security;
create policy org_isolation on automation_pending_calls
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on automation_pending_calls as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on automation_pending_calls as permissive for select to nexgile_backup using (true);
