-- A run that repeats another one from a step (FLW-10, #2071): docs/agents/repeat.md.
--
-- It is a run of its own in the same case. What it has taken over from the other one stands in its own steps, with the run that has done it.

alter table runs add column repeats_run_id text;             -- the run that it repeats. For a run that a step of it has started: the one that the same step had started before
alter table runs add column repeats_from jsonb;              -- the step of that run from which it begins, and of the runs inside of it: ["pay/2", "check"]. null: from the beginning
alter table runs add column origin_run_id text;              -- the first run of them all. An action whose key names the run counts as one of that run, so nothing is done twice
alter table runs add column origin_at timestamptz;           -- when that one began: `today()` is still that day
alter table runs add constraint runs_repeats_check check ((repeats_run_id is null) = (origin_run_id is null) and (repeats_run_id is null) = (origin_at is null) and (repeats_from is null or repeats_run_id is not null));

alter table run_steps add column taken_from text;            -- the run that has done this step, when this one has only taken over its result
