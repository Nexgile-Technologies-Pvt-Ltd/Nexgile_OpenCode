-- AUTO-1.1: an automation action that runs the project agent with a prompt (`agent_prompt`).
--
-- automations.action may now be `{ type: 'agent_prompt', instructions, tools }` (AutomationAction of
-- packages/platform-client/src/automations.ts): the instructions (customer content, at most 8,000 characters) and each
-- Specs tool of the project agent set to allow, confirm or deny.
--
-- A run of it is a chat of the project agent (spec_agent_chats), owned by the run-as person and marked as the
-- automation's:
--   automation_id: the automation; null for a chat a person started, and once the automation is deleted (the chat stays
--   the person's).
--   automation_run_id: the run; null once the run is deleted (after 90 days) or its automation is.
--   automation_message_id: the agent's answer of the run's turn (no foreign key: it is a message of this chat). The
--   Specs MCP server knows by it that a call comes from the automation's turn, with the run's tools and the source
--   `automation`; a later turn a person starts in the chat is theirs. It stays when the automation is deleted, so that
--   turn never acts as the person's own.
-- The run keeps the chat and the answer in automation_runs.thread_ref (`agentChatId`, `agentChatMessageId`).
--
-- Expand only: three nullable columns, an index, and a wider check of the action's type.
alter table spec_agent_chats
  add column automation_id uuid,
  add column automation_run_id uuid,
  add column automation_message_id uuid,
  add constraint spec_agent_chats_automation_fk foreign key (org_id, automation_id) references automations (org_id, id) on delete set null (automation_id),
  add constraint spec_agent_chats_automation_run_fk foreign key (org_id, automation_run_id) references automation_runs (org_id, id) on delete set null (automation_run_id),
  add constraint spec_agent_chats_automation_check check (automation_run_id is null or automation_message_id is not null);

create index spec_agent_chats_automation_idx on spec_agent_chats (org_id, automation_id) where automation_id is not null;
create index spec_agent_chats_automation_run_idx on spec_agent_chats (org_id, automation_run_id) where automation_run_id is not null;

alter table automations drop constraint automations_action_check;
alter table automations add constraint automations_action_check check (
  jsonb_typeof(action) = 'object' and action->>'type' in ('agent_job', 'cloud_task', 'webhook', 'agent_prompt') and octet_length(action::text) <= 65536
);
