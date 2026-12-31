-- migrate: no-transaction
-- 0232_memory_without_kind: the page Memory says how many entries nobody has looked at, and the work that gives them a kind finds them (REM-3, #2167).
drop index concurrently if exists agent_memory_state_without_kind_idx;
create index concurrently agent_memory_state_without_kind_idx on agent_memory_state (area_id, memory_id, number) where kind_by is null;
