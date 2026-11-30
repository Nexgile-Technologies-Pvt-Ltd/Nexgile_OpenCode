-- migrate: no-transaction
-- PLT-17 M3: storage.sweep's index of rows in a state it acts on (rejected, deleting, verifying past 2 hours), across
-- organisations. Built concurrently on the existing table; dropped first, because a failed build leaves an invalid
-- index and the file runs again from the top.
drop index concurrently if exists objects_sweep_state_idx;
create index concurrently objects_sweep_state_idx on objects (state, verifying_since) where state in ('verifying', 'rejected', 'deleting');
