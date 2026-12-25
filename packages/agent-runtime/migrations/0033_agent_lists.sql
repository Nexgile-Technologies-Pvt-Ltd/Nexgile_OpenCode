-- migrate: no-transaction
-- 0033_agent_lists: what the page of an agent asks for (CNS-4, #1434): its last actions, the actions that were at work when a stop came,
-- and how much of each limit is used now. Without these, each of the three reads every row of the area. Who asked stands in the note of an
-- attempt; its column `agent` was never written. Dropped first, because a build that fails leaves an index that does not work.
drop index concurrently if exists action_attempts_agent_idx;
create index concurrently action_attempts_agent_idx on action_attempts (area_id, (note #>> '{by,id}'), claimed_at desc);
drop index concurrently if exists action_attempts_claimed_idx;
create index concurrently action_attempts_claimed_idx on action_attempts (area_id, claimed_at);
drop index concurrently if exists limit_counters_window_idx;
create index concurrently limit_counters_window_idx on limit_counters (area_id, "window");
