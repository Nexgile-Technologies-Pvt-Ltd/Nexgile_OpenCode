-- migrate: no-transaction
-- MCH-10 (#2335): the machines of a pool, and the workspaces that wait for one, for the foreign keys from both to it (0701_own_machine_pools.sql). Built concurrently so
-- that writes go on, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists own_machines_pool_idx;
create index concurrently own_machines_pool_idx on own_machines (org_id, pool_id) where pool_id is not null;
drop index concurrently if exists workspaces_own_machine_pool_idx;
create index concurrently workspaces_own_machine_pool_idx on workspaces (org_id, own_machine_pool_id) where own_machine_pool_id is not null;
