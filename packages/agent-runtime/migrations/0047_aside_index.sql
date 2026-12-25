-- migrate: no-transaction
-- 0047_aside_index: every second each program looks for the runs that were put aside and whose time is over (RTM-2, #1479).
drop index concurrently if exists agent_engine.waits_aside;
create index concurrently waits_aside on agent_engine.waits (until) where aside and outcome is null;
