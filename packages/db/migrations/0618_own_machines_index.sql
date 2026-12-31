-- migrate: no-transaction
-- MCH-9 (#2334): the workspaces of a machine, and the foreign key from them to it (0617_own_machines.sql). Built concurrently so that writes go on, and
-- dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists workspaces_own_machine_idx;
create index concurrently workspaces_own_machine_idx on workspaces (org_id, own_machine_id) where own_machine_id is not null;
