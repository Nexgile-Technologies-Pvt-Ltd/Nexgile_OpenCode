-- migrate: no-transaction
-- EDT-1: an Ask the agent chat's changes (the Agent changes box, and its decision across documents) are the agent's
-- suggestions and comments that name the chat in `source_ref` (`agentChatId`). Partial indexes on that reference, for
-- the agent's rows only, built concurrently and dropped first, because a failed build leaves an invalid index and the
-- file runs again from the top.
drop index concurrently if exists spec_suggestions_agent_chat_idx;
create index concurrently spec_suggestions_agent_chat_idx on spec_suggestions (org_id, (source_ref->>'agentChatId'), document_id) where source = 'agent';
drop index concurrently if exists spec_comments_agent_chat_idx;
create index concurrently spec_comments_agent_chat_idx on spec_comments (org_id, (source_ref->>'agentChatId')) where source = 'agent';
