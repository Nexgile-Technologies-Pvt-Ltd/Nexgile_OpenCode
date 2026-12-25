-- 0010_retries_recorded: whether "try this step again" stands in the record of the run (RTM-2, #1368).
--
-- The run writes it there before it goes on. From then on the reason is only there, where it is encrypted with the key of its case and
-- can be made unreadable.

alter table agent_engine.retries add column recorded_at timestamptz;
alter table agent_engine.retries alter column reason drop not null;
