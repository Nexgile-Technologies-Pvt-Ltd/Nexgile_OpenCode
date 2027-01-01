-- migrate: no-transaction
-- AUT-8 (#2355): one conversation for each thread of a workstream that lives in a channel, and those of one workstream. A build that failed leaves an
-- index that is not valid, so it goes first.
drop index concurrently if exists cowork_chat_conversations_home_idx;
create unique index concurrently cowork_chat_conversations_home_idx on cowork_chat_conversations (org_id, home_id, runner_thread) where home_id is not null and runner_thread is not null;
drop index concurrently if exists cowork_chat_conversations_of_home_idx;
create index concurrently cowork_chat_conversations_of_home_idx on cowork_chat_conversations (org_id, home_id) where home_id is not null;
