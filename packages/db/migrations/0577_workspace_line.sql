-- TIM-4 (#2264): when all workspaces are busy, a request waits in line and begins by itself (docs/cloud/workspaces-and-runners.md, "The line").
--
-- workspace_line: one row for each request that needs a workspace: a question in a chat, a job of an agent, a part of a run, a start in Cowork.
-- waiting: no workspace was free. started: its workspace may run. ended: the work is over, kept for 30 days to say how long the next one waits.
-- subject says what asks (chat:<answer>, job:<job>, workspace:<workspace>), so that the same request twice is one. resume is the job that goes on with
-- the work when its turn has come: a kind and ids, never a text. rank: 1 questions of people, 2 work that somebody waits for, 3 work in the background.
-- blocked_by says what it waits for: the plan of the organisation, the whole environment, or its turn.
--
-- runner_capacity.draining: the workspaces that hold a machine although they should no longer run (asked to stop or to go, and not there yet). `running`
-- leaves them out, as before; the line adds both, so that the environment never has more machines than it may. The release before this one reads
-- `running` only. The function keeps its name, so its trigger stays.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: one new table, and one column with a constant default.
create table workspace_line (
  id uuid not null,
  org_id uuid not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  project_id uuid,
  kind text not null check (kind ~ '^[a-z][a-z_]{0,31}$'),
  rank smallint not null check (rank between 1 and 3),
  subject text not null check (char_length(subject) between 1 and 200),
  user_id uuid references users(id) on delete cascade,
  resume jsonb check (jsonb_typeof(resume) = 'object'),
  start_reason text not null check (char_length(start_reason) between 1 and 64),
  actor_type text not null check (char_length(actor_type) between 1 and 32),
  actor_id text check (char_length(actor_id) <= 200),
  state text not null check (state in ('waiting', 'started', 'ended')),
  blocked_by text check (blocked_by in ('plan', 'capacity', 'turn')),
  -- When it came. A request that comes back keeps it, and asking twice does not change it.
  asked_at timestamptz not null,
  -- When a caller that waits by itself asked last; a request without resume that nobody asks for any more leaves the line.
  seen_at timestamptz not null,
  started_at timestamptz,
  -- When the work itself began in its workspace. One that has its place and does not begin lost its server: the job of resume runs again.
  begun_at timestamptz,
  ended_at timestamptz,
  end_reason text check (end_reason in ('done', 'taken_out', 'gone', 'stopped')),
  primary key (org_id, id),
  check (state <> 'waiting' or (started_at is null and ended_at is null)),
  check (state <> 'started' or started_at is not null),
  check ((state = 'ended') = (ended_at is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create unique index workspace_line_once on workspace_line (org_id, subject) where state <> 'ended';
create index workspace_line_waiting on workspace_line (asked_at) where state = 'waiting';
create index workspace_line_workspace on workspace_line (org_id, workspace_id) where state <> 'ended';
create index workspace_line_history on workspace_line (org_id, ended_at desc) where state = 'ended';
create index workspace_line_had on workspace_line (org_id, started_at);
create index workspace_line_old on workspace_line (ended_at) where state = 'ended';
create index workspace_line_workspace_key on workspace_line (workspace_id);
create index workspace_line_project on workspace_line (org_id, project_id);
create index workspace_line_person on workspace_line (user_id);
alter table workspace_line enable row level security;
alter table workspace_line force row level security;
create policy org_isolation on workspace_line
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on workspace_line as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on workspace_line as permissive for select to nexgile_backup using (true);
create policy guest_limit on workspace_line as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table runner_capacity add column draining integer not null default 0 check (draining >= 0);

-- 1 when a workspace in these states still has a machine although runner_capacity_holds no longer counts it.
create function runner_capacity_draining(desired text, state text) returns integer language sql immutable as $$
  select case when $2 in ('provisioning', 'starting', 'running', 'deleting') and public.runner_capacity_holds($1, $2) = 0 then 1 else 0 end
$$;

create or replace function runner_capacity_count() returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  delta integer := 0;
  drains integer := 0;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    delta := delta - runner_capacity_holds(old.desired_state, old.state);
    drains := drains - runner_capacity_draining(old.desired_state, old.state);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    delta := delta + runner_capacity_holds(new.desired_state, new.state);
    drains := drains + runner_capacity_draining(new.desired_state, new.state);
  end if;
  if delta <> 0 or drains <> 0 then
    update runner_capacity set running = greatest(running + delta, 0), draining = greatest(draining + drains, 0) where id = 1;
  end if;
  return null;
end
$$;

update runner_capacity set draining = (select count(*)::int from workspaces where runner_capacity_draining(desired_state, state) = 1) where id = 1;
