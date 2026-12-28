-- migrate: no-transaction
-- 0120_calls_of_tasks_index: an event goes out once to each receiver, and a task of another platform can have several at one host (OPN-4, #2060)
drop index concurrently if exists webhook_calls_receiver_idx;
create unique index concurrently webhook_calls_receiver_idx on webhook_calls (area_id, webhook_id, run_id, number, coalesce(task_run_id, ''), coalesce(call_back, '')) where run_id is not null;
drop index concurrently if exists webhook_calls_event_idx;
