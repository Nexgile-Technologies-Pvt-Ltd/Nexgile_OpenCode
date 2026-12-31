-- migrate: no-transaction
-- 0213_memory_in_order: the page Memory lists the entries of the whole area, what was written last first, and names the systems that programs have them from (REM-4, #2168).
drop index concurrently if exists agent_memory_state_changed_idx;
create index concurrently agent_memory_state_changed_idx on agent_memory_state (area_id, changed_at desc, memory_id desc, number desc);
drop index concurrently if exists agent_memory_sent_source_idx;
create index concurrently agent_memory_sent_source_idx on agent_memory_sent (area_id, source) where source is not null;
