-- HND-02 M3: `startCloudTask` (apps/platform-api/src/handoff/start-cloud-task.ts) for SAG-04's automations.
--
-- A cloud run may have no work item: a task with a prompt, run on one of the project's repositories. `task_title` is
-- the thread's title (the prompt's first line, cut to 80 characters; the check leaves room up to 200) and stays with
-- the run; `task_prompt` is the prompt itself, kept only until the thread has it: the dispatcher reads it, and it is set
-- to null once the run is running or final. No reply or summary text is kept beyond `error_message` (migration 0059).
--
-- `enabled_source_slugs`: the only sources the thread's session may use (an automation's restrictions); null: the
-- session's own default.
--
-- Expand only: a column loses its not-null and three columns and two checks are added; the previous release never
-- writes a run without an item, and its reads (joined to the item) leave such a run out.

alter table work_item_runs alter column work_item_id drop not null;
alter table work_item_runs add column task_title text check (length(task_title) between 1 and 200);
alter table work_item_runs add column task_prompt text check (length(task_prompt) between 1 and 20000);
alter table work_item_runs add column enabled_source_slugs text[] check (cardinality(enabled_source_slugs) <= 100);
-- A run is a work item's or a task's: a task has its title, an item's run has none
alter table work_item_runs add constraint work_item_runs_item_or_task check ((work_item_id is null) = (task_title is not null));
-- The prompt only on a task's run
alter table work_item_runs add constraint work_item_runs_prompt_of_task check (task_prompt is null or work_item_id is null);
