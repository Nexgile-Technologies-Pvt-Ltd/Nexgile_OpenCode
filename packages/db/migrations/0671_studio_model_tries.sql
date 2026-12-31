-- BLD-2 (#2201): Studio proposes a model for an agent of a draft (apps/platform-api/src/studio/pick-model, docs/agents/models.md#studio-proposes-one).
--
-- studio_model_tries: a question to a Runtime about the model of one agent, an order with the same id. `kind`: `level` asks a model how hard the work is
-- (an order `judge`), `tests` runs the tests in which the agent works with one model (an order `tests`), and those that somebody started together have one
-- `set_id`. `work`: stands for the agent and its tests as they were, so a result counts as long as both are the same. `role`, `model`: the one that was
-- tried or asked. `passed`, `tests`, `runs`, `cost_usd`, `ms`: what the tests said. `level`: what the model said. `state` null: the order says how far it is.
-- The words of the model stand in the answer of the order alone, which goes after 30 days. The numbers stay until twenty newer tries of the agent.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and project_access
-- policies, keys and indexes starting with org_id. Expand only: one new table.
create table studio_model_tries (
  org_id uuid not null,
  id uuid not null,
  set_id uuid not null,
  kind text not null check (kind in ('level', 'tests')),
  project_id uuid not null,
  project_version integer not null check (project_version >= 1),
  agent text not null check (length(agent) between 1 and 100),
  work text not null check (work ~ '^[0-9a-f]{64}$'),
  runtime text not null check (length(runtime) between 1 and 100),
  area text not null check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  role text not null check (length(role) between 1 and 100),
  model text check (length(model) <= 2048),
  state text check (state in ('done', 'failed')),
  tests integer check (tests >= 0),
  passed integer check (passed between 0 and tests),
  runs integer check (runs >= 0),
  cost_usd numeric check (cost_usd >= 0),
  ms integer check (ms >= 0),
  level text check (level in ('easy', 'middle', 'hard')),
  message text check (length(message) <= 2000),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  ended_at timestamptz,
  primary key (org_id, id),
  check ((state is null) = (ended_at is null)),
  check (kind = 'level' or level is null),
  check (kind = 'tests' or tests is null),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_model_tries_agent on studio_model_tries (org_id, project_id, agent, created_at desc, id desc);
create index studio_model_tries_created_by on studio_model_tries (created_by) where created_by is not null;
alter table studio_model_tries enable row level security;
alter table studio_model_tries force row level security;
create policy org_isolation on studio_model_tries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_model_tries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_model_tries as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_model_tries as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_model_tries as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));
