-- migrate: no-transaction
-- 0271_rows_of_a_run_indexes: what belongs to a run is found without reading all that its area has (END-5, #2215). Each of these tables gets rows
-- for as long as an area works, and was read from its beginning to its end for one run: when the data of a case is deleted, when a run is shown or
-- exported, and before a call back of a task is sent.
drop index concurrently if exists trigger_events_run_idx;
create index concurrently trigger_events_run_idx on trigger_events (area_id, run_id) where run_id is not null;
drop index concurrently if exists agent_memory_calls_run_idx;
create index concurrently agent_memory_calls_run_idx on agent_memory_calls (area_id, run_id) where run_id is not null;
drop index concurrently if exists conversation_summaries_of_run_idx;
create index concurrently conversation_summaries_of_run_idx on conversation_summaries (area_id, run_id);
drop index concurrently if exists webhook_calls_task_idx;
create index concurrently webhook_calls_task_idx on webhook_calls (area_id, task_run_id) where task_run_id is not null;
