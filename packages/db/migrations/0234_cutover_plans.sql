-- RPL-5 (#1041): the plan for a switch-over, its rehearsals and its run (apps/platform-api/src/specs/cutover,
-- docs/specs/switch-over.md).
--
-- cutover_plans: the window (starts_at, ends_at) as the clock in time_zone says it, not as a moment: the plan is read and
-- changed by what is on the wall, and the moments are worked out from it (packages/spec-model/src/cutover.ts). contacts:
-- how to reach people, as the team typed it. proposal: what the agent proposes and nobody answered yet.
--
-- cutover_steps: the steps in the order of the list (position). owner and deputy are people with an account or typed names,
-- never both. waits_for holds ids of steps of the same plan; the service refuses others and circles, and takes a deleted
-- step out. starts_at: the earliest it may begin, as the clock says it.
--
-- cutover_runs: a rehearsal or the real run. plan is the copy of the plan it follows, with the ids of its people and not
-- their names, so that a deleted account is nobody's name there. One run of a plan goes on at a time. late_minutes: how far
-- behind the plan it ended. document_id: the record of a real run, a document that nobody can change.
--
-- cutover_entries: the log of a run, one row for each button, numbered from 1. Where each step stands is worked out from it.
--
-- Two triggers keep the record as it is once a run ended: no entry is added, changed or taken out, and of the run only the
-- document made from it may still be set. Setting a deleted account's columns to null stays possible, and so does deleting the
-- project or the organisation with everything in it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Everything goes with the plan. Expand only.
create table cutover_plans (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  parity_plan_id uuid,
  name text not null check (char_length(name) between 1 and 200),
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  starts_at text not null check (starts_at ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$'),
  ends_at text not null check (ends_at ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$'),
  contacts text check (char_length(contacts) between 1 and 4000),
  proposal jsonb check (jsonb_typeof(proposal) = 'object' and octet_length(proposal::text) <= 4194304),
  version integer not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (starts_at < ends_at),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, parity_plan_id) references parity_plans (org_id, id) on delete set null (parity_plan_id)
);
create index cutover_plans_project_idx on cutover_plans (org_id, project_id, created_at desc, id desc);
create index cutover_plans_parity_idx on cutover_plans (org_id, parity_plan_id) where parity_plan_id is not null;
create index cutover_plans_created_by_idx on cutover_plans (created_by) where created_by is not null;
alter table cutover_plans enable row level security;
alter table cutover_plans force row level security;
create policy org_isolation on cutover_plans
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cutover_plans as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cutover_plans as permissive for select to nexgile_backup using (true);

create table cutover_steps (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  position integer not null check (position >= 0),
  kind text not null check (kind in ('work', 'check', 'decision', 'no_return')),
  name text not null check (char_length(name) between 1 and 200),
  owner_id uuid references users(id) on delete set null,
  owner_name text check (char_length(owner_name) between 1 and 200),
  deputy_id uuid references users(id) on delete set null,
  deputy_name text check (char_length(deputy_name) between 1 and 200),
  starts_at text check (starts_at ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$'),
  minutes integer not null check (minutes between 0 and 10080),
  waits_for uuid[] not null default '{}' check (cardinality(waits_for) <= 50),
  check_text text check (char_length(check_text) between 1 and 2000),
  undo_text text check (char_length(undo_text) between 1 and 2000),
  conditions jsonb not null default '[]'::jsonb check (jsonb_typeof(conditions) = 'array' and jsonb_array_length(conditions) <= 20 and octet_length(conditions::text) <= 65536),
  version integer not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (owner_id is null or owner_name is null),
  check (deputy_id is null or deputy_name is null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references cutover_plans (org_id, id) on delete cascade
);
create index cutover_steps_plan_idx on cutover_steps (org_id, plan_id, position, id);
create index cutover_steps_project_idx on cutover_steps (org_id, project_id);
create index cutover_steps_owner_idx on cutover_steps (owner_id) where owner_id is not null;
create index cutover_steps_deputy_idx on cutover_steps (deputy_id) where deputy_id is not null;
create index cutover_steps_created_by_idx on cutover_steps (created_by) where created_by is not null;
alter table cutover_steps enable row level security;
alter table cutover_steps force row level security;
create policy org_isolation on cutover_steps
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cutover_steps as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cutover_steps as permissive for select to nexgile_backup using (true);

create table cutover_runs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  kind text not null check (kind in ('rehearsal', 'real')),
  plan jsonb not null check (jsonb_typeof(plan) = 'object' and octet_length(plan::text) <= 8388608),
  started_by uuid references users(id) on delete set null,
  started_at timestamptz not null,
  ended_at timestamptz,
  outcome text check (outcome in ('done', 'went_back', 'stopped')),
  late_minutes integer,
  document_id uuid,
  check ((ended_at is null) = (outcome is null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references cutover_plans (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
create index cutover_runs_plan_idx on cutover_runs (org_id, plan_id, started_at desc, id desc);
create unique index cutover_runs_going_key on cutover_runs (org_id, plan_id) where ended_at is null;
create index cutover_runs_project_idx on cutover_runs (org_id, project_id);
create index cutover_runs_started_by_idx on cutover_runs (started_by) where started_by is not null;
create index cutover_runs_document_idx on cutover_runs (org_id, document_id) where document_id is not null;
alter table cutover_runs enable row level security;
alter table cutover_runs force row level security;
create policy org_isolation on cutover_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cutover_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cutover_runs as permissive for select to nexgile_backup using (true);

create table cutover_entries (
  org_id uuid not null,
  run_id uuid not null,
  n integer not null check (n >= 1),
  at timestamptz not null,
  by_user uuid references users(id) on delete set null,
  kind text not null check (kind in ('started', 'done', 'problem', 'solved', 'reopened', 'ticked', 'unticked', 'go', 'no_go', 'note', 'going_back', 'undone', 'finished', 'stopped')),
  step_id uuid,
  condition integer check (condition between 0 and 19),
  body text check (char_length(body) between 1 and 1000),
  open_steps uuid[] not null default '{}' check (cardinality(open_steps) <= 50),
  primary key (org_id, run_id, n),
  foreign key (org_id, run_id) references cutover_runs (org_id, id) on delete cascade
);
create index cutover_entries_by_user_idx on cutover_entries (by_user) where by_user is not null;
alter table cutover_entries enable row level security;
alter table cutover_entries force row level security;
create policy org_isolation on cutover_entries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cutover_entries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cutover_entries as permissive for select to nexgile_backup using (true);

create function cutover_runs_ended() returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if old.ended_at is not null and (to_jsonb(new) - array['document_id', 'started_by']) is distinct from (to_jsonb(old) - array['document_id', 'started_by']) then
    raise exception 'cutover_runs: a run that ended cannot change' using errcode = 'insufficient_privilege';
  end if;
  if old.ended_at is not null and new.started_by is not null and new.started_by is distinct from old.started_by then
    raise exception 'cutover_runs: a run that ended cannot change' using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;
create trigger cutover_runs_ended before update on cutover_runs for each row execute function cutover_runs_ended();

create function cutover_entries_ended() returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_op = 'UPDATE' then
    if new.by_user is null and (to_jsonb(new) - 'by_user') = (to_jsonb(old) - 'by_user') then
      return new;
    end if;
    raise exception 'cutover_entries: an entry cannot change' using errcode = 'insufficient_privilege';
  end if;
  -- an entry goes with its run, whose row is gone by then
  if tg_op = 'DELETE' then
    if exists (select 1 from cutover_runs r where r.org_id = old.org_id and r.id = old.run_id and r.ended_at is not null) then
      raise exception 'cutover_entries: the run ended' using errcode = 'insufficient_privilege';
    end if;
    return old;
  end if;
  if exists (select 1 from cutover_runs r where r.org_id = new.org_id and r.id = new.run_id and r.ended_at is not null) then
    raise exception 'cutover_entries: the run ended' using errcode = 'insufficient_privilege';
  end if;
  return new;
end
$$;
create trigger cutover_entries_ended before insert or update or delete on cutover_entries for each row execute function cutover_entries_ended();
