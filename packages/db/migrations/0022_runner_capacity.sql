-- OPS-13 step 3: the environment-wide cap on running runners (`PLATFORM_MAX_RUNNING_RUNNERS`,
-- apps/platform-api/src/modules/runners/capacity.ts, docs/cloud/workspaces-and-runners.md).
--
-- `runner_capacity` is global (GLOBAL_TABLES.md): one row counting the workspaces of every organisation that hold a
-- runner, by the same rule as PLT-07's per-organisation `countRunning` (a workspace that should run and has not failed,
-- or one still stopping). Every start, wake and create locks the row with `SELECT … FOR UPDATE` in the transaction that
-- changes the workspace, compares `running` with the cap and only then asks the workspace to run, so concurrent wakes
-- across organisations are checked one after the other and cannot pass the cap together.
--
-- The count is kept by a trigger on `workspaces`, deferred to the end of each transaction, so every way a workspace
-- changes (the API, the reconciler, deletions, a previous release during a deploy) counts, and a transaction that
-- changes many workspaces takes the row last, after its row locks: it cannot deadlock with a wake that holds the row
-- and waits for one of those workspaces. The function runs as its owner: the request role may lock the row (it holds
-- UPDATE on `recounted_at` only, which `FOR UPDATE` needs) but cannot change the count. `runners.capacity` (the worker
-- role's system task) recounts it under the same lock every minute, which also repairs a count changed by hand.

create table runner_capacity (
  id smallint primary key check (id = 1),
  running integer not null check (running >= 0),
  recounted_at timestamptz
);
revoke all on runner_capacity from nexgile_app;
grant select, update (recounted_at) on runner_capacity to nexgile_app;

-- 1 when a workspace in these states holds a runner (PLT-07's `countRunning` in apps/platform-api/src/modules/runners/store.ts).
create function runner_capacity_holds(desired text, state text) returns integer language sql immutable as $$
  select case when $1 <> 'deleted' and ($2 = 'stopping' or ($1 = 'running' and $2 not in ('failed', 'deleting', 'deleted'))) then 1 else 0 end
$$;

create function runner_capacity_count() returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  delta integer := 0;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    delta := delta - runner_capacity_holds(old.desired_state, old.state);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    delta := delta + runner_capacity_holds(new.desired_state, new.state);
  end if;
  if delta <> 0 then
    update runner_capacity set running = greatest(running + delta, 0) where id = 1;
  end if;
  return null;
end
$$;
revoke all on function runner_capacity_count() from public;

create constraint trigger workspaces_runner_capacity
  after insert or update of desired_state, state or delete on workspaces
  deferrable initially deferred
  for each row execute function runner_capacity_count();

-- The workspaces that already hold a runner (the migrating role bypasses row-level security).
insert into runner_capacity (id, running)
select 1, count(*)::int from workspaces where runner_capacity_holds(desired_state, state) = 1;
