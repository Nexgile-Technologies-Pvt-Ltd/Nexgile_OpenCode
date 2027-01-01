-- LST-6 (#2406): when something last happened to a pull request that a thread of a running workspace waits for. The answer to the next heartbeat names it,
-- and the workspace reads it then instead of up to two minutes later (apps/platform-api/src/modules/runners/watches.ts).
alter table runner_watches add column changed_at timestamptz;
