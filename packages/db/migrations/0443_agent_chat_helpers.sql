-- LIV-3: the helpers of an answer of Ask the agent (apps/platform-api/src/specs/agent-chat/helpers.ts,
-- docs/specs/ask-the-agent.md#helpers).
--
-- spec_agent_chat_helpers: one row for each helper the agent asked for an answer, in the order it asked them (`position`, from 1).
-- `title` is what the helper looks into and `result` what it told the agent, both in the agent's words: only the owner of the chat
-- reads them. `reason` says why it ended as it did (null: it simply finished), `cost_usd` is its part of the answer's cost,
-- `stopped_by` the person who stopped it. `seq` is the answer's `seq` when the row last changed: a stream that comes back gets the
-- helper as it is now.
--
-- spec_agent_chat_messages.helpers_seq: the `seq` of the last change of a helper (null: the answer has none).
-- spec_agent_chat_steps.helper: the position of the helper whose step it is (null: the agent's own).
-- oauth_tokens.agent_chat_helper: the token of the helpers of a chat turn. The Specs MCP server gives it the tools that read, whatever
-- else the turn may do (apps/platform-api/src/mcp/agent-turn.ts).
--
-- Helpers go with their answer, and so with the chat. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles, backup_read and area_limit policies.
-- Expand only: a new table, and columns that the release before this one leaves alone.
create table spec_agent_chat_helpers (
  org_id uuid not null references organizations(id) on delete cascade,
  message_id uuid not null,
  position integer not null check (position between 1 and 99),
  title text not null check (char_length(title) between 1 and 120),
  state text not null check (state in ('waiting', 'running', 'done', 'failed', 'stopped')),
  reason text check (reason in ('person', 'answer', 'cost', 'time', 'memory', 'empty', 'error')),
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  result text check (char_length(result) between 1 and 20000),
  stopped_by uuid references users(id) on delete set null,
  seq integer not null check (seq >= 1),
  started_at timestamptz,
  ended_at timestamptz,
  primary key (org_id, message_id, position),
  check ((state in ('waiting', 'running')) = (ended_at is null)),
  check (state <> 'running' or started_at is not null),
  foreign key (org_id, message_id) references spec_agent_chat_messages (org_id, id) on delete cascade
);

alter table spec_agent_chat_helpers enable row level security;
alter table spec_agent_chat_helpers force row level security;
create policy org_isolation on spec_agent_chat_helpers using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_agent_chat_helpers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_agent_chat_helpers as permissive for select to nexgile_backup using (true);
create policy area_limit on spec_agent_chat_helpers as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from public.spec_agent_chat_messages parent where parent.org_id = spec_agent_chat_helpers.org_id and parent.id = spec_agent_chat_helpers.message_id));

alter table spec_agent_chat_messages add column helpers_seq integer check (helpers_seq >= 1);
alter table spec_agent_chat_steps add column helper integer check (helper between 1 and 99);
alter table oauth_tokens add column agent_chat_helper boolean not null default false check (not agent_chat_helper or agent_chat_id is not null);
