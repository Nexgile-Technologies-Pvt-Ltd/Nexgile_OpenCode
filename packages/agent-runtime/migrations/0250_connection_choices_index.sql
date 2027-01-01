-- migrate: no-transaction
-- 0250_connection_choices_index: finds the runs that began with one of several connections, the newest first (TOL-2, #2151). Most areas have none of them, and it stays empty there.
drop index concurrently if exists runs_connections_idx;
create index concurrently runs_connections_idx on runs (area_id, created_at desc, id desc) where connections is not null;
