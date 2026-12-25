-- 0052_steps_that_wait: an attempt that found the object store or something else away is no failure of its step (RTM-2, #1516). `away`: how many
-- there were. An older program does not read this column, and counts them as attempts that were stopped with their process: 50 of these end a step.
alter table agent_engine.steps add column away integer not null default 0;
