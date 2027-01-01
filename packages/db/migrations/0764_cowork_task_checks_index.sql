-- migrate: no-transaction
-- AUT-4 (#2351): the messages that wait for the answer of their check, asked by the sweeper and by each round; and those that a person decided, for
-- a person who leaves. A build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists cowork_task_messages_checking;
create index concurrently cowork_task_messages_checking on cowork_task_messages (org_id, workspace_id, task_id, received_at, number) where state in ('checking', 'asking');
drop index concurrently if exists cowork_task_messages_decider;
create index concurrently cowork_task_messages_decider on cowork_task_messages (decided_by) where decided_by is not null;
