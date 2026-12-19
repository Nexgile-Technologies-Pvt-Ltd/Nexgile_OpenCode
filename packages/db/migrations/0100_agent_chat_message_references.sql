-- AGT-4: what an Ask the agent question points the agent at besides its context.
--
-- spec_agent_chat_messages.refs: the items a person picked for a question with @ in the box or added with Add to chat
-- (at most 30): a document, the section under one of its headings, a passage of it (the text they selected, at most
-- 64 KB of UTF-8 in all for one question), a work item, a feedback item, a theme, a knowledge file or a member of the
-- project. Each entry holds what its chip shows as it was when the question was sent (a title, a key, a name; a
-- passage's text too), as apps/platform-api/src/specs/agent-chat/references.ts writes it. The platform checked that the
-- person may read each one when the question was sent, and reads them again as the person when the turn starts.
-- Null for a question without any, and for every answer. Never logged or audited, like the text; part of the person's
-- export, deleted with the chat.
--
-- 1,000,000 characters of JSON hold 30 entries with their names and 64 KB of passages even when each character of a
-- passage is written as \u0001.
--
-- Additive: one nullable column.
alter table spec_agent_chat_messages
  add column refs jsonb check (refs is null or (jsonb_typeof(refs) = 'array' and jsonb_array_length(refs) between 1 and 30 and length(refs::text) <= 1000000));
