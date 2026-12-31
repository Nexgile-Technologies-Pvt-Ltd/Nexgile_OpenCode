-- migrate: no-transaction
-- 0223_memory_by_kind: the page Memory counts entries by kind and lists those of one kind (REM-3, #2167).
drop index concurrently if exists agent_memory_state_kind_idx;
create index concurrently agent_memory_state_kind_idx on agent_memory_state (area_id, kind, changed_at desc, memory_id desc, number desc);
