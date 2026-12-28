-- migrate: no-transaction
-- LIV-6: the index of 0471's continued_from on spec_agent_chats: the chat that goes on from one, and its foreign key.
drop index concurrently if exists spec_agent_chats_continued_idx;
create index concurrently spec_agent_chats_continued_idx on spec_agent_chats (org_id, continued_from) where continued_from is not null;
