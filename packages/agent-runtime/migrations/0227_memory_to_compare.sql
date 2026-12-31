-- migrate: no-transaction
-- 0227_memory_to_compare: the nightly look finds the entries that nobody has compared yet (REM-3, #2167).
drop index concurrently if exists agent_memory_state_to_compare_idx;
create index concurrently agent_memory_state_to_compare_idx on agent_memory_state (area_id, memory_id) where compared_at is null;
