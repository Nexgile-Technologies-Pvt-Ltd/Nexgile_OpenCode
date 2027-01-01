-- migrate: no-transaction
-- LST-4 (#2404): the messages that no thread has yet, which the worker looks at each minute (apps/platform-api/src/cowork/waiting.ts). Nearly every
-- message was handed over long ago. A build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists cowork_thread_messages_waiting_idx;
create index concurrently cowork_thread_messages_waiting_idx on cowork_thread_messages (created_at) where state = 'waiting';
