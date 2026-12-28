-- LIV-6: a chat of Ask the agent that goes on from another one (apps/platform-api/src/specs/agent-chat/summary.ts,
-- docs/specs/ask-the-agent.md#going-on-in-a-new-chat).
--
-- spec_agent_chats.continued_from: the chat it goes on from, of the same person and project (null: none, or it was deleted).
-- spec_agent_chats.continue_offered_at: when its person answered the offer to go on in a new chat, with yes or no: it is made
-- once in each chat.
-- spec_agent_chat_messages.is_summary: the question and the answer with which such a chat begins. The answer is the summary of the
-- chat before it; it is no part of the conversation, but stands before it in what the agent gets.
-- spec_agent_chat_messages.edited_at: when the person last corrected that summary (null: never).
--
-- Expand only: columns that the release before this one leaves alone.
alter table spec_agent_chats add column continued_from uuid;
alter table spec_agent_chats add column continue_offered_at timestamptz;
alter table spec_agent_chats add constraint spec_agent_chats_continued_fk foreign key (org_id, continued_from)
  references spec_agent_chats (org_id, id) on delete set null (continued_from);
alter table spec_agent_chat_messages add column is_summary boolean not null default false;
alter table spec_agent_chat_messages add column edited_at timestamptz;
