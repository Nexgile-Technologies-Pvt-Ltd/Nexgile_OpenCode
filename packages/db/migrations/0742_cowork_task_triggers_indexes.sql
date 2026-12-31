-- migrate: no-transaction
-- AUT-2 (#2349): who listens to a project, a repository or a tracker, asked at each event there; and how often the same thing started a
-- task lately. A build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists cowork_task_starts_listening;
create index concurrently cowork_task_starts_listening on cowork_task_starts (org_id, source_id, event) where kind = 'trigger';
drop index concurrently if exists cowork_task_messages_subject;
create index concurrently cowork_task_messages_subject on cowork_task_messages (org_id, workspace_id, task_id, subject, received_at desc) where subject is not null;
