-- EVA-7 (#2192): the improvement of an agent begins by itself (apps/platform-api/src/studio/improve, docs/agents/improve.md). Somebody says for an agent
-- how often its real work is looked at and how much that may cost in a month. What a look finds stays as a finding with a severity, a state and a history.
--
-- studio_agent_watches: the rhythm of one agent in one area with real work. `package`: the name of its package when somebody set it. `every`, `after_low`: when it is looked at, by the clock of `time_zone` and after so
-- many new low marks. `month_usd`: the most that the looks and the proposals of a month may cost. `propose_from`: a proposal is made by itself for findings that
-- are at least so severe; null: never. `next_at`: when the clock says it next. `looked_at`: when it was looked at last. `problem`: a word for why no look runs;
-- `try_at`: not before then again.
-- `version`: whoever changes it says which one they saw.
--
-- studio_watch_months: what the orders of a watch that are over have cost in a month. Those that are not counted yet have `is_counted` = false.
--
-- studio_findings: one mistake that comes again and again, for each group of a Runtime. `name_encrypted`: a sentence of a model about it. `because`: words for the
-- severity. `versions`, `examples`: the releases and the newest cases, as numbers and times. `dismissed`, `repaired`: how it was when somebody said so, to see
-- whether it is back. `needs_encrypted`: what is missing, when a text cannot repair it. `proposed_*`: what was tried by itself. `joined_into`: it turned out to be
-- that one, and is in no list any more.
--
-- studio_finding_days: cases on each day. studio_finding_runs: all runs of an agent on each day, for the share. studio_finding_events: the history, with what
-- a person wrote in `body_encrypted`.
--
-- studio_wrong_looks, studio_improvements: `watch_id`, when Studio has begun it by itself. studio_wrong_looks.ended: how it ended, as the Runtime said. studio_runtime_agents.low_waiting: low marks that no look has read.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and
-- project_access policies, keys and indexes starting with org_id. Expand only: new tables, and columns that are empty or have a default.
create table studio_agent_watches (
  org_id uuid not null,
  id uuid not null,
  project_id uuid not null,
  runtime_id uuid not null,
  area text not null check (length(area) between 1 and 100),
  package text not null check (length(package) between 1 and 100),
  agent text not null check (length(agent) between 1 and 100),
  is_on boolean not null,
  every text check (every in ('hour', 'day', 'week')),
  after_low integer check (after_low between 1 and 10000),
  time_zone text not null default 'UTC' check (length(time_zone) between 1 and 100),
  month_usd numeric not null check (month_usd > 0 and month_usd <= 10000),
  propose_from text check (propose_from in ('critical', 'high', 'medium', 'low')),
  version integer not null default 1 check (version >= 1),
  set_by uuid references users(id) on delete set null,
  set_at timestamptz not null,
  next_at timestamptz,
  try_at timestamptz,
  looked_at timestamptz,
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  primary key (org_id, id),
  unique (org_id, project_id, id),
  unique (org_id, project_id, runtime_id, area, agent),
  check (every is not null or after_low is not null),
  check (is_on or next_at is null),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade
);
create index studio_agent_watches_on on studio_agent_watches (org_id, next_at) where is_on;
create index studio_agent_watches_runtime on studio_agent_watches (org_id, runtime_id);
create index studio_agent_watches_set_by on studio_agent_watches (set_by) where set_by is not null;
alter table studio_agent_watches enable row level security;
alter table studio_agent_watches force row level security;
create policy org_isolation on studio_agent_watches
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_agent_watches as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_agent_watches as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_agent_watches as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_agent_watches as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

create table studio_watch_months (
  org_id uuid not null,
  watch_id uuid not null,
  project_id uuid not null,
  month date not null check (extract(day from month) = 1),
  usd numeric not null check (usd >= 0),
  primary key (org_id, watch_id, month),
  foreign key (org_id, project_id, watch_id) references studio_agent_watches (org_id, project_id, id) on delete cascade
);
alter table studio_watch_months enable row level security;
alter table studio_watch_months force row level security;
create policy org_isolation on studio_watch_months
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_watch_months as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_watch_months as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_watch_months as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_watch_months as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

create table studio_findings (
  org_id uuid not null,
  id uuid not null,
  project_id uuid not null,
  runtime_id uuid not null,
  area text not null check (length(area) between 1 and 100),
  group_id uuid not null,
  agent text check (length(agent) between 1 and 100),
  name_encrypted bytea not null check (octet_length(name_encrypted) <= 8192),
  kind text not null check (kind in ('goal', 'tool', 'value', 'sources', 'outdated', 'tone', 'slow', 'dear', 'other')),
  cause text not null check (cause in ('instructions', 'example', 'limit', 'document', 'rule', 'system', 'other')),
  severity text not null check (severity in ('critical', 'high', 'medium', 'low')),
  because text[] not null check (cardinality(because) between 1 and 10),
  state text not null check (state in ('new', 'seen', 'working', 'repaired', 'dismissed', 'back')),
  first_at timestamptz not null,
  last_at timestamptz not null,
  cases integer not null check (cases >= 1),
  worst text check (worst in ('critical', 'high', 'medium', 'low')),
  is_money boolean not null,
  versions jsonb not null check (jsonb_typeof(versions) = 'array' and pg_column_size(versions) <= 65536),
  examples jsonb not null check (jsonb_typeof(examples) = 'array' and pg_column_size(examples) <= 65536),
  dismissed jsonb check (jsonb_typeof(dismissed) = 'object'),
  repaired jsonb check (jsonb_typeof(repaired) = 'object' and pg_column_size(repaired) <= 65536),
  needs_encrypted bytea check (octet_length(needs_encrypted) <= 8192),
  proposed_at timestamptz,
  proposed_tries smallint not null default 0 check (proposed_tries >= 0),
  joined_into uuid,
  version integer not null default 1 check (version >= 1),
  opened_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, project_id, runtime_id, area, group_id),
  -- so that no line of a finding can say another project than the finding does: who may read it hangs on that
  unique (org_id, project_id, id),
  check ((state = 'dismissed') = (dismissed is not null) and (state = 'repaired') = (repaired is not null)),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade
);
create index studio_findings_newest on studio_findings (org_id, last_at desc, id) where joined_into is null;
create index studio_findings_runtime on studio_findings (org_id, runtime_id);
alter table studio_findings enable row level security;
alter table studio_findings force row level security;
create policy org_isolation on studio_findings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_findings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_findings as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_findings as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_findings as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

create table studio_finding_days (
  org_id uuid not null,
  finding_id uuid not null,
  project_id uuid not null,
  day date not null,
  cases integer not null check (cases >= 1),
  primary key (org_id, finding_id, day),
  foreign key (org_id, project_id, finding_id) references studio_findings (org_id, project_id, id) on delete cascade
);
alter table studio_finding_days enable row level security;
alter table studio_finding_days force row level security;
create policy org_isolation on studio_finding_days
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_finding_days as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_finding_days as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_finding_days as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_finding_days as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

create table studio_finding_runs (
  org_id uuid not null,
  project_id uuid not null,
  runtime_id uuid not null,
  area text not null check (length(area) between 1 and 100),
  agent text not null check (length(agent) between 1 and 100),
  day date not null,
  runs integer not null check (runs >= 0),
  primary key (org_id, project_id, runtime_id, area, agent, day),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade,
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade
);
create index studio_finding_runs_runtime on studio_finding_runs (org_id, runtime_id);
alter table studio_finding_runs enable row level security;
alter table studio_finding_runs force row level security;
create policy org_isolation on studio_finding_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_finding_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_finding_runs as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_finding_runs as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_finding_runs as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

create table studio_finding_events (
  org_id uuid not null,
  id uuid not null,
  finding_id uuid not null,
  project_id uuid not null,
  at timestamptz not null,
  what text not null check (what in ('opened', 'severity', 'back', 'joined', 'state', 'proposal', 'nothing_helped', 'needs', 'taken', 'refused')),
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 8192),
  body_encrypted bytea check (octet_length(body_encrypted) <= 16384),
  by_user uuid references users(id) on delete set null,
  token_id uuid,
  primary key (org_id, id),
  foreign key (org_id, project_id, finding_id) references studio_findings (org_id, project_id, id) on delete cascade
);
create index studio_finding_events_finding on studio_finding_events (org_id, finding_id, at desc, id desc);
create index studio_finding_events_by_user on studio_finding_events (by_user) where by_user is not null;
alter table studio_finding_events enable row level security;
alter table studio_finding_events force row level security;
create policy org_isolation on studio_finding_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_finding_events as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_finding_events as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_finding_events as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_finding_events as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

alter table studio_wrong_looks add column agent text check (length(agent) between 1 and 100);
alter table studio_wrong_looks add column watch_id uuid;
alter table studio_wrong_looks add column is_counted boolean not null default true;
alter table studio_wrong_looks add column ended text check (ended in ('all', 'money', 'no_model'));
alter table studio_improvements add column watch_id uuid;
alter table studio_improvements add column is_counted boolean not null default true;
alter table studio_runtime_agents add column low_waiting integer check (low_waiting >= 0);
