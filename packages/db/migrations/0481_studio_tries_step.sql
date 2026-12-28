-- SBX-2 (#2073): somebody tries one step alone, with an input of its own (0366, docs/agents/try-a-draft.md).
--
-- studio_tries.start_kind: a third kind, `step`: start_id is its workflow, and start_step the step in it.
--
-- Expand only: one column that may be empty, and a check that takes one word more.

alter table studio_tries add column start_step text;
alter table studio_tries drop constraint studio_tries_start_kind_check;
alter table studio_tries add constraint studio_tries_start_kind_check check (start_kind in ('workflow', 'agent', 'step')) not valid;
alter table studio_tries validate constraint studio_tries_start_kind_check;
alter table studio_tries add constraint studio_tries_start_step_check check ((start_kind = 'step') = (start_step is not null) and start_step ~ '^[a-z0-9][a-z0-9-]{0,99}$') not valid;
alter table studio_tries validate constraint studio_tries_start_step_check;
