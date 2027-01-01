-- EVA-5 (#2190): a judge can be a program (docs/agents/judges.md): the library of Studio holds its text, somebody else approves it, and whoever writes one tries it on the last runs of a
-- project (apps/platform-api/src/studio/judges).
--
-- studio_judge_versions: `language` and `code`: the program of a judge that is one, and null for every other judge. Such a version `waits` until a second person has read its text, and then
-- it is `open` or `refused`. Every other version is open from its first moment, as all of them were before. `studio_judges.version` is the newest version that is open, and as long as there
-- is none, the newest one that waits.
--
-- studio_judge_tries: somebody let a program judge the last runs of a project. It is an order for a Runtime (studio_runtime_orders) and has the same id. `rows_encrypted`: which runs these
-- are and what the program got of each. `results_encrypted`: what it said to them and what it printed. Both can hold what an agent wrote about a person, so they have the key of the
-- organisation. The last ones of a project stay, for 30 days. `state` is null as long as the order is open.
--
-- studio_judged_runs: what judges could look at in the last tests of a project that a connected Runtime ran, as it sent them beside the report: one row for a project, and the next tests take
-- its place.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and project_access policies, keys and indexes starting with org_id. Expand
-- only: two new tables, and columns that a version of before leaves alone.
alter table studio_judge_versions
  add column code text check (octet_length(code) between 1 and 262144),
  add column language text check (language in ('python', 'javascript')),
  add column state text not null default 'open' check (state in ('waits', 'open', 'refused')),
  add column decided_by uuid references users(id) on delete set null,
  add column decided_at timestamptz,
  add column reason text not null default '' check (length(reason) <= 500);
alter table studio_judge_versions add constraint studio_judge_versions_program_check check ((code is null) = (language is null)) not valid;

create table studio_judge_tries (
  org_id uuid not null,
  id uuid not null,
  project_id uuid not null,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  rows_encrypted bytea not null,
  state text check (state in ('done', 'failed', 'stopped')),
  message text check (length(message) <= 2000),
  ended_at timestamptz,
  results_encrypted bytea,
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_judge_tries_of_project_idx on studio_judge_tries (org_id, project_id, id);
create index studio_judge_tries_old_idx on studio_judge_tries (created_at);

create table studio_judged_runs (
  org_id uuid not null,
  project_id uuid not null,
  -- the order of the tests, and the version of the project that ran
  order_id uuid not null,
  version integer not null check (version >= 1),
  runs integer not null check (runs between 0 and 20),
  -- runs that were too long to come along
  left_out integer not null check (left_out >= 0),
  content_encrypted bytea not null,
  at timestamptz not null,
  primary key (org_id, project_id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_judged_runs_old_idx on studio_judged_runs (at);

do $$
declare name text;
begin
  foreach name in array array['studio_judge_tries', 'studio_judged_runs'] loop
    execute format('alter table %I enable row level security', name);
    execute format('alter table %I force row level security', name);
    execute format($p$create policy org_isolation on %I using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, name);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', name);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', name);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', name);
    execute format('create policy project_access on %I as restrictive for select to nexgile_app using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()))', name);
  end loop;
end $$;
