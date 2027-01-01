-- AUT-2 (#2349): what starts a task of a Cowork workspace besides its address: something that happens in a project of Specs, a push, an alarm, a
-- ticket (docs/cloud/start-a-task.md). It stands beside the address in cowork_task_starts, as kind `trigger`.
--
-- cowork_task_starts.event, source_id: what the trigger waits for (`ticket_labeled`) and where: the id of a project of Specs, a repository or a
-- tracker. The whole trigger, with its filters, is `settings.trigger`. No foreign key: the page says it when what it names is gone.
--
-- cowork_task_messages.start_id, event, why: the trigger that a message came through, what it waited for (which stays when the trigger is
-- removed), and which of its filters matched what (a JSON list). subject: what the event was about (`ticket:…`), so that the same thing again
-- and again is seen. chain_depth: how many tasks and automations started one another before it, for the guard against loops.
--
-- repositories.last_push: the newest push that the platform heard of (branch, commits, paths, when), for "Try with the last one" of such a start.
--
-- Expand only: new columns, all of them empty or 0 for what is there, which the release before does not name.
alter table cowork_task_starts
  add column event text check (event ~ '^[a-z][a-z_]{0,63}$'),
  add column source_id uuid,
  add constraint cowork_task_starts_trigger check (kind <> 'trigger' or (event is not null and source_id is not null)) not valid;
alter table cowork_task_starts validate constraint cowork_task_starts_trigger;

alter table cowork_task_messages
  add column start_id uuid,
  add column event text check (event ~ '^[a-z][a-z_]{0,63}$'),
  add column why jsonb check (jsonb_typeof(why) = 'array' and octet_length(why::text) <= 65536),
  add column subject text check (char_length(subject) between 1 and 300),
  add column chain_depth smallint not null default 0 check (chain_depth between 0 and 100);

alter table repositories add column last_push jsonb check (jsonb_typeof(last_push) = 'object' and octet_length(last_push::text) <= 262144);
