-- AUT-5 (#2352): the limits of a scheduled task (docs/cloud/task-limits.md). The workspace counts and decides; here stands only what it said
-- last, so that a message to the address of a task that is full wakes no workspace.
--
-- cowork_tasks.full_by: the limit that holds back a start now, null when there is room; full_at: when the workspace said last which of the two
-- it is. full_until: when there is room again, null while somebody has to change the limit or one of its runs has to end. full_waits: messages wait until then; else
-- they are skipped. full_skips: so many more may be skipped before the task switches itself off, for which its workspace has to be up; null: it
-- never does. A message that is skipped here lowers it, and at 0 the next one wakes the workspace.
-- limit_skipped, limit_by: messages that were skipped here since the task began, and the limit of the last one: the workspace adds them to its
-- own. limit_told_at: when the owners were told last that starts of this task are skipped: once a day at most.
--
-- Expand only: eight new columns, null or with a constant default, so the table is not rewritten.
alter table cowork_tasks
  add column full_by text check (full_by ~ '^[a-z][a-z_]{0,31}$'),
  add column full_at timestamptz,
  add column full_until timestamptz,
  add column full_waits boolean not null default false,
  add column full_skips integer check (full_skips >= 0),
  add column limit_skipped bigint not null default 0 check (limit_skipped >= 0),
  add column limit_by text check (limit_by ~ '^[a-z][a-z_]{0,31}$'),
  add column limit_told_at timestamptz,
  add constraint cowork_tasks_full check (case when full_by is null then full_until is null and full_skips is null and not full_waits else full_at is not null end);
