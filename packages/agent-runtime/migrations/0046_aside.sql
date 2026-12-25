-- 0046_aside: a run that only waits leaves the memory of the programs (RTM-2, #1479). `aside`: no program holds the run of this wait, and any
-- of them goes on with it once the wait is over. An older program takes such a run into its memory and does not read this column.
alter table agent_engine.waits add column aside boolean not null default false;
