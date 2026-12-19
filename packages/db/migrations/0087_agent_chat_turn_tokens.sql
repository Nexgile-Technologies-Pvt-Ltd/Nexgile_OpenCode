-- AGT-2.1: an Ask the agent turn's token knows its turn.
--
-- With the kill switch `specs.agent_writes` on, `issueInternalAgentToken` gives a chat turn a `specs:read specs:write`
-- token of the first-party client `nexgile-specs-agent`. The Specs MCP server records what that token writes with
-- source `agent` and the turn as its reference (the chat and the answer), and lets it write only in the chat's
-- project while the answer streams. The turn is stored with the token, so any platform-api instance knows it.
--
-- Additive: three nullable columns, null for every other token. They are set together or not at all.
alter table oauth_tokens
  add column agent_chat_org_id uuid,
  add column agent_chat_id uuid,
  add column agent_chat_message_id uuid,
  add constraint oauth_tokens_agent_chat_check check (
    (agent_chat_org_id is null and agent_chat_id is null and agent_chat_message_id is null)
    or (agent_chat_org_id is not null and agent_chat_id is not null and agent_chat_message_id is not null)
  );
