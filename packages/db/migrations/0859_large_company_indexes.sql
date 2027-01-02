-- migrate: no-transaction
-- END-5 (#2215): three indexes for a company with thousands of people and projects (0858_large_company.sql). Without a lock on the tables: somebody writes to them at every moment.
--
-- Expand only: three indexes.

-- The chats with the Assistant of Studio that somebody has, in every project: the start page asks for them, and read all chats of everybody for it.
drop index concurrently if exists studio_chats_person;
create index concurrently studio_chats_person on studio_chats (org_id, user_id);

-- The workspaces that have a machine, or are about to get one. Whoever starts one counts them while the organisation's own lock is held, and read every
-- workspace that was ever made for it. The condition stands in these words in `HAS_MACHINE` (modules/runners/has-machine.ts).
drop index concurrently if exists workspaces_with_machine;
create index concurrently workspaces_with_machine on workspaces (org_id)
  where state <> 'deleted' and (state in ('provisioning', 'starting', 'running', 'stopping', 'deleting') or desired_state = 'running');

-- The machines that read an organisation's code for the search. They are one or two, and were looked for among every workspace that was ever made.
drop index concurrently if exists workspaces_code_index;
create index concurrently workspaces_code_index on workspaces (org_id, created_at, id) where kind = 'code_index' and desired_state <> 'deleted' and state <> 'deleted';
