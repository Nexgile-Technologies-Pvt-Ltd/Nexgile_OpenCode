-- AUT-3 (#2350): what the platform last saw of a repository that a task of Cowork listens to (docs/cloud/start-a-task.md, "Events of a Git host").
-- One row for each part of a repository that somebody listens to: its pull requests, comments, checks, releases, deployments or issues. A message of
-- the host only says "look now" (heard_at, asked_at, hints: the commits and the numbers that it named); what is new says a look alone, so that nothing
-- is told twice.
--
-- looked_at: when the last look that succeeded began; null: none did. next_look_at: when the next one is due. leased_until: a server looks now.
-- seen: what the next look compares with: of each open pull request its commit, whether it is a draft, and the word of each reviewer by the host's id.
-- told: the keys of what was decided within the last two minutes, which the next look reads once more because a host's list can be behind.
-- failures, problem, problem_about: looks in a row that failed, and why (`refused`: the connection may not read it, with the name of the right that
-- it lacks; `gone`: it is not there, or the connection does not see it; `away`; `limited`). missed_from, missed_to: a time that no look covers, because the platform or the host was away for too long.
--
-- cowork_tasks.enabled_at: when the task was switched on again last: what happened while it was off starts nothing. Null: it was never off.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Everything
-- goes with its repository. Expand only: a new table and a new column, which the release before does not name.
alter table cowork_tasks add column enabled_at timestamptz;

create table cowork_repository_looks (
  org_id uuid not null,
  repository_id uuid not null,
  part text not null check (part in ('pulls', 'comments', 'checks', 'releases', 'deployments', 'issues')),
  looked_at timestamptz,
  next_look_at timestamptz not null,
  heard_at timestamptz,
  asked_at timestamptz,
  leased_until timestamptz,
  seen jsonb check (jsonb_typeof(seen) = 'object' and octet_length(seen::text) <= 1048576),
  told text[] check (cardinality(told) <= 1000),
  hints jsonb check (jsonb_typeof(hints) = 'object' and octet_length(hints::text) <= 16384),
  failures integer not null default 0 check (failures >= 0),
  problem text check (problem in ('refused', 'gone', 'away', 'limited')),
  problem_about text check (char_length(problem_about) between 1 and 100),
  missed_from timestamptz,
  missed_to timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, repository_id, part),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade,
  check ((missed_from is null) = (missed_to is null))
);
create index cowork_repository_looks_due_idx on cowork_repository_looks (next_look_at);
alter table cowork_repository_looks enable row level security;
alter table cowork_repository_looks force row level security;
create policy org_isolation on cowork_repository_looks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_repository_looks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_repository_looks as permissive for select to nexgile_backup using (true);
create policy guest_limit on cowork_repository_looks as restrictive for select to nexgile_app using ((select public.guest_open()));
