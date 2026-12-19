-- AGT-1: what an Ask the agent question is about.
--
-- The agent reads first what the person is looking at: the chat's context (spec_agent_chats.context) is now a typed
-- target, { kind: 'document', documentId, headingId? }, { kind: 'workItem', itemId }, { kind: 'feedbackItem', itemId },
-- { kind: 'theme', themeId }, { kind: 'knowledgeFile', fileId } or { kind: 'page', page }; chats made before hold
-- { documentId? } and read as a document context (apps/platform-api/src/specs/agent-chat/context.ts). Its 1,000
-- characters stay enough: ids only.
--
-- spec_agent_chat_messages.context: the context a question was asked in, since the person moves between pages during
-- a chat. A document's context also carries the passage the person selected ({ exact, prefix?, suffix? }, at most
-- 2,000 + 2 × 64 characters: 16,000 characters of JSON hold them even when each one is written as \u0001). '{}' is a
-- question asked without one; null a question stored before AGT-1 (the chat's context applies) and every answer. The
-- platform checked that the person may read the target when the question was sent, and reads it again as the person
-- when the turn starts. Never logged or audited, like the text.
--
-- Additive: one nullable column.
alter table spec_agent_chat_messages
  add column context jsonb check (context is null or (jsonb_typeof(context) = 'object' and length(context::text) <= 16000));
