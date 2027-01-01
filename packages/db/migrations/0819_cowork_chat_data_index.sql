-- migrate: no-transaction
-- USE-4 (#2468): the questions for a number that were asked in chat programs, for the limits of a day and for one that a stopped process has left behind. A build that failed leaves an
-- index that is not valid, so it goes first.
drop index concurrently if exists cowork_chat_messages_data_idx;
create index concurrently cowork_chat_messages_data_idx on cowork_chat_messages (org_id, created_at) where kind = 'data';
