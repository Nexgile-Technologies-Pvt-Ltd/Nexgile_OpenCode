-- GRN-7: Plan first in Ask the agent (apps/platform-api/src/specs/agent-chat/service.ts and turns.ts).
--
-- - spec_agent_chat_messages.plan_only: true on a person's question sent with Plan first and on the answer to it. That
--   answer's turn gets a token that reads only (`specs:read`), whatever the skill: every write tool is refused with
--   `insufficient_scope`, and the answer ends with options and a question card. The answers to that card start a turn
--   that may write (their message is never plan_only). False on every other message.
--
-- A new column with a constant default: the release before this one never reads it, and writes false by default.
alter table spec_agent_chat_messages add column if not exists plan_only boolean not null default false;
