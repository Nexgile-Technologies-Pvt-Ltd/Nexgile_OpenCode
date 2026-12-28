-- LIV-1: what the agent did while it worked on an answer of Ask the agent (apps/platform-api/src/specs/agent-chat/steps.ts,
-- docs/specs/ask-the-agent.md#what-the-agent-does).
--
-- spec_agent_chat_steps: one row for each step of an answer, in its order (`position`, from 1; the first 400 are kept). `tool` is
-- the tool's name, `kind` what it is to the person. The target is an id, or a file of a connected repository with its path, the
-- line the agent read from and the commit (once the answer ended): its title is looked up for whoever reads the step, with their
-- rights then. Nothing the agent passed to a tool and nothing a tool answered is here. `started_seq` and `ended_seq` are the
-- answer's `seq` when the step started and ended: a stream that comes back goes on after the last one it had. A step that went on
-- when the answer ended is 'stopped'.
--
-- spec_agent_chat_messages: `todo` is the agent's to-do list as it is now ({ lines: [{ id, words, state }], more }), `todo_seq` the
-- `seq` of its last change; `steps_seq` that of the last step that started or ended; `step_count` counts every step, also those
-- that are not kept.
--
-- Steps go with their answer, and so with the chat. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles, backup_read and area_limit policies.
-- Expand only: a new table, and columns that the release before this one leaves alone.
create table spec_agent_chat_steps (
  org_id uuid not null references organizations(id) on delete cascade,
  message_id uuid not null,
  position integer not null check (position >= 1),
  kind text not null check (kind in ('read', 'search', 'code', 'write', 'ask', 'other')),
  tool text not null check (char_length(tool) between 1 and 60),
  target_kind text check (char_length(target_kind) between 1 and 40),
  target_id uuid,
  target_path text check (char_length(target_path) between 1 and 1000),
  target_line integer check (target_line >= 1),
  target_commit text check (target_commit ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  state text not null check (state in ('running', 'done', 'failed', 'stopped')),
  started_seq integer not null check (started_seq >= 1),
  ended_seq integer check (ended_seq > started_seq),
  started_at timestamptz not null,
  ended_at timestamptz,
  primary key (org_id, message_id, position),
  check ((target_kind is null) = (target_id is null)),
  check (target_path is null or target_kind is not distinct from 'code'),
  check ((state = 'running') = (ended_at is null)),
  check ((ended_at is null) = (ended_seq is null)),
  foreign key (org_id, message_id) references spec_agent_chat_messages (org_id, id) on delete cascade
);

alter table spec_agent_chat_steps enable row level security;
alter table spec_agent_chat_steps force row level security;
create policy org_isolation on spec_agent_chat_steps using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_agent_chat_steps as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_agent_chat_steps as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_agent_chat_steps as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from public.spec_agent_chat_messages parent where parent.org_id = spec_agent_chat_steps.org_id and parent.id = spec_agent_chat_steps.message_id));

alter table spec_agent_chat_messages
  add column todo jsonb check (todo is null or (jsonb_typeof(todo) = 'object' and length(todo::text) <= 64000)),
  add column todo_seq integer check (todo_seq >= 1),
  add column steps_seq integer check (steps_seq >= 1),
  add column step_count integer not null default 0 check (step_count >= 0);
