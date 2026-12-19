-- migrate: no-transaction
-- AGT-9: a chat's waiting messages (0140's `queued` and `steering` person messages), oldest first, for the turn that
-- starts the next one when an answer ends (apps/platform-api/src/specs/agent-chat/queue.ts). Built concurrently on the
-- existing table, so writes to chat messages go on during the build; dropped first, because a failed build leaves an
-- invalid index and the file runs again from the top.
drop index concurrently if exists spec_agent_chat_messages_waiting_idx;
create index concurrently spec_agent_chat_messages_waiting_idx
  on spec_agent_chat_messages (org_id, chat_id, queued_at, id) where status in ('queued', 'steering');
