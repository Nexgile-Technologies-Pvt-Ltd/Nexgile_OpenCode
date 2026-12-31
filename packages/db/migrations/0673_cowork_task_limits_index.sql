-- migrate: no-transaction
-- AUT-5 (#2352): of the messages that a limit of their task skipped only the latest hundred stay in its list; the ones before them are found here.
-- An index that failed leaves one that is not valid, so it goes first.
drop index concurrently if exists cowork_task_messages_skipped;
create index concurrently cowork_task_messages_skipped on cowork_task_messages (org_id, workspace_id, task_id, received_at desc, id desc) where state = 'skipped' and reason like 'limit%';
